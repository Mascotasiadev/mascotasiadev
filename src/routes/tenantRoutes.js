const express = require('express');
const router = express.Router();
const Tenant = require('../models/Tenant');
const User = require('../models/User');
const CatalogItem = require('../models/CatalogItem');
const AuditLog = require('../models/AuditLog');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');
const { encryptText, slugify } = require('../utils/crypto');
const { registrarAuditoria } = require('../utils/audit');

async function generarSlugUnico(nombreBase) {
    const base = slugify(nombreBase);
    let candidato = base;
    let contador = 2;
    while (await Tenant.exists({ slug: candidato })) {
        candidato = `${base}-${contador}`;
        contador++;
    }
    return candidato;
}

// 1. PORTAL PÚBLICO SEGURO (/c/:slug)
router.get('/public/:slug', async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const tenant = await Tenant.findOne({ slug })
            .select('tenantId slug nombreNegocio pais ciudad direccion telefonoWhatsAppPublico bancos horario modulos branding iaControl activo')
            .lean();

        if (!tenant) {
            return res.status(404).json({ success: false, message: 'Tienda no encontrada.' });
        }

        const catalogo = await CatalogItem.find({ tenantId: tenant.tenantId, activo: true })
            .select('tipo modulo nombre descripcionCorta requisitosPrevios precio impuestoAplicable requiereCita duracionMinutos')
            .sort({ modulo: 1, nombre: 1 })
            .lean();

        const limiteTotal = (tenant.iaControl?.limiteMensual || 400) + (tenant.iaControl?.recargasExtra || 0);
        const usadas = tenant.iaControl?.conversacionesUsadas || 0;
        const iaDisponible = tenant.activo && (process.env.AI_GLOBAL_ENABLED !== 'false') && (usadas < limiteTotal);

        res.status(200).json({
            success: true,
            data: {
                slug: tenant.slug,
                nombreNegocio: tenant.nombreNegocio,
                pais: tenant.pais,
                ciudad: tenant.ciudad,
                direccion: tenant.direccion,
                telefonoWhatsAppPublico: tenant.telefonoWhatsAppPublico,
                bancos: tenant.bancos,
                horario: tenant.horario,
                modulos: tenant.modulos,
                branding: tenant.branding,
                activo: tenant.activo,
                iaDisponible,
                turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
                catalogo
            }
        });
    } catch (error) {
        console.error('❌ Error obteniendo portal público:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando tienda.' });
    }
});

// 2. CONFIGURACIÓN PROPIA DE LA TIENDA
router.get('/me/config', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Indica el tenantId.' });
        const tenant = await Tenant.findOne({ tenantId: req.tenantId }).lean();
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });
        res.status(200).json({ success: true, data: tenant });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error consultando configuración.' });
    }
});

// 3. BITÁCORA ANTI-FRAUDE DE LA TIENDA (Solo Admin de Tienda o SuperAdmin)
router.get('/me/audit', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });
        const logs = await AuditLog.find({ tenantId: req.tenantId })
            .sort({ createdAt: -1 })
            .limit(60)
            .lean();
        res.status(200).json({ success: true, data: logs });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error consultando bitácora.' });
    }
});

// 4. GUARDAR MARCA BLANCA Y CONFIGURACIÓN (CON RE-AUTENTICACIÓN PARA BANCOS / API)
router.put('/me/config', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        const tenant = await Tenant.findOne({ tenantId: req.tenantId });
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });

        const {
            nombreNegocio,
            ciudad,
            direccion,
            telefonoWhatsAppPublico,
            emailContacto,
            bancos,
            horario,
            branding,
            whatsappApi,
            confirmPassword
        } = req.body;

        // Detectar cambios críticos anti-fraude (cuentas bancarias o credenciales API Meta)
        const cambiaBancos = bancos !== undefined && String(bancos).trim() !== String(tenant.bancos || '').trim();
        const cambiaWappApi = Boolean(whatsappApi && (
            (whatsappApi.usaApiPropia !== undefined && Boolean(whatsappApi.usaApiPropia) !== Boolean(tenant.whatsappApi?.usaApiPropia)) ||
            (whatsappApi.phoneNumberId !== undefined && String(whatsappApi.phoneNumberId).trim() !== String(tenant.whatsappApi?.phoneNumberId || '').trim()) ||
            (whatsappApi.tokenPlano && String(whatsappApi.tokenPlano).trim().length > 0)
        ));

        if ((cambiaBancos || cambiaWappApi) && req.user.rol !== 'superadmin') {
            if (!confirmPassword) {
                return res.status(403).json({
                    success: false,
                    requirePasswordConfirm: true,
                    message: 'Por seguridad, confirma tu contraseña actual para modificar cuentas bancarias o la API de WhatsApp.'
                });
            }
            const actor = await User.findById(req.user._id).select('+passwordHash');
            if (!actor || !(await actor.compararPassword(confirmPassword))) {
                await registrarAuditoria(req, { accion: 'SENSITIVE_CHANGE_DENIED', detalles: { cambiaBancos, cambiaWappApi } });
                return res.status(401).json({ success: false, message: 'Contraseña de confirmación incorrecta.' });
            }
        }

        if (nombreNegocio) tenant.nombreNegocio = String(nombreNegocio).trim();
        if (ciudad !== undefined) tenant.ciudad = String(ciudad).trim();
        if (direccion !== undefined) tenant.direccion = String(direccion).trim();
        if (telefonoWhatsAppPublico !== undefined) tenant.telefonoWhatsAppPublico = String(telefonoWhatsAppPublico).replace(/[^\d+]/g, '');
        if (emailContacto !== undefined) tenant.emailContacto = String(emailContacto).trim();
        if (bancos !== undefined) tenant.bancos = String(bancos).trim();

        if (horario && typeof horario === 'object') {
            if (horario.apertura !== undefined) tenant.horario.apertura = Math.max(0, Math.min(23, parseInt(horario.apertura, 10)));
            if (horario.cierre !== undefined) tenant.horario.cierre = Math.max(1, Math.min(24, parseInt(horario.cierre, 10)));
            if (Array.isArray(horario.diasLaborales)) tenant.horario.diasLaborales = horario.diasLaborales;
        }

        if (branding && typeof branding === 'object') {
            const temasValidos = ['claro', 'calido', 'oscuro'];
            const fuentesValidas = ['moderna', 'amigable', 'clasica'];
            const distribucionesValidas = ['chat_directo', 'boutique_tarjetas', 'tienda_hibrida'];
            const hexRegex = /^#[0-9A-Fa-f]{6}$/;

            if (branding.logoUrl !== undefined) {
                const url = String(branding.logoUrl).trim();
                const esSeguro = !url
                    || (url.startsWith('https://') && !url.toLowerCase().includes('.svg'))
                    || url.startsWith('data:image/webp;base64,')
                    || url.startsWith('data:image/png;base64,')
                    || url.startsWith('data:image/jpeg;base64,');
                if (esSeguro && url.length <= 70000) {
                    tenant.branding.logoUrl = url;
                }
            }
            if (branding.colorPrimario && hexRegex.test(branding.colorPrimario)) tenant.branding.colorPrimario = branding.colorPrimario;
            if (branding.colorSecundario && hexRegex.test(branding.colorSecundario)) tenant.branding.colorSecundario = branding.colorSecundario;
            if (temasValidos.includes(branding.temaFondo)) tenant.branding.temaFondo = branding.temaFondo;
            if (fuentesValidas.includes(branding.fuente)) tenant.branding.fuente = branding.fuente;
            if (distribucionesValidas.includes(branding.distribucion)) tenant.branding.distribucion = branding.distribucion;
            if (branding.eslogan !== undefined) tenant.branding.eslogan = String(branding.eslogan).trim().slice(0, 140);
            if (branding.mensajeBienvenida !== undefined) tenant.branding.mensajeBienvenida = String(branding.mensajeBienvenida).trim().slice(0, 220);
        }

        if (whatsappApi && typeof whatsappApi === 'object') {
            if (whatsappApi.usaApiPropia !== undefined) tenant.whatsappApi.usaApiPropia = Boolean(whatsappApi.usaApiPropia);
            if (whatsappApi.phoneNumberId !== undefined) tenant.whatsappApi.phoneNumberId = String(whatsappApi.phoneNumberId).trim();
            if (whatsappApi.tokenPlano && String(whatsappApi.tokenPlano).trim().length > 10) {
                tenant.whatsappApi.tokenCifrado = encryptText(String(whatsappApi.tokenPlano).trim());
            }
        }

        await tenant.save();

        if (cambiaBancos) {
            await registrarAuditoria(req, { accion: 'BANCOS_UPDATED', detalles: { longitud: tenant.bancos.length } });
        }
        if (cambiaWappApi) {
            await registrarAuditoria(req, {
                accion: 'WHATSAPP_API_UPDATED',
                detalles: { usaApiPropia: tenant.whatsappApi.usaApiPropia, phoneNumberId: tenant.whatsappApi.phoneNumberId }
            });
        }

        res.status(200).json({ success: true, message: 'Personalización y configuración guardadas.', data: tenant });
    } catch (error) {
        console.error('❌ Error guardando configuración:', error.message);
        res.status(500).json({ success: false, message: 'Error guardando cambios.' });
    }
});

// 5. RUTAS EXCLUSIVAS DE SUPERADMIN HQ
router.get('/', requireAuth, requireRole('superadmin'), async (req, res) => {
    try {
        const tenants = await Tenant.find().sort({ fechaCreacion: -1 }).lean();
        res.status(200).json({
            success: true,
            aiGlobalEnabled: process.env.AI_GLOBAL_ENABLED !== 'false',
            data: tenants
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error interno del servidor' });
    }
});

router.post('/create', requireAuth, requireRole('superadmin'), async (req, res) => {
    try {
        const {
            tenantId, nombreNegocio, pais, ciudad, telefonoWhatsAppPublico,
            modulos, erp, adminNombre, adminEmail, adminPassword
        } = req.body;

        if (!nombreNegocio || !tenantId) {
            return res.status(400).json({ success: false, message: 'Falta nombre del negocio o Tenant ID.' });
        }
        if (await Tenant.findOne({ tenantId: String(tenantId).trim() })) {
            return res.status(400).json({ success: false, message: 'Este Tenant ID ya está registrado.' });
        }

        const esCO = pais === 'CO';
        const slug = await generarSlugUnico(nombreNegocio);

        const nuevoTenant = await Tenant.create({
            tenantId: String(tenantId).trim(),
            slug,
            nombreNegocio: String(nombreNegocio).trim(),
            pais: esCO ? 'CO' : 'EC',
            ciudad: String(ciudad || (esCO ? 'Bogotá, Colombia' : 'Quito, Ecuador')).trim(),
            telefonoWhatsAppPublico: String(telefonoWhatsAppPublico || '').replace(/[^\d+]/g, ''),
            modulos: {
                vet: Boolean(modulos?.vet),
                spa: Boolean(modulos?.spa),
                shop: Boolean(modulos?.shop),
                guarderia: Boolean(modulos?.guarderia),
                domicilios: Boolean(modulos?.domicilios)
            },
            plan: {
                tipo: 'emprendedor',
                precioMensual: esCO ? 39900 : 11.99,
                moneda: esCO ? 'COP' : 'USD'
            },
            erp: erp || 'Excel / CSV Manual',
            activo: true
        });

        let usuarioCreado = null;
        if (adminEmail && adminPassword && String(adminPassword).length >= 8) {
            const emailLimpio = String(adminEmail).trim().toLowerCase();
            if (!(await User.findOne({ email: emailLimpio }))) {
                const passwordHash = await User.hashPassword(adminPassword);
                usuarioCreado = await User.create({
                    tenantId: nuevoTenant.tenantId,
                    nombre: String(adminNombre || `Admin ${nombreNegocio}`).trim(),
                    email: emailLimpio,
                    passwordHash,
                    rol: 'admin_tienda',
                    activo: true
                });
            }
        }

        await registrarAuditoria(req, { tenantId: nuevoTenant.tenantId, accion: 'TENANT_CREATED', detalles: { slug, pais: nuevoTenant.pais } });

        res.status(201).json({
            success: true,
            message: 'Negocio creado con éxito en MongoDB.',
            data: nuevoTenant,
            adminCreado: usuarioCreado ? usuarioCreado.email : null
        });
    } catch (error) {
        console.error('❌ Error al crear tenant:', error.message);
        res.status(500).json({ success: false, message: 'Error al registrar el negocio' });
    }
});

router.put('/update/:tenantId', requireAuth, requireRole('superadmin'), async (req, res) => {
    try {
        const { modulos, activo, erp, pais, recargaChats, reiniciarContadorIA } = req.body;
        const tenant = await Tenant.findOne({ tenantId: req.params.tenantId });
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado' });

        if (modulos) tenant.modulos = { ...tenant.modulos.toObject(), ...modulos };
        if (activo !== undefined) tenant.activo = Boolean(activo);
        if (erp) tenant.erp = erp;
        if (pais && ['EC', 'CO'].includes(pais)) {
            tenant.pais = pais;
            tenant.plan.moneda = pais === 'CO' ? 'COP' : 'USD';
            tenant.plan.precioMensual = pais === 'CO' ? 39900 : 11.99;
        }
        if (recargaChats && Number(recargaChats) > 0) {
            tenant.iaControl.recargasExtra = (tenant.iaControl.recargasExtra || 0) + parseInt(recargaChats, 10);
        }
        if (reiniciarContadorIA === true) {
            tenant.iaControl.conversacionesUsadas = 0;
            tenant.iaControl.ultimoReinicio = new Date();
        }

        await tenant.save();
        await registrarAuditoria(req, { tenantId: tenant.tenantId, accion: 'TENANT_UPDATED_BY_HQ', detalles: { activo: tenant.activo, recargaChats: recargaChats || 0 } });

        res.status(200).json({ success: true, message: 'Actualizado correctamente', data: tenant });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error al actualizar' });
    }
});

router.get('/:tenantId', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        const tenant = await Tenant.findOne({ tenantId: req.tenantId }).lean();
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });
        res.status(200).json({ success: true, data: tenant });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error interno del servidor' });
    }
});

module.exports = router;