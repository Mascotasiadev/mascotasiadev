const crypto = require('crypto');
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
const { registrarAuditoria } = require('../utils/audit');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const MAX_CHAT_CHARS = 400;
const MAX_TENANT_AI_PER_MIN = 25;
const MAX_SESSIONS_PER_IP_DAY = 2;
const MAX_WAPP_MSG_AGE_SEC = 180; // Ignora webhooks con >3 min de retraso

// ====================================================
// ESCUDOS EN MEMORIA ACOTADOS (CERO FUGA DE RAM)
// ====================================================
const processedWappIds = new Map();     // messageId -> timestamp
const wappSenderCounters = new Map();   // phone -> { minStart, minCount, dayKey, dayCount }
const ipDailySessions = new Map();      // `${dayKey}:${ipHash}` -> Set(sessionIds)
const tenantBurstMap = new Map();       // tenantId -> { minStart, count }

let globalCircuitState = {
    dayKey: '',
    calls: 0,
    alerted: false
};

function fechaLocalHoy() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
}

function hashIp(ip = '') {
    const salt = process.env.JWT_SECRET || 'local_salt';
    return crypto.createHash('sha256').update(`${ip}:${salt}`).digest('hex').slice(0, 12);
}

function limpiarMapaSiExcede(map, maxEntries = 4000) {
    if (map.size > maxEntries) {
        map.clear();
    }
}

function registrarYVerificarCircuitoGlobal() {
    const hoy = fechaLocalHoy();
    const tope = parseInt(process.env.AI_MAX_DAILY_GLOBAL_CALLS || '1500', 10);

    if (globalCircuitState.dayKey !== hoy) {
        globalCircuitState = { dayKey: hoy, calls: 0, alerted: false };
    }
    if (globalCircuitState.calls >= tope) {
        return { permitido: false, primeraVez: !globalCircuitState.alerted };
    }
    globalCircuitState.calls++;
    return { permitido: true, primeraVez: false };
}

function verificarRafagaPorTienda(tenantId) {
    limpiarMapaSiExcede(tenantBurstMap, 2000);
    const ahora = Date.now();
    const registro = tenantBurstMap.get(tenantId);
    if (!registro || ahora - registro.minStart > 60000) {
        tenantBurstMap.set(tenantId, { minStart: ahora, count: 1 });
        return true;
    }
    if (registro.count >= MAX_TENANT_AI_PER_MIN) return false;
    registro.count++;
    return true;
}

function verificarLimiteRemitenteWhatsApp(fromPhone) {
    limpiarMapaSiExcede(wappSenderCounters, 5000);
    const ahora = Date.now();
    const hoy = fechaLocalHoy();
    let rec = wappSenderCounters.get(fromPhone);

    if (!rec) {
        rec = { minStart: ahora, minCount: 0, dayKey: hoy, dayCount: 0 };
        wappSenderCounters.set(fromPhone, rec);
    }
    if (ahora - rec.minStart > 60000) {
        rec.minStart = ahora;
        rec.minCount = 0;
    }
    if (rec.dayKey !== hoy) {
        rec.dayKey = hoy;
        rec.dayCount = 0;
    }
    if (rec.minCount >= 8 || rec.dayCount >= 30) {
        return false;
    }
    rec.minCount++;
    rec.dayCount++;
    return true;
}

function esMensajeMetaDuplicado(messageId) {
    if (!messageId) return false;
    limpiarMapaSiExcede(processedWappIds, 5000);
    const ahora = Date.now();
    const visto = processedWappIds.get(messageId);
    if (visto && ahora - visto < 10 * 60 * 1000) {
        return true;
    }
    processedWappIds.set(messageId, ahora);
    return false;
}

function resolverIdentidadWebSegura(req, rawSessionId) {
    limpiarMapaSiExcede(ipDailySessions, 5000);
    const hoy = fechaLocalHoy();
    const ipHash = hashIp(req.ip || '');
    const key = `${hoy}:${ipHash}`;
    const cleanSid = String(rawSessionId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'anon';

    let set = ipDailySessions.get(key);
    if (!set) {
        set = new Set();
        ipDailySessions.set(key, set);
    }

    // Si un bot intenta rotar sessionId para quemar los 400 chats, lo amarramos al primero de su IP
    if (!set.has(cleanSid)) {
        if (set.size >= MAX_SESSIONS_PER_IP_DAY) {
            const firstSid = set.values().next().value;
            return `web_${ipHash}_${firstSid}`;
        }
        set.add(cleanSid);
    }
    return `web_${ipHash}_${cleanSid}`;
}

function sanitizarMensajeEntrada(raw = '') {
    return String(raw)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim()
        .slice(0, MAX_CHAT_CHARS);
}

// ====================================================
// 1. VERIFICACIÓN DEL WEBHOOK DE META
// ====================================================
router.get('/webhook', (req, res) => {
    const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN;
    if (!VERIFY_TOKEN) return res.sendStatus(403);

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
// 2. RECEPCIÓN DE MENSAJES DESDE META (FIRMADA + ANTI-FLOOD + DEDUP)
// ====================================================
router.post('/webhook', verifyMetaSignature, async (req, res) => {
    try {
        const body = req.body;
        if (body.object !== 'whatsapp_business_account') {
            return res.sendStatus(404);
        }

        res.sendStatus(200);

        for (const entry of body.entry || []) {
            for (const change of entry.changes || []) {
                const value = change.value;
                if (!value?.messages?.length) continue;

                const message = value.messages[0];
                const messageId = message.id;
                const from = String(message.from || '').replace(/[^\d]/g, '');
                const msgBody = sanitizarMensajeEntrada(message.text?.body || '');
                const phoneNumberId = value.metadata?.phone_number_id;
                const msgTs = parseInt(message.timestamp || '0', 10);

                // Filtro 1: Deduplicación de reintentos de Meta
                if (esMensajeMetaDuplicado(messageId)) continue;

                // Filtro 2: Ignorar mensajes viejos (>3 min) tras caídas de red
                if (msgTs > 0 && Math.abs(Math.floor(Date.now() / 1000) - msgTs) > MAX_WAPP_MSG_AGE_SEC) {
                    continue;
                }

                // Filtro 3: Rate limit por remitente (anti-flood WhatsApp API)
                if (!from || !msgBody || !phoneNumberId || !verificarLimiteRemitenteWhatsApp(from)) {
                    continue;
                }

                const tenant = await Tenant.findOne({
                    $or: [
                        { 'whatsappApi.phoneNumberId': phoneNumberId },
                        { tenantId: phoneNumberId }
                    ]
                }).select('+whatsappApi.tokenCifrado');

                if (!tenant) continue;

                const resultado = await procesarMensajeAgente({
                    req,
                    tenant,
                    fromPhone: from,
                    text: msgBody
                });

                await enviarMensajeWhatsApp(tenant, phoneNumberId, from, resultado.respuestaLimpia);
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
        const texto = sanitizarMensajeEntrada(req.body.text || '');
        if (!texto) return res.status(400).json({ success: false, message: 'Escribe un mensaje.' });

        const tenant = await Tenant.findOne({ tenantId: req.tenantId });
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });

        const inicio = Date.now();
        const resultado = await procesarMensajeAgente({
            req,
            tenant,
            fromPhone: `sim_${req.user._id.toString().slice(-8)}`,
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
// 4. CHAT PÚBLICO DEL PORTAL (/c/:slug) - BLINDADO ANTI-BOTS
// ====================================================
router.post('/public-chat/:slug', publicChatMinuteLimiter, publicChatDailyLimiter, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const texto = sanitizarMensajeEntrada(req.body.text || '');

        if (!texto) return res.status(400).json({ success: false, message: 'Escribe un mensaje.' });

        const humanoValido = await verifyTurnstileToken(req.body.turnstileToken, req.ip);
        if (!humanoValido) {
            return res.status(403).json({ success: false, message: 'Verificación anti-bot requerida. Recarga la página.' });
        }

        const tenant = await Tenant.findOne({ slug });
        if (!tenant) return res.status(404).json({ success: false, message: 'Tienda no encontrada.' });

        const webIdentity = resolverIdentidadWebSegura(req, req.body.sessionId);

        const resultado = await procesarMensajeAgente({
            req,
            tenant,
            fromPhone: webIdentity,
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
// 5. NÚCLEO COGNITIVO CON CIRCUITO GLOBAL + CUPO + FUNCTION CALLING
// ====================================================
async function procesarMensajeAgente({ req, tenant, fromPhone, text, esSimulador = false }) {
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

    // Freno 1: Kill Switch manual en Render
    if (process.env.AI_GLOBAL_ENABLED === 'false') {
        return {
            tenantName: tenant.nombreNegocio,
            respuestaLimpia: `Hola 👋 En este momento atendemos directamente en recepción (${tenant.horario?.apertura ?? 9}:00 - ${tenant.horario?.cierre ?? 18}:00).${waFallback}`,
            leadCapturado: null,
            quotaExhausted: true
        };
    }

    // Freno 2: Ráfaga por tienda (evita ataques distribuidos desde muchas IPs)
    if (!esSimulador && !verificarRafagaPorTienda(tenant.tenantId)) {
        return {
            tenantName: tenant.nombreNegocio,
            respuestaLimpia: `Estamos recibiendo muchas consultas en este minuto.${waFallback}`,
            leadCapturado: null,
            quotaExhausted: true
        };
    }

    // Freno 3: Circuito global diario (protege tu tarjeta en Google Cloud)
    const circuito = registrarYVerificarCircuitoGlobal();
    if (!circuito.permitido) {
        if (circuito.primeraVez) {
            globalCircuitState.alerted = true;
            await registrarAuditoria(req, { tenantId: tenant.tenantId, accion: 'AI_CIRCUIT_BREAKER_TRIPPED', detalles: { dia: globalCircuitState.dayKey } });
        }
        return {
            tenantName: tenant.nombreNegocio,
            respuestaLimpia: `Hola 👋 Nuestro asistente automático está en pausa preventiva por hoy.${waFallback}`,
            leadCapturado: null,
            quotaExhausted: true
        };
    }

    // Reinicio mensual automático del contador por tienda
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

    if (!esSimulador && esNuevaVentana24h && usadas >= limiteTotal) {
        return {
            tenantName: tenant.nombreNegocio,
            respuestaLimpia: `¡Hola! Gracias por escribir a ${tenant.nombreNegocio}. Horario: ${tenant.horario?.apertura ?? 9}:00 a ${tenant.horario?.cierre ?? 18}:00.${waFallback}`,
            leadCapturado: null,
            quotaExhausted: true
        };
    }

    if (!contacto) {
        contacto = new Contact({ phoneNumber: fromPhone, tenantId: tenant.tenantId, history: [] });
    }

    if (!esSimulador && esNuevaVentana24h) {
        await Tenant.updateOne({ _id: tenant._id }, { $inc: { 'iaControl.conversacionesUsadas': 1 } });
    }

    contacto.history.push({ role: 'user', content: text });
    if (contacto.history.length > 8) {
        contacto.history = contacto.history.slice(contacto.history.length - 8);
    }
    contacto.lastInteraction = ahora;

    const catalogo = await CatalogItem.find({ tenantId: tenant.tenantId, activo: true }).lean();
    const systemInstruction = PromptAssemblerService.buildSystemInstruction(tenant, catalogo);

    let respuestaIA = `¡Hola! Gracias por escribir a ${tenant.nombreNegocio}. En breve te atendemos.${waFallback}`;
    let exito = false;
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

                contentsForGemini.push({ role: 'model', parts: [{ functionCall: { name: call.name, args: call.args } }] });
                contentsForGemini.push({ role: 'function', parts: [{ functionResponse: { name: call.name, response: toolResult } }] });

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

    if (!exito) console.error('❌ Todos los modelos Gemini fallaron para tenant:', tenant.tenantId);

    let leadCapturado = null;
    if (respuestaIA.includes('[NUEVO_LEAD|')) {
        try {
            const partes = respuestaIA.match(/\[NUEVO_LEAD\|([^\|]+)\|([^\|]+)\|([^\]]+)\]/);
            if (partes) {
                leadCapturado = await Lead.create({
                    tenantId: tenant.tenantId,
                    phoneNumber: fromPhone,
                    name: partes[1].trim().slice(0, 80),
                    businessType: partes[2].trim().slice(0, 40),
                    summary: partes[3].trim().slice(0, 240),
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