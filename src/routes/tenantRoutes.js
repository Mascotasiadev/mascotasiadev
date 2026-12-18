const express = require('express');
const router = express.Router();
const Tenant = require('../models/Tenant');
const User = require('../models/User');
const CatalogItem = require('../models/CatalogItem');
const AuditLog = require('../models/AuditLog');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');
const { encryptText, slugify } = require('../utils/crypto');
const { registrarAuditoria } = require('../utils/audit');
const { estaResendConfigurado, enviarCredencialesTemporales } = require('../utils/mailer');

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

function construirBaseUrl(req) {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${protocol}://${host}`;
}

function obtenerModulosCatalogoActivos(modulos = {}) {
    const activos = [];
    if (modulos.vet) activos.push('veterinaria');
    if (modulos.spa) activos.push('spa');
    if (modulos.shop) activos.push('shop');
    if (modulos.guarderia) activos.push('guarderia');
    if (modulos.domicilios) activos.push('domicilios');
    return activos;
}

// 1. PORTAL PÚBLICO SEGURO (/c/:slug) — SOLO ÍTEMS DE MÓDULOS ACTIVOS
router.get('/public/:slug', async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const tenant = await Tenant.findOne({ slug })
            .select('tenantId slug nombreNegocio pais ciudad direccion telefonoWhatsAppPublico bancos horario modulos branding fiscal iaControl activo')
            .lean();

        if (!tenant) {
            return res.status(404).json({ success: false, message: 'Tienda no encontrada.' });
        }

        const modulosPermitidos = obtenerModulosCatalogoActivos(tenant.modulos || {});
        const filtroCatalogo = { tenantId: tenant.tenantId, activo: true };
        if (modulosPermitidos.length > 0) {
            filtroCatalogo.modulo = { $in: modulosPermitidos };
        }

        const catalogo = await CatalogItem.find(filtroCatalogo)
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
                fiscal: tenant.fiscal || { responsableIva: true },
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

// 2. CONFIGURACIÓN PROPIA DE LA TIENDA (Incluye estado seguro de token Meta y URL Webhook)
router.get('/me/config', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Indica el tenantId.' });
        const tenant = await Tenant.findOne({ tenantId: req.tenantId })
            .select('+whatsappApi.tokenCifrado')
            .lean();
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });

        const hasMetaToken = Boolean(tenant.whatsappApi?.tokenCifrado && tenant.whatsappApi.tokenCifrado.length > 10);
        if (tenant.whatsappApi) {
            delete tenant.whatsappApi.tokenCifrado;
            tenant.whatsappApi.hasToken = hasMetaToken;
        }
        tenant.webhookUrl = `${construirBaseUrl(req)}/api/whatsapp/webhook`;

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

// 4. GUARDAR MARCA BLANCA, MÓDULOS Y CONFIGURACIÓN (CON RE-AUTENTICACIÓN PARA BANCOS / API)
router.put('/me/config', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        const tenant = await Tenant.findOne({ tenantId: req.tenantId }).select('+whatsappApi.tokenCifrado');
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
            fiscal,
            modulos,
            mensajeria,
            whatsappApi,
            confirmPassword
        } = req.body;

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

        // Autogestión segura de módulos (nunca permite apagar todos a la vez)
        let modulosCambiaron = false;
        if (modulos && typeof modulos === 'object') {
            const clavesMod = ['vet', 'spa', 'shop', 'guarderia', 'domicilios'];
            const nuevoEstado = { ...(tenant.modulos?.toObject ? tenant.modulos.toObject() : tenant.modulos || {}) };
            for (const k of clavesMod) {
                if (modulos[k] !== undefined) {
                    const val = Boolean(modulos[k]);
                    if (Boolean(nuevoEstado[k]) !== val) modulosCambiaron = true;
                    nuevoEstado[k] = val;
                }
            }
            const totalActivos = clavesMod.filter(k => Boolean(nuevoEstado[k])).length;
            if (totalActivos < 1) {
                return res.status(400).json({
                    success: false,
                    message: 'Debes mantener al menos 1 línea de negocio activa (Veterinaria, Spa, Pet Shop, Hotel o Ruta).'
                });
            }
            tenant.modulos = nuevoEstado;
        }

        if (nombreNegocio) tenant.nombreNegocio = String(nombreNegocio).trim();
        if (ciudad !== undefined) tenant.ciudad = String(ciudad).trim();
        if (direccion !== undefined) tenant.direccion = String(direccion).trim();
        if (telefonoWhatsAppPublico !== undefined) tenant.telefonoWhatsAppPublico = String(telefonoWhatsAppPublico).replace(/[^\d+]/g, '');
        if (emailContacto !== undefined) tenant.emailContacto = String(emailContacto).trim();
        if (bancos !== undefined) tenant.bancos = String(bancos).trim();

        if (fiscal && typeof fiscal === 'object' && fiscal.responsableIva !== undefined) {
            tenant.fiscal = tenant.fiscal || {};
            tenant.fiscal.responsableIva = Boolean(fiscal.responsableIva);
        }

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

        if (mensajeria && typeof mensajeria === 'object') {
            tenant.mensajeria = tenant.mensajeria || {};
            if (['express', 'cloud_api'].includes(mensajeria.modo)) {
                tenant.mensajeria.modo = mensajeria.modo;
            }
            if (mensajeria.plantillas && typeof mensajeria.plantillas === 'object') {
                const claves = ['bienvenida_carnet', 'recordatorio_cita', 'recordatorio_vacuna', 'spa_listo', 'cliente_inactivo', 'promocion'];
                tenant.mensajeria.plantillas = tenant.mensajeria.plantillas || {};
                for (const k of claves) {
                    if (mensajeria.plantillas[k] !== undefined) {
                        tenant.mensajeria.plantillas[k] = String(mensajeria.plantillas[k]).trim().slice(0, 400);
                    }
                }
            }
        }

        if (whatsappApi && typeof whatsappApi === 'object') {
            if (whatsappApi.usaApiPropia !== undefined) {
                tenant.whatsappApi.usaApiPropia = Boolean(whatsappApi.usaApiPropia);
                tenant.mensajeria = tenant.mensajeria || {};
                tenant.mensajeria.modo = tenant.whatsappApi.usaApiPropia ? 'cloud_api' : 'express';
            }
            if (whatsappApi.phoneNumberId !== undefined) tenant.whatsappApi.phoneNumberId = String(whatsappApi.phoneNumberId).trim();
            if (whatsappApi.tokenPlano && String(whatsappApi.tokenPlano).trim().length > 10) {
                tenant.whatsappApi.tokenCifrado = encryptText(String(whatsappApi.tokenPlano).trim());
            }
        }

        await tenant.save();

        if (modulosCambiaron) {
            await registrarAuditoria(req, { accion: 'MODULES_UPDATED', detalles: tenant.modulos });
        }
        if (cambiaBancos) {
            await registrarAuditoria(req, { accion: 'BANCOS_UPDATED', detalles: { longitud: tenant.bancos.length } });
        }
        if (cambiaWappApi) {
            await registrarAuditoria(req, {
                accion: 'WHATSAPP_API_UPDATED',
                detalles: { usaApiPropia: tenant.whatsappApi.usaApiPropia, phoneNumberId: tenant.whatsappApi.phoneNumberId }
            });
        }

        const safeTenant = tenant.toObject();
        const hasMetaToken = Boolean(safeTenant.whatsappApi?.tokenCifrado && safeTenant.whatsappApi.tokenCifrado.length > 10);
        if (safeTenant.whatsappApi) {
            delete safeTenant.whatsappApi.tokenCifrado;
            safeTenant.whatsappApi.hasToken = hasMetaToken;
        }
        safeTenant.webhookUrl = `${construirBaseUrl(req)}/api/whatsapp/webhook`;

        res.status(200).json({ success: true, message: 'Configuración guardada correctamente.', data: safeTenant });
    } catch (error) {
        console.error('❌ Error guardando configuración:', error.message);
        res.status(500).json({ success: false, message: 'Error guardando cambios.' });
    }
});

// 5. RUTAS EXCLUSIVAS DE SUPERADMIN HQ
router.get('/', requireAuth, requireRole('superadmin'), async (req, res) => {
    try {
        const [tenants, admins] = await Promise.all([
            Tenant.find().sort({ fechaCreacion: -1 }).lean(),
            User.find({ rol: 'admin_tienda' })
                .select('_id tenantId nombre email mustChangePassword ultimoAcceso activo')
                .lean()
        ]);

        const mapAdmins = new Map();
        for (const u of admins) {
            if (u.tenantId && !mapAdmins.has(u.tenantId)) {
                mapAdmins.set(u.tenantId, u);
            }
        }

        const data = tenants.map(t => ({
            ...t,
            adminUser: mapAdmins.get(t.tenantId) || null
        }));

        res.status(200).json({
            success: true,
            aiGlobalEnabled: process.env.AI_GLOBAL_ENABLED !== 'false',
            resendConfigured: estaResendConfigurado(),
            data
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error interno del servidor' });
    }
});

router.post('/create', requireAuth, requireRole('superadmin'), async (req, res) => {
    try {
        const {
            tenantId, nombreNegocio, pais, ciudad, telefonoWhatsAppPublico,
            responsableIva, modulos, erp, adminNombre, adminEmail, adminPassword
        } = req.body;

        if (!nombreNegocio || !tenantId) {
            return res.status(400).json({ success: false, message: 'Falta nombre del negocio o Tenant ID.' });
        }

        const tidLimpio = String(tenantId).trim();
        if (await Tenant.findOne({ tenantId: tidLimpio })) {
            return res.status(400).json({ success: false, message: 'Este Tenant ID ya está registrado.' });
        }

        const emailLimpio = adminEmail ? String(adminEmail).trim().toLowerCase() : '';
        if (emailLimpio && (await User.findOne({ email: emailLimpio }))) {
            return res.status(400).json({ success: false, message: 'Ya existe un usuario registrado con ese correo electrónico.' });
        }

        const esCO = pais === 'CO';
        const slug = await generarSlugUnico(nombreNegocio);
        const telLimpio = String(telefonoWhatsAppPublico || '').replace(/[^\d+]/g, '');

        const nuevoTenant = await Tenant.create({
            tenantId: tidLimpio,
            slug,
            nombreNegocio: String(nombreNegocio).trim(),
            pais: esCO ? 'CO' : 'EC',
            ciudad: String(ciudad || (esCO ? 'Bogotá, Colombia' : 'Quito, Ecuador')).trim(),
            telefonoWhatsAppPublico: telLimpio,
            emailContacto: emailLimpio,
            fiscal: {
                responsableIva: responsableIva !== undefined ? Boolean(responsableIva) : true
            },
            modulos: {
                vet: Boolean(modulos?.vet),
                spa: Boolean(modulos?.spa),
                shop: Boolean(modulos?.shop),
                guarderia: Boolean(modulos?.guarderia),
                domicilios: Boolean(modulos?.domicilios)
            },
            mensajeria: { modo: 'express' },
            plan: {
                tipo: 'emprendedor',
                precioMensual: esCO ? 39900 : 11.99,
                moneda: esCO ? 'COP' : 'USD'
            },
            erp: erp || 'Excel / CSV Manual',
            activo: true
        });

        const baseUrl = construirBaseUrl(req);
        const loginUrl = `${baseUrl}/login`;
        const portalUrl = `${baseUrl}/c/${nuevoTenant.slug}`;

        let credencialesIniciales = null;
        if (emailLimpio) {
            const usarTemporal = !adminPassword || String(adminPassword).trim().length === 0;
            const clavePlano = usarTemporal ? User.generarClaveTemporal() : String(adminPassword);

            if (clavePlano.length < 8) {
                return res.status(400).json({ success: false, message: 'Si ingresas clave manual, debe tener al menos 8 caracteres.' });
            }

            const passwordHash = await User.hashPassword(clavePlano);
            const usuarioCreado = await User.create({
                tenantId: nuevoTenant.tenantId,
                nombre: String(adminNombre || `Dueño ${nombreNegocio}`).trim(),
                email: emailLimpio,
                passwordHash,
                rol: 'admin_tienda',
                mustChangePassword: true,
                tempPasswordExpiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
                activo: true
            });

            const emailRes = await enviarCredencialesTemporales({
                to: usuarioCreado.email,
                nombre: usuarioCreado.nombre,
                nombreNegocio: nuevoTenant.nombreNegocio,
                tempPassword: clavePlano,
                loginUrl,
                portalUrl
            });

            credencialesIniciales = {
                nombre: usuarioCreado.nombre,
                email: usuarioCreado.email,
                tempPassword: clavePlano,
                expiraHoras: 72,
                telefonoWhatsApp: nuevoTenant.telefonoWhatsAppPublico || '',
                nombreNegocio: nuevoTenant.nombreNegocio,
                loginUrl,
                portalUrl,
                emailSent: emailRes.sent,
                emailReason: emailRes.reason || null
            };
        }

        await registrarAuditoria(req, {
            tenantId: nuevoTenant.tenantId,
            accion: 'TENANT_CREATED',
            detalles: { slug, pais: nuevoTenant.pais, responsableIva: nuevoTenant.fiscal.responsableIva }
        });

        res.status(201).json({
            success: true,
            message: 'Negocio creado con éxito en MongoDB.',
            data: nuevoTenant,
            credencialesIniciales
        });
    } catch (error) {
        console.error('❌ Error al crear tenant:', error.message);
        res.status(500).json({ success: false, message: 'Error al registrar el negocio' });
    }
});

router.post('/:tenantId/reset-admin-password', requireAuth, requireRole('superadmin'), async (req, res) => {
    try {
        const tenant = await Tenant.findOne({ tenantId: req.params.tenantId }).lean();
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });

        const admin = await User.findOne({ tenantId: tenant.tenantId, rol: 'admin_tienda' });
        if (!admin) {
            return res.status(404).json({ success: false, message: 'Esta tienda no tiene un usuario dueño (admin_tienda) creado todavía.' });
        }

        const tempPassword = User.generarClaveTemporal();
        admin.passwordHash = await User.hashPassword(tempPassword);
        admin.mustChangePassword = true;
        admin.tempPasswordExpiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
        admin.intentosFallidos = 0;
        admin.bloqueadoHasta = null;
        admin.tokenVersion = (admin.tokenVersion || 0) + 1;
        await admin.save();

        const baseUrl = construirBaseUrl(req);
        const loginUrl = `${baseUrl}/login`;
        const portalUrl = `${baseUrl}/c/${tenant.slug}`;

        const emailRes = await enviarCredencialesTemporales({
            to: admin.email,
            nombre: admin.nombre,
            nombreNegocio: tenant.nombreNegocio,
            tempPassword,
            loginUrl,
            portalUrl,
            esRestablecimiento: true
        });

        await registrarAuditoria(req, {
            tenantId: tenant.tenantId,
            accion: 'ADMIN_TEMP_PASSWORD_RESET',
            detalles: { email: admin.email, emailSent: emailRes.sent }
        });

        res.status(200).json({
            success: true,
            message: 'Clave temporal de 72h generada para el dueño.',
            credencialesIniciales: {
                nombre: admin.nombre,
                email: admin.email,
                tempPassword,
                expiraHoras: 72,
                telefonoWhatsApp: tenant.telefonoWhatsAppPublico || '',
                nombreNegocio: tenant.nombreNegocio,
                loginUrl,
                portalUrl,
                emailSent: emailRes.sent,
                emailReason: emailRes.reason || null
            }
        });
    } catch (error) {
        console.error('❌ Error restableciendo clave admin:', error.message);
        res.status(500).json({ success: false, message: 'Error restableciendo clave.' });
    }
});

router.put('/update/:tenantId', requireAuth, requireRole('superadmin'), async (req, res) => {
    try {
        const { modulos, activo, erp, pais, responsableIva, recargaChats, reiniciarContadorIA } = req.body;
        const tenant = await Tenant.findOne({ tenantId: req.params.tenantId });
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado' });

        if (modulos) tenant.modulos = { ...tenant.modulos.toObject(), ...modulos };
        if (activo !== undefined) tenant.activo = Boolean(activo);
        if (erp) tenant.erp = erp;
        if (responsableIva !== undefined) {
            tenant.fiscal = tenant.fiscal || {};
            tenant.fiscal.responsableIva = Boolean(responsableIva);
        }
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
