const express = require('express');
const router = express.Router();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const Lead = require('../models/Lead');
const Contact = require('../models/Contact');
const Tenant = require('../models/Tenant');
const CatalogItem = require('../models/CatalogItem');
const PromptAssemblerService = require('../services/PromptAssembler');
const { calendarToolsDefinition, ejecutarHerramientaCalendario } = require('../tools/calendar.tools');
const {
    publicChatMinuteLimiter,
    publicChatDailyLimiter,
    verifyMetaSignature,
    verifyTurnstileToken
} = require('../middleware/security');
const { requireAuth, resolveTenantScope } = require('../middleware/auth');
const { decryptText } = require('../utils/crypto');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const MAX_CHAT_CHARS = 400;

// ====================================================
// 1. VERIFICACIÓN DEL WEBHOOK DE META
// ====================================================
router.get('/webhook', (req, res) => {
    const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || 'mi_token_secreto_123';
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
        console.log('✅ WEBHOOK_VERIFIED');
        return res.status(200).send(challenge);
    }
    return res.sendStatus(403);
});

// ====================================================
// 2. RECEPCIÓN DE MENSAJES DESDE META (FIRMADA)
// ====================================================
router.post('/webhook', verifyMetaSignature, async (req, res) => {
    try {
        const body = req.body;
        if (body.object !== 'whatsapp_business_account') {
            return res.sendStatus(404);
        }

        // Responder rápido a Meta para evitar reintentos duplicados
        res.sendStatus(200);

        for (const entry of body.entry || []) {
            for (const change of entry.changes || []) {
                const value = change.value;
                if (value?.messages?.length > 0) {
                    const message = value.messages[0];
                    const from = message.from;
                    const msgBody = message.text?.body;
                    const phoneNumberId = value.metadata?.phone_number_id;

                    if (msgBody && phoneNumberId) {
                        const tenant = await Tenant.findOne({
                            $or: [
                                { 'whatsappApi.phoneNumberId': phoneNumberId },
                                { tenantId: phoneNumberId }
                            ]
                        }).select('+whatsappApi.tokenCifrado');

                        if (!tenant) continue;

                        const resultado = await procesarMensajeAgente({
                            tenant,
                            fromPhone: from,
                            text: msgBody.slice(0, MAX_CHAT_CHARS)
                        });

                        await enviarMensajeWhatsApp(tenant, phoneNumberId, from, resultado.respuestaLimpia);
                    }
                }
            }
        }
    } catch (error) {
        console.error('❌ Error en Webhook de WhatsApp:', error.message);
    }
});

// ====================================================
// 3. SIMULADOR INTERNO (SOLO USUARIOS AUTENTICADOS)
// ====================================================
router.post('/simulate', requireAuth, resolveTenantScope, publicChatMinuteLimiter, async (req, res) => {
    try {
        const texto = String(req.body.text || '').trim();
        if (!texto) return res.status(400).json({ success: false, message: 'Escribe un mensaje.' });
        if (texto.length > MAX_CHAT_CHARS) {
            return res.status(400).json({ success: false, message: `Máximo ${MAX_CHAT_CHARS} caracteres por mensaje.` });
        }

        const tenant = await Tenant.findOne({ tenantId: req.tenantId });
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });

        const inicio = Date.now();
        const resultado = await procesarMensajeAgente({
            tenant,
            fromPhone: String(req.body.fromPhone || 'simulador-web').slice(0, 30),
            text: texto,
            esSimulador: true
        });

        res.status(200).json({
            success: true,
            latencyMs: `${Date.now() - inicio} ms`,
            tenantName: resultado.tenantName,
            reply: resultado.respuestaLimpia,
            leadCapturado: resultado.leadCapturado,
            quotaExhausted: resultado.quotaExhausted || false
        });
    } catch (error) {
        console.error('❌ Error en simulador:', error.message);
        res.status(500).json({ success: false, message: 'Error procesando el mensaje.' });
    }
});

// ====================================================
// 4. CHAT PÚBLICO DEL PORTAL DE TIENDA (/c/:slug) - BLINDADO ANTI-BOTS
// ====================================================
router.post('/public-chat/:slug', publicChatMinuteLimiter, publicChatDailyLimiter, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const texto = String(req.body.text || '').trim();
        const sessionId = String(req.body.sessionId || req.ip || 'web').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36);

        if (!texto) return res.status(400).json({ success: false, message: 'Escribe un mensaje.' });
        if (texto.length > MAX_CHAT_CHARS) {
            return res.status(400).json({ success: false, message: `Por favor envía mensajes más cortos (máx. ${MAX_CHAT_CHARS} caracteres).` });
        }

        // Validación anti-bots con Cloudflare Turnstile (si está configurado en .env)
        const humanoValido = await verifyTurnstileToken(req.body.turnstileToken, req.ip);
        if (!humanoValido) {
            return res.status(403).json({ success: false, message: 'Verificación anti-bot requerida. Recarga la página.' });
        }

        const tenant = await Tenant.findOne({ slug });
        if (!tenant) return res.status(404).json({ success: false, message: 'Tienda no encontrada.' });

        const resultado = await procesarMensajeAgente({
            tenant,
            fromPhone: `web_${sessionId}`,
            text: texto
        });

        res.status(200).json({
            success: true,
            reply: resultado.respuestaLimpia,
            quotaExhausted: resultado.quotaExhausted || false,
            whatsappPublico: tenant.telefonoWhatsAppPublico || ''
        });
    } catch (error) {
        console.error('❌ Error en chat público:', error.message);
        res.status(500).json({ success: false, message: 'Error temporal atendiendo tu consulta.' });
    }
});

// ====================================================
// 5. NÚCLEO COGNITIVO CON CONTROL DE CUPOS Y FUNCTION CALLING
// ====================================================
async function procesarMensajeAgente({ tenant, fromPhone, text, esSimulador = false }) {
    const waFallback = tenant.telefonoWhatsAppPublico
        ? ` Puedes escribirnos directo por WhatsApp al ${tenant.telefonoWhatsAppPublico}.`
        : '';

    if (tenant.activo === false) {
        return {
            tenantName: tenant.nombreNegocio,
            respuestaLimpia: `Nuestros canales automáticos están pausados temporalmente.${waFallback}`,
            leadCapturado: null
        };
    }

    // Kill Switch global de emergencia (protege tu factura de Google Cloud)
    if (process.env.AI_GLOBAL_ENABLED === 'false') {
        return {
            tenantName: tenant.nombreNegocio,
            respuestaLimpia: `Hola 👋 En este momento estamos atendiendo directamente en recepción (horario ${tenant.horario?.apertura ?? 9}:00 - ${tenant.horario?.cierre ?? 18}:00).${waFallback}`,
            leadCapturado: null,
            quotaExhausted: true
        };
    }

    // Reinicio mensual automático del contador de conversaciones
    const ahora = new Date();
    const ultimoReinicio = tenant.iaControl?.ultimoReinicio ? new Date(tenant.iaControl.ultimoReinicio) : ahora;
    if (ultimoReinicio.getMonth() !== ahora.getMonth() || ultimoReinicio.getFullYear() !== ahora.getFullYear()) {
        tenant.iaControl.conversacionesUsadas = 0;
        tenant.iaControl.recargasExtra = 0;
        tenant.iaControl.ultimoReinicio = ahora;
        await tenant.save();
    }

    let contacto = await Contact.findOne({ phoneNumber: fromPhone, tenantId: tenant.tenantId });
    const esNuevaVentana24h = !contacto || !contacto.lastInteraction || (Date.now() - new Date(contacto.lastInteraction).getTime() > 24 * 60 * 60 * 1000);

    const limiteTotal = (tenant.iaControl?.limiteMensual ?? 400) + (tenant.iaControl?.recargasExtra ?? 0);
    const usadas = tenant.iaControl?.conversacionesUsadas ?? 0;

    // Degradación elegante al alcanzar el cupo mensual (nunca pierde la venta)
    if (!esSimulador && esNuevaVentana24h && usadas >= limiteTotal) {
        return {
            tenantName: tenant.nombreNegocio,
            respuestaLimpia: `¡Hola! Gracias por escribir a ${tenant.nombreNegocio}. Nuestro horario es de ${tenant.horario?.apertura ?? 9}:00 a ${tenant.horario?.cierre ?? 18}:00.${waFallback}`,
            leadCapturado: null,
            quotaExhausted: true
        };
    }

    if (!contacto) {
        contacto = new Contact({ phoneNumber: fromPhone, tenantId: tenant.tenantId, history: [] });
    }

    // Incrementar +1 conversación solo cuando inicia una nueva ventana de 24h por cliente
    if (!esSimulador && esNuevaVentana24h) {
        await Tenant.updateOne(
            { _id: tenant._id },
            { $inc: { 'iaControl.conversacionesUsadas': 1 } }
        );
    }

    contacto.history.push({ role: 'user', content: text });
    if (contacto.history.length > 8) {
        contacto.history = contacto.history.slice(contacto.history.length - 8);
    }
    contacto.lastInteraction = ahora;

    const catalogo = await CatalogItem.find({ tenantId: tenant.tenantId, activo: true }).lean();
    const systemInstruction = PromptAssemblerService.buildSystemInstruction(tenant, catalogo);

    let respuestaIA = `¡Hola! Gracias por escribir a ${tenant.nombreNegocio}. En breve un asesor te atenderá.${waFallback}`;
    let exito = false;

    // Motor económico principal (Gemini 3.5 Flash-Lite) con respaldo en Gemini 3.8 Flash
    const modelosOrdenados = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

    const contentsForGemini = contacto.history.map(h => ({
        role: h.role === 'user' ? 'user' : 'model',
        parts: [{ text: h.content }]
    }));

    for (const nombreModelo of modelosOrdenados) {
        try {
            const model = genAI.getGenerativeModel({
                model: nombreModelo,
                systemInstruction,
                tools: [{ functionDeclarations: calendarToolsDefinition }],
                generationConfig: { maxOutputTokens: 350 }
            });

            const result = await model.generateContent({ contents: contentsForGemini });
            const response = await result.response;
            const calls = typeof response.functionCalls === 'function' ? response.functionCalls() : null;

            if (calls && calls.length > 0) {
                const call = calls[0];
                const toolResult = await ejecutarHerramientaCalendario(call.name, call.args, tenant.tenantId, fromPhone);

                contentsForGemini.push({
                    role: 'model',
                    parts: [{ functionCall: { name: call.name, args: call.args } }]
                });
                contentsForGemini.push({
                    role: 'function',
                    parts: [{ functionResponse: { name: call.name, response: toolResult } }]
                });

                const finalResult = await model.generateContent({ contents: contentsForGemini });
                const finalResponse = await finalResult.response;
                if (finalResponse && finalResponse.text()) {
                    respuestaIA = finalResponse.text();
                    exito = true;
                    break;
                }
            } else if (response && response.text()) {
                respuestaIA = response.text();
                exito = true;
                break;
            }
        } catch (geminiError) {
            console.warn(`⚠️ Intento fallido con ${nombreModelo}:`, geminiError.message);
        }
    }

    if (!exito) {
        console.error('❌ Todos los modelos Gemini fallaron para tenant:', tenant.tenantId);
    }

    let leadCapturado = null;
    if (respuestaIA.includes('[NUEVO_LEAD|')) {
        try {
            const partes = respuestaIA.match(/\[NUEVO_LEAD\|([^\|]+)\|([^\|]+)\|([^\]]+)\]/);
            if (partes) {
                leadCapturado = await Lead.create({
                    tenantId: tenant.tenantId,
                    phoneNumber: fromPhone,
                    name: partes[1].trim(),
                    businessType: partes[2].trim(),
                    summary: partes[3].trim(),
                    status: partes[2].toUpperCase().includes('URGENCIA') ? '🚨 URGENCIA' : 'Pendiente'
                });
            }
        } catch (e) {
            console.error('❌ Error guardando lead:', e.message);
        }
        respuestaIA = respuestaIA.replace(/\[NUEVO_LEAD\|[^\]]+\]/g, '').trim();
    }

    contacto.history.push({ role: 'model', content: respuestaIA });
    await contacto.save();

    return { tenantName: tenant.nombreNegocio, respuestaLimpia: respuestaIA, leadCapturado };
}

// ====================================================
// 6. ENVÍO HÍBRIDO POR API PROPIA DEL CLIENTE (TOKEN CIFRADO)
// ====================================================
async function enviarMensajeWhatsApp(tenant, phoneNumberId, to, text) {
    let token = '';
    if (tenant?.whatsappApi?.usaApiPropia && tenant.whatsappApi.tokenCifrado) {
        token = decryptText(tenant.whatsappApi.tokenCifrado);
    } else if (process.env.WHATSAPP_TOKEN) {
        token = process.env.WHATSAPP_TOKEN;
    }

    if (!token) return;

    try {
        await fetch(`https://graph.facebook.com/v25.0/${phoneNumberId}/messages`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                messaging_product: 'whatsapp',
                to,
                type: 'text',
                text: { body: text }
            })
        });
    } catch (e) {
        console.error('❌ Error enviando WhatsApp Cloud API:', e.message);
    }
}

module.exports = router;