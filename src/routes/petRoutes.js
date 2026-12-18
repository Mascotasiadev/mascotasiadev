const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const QRCode = require('qrcode');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const router = express.Router();
const Pet = require('../models/Pet');
const Tenant = require('../models/Tenant');
const Lead = require('../models/Lead');
const Appointment = require('../models/Appointment');
const SpaTicket = require('../models/SpaTicket');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');
const { qrScanLimiter, authLimiter, publicChatMinuteLimiter } = require('../middleware/security');
const { registrarAuditoria } = require('../utils/audit');
const { escapeRegex } = require('../utils/crypto');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

function esImagenDataUrlSegura(url = '', maxLen = 70000) {
    if (!url) return true;
    const str = String(url).trim();
    if (str.length > maxLen) return false;
    return str.startsWith('data:image/webp;base64,')
        || str.startsWith('data:image/png;base64,')
        || str.startsWith('data:image/jpeg;base64,');
}

async function generarCodigoQrUnico() {
    for (let i = 0; i < 6; i++) {
        const codigo = 'M-' + crypto.randomBytes(4).toString('hex').toUpperCase();
        if (!(await Pet.exists({ qrCode: codigo }))) return codigo;
    }
    return 'M-' + Date.now().toString(36).toUpperCase();
}

function construirBaseUrl(req) {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${protocol}://${host}`;
}

async function enviarAlertaCorreoResend({ to, subject, html }) {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM || 'MascotasIADev <alertas@resend.dev>';
    if (!apiKey || !to) return;
    try {
        await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ from, to: [to], subject, html })
        });
    } catch (err) {
        console.error('⚠️ Error enviando correo Resend:', err.message);
    }
}

// =========================================================================
// 1. RUTAS PÚBLICAS DE PLACA QR (/p/:codigo)
// =========================================================================
router.get('/public/qr/:codigo', qrScanLimiter, async (req, res) => {
    try {
        const codigo = String(req.params.codigo || '').trim().toUpperCase();
        const pet = await Pet.findOne({ qrCode: codigo, activo: true }).lean();
        if (!pet) {
            return res.status(404).json({ success: false, message: 'Placa QR no encontrada o inactiva.' });
        }

        const tenant = await Tenant.findOne({ tenantId: pet.tenantId })
            .select('nombreNegocio slug ciudad direccion telefonoWhatsAppPublico branding')
            .lean();

        const perdido = Boolean(pet.modoPerdido?.activo);

        res.status(200).json({
            success: true,
            data: {
                qrCode: pet.qrCode,
                nombre: pet.nombre,
                especie: pet.especie,
                raza: pet.raza,
                sexo: pet.sexo,
                color: pet.color,
                fotoUrl: pet.fotoUrl || '',
                alergias: pet.alergias || '',
                condicionesMedicas: pet.condicionesMedicas || '',
                vacunasAlDia: (pet.vacunas || []).length,
                modoPerdido: {
                    activo: perdido,
                    mensajeAlerta: perdido ? (pet.modoPerdido.mensajeAlerta || '') : '',
                    recompensa: perdido ? (pet.modoPerdido.recompensa || '') : ''
                },
                contactoDueno: perdido ? {
                    nombre: pet.dueno?.nombre || 'Dueño',
                    telefono: pet.dueno?.telefono || ''
                } : null,
                clinica: tenant ? {
                    nombreNegocio: tenant.nombreNegocio,
                    slug: tenant.slug,
                    ciudad: tenant.ciudad,
                    direccion: tenant.direccion,
                    telefonoWhatsAppPublico: tenant.telefonoWhatsAppPublico,
                    logoUrl: tenant.branding?.logoUrl || '',
                    colorPrimario: tenant.branding?.colorPrimario || '#2563eb'
                } : null
            }
        });
    } catch (error) {
        console.error('❌ Error consultando placa QR:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando ficha de placa QR.' });
    }
});

router.post('/public/qr/:codigo/report-location', qrScanLimiter, async (req, res) => {
    try {
        const codigo = String(req.params.codigo || '').trim().toUpperCase();
        const pet = await Pet.findOne({ qrCode: codigo, activo: true });
        if (!pet) return res.status(404).json({ success: false, message: 'Placa QR no encontrada.' });

        const lat = Number(req.body.lat);
        const lng = Number(req.body.lng);
        const tieneGps = Number.isFinite(lat) && Number.isFinite(lng)
            && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

        const telefonoReportante = String(req.body.telefono || '').replace(/[^\d+\s-]/g, '').slice(0, 30);
        const notaReportante = String(req.body.nota || '').trim().slice(0, 200);

        if (!tieneGps && !telefonoReportante && !notaReportante) {
            return res.status(400).json({ success: false, message: 'Envía tu ubicación GPS o un dato de contacto.' });
        }

        const mapsUrl = tieneGps ? `https://maps.google.com/?q=${lat},${lng}` : '';

        pet.modoPerdido.ultimoEscaneoGps = {
            lat: tieneGps ? lat : null,
            lng: tieneGps ? lng : null,
            fecha: new Date(),
            telefonoReportante,
            notaReportante
        };
        await pet.save();

        await Lead.create({
            tenantId: pet.tenantId,
            phoneNumber: telefonoReportante || `qr_${pet.qrCode}`,
            name: `Placa QR: ${pet.nombre} (Dueño: ${pet.dueno?.nombre || ''})`.slice(0, 80),
            businessType: 'PLACA_QR',
            summary: `Escaneo de placa ${pet.qrCode}. ${mapsUrl ? `GPS: ${mapsUrl}` : 'Sin GPS'}. ${notaReportante || ''}`.trim().slice(0, 240),
            status: '🚨 URGENCIA · PLACA QR'
        });

        if (pet.dueno?.email) {
            await enviarAlertaCorreoResend({
                to: pet.dueno.email,
                subject: `🚨 Alerta Placa QR: Alguien escaneó la placa de ${pet.nombre}`,
                html: `
                    <h2>¡Alerta de Placa QR para ${pet.nombre}!</h2>
                    <p>Alguien acaba de escanear la placa <strong>${pet.qrCode}</strong>.</p>
                    ${mapsUrl ? `<p><strong>Ubicación GPS:</strong> <a href="${mapsUrl}">${mapsUrl}</a></p>` : ''}
                    ${telefonoReportante ? `<p><strong>Teléfono de quien la encontró:</strong> ${telefonoReportante}</p>` : ''}
                    ${notaReportante ? `<p><strong>Mensaje:</strong> ${notaReportante}</p>` : ''}
                `
            });
        }

        res.status(200).json({ success: true, message: '¡Ubicación y aviso enviados con éxito!', mapsUrl });
    } catch (error) {
        console.error('❌ Error reportando GPS QR:', error.message);
        res.status(500).json({ success: false, message: 'No se pudo registrar el reporte.' });
    }
});

// =========================================================================
// 2. CARNET DIGITAL DEL DUEÑO (SIN CONTRASEÑA, BLINDADO CON TOKEN 192 BITS)
// =========================================================================

// Puerta A: Acceso desde /c/:slug con Código QR + últimos 4 dígitos del teléfono
router.post('/public/owner-lookup', authLimiter, async (req, res) => {
    try {
        const slug = String(req.body.slug || '').trim().toLowerCase();
        const qrCode = String(req.body.qrCode || '').trim().toUpperCase();
        const last4 = String(req.body.last4 || '').replace(/\D/g, '');

        if (!slug || !qrCode || last4.length !== 4) {
            return res.status(400).json({ success: false, message: 'Ingresa tu código de placa (ej. M-A1B2C3D4) y los últimos 4 dígitos de tu celular.' });
        }

        const tenant = await Tenant.findOne({ slug, activo: true }).select('tenantId').lean();
        if (!tenant) {
            return res.status(401).json({ success: false, message: 'Código de placa o dígitos incorrectos.' });
        }

        const pet = await Pet.findOne({ tenantId: tenant.tenantId, qrCode, activo: true });
        if (!pet) {
            return res.status(401).json({ success: false, message: 'Código de placa o dígitos incorrectos.' });
        }

        if (pet.ownerLookupLockedUntil && pet.ownerLookupLockedUntil > new Date()) {
            return res.status(429).json({ success: false, message: 'Demasiados intentos fallidos. Espera 15 minutos o pide tu enlace a la clínica.' });
        }

        const telDigits = String(pet.dueno?.telefono || '').replace(/\D/g, '');
        const esperado = telDigits.slice(-4);

        if (esperado.length !== 4 || !crypto.timingSafeEqual(Buffer.from(last4), Buffer.from(esperado))) {
            pet.ownerLookupFails = (pet.ownerLookupFails || 0) + 1;
            if (pet.ownerLookupFails >= 5) {
                pet.ownerLookupLockedUntil = new Date(Date.now() + 15 * 60 * 1000);
                pet.ownerLookupFails = 0;
            }
            await pet.save();
            return res.status(401).json({ success: false, message: 'Código de placa o dígitos incorrectos.' });
        }

        pet.ownerLookupFails = 0;
        pet.ownerLookupLockedUntil = null;
        if (!pet.ownerAccessToken) {
            pet.ownerAccessToken = crypto.randomBytes(24).toString('hex');
        }
        await pet.save();

        res.status(200).json({
            success: true,
            carnetUrl: `/mi-mascota/${pet.ownerAccessToken}`
        });
    } catch (error) {
        console.error('❌ Error en owner-lookup:', error.message);
        res.status(500).json({ success: false, message: 'Error consultando carnet.' });
    }
});

// Puerta B: Leer Carnet Digital con el token criptográfico privado
router.get('/public/carnet/:token', qrScanLimiter, async (req, res) => {
    try {
        const token = String(req.params.token || '').trim().toLowerCase();
        if (!/^[a-f0-9]{48}$/.test(token)) {
            return res.status(404).json({ success: false, message: 'Enlace de carnet inválido o revocado.' });
        }

        const pet = await Pet.findOne({ ownerAccessToken: token, activo: true }).lean();
        if (!pet) {
            return res.status(404).json({ success: false, message: 'Enlace de carnet inválido o revocado.' });
        }

        const tenant = await Tenant.findOne({ tenantId: pet.tenantId })
            .select('nombreNegocio slug ciudad direccion telefonoWhatsAppPublico horario branding')
            .lean();

        const telDigits = String(pet.dueno?.telefono || '').replace(/\D/g, '');
        const ultimos8 = telDigits.slice(-8);
        const nombreRegex = new RegExp(`^${escapeRegex(pet.nombre)}$`, 'i');

        const spaActivo = await SpaTicket.findOne({
            tenantId: pet.tenantId,
            estado: { $ne: 'entregado' },
            $or: [
                { petId: pet._id },
                { nombreMascota: nombreRegex }
            ]
        })
            .select('servicio groomerNombre estado duracionEstimadaMin horaIngreso horaListo')
            .sort({ horaIngreso: -1 })
            .lean();

        const filtroCitas = {
            tenantId: pet.tenantId,
            estado: { $in: ['Pendiente', 'Confirmada', 'En Curso'] },
            fechaInicio: { $gte: new Date(Date.now() - 2 * 60 * 60 * 1000) },
            $or: [{ nombreMascota: nombreRegex }]
        };
        if (ultimos8.length >= 7) {
            filtroCitas.$or.push({ clienteTelefono: new RegExp(`${escapeRegex(ultimos8)}$`) });
        }

        const proximasCitas = await Appointment.find(filtroCitas)
            .select('servicio nombreMascota fechaInicio fechaFin estado')
            .sort({ fechaInicio: 1 })
            .limit(8)
            .lean();

        const recetas = (pet.consultas || []).slice(0, 15).map(c => ({
            fecha: c.fecha,
            motivo: c.motivo,
            pesoKg: c.pesoKg,
            receta: c.recetaIA || c.tratamiento || '',
            veterinarioNombre: c.veterinarioNombre || '',
            registroProfesional: c.registroProfesional || ''
        }));

        // Exponer únicamente exámenes autorizados por la clínica para el Carnet Digital
        const laboratorio = (pet.laboratorio || [])
            .filter(ex => ex.visibleEnCarnet !== false)
            .slice(0, 30)
            .map(ex => ({
                fecha: ex.fecha,
                categoria: ex.categoria || 'otro',
                titulo: ex.titulo,
                laboratorioExterno: ex.laboratorioExterno || '',
                estado: ex.estado || 'normal',
                resultadoResumen: ex.resultadoResumen || '',
                interpretacion: ex.interpretacion || '',
                archivoUrl: ex.archivoUrl || '',
                archivoTipo: ex.archivoTipo || 'ninguno',
                archivoNombre: ex.archivoNombre || '',
                veterinarioNombre: ex.veterinarioNombre || ''
            }));

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
            success: true,
            data: {
                qrCode: pet.qrCode,
                nombre: pet.nombre,
                especie: pet.especie,
                raza: pet.raza,
                sexo: pet.sexo,
                esterilizado: pet.esterilizado,
                color: pet.color,
                pesoKg: pet.pesoKg,
                fechaNacimiento: pet.fechaNacimiento,
                alergias: pet.alergias || '',
                condicionesMedicas: pet.condicionesMedicas || '',
                fotoUrl: pet.fotoUrl || '',
                duenoNombre: pet.dueno?.nombre || '',
                modoPerdido: {
                    activo: Boolean(pet.modoPerdido?.activo),
                    mensajeAlerta: pet.modoPerdido?.mensajeAlerta || '',
                    recompensa: pet.modoPerdido?.recompensa || '',
                    ultimoEscaneoGps: pet.modoPerdido?.ultimoEscaneoGps || null
                },
                vacunas: (pet.vacunas || []).map(v => ({
                    nombre: v.nombre,
                    fechaAplicacion: v.fechaAplicacion,
                    proximaDosis: v.proximaDosis,
                    lote: v.lote,
                    veterinario: v.veterinario
                })),
                recetas,
                laboratorio,
                proximasCitas,
                spaActivo: spaActivo || null,
                clinica: tenant ? {
                    nombreNegocio: tenant.nombreNegocio,
                    slug: tenant.slug,
                    ciudad: tenant.ciudad,
                    direccion: tenant.direccion,
                    telefonoWhatsAppPublico: tenant.telefonoWhatsAppPublico,
                    horario: tenant.horario,
                    logoUrl: tenant.branding?.logoUrl || '',
                    colorPrimario: tenant.branding?.colorPrimario || '#2563eb',
                    colorSecundario: tenant.branding?.colorSecundario || '#0f172a'
                } : null
            }
        });
    } catch (error) {
        console.error('❌ Error leyendo carnet digital:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando carnet digital.' });
    }
});

// Acción autorizada para el dueño: activar/desactivar Modo Perdido desde su Carnet
router.put('/public/carnet/:token/lost-mode', qrScanLimiter, async (req, res) => {
    try {
        const token = String(req.params.token || '').trim().toLowerCase();
        if (!/^[a-f0-9]{48}$/.test(token)) {
            return res.status(404).json({ success: false, message: 'Enlace inválido.' });
        }

        const pet = await Pet.findOne({ ownerAccessToken: token, activo: true });
        if (!pet) return res.status(404).json({ success: false, message: 'Enlace inválido o revocado.' });

        const activo = Boolean(req.body.activo);
        pet.modoPerdido.activo = activo;
        if (activo) pet.modoPerdido.activadoEn = new Date();
        if (req.body.mensajeAlerta !== undefined) {
            pet.modoPerdido.mensajeAlerta = String(req.body.mensajeAlerta).trim().slice(0, 240);
        }
        if (req.body.recompensa !== undefined) {
            pet.modoPerdido.recompensa = String(req.body.recompensa).trim().slice(0, 80);
        }
        await pet.save();

        await registrarAuditoria(req, {
            tenantId: pet.tenantId,
            accion: 'OWNER_LOST_MODE_CHANGED',
            detalles: { pet: pet.nombre, qrCode: pet.qrCode, activo }
        });

        res.status(200).json({
            success: true,
            message: activo ? '🚨 Modo Perdido ACTIVADO en la placa QR.' : '✅ Modo Perdido desactivado.',
            modoPerdido: pet.modoPerdido
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error actualizando Modo Perdido.' });
    }
});

// =========================================================================
// 3. RUTAS PRIVADAS DEL PANEL (AISLADAS POR TENANT)
// =========================================================================
router.get('/', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const pets = await Pet.find({ tenantId: req.tenantId, activo: true })
            .select('-ownerAccessToken -ownerLookupFails -ownerLookupLockedUntil')
            .sort({ updatedAt: -1 })
            .limit(200)
            .lean();

        res.status(200).json({ success: true, data: pets });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error listando mascotas.' });
    }
});

router.post('/', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const { nombre, especie, raza, sexo, esterilizado, color, pesoKg, fechaNacimiento, alergias, condicionesMedicas, fotoUrl, dueno } = req.body;
        if (!nombre || !dueno?.nombre || !dueno?.telefono) {
            return res.status(400).json({ success: false, message: 'Nombre de la mascota, nombre del dueño y teléfono son obligatorios.' });
        }
        if (!esImagenDataUrlSegura(fotoUrl)) {
            return res.status(400).json({ success: false, message: 'Formato o tamaño de foto inválido.' });
        }

        const qrCode = await generarCodigoQrUnico();
        const nueva = await Pet.create({
            tenantId: req.tenantId,
            qrCode,
            ownerAccessToken: crypto.randomBytes(24).toString('hex'),
            nombre: String(nombre).trim(),
            especie: ['perro', 'gato', 'ave', 'roedor', 'otro'].includes(especie) ? especie : 'perro',
            raza: String(raza || 'Mestizo').trim(),
            sexo: ['macho', 'hembra', 'desconocido'].includes(sexo) ? sexo : 'desconocido',
            esterilizado: Boolean(esterilizado),
            color: String(color || '').trim(),
            pesoKg: pesoKg ? Number(pesoKg) : null,
            fechaNacimiento: fechaNacimiento ? new Date(fechaNacimiento) : null,
            alergias: String(alergias || '').trim(),
            condicionesMedicas: String(condicionesMedicas || '').trim(),
            fotoUrl: fotoUrl || '',
            dueno: {
                nombre: String(dueno.nombre).trim(),
                telefono: String(dueno.telefono).replace(/[^\d+]/g, ''),
                email: String(dueno.email || '').trim().toLowerCase(),
                direccion: String(dueno.direccion || '').trim()
            }
        });

        await registrarAuditoria(req, { accion: 'PET_CREATED', detalles: { pet: nueva.nombre, qrCode } });
        res.status(201).json({ success: true, message: `Mascota registrada con placa ${qrCode}`, data: nueva });
    } catch (error) {
        console.error('❌ Error creando mascota:', error.message);
        res.status(500).json({ success: false, message: 'Error registrando mascota.' });
    }
});

router.put('/:id', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }
        const pet = await Pet.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        const b = req.body;
        if (b.nombre) pet.nombre = String(b.nombre).trim();
        if (b.especie && ['perro', 'gato', 'ave', 'roedor', 'otro'].includes(b.especie)) pet.especie = b.especie;
        if (b.raza !== undefined) pet.raza = String(b.raza).trim();
        if (b.sexo && ['macho', 'hembra', 'desconocido'].includes(b.sexo)) pet.sexo = b.sexo;
        if (b.esterilizado !== undefined) pet.esterilizado = Boolean(b.esterilizado);
        if (b.color !== undefined) pet.color = String(b.color).trim();
        if (b.pesoKg !== undefined) pet.pesoKg = b.pesoKg !== '' && b.pesoKg !== null ? Number(b.pesoKg) : null;
        if (b.alergias !== undefined) pet.alergias = String(b.alergias).trim();
        if (b.condicionesMedicas !== undefined) pet.condicionesMedicas = String(b.condicionesMedicas).trim();
        if (b.fotoUrl !== undefined && esImagenDataUrlSegura(b.fotoUrl)) pet.fotoUrl = b.fotoUrl;

        if (b.dueno && typeof b.dueno === 'object') {
            if (b.dueno.nombre) pet.dueno.nombre = String(b.dueno.nombre).trim();
            if (b.dueno.telefono) pet.dueno.telefono = String(b.dueno.telefono).replace(/[^\d+]/g, '');
            if (b.dueno.email !== undefined) pet.dueno.email = String(b.dueno.email).trim().toLowerCase();
            if (b.dueno.direccion !== undefined) pet.dueno.direccion = String(b.dueno.direccion).trim();
        }

        if (b.modoPerdido && typeof b.modoPerdido === 'object') {
            const nuevoActivo = Boolean(b.modoPerdido.activo);
            if (nuevoActivo && !pet.modoPerdido.activo) {
                pet.modoPerdido.activadoEn = new Date();
                await registrarAuditoria(req, { accion: 'PET_LOST_MODE_ON', detalles: { pet: pet.nombre, qrCode: pet.qrCode } });
            }
            pet.modoPerdido.activo = nuevoActivo;
            if (b.modoPerdido.mensajeAlerta !== undefined) pet.modoPerdido.mensajeAlerta = String(b.modoPerdido.mensajeAlerta).trim().slice(0, 240);
            if (b.modoPerdido.recompensa !== undefined) pet.modoPerdido.recompensa = String(b.modoPerdido.recompensa).trim().slice(0, 80);
        }

        await pet.save();
        res.status(200).json({ success: true, message: 'Ficha actualizada.', data: pet });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error actualizando ficha.' });
    }
});

// Obtener enlace QR + enlace mágico privado del dueño
router.get('/:id/qr-image', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }
        const pet = await Pet.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        if (!pet.ownerAccessToken) {
            pet.ownerAccessToken = crypto.randomBytes(24).toString('hex');
            await pet.save();
        }

        const baseUrl = construirBaseUrl(req);
        const urlPublica = `${baseUrl}/p/${pet.qrCode}`;
        const urlCarnetPrivado = `${baseUrl}/mi-mascota/${pet.ownerAccessToken}`;

        const qrDataUrl = await QRCode.toDataURL(urlPublica, {
            width: 340,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' }
        });

        res.status(200).json({
            success: true,
            qrCode: pet.qrCode,
            urlPublica,
            urlCarnetPrivado,
            qrDataUrl
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error generando código QR.' });
    }
});

// Regenerar / Revocar enlace privado del dueño
router.post('/:id/rotate-owner-link', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario', 'recepcion_caja'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }
        const pet = await Pet.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        pet.ownerAccessToken = crypto.randomBytes(24).toString('hex');
        await pet.save();

        await registrarAuditoria(req, { accion: 'OWNER_LINK_ROTATED', detalles: { pet: pet.nombre, qrCode: pet.qrCode } });

        const urlCarnetPrivado = `${construirBaseUrl(req)}/mi-mascota/${pet.ownerAccessToken}`;
        res.status(200).json({
            success: true,
            message: 'Enlace anterior anulado. Nuevo enlace privado generado.',
            urlCarnetPrivado
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error regenerando enlace.' });
    }
});

// Registrar vacuna
router.post('/:id/vaccines', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }
        const pet = await Pet.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        const { nombre, fechaAplicacion, proximaDosis, lote, notas } = req.body;
        if (!nombre) return res.status(400).json({ success: false, message: 'Nombre de vacuna obligatorio.' });

        pet.vacunas.unshift({
            nombre: String(nombre).trim(),
            fechaAplicacion: fechaAplicacion ? new Date(fechaAplicacion) : new Date(),
            proximaDosis: proximaDosis ? new Date(proximaDosis) : null,
            lote: String(lote || '').trim(),
            veterinario: req.user.nombre,
            notas: String(notas || '').trim()
        });

        await pet.save();
        res.status(201).json({ success: true, message: 'Vacuna registrada en la cartilla.', data: pet });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error guardando vacuna.' });
    }
});

// Registrar consulta clínica + receta + consentimiento firmado
router.post('/:id/records', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }
        const pet = await Pet.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        const { motivo, pesoKg, temperaturaC, diagnostico, tratamiento, recetaIA, consentimiento } = req.body;
        if (!motivo) return res.status(400).json({ success: false, message: 'Ingresa el motivo de consulta.' });

        if (consentimiento?.firmaBase64 && !esImagenDataUrlSegura(consentimiento.firmaBase64, 65000)) {
            return res.status(400).json({ success: false, message: 'Firma digital inválida o demasiado pesada.' });
        }

        if (pesoKg) pet.pesoKg = Number(pesoKg);

        pet.consultas.unshift({
            fecha: new Date(),
            motivo: String(motivo).trim(),
            pesoKg: pesoKg ? Number(pesoKg) : pet.pesoKg,
            temperaturaC: temperaturaC ? Number(temperaturaC) : null,
            diagnostico: String(diagnostico || '').trim(),
            tratamiento: String(tratamiento || '').trim(),
            recetaIA: String(recetaIA || '').trim(),
            veterinarioNombre: req.user.nombre,
            registroProfesional: req.user.registroProfesional || '',
            consentimiento: consentimiento?.firmaBase64 ? {
                titulo: String(consentimiento.titulo || 'Consentimiento Informado Clínico').trim(),
                firmanteNombre: String(consentimiento.firmanteNombre || pet.dueno?.nombre || '').trim(),
                firmaBase64: consentimiento.firmaBase64,
                fechaFirma: new Date()
            } : undefined
        });

        await pet.save();
        await registrarAuditoria(req, { accion: 'CLINICAL_RECORD_ADDED', detalles: { pet: pet.nombre, motivo } });
        res.status(201).json({ success: true, message: 'Consulta y receta guardadas en historial.', data: pet });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error guardando consulta.' });
    }
});

// Asistente IA para redactar indicaciones claras de receta médica
router.post('/:id/ai-recipe', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, publicChatMinuteLimiter, async (req, res) => {
    try {
        if (process.env.AI_GLOBAL_ENABLED === 'false') {
            return res.status(503).json({ success: false, message: 'Motor de IA pausado temporalmente.' });
        }
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }

        const pet = await Pet.findOne({ _id: req.params.id, tenantId: req.tenantId }).lean();
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        const diagnostico = String(req.body.diagnostico || '').trim().slice(0, 400);
        const borradorTratamiento = String(req.body.tratamiento || '').trim().slice(0, 600);

        if (!diagnostico && !borradorTratamiento) {
            return res.status(400).json({ success: false, message: 'Escribe al menos el diagnóstico o el tratamiento base para estructurar la receta.' });
        }

        const prompt = `Actúa como asistente de redacción para un médico veterinario colegiado.
NO inventes medicamentos ni cambies dosis que el médico no haya escrito. Tu trabajo es redactar una receta e indicaciones en español claro, empático y ordenado para entregar al dueño (WhatsApp o impresa).

PACIENTE: ${pet.nombre} (${pet.especie}, raza ${pet.raza}, peso: ${pet.pesoKg || 'N/D'} kg)
ALERGIAS REGISTRADAS: ${pet.alergias || 'Ninguna registrada'}
DIAGNÓSTICO DEL MÉDICO: ${diagnostico || 'Evaluación clínica'}
INDICACIONES / MEDICAMENTOS DEL MÉDICO: ${borradorTratamiento || 'Según criterio clínico'}

Devuelve ÚNICAMENTE el texto listo para entregar con estas 4 secciones breves:
1) Prescripción / Medicamentos (en viñetas claras)
2) Cuidados en casa
3) Señales de alerta para regresar de inmediato
4) Nota final de control / seguimiento (sin inventar fechas no indicadas).`;

        const modelos = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
        let textoGenerado = '';

        for (const nombreModelo of modelos) {
            try {
                const model = genAI.getGenerativeModel({
                    model: nombreModelo,
                    generationConfig: { maxOutputTokens: 450 }
                });
                const result = await model.generateContent(prompt);
                const text = result.response?.text();
                if (text) {
                    textoGenerado = text.trim();
                    break;
                }
            } catch (e) {
                console.warn(`⚠️ Fallo receta IA con ${nombreModelo}:`, e.message);
            }
        }

        if (!textoGenerado) {
            return res.status(502).json({ success: false, message: 'No se pudo redactar con IA en este momento.' });
        }

        res.status(200).json({ success: true, recetaIA: textoGenerado });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error generando borrador de receta.' });
    }
});

module.exports = router;
