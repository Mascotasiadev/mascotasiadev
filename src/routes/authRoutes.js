const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Tenant = require('../models/Tenant');
const { authLimiter } = require('../middleware/security');
const { registrarAuditoria } = require('../utils/audit');
const {
    estaResendConfigurado,
    enviarCredencialesTemporales,
    enviarPinRecuperacion
} = require('../utils/mailer');
const {
    signAuthToken,
    setAuthCookie,
    clearAuthCookie,
    requireAuth,
    requireRole,
    resolveTenantScope
} = require('../middleware/auth');

function construirBaseUrl(req) {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${protocol}://${host}`;
}

// 1. INICIO DE SESIÓN SEGURO + CONTROL DE CLAVE TEMPORAL
router.post('/login', authLimiter, async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || '');

        if (!email || !password) {
            return res.status(400).json({ success: false, message: 'Ingresa tu correo y contraseña.' });
        }

        const user = await User.findOne({ email }).select('+passwordHash');
        if (!user || !user.activo) {
            await registrarAuditoria(req, { accion: 'LOGIN_FAIL', detalles: { email, motivo: 'no_existe_o_inactivo' } });
            return res.status(401).json({ success: false, message: 'Credenciales inválidas o cuenta inactiva.' });
        }

        if (user.estaBloqueado()) {
            const minutos = Math.ceil((user.bloqueadoHasta.getTime() - Date.now()) / 60000);
            await registrarAuditoria(req, { user, tenantId: user.tenantId, accion: 'LOGIN_LOCKED', detalles: { minutos } });
            return res.status(429).json({
                success: false,
                message: `Cuenta bloqueada temporalmente por intentos fallidos. Intenta en ${minutos} min.`
            });
        }

        const coincide = await user.compararPassword(password);
        if (!coincide) {
            await user.registrarIntentoFallido();
            await registrarAuditoria(req, { user, tenantId: user.tenantId, accion: 'LOGIN_FAIL', detalles: { intentos: user.intentosFallidos } });
            return res.status(401).json({ success: false, message: 'Credenciales inválidas.' });
        }

        // Si usa clave temporal y ya venció (72h), bloquear acceso y pedir restablecimiento
        if (user.mustChangePassword && user.tempPasswordExpiresAt && user.tempPasswordExpiresAt < new Date()) {
            await registrarAuditoria(req, { user, tenantId: user.tenantId, accion: 'TEMP_PASSWORD_EXPIRED' });
            return res.status(403).json({
                success: false,
                message: 'Tu clave temporal de 72 horas expiró. Solicita un nuevo restablecimiento a tu administrador.'
            });
        }

        await user.reiniciarIntentos();

        const token = signAuthToken(user);
        setAuthCookie(res, token);

        await registrarAuditoria(req, { user, tenantId: user.tenantId, accion: 'LOGIN_OK' });

        let tenantInfo = null;
        if (user.tenantId) {
            tenantInfo = await Tenant.findOne({ tenantId: user.tenantId })
                .select('tenantId slug nombreNegocio pais modulos branding fiscal activo')
                .lean();
        }

        res.status(200).json({
            success: true,
            user: {
                id: user._id,
                nombre: user.nombre,
                email: user.email,
                rol: user.rol,
                tenantId: user.tenantId,
                mustChangePassword: Boolean(user.mustChangePassword)
            },
            tenant: tenantInfo
        });
    } catch (error) {
        console.error('❌ Error en login:', error.message);
        res.status(500).json({ success: false, message: 'Error interno al iniciar sesión.' });
    }
});

// 2. CERRAR SESIÓN ACTUAL
router.post('/logout', (req, res) => {
    clearAuthCookie(res);
    res.status(200).json({ success: true, message: 'Sesión cerrada correctamente.' });
});

// 3. CERRAR TODAS LAS SESIONES EN TODOS LOS DISPOSITIVOS (BOTÓN ANTI-PHISHING)
router.post('/logout-all', requireAuth, async (req, res) => {
    try {
        await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
        await registrarAuditoria(req, { accion: 'LOGOUT_ALL_DEVICES' });
        clearAuthCookie(res);
        res.status(200).json({ success: true, message: 'Todas las sesiones abiertas fueron revocadas.' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error revocando sesiones.' });
    }
});

// 4. CAMBIAR CONTRASEÑA PROPIA (Y COMPLETAR PRIMER INGRESO OBLIGATORIO)
router.post('/change-password', requireAuth, authLimiter, async (req, res) => {
    try {
        const actual = String(req.body.currentPassword || '');
        const nueva = String(req.body.newPassword || '');

        if (!actual || nueva.length < 8) {
            return res.status(400).json({ success: false, message: 'Ingresa tu contraseña actual y una nueva de mínimo 8 caracteres.' });
        }
        if (actual === nueva) {
            return res.status(400).json({ success: false, message: 'Tu nueva contraseña debe ser diferente a la temporal o actual.' });
        }

        const user = await User.findById(req.user._id).select('+passwordHash');
        if (!user || !(await user.compararPassword(actual))) {
            return res.status(401).json({ success: false, message: 'La contraseña actual no coincide.' });
        }

        user.passwordHash = await User.hashPassword(nueva);
        user.mustChangePassword = false;
        user.tempPasswordExpiresAt = null;
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        await user.save();

        setAuthCookie(res, signAuthToken(user));
        await registrarAuditoria(req, { accion: 'PASSWORD_CHANGED' });

        res.status(200).json({
            success: true,
            message: 'Contraseña actualizada. Todas las demás sesiones se cerraron.',
            user: {
                id: user._id,
                nombre: user.nombre,
                email: user.email,
                rol: user.rol,
                tenantId: user.tenantId,
                mustChangePassword: false
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error cambiando contraseña.' });
    }
});

// 5. SOLICITAR RECUPERACIÓN CON PIN DE 6 DÍGITOS (VÍA RESEND)
router.post('/forgot-password', authLimiter, async (req, res) => {
    try {
        if (!estaResendConfigurado()) {
            return res.status(503).json({
                success: false,
                resendUnconfigured: true,
                message: 'El envío automático por correo aún no está activado. Solicita una clave temporal a tu administrador por WhatsApp.'
            });
        }

        const email = String(req.body.email || '').trim().toLowerCase();
        if (!email || !email.includes('@')) {
            return res.status(400).json({ success: false, message: 'Ingresa un correo electrónico válido.' });
        }

        const user = await User.findOne({ email, activo: true });
        if (user) {
            const pin = String(crypto.randomInt(100000, 1000000));
            user.resetPinHash = await User.hashPassword(pin);
            user.resetPinExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
            user.resetPinAttempts = 0;
            await user.save();

            await enviarPinRecuperacion({ to: user.email, nombre: user.nombre, pin });
            await registrarAuditoria(req, { user, tenantId: user.tenantId, accion: 'PASSWORD_RESET_PIN_SENT' });
        }

        // Respuesta genérica para evitar enumeración de correos registrados
        res.status(200).json({
            success: true,
            message: 'Si el correo está registrado, enviamos un código de 6 dígitos (válido por 15 minutos).'
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error procesando solicitud de recuperación.' });
    }
});

// 6. VALIDAR PIN Y ESTABLECER NUEVA CONTRASEÑA
router.post('/reset-password-pin', authLimiter, async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const pin = String(req.body.pin || '').replace(/\D/g, '');
        const newPassword = String(req.body.newPassword || '');

        if (!email || pin.length !== 6 || newPassword.length < 8) {
            return res.status(400).json({ success: false, message: 'Ingresa tu correo, el código de 6 dígitos y una nueva clave de mínimo 8 caracteres.' });
        }

        const user = await User.findOne({ email, activo: true }).select('+resetPinHash');
        if (!user || !user.resetPinHash || !user.resetPinExpiresAt || user.resetPinExpiresAt < new Date()) {
            return res.status(400).json({ success: false, message: 'Código inválido o vencido. Solicita uno nuevo.' });
        }

        if ((user.resetPinAttempts || 0) >= 5) {
            user.resetPinHash = '';
            user.resetPinExpiresAt = null;
            await user.save();
            return res.status(429).json({ success: false, message: 'Demasiados intentos con este código. Solicita uno nuevo.' });
        }

        const bcrypt = require('bcryptjs');
        const pinValido = await bcrypt.compare(pin, user.resetPinHash);
        if (!pinValido) {
            user.resetPinAttempts = (user.resetPinAttempts || 0) + 1;
            await user.save();
            return res.status(400).json({ success: false, message: 'Código de verificación incorrecto.' });
        }

        user.passwordHash = await User.hashPassword(newPassword);
        user.mustChangePassword = false;
        user.tempPasswordExpiresAt = null;
        user.resetPinHash = '';
        user.resetPinExpiresAt = null;
        user.resetPinAttempts = 0;
        user.intentosFallidos = 0;
        user.bloqueadoHasta = null;
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        await user.save();

        await registrarAuditoria(req, { user, tenantId: user.tenantId, accion: 'PASSWORD_RESET_BY_PIN' });

        res.status(200).json({
            success: true,
            message: '¡Contraseña restablecida! Ya puedes iniciar sesión con tu nueva clave.'
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error restableciendo contraseña.' });
    }
});

// 7. CONSULTAR SESIÓN ACTIVA
router.get('/me', requireAuth, async (req, res) => {
    try {
        const [dbUser, tenant] = await Promise.all([
            User.findById(req.user._id).select('mustChangePassword tempPasswordExpiresAt').lean(),
            req.user.tenantId ? Tenant.findOne({ tenantId: req.user.tenantId }).lean() : Promise.resolve(null)
        ]);

        const baseUser = typeof req.user.toObject === 'function' ? req.user.toObject() : { ...req.user };
        baseUser.mustChangePassword = Boolean(dbUser?.mustChangePassword);

        res.status(200).json({ success: true, user: baseUser, tenant });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error consultando sesión.' });
    }
});

// 8. LISTAR EQUIPO DE LA TIENDA
router.get('/users', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) {
            return res.status(400).json({ success: false, message: 'Debes indicar un tenantId.' });
        }
        const usuarios = await User.find({ tenantId: req.tenantId })
            .select('nombre email rol registroProfesional comisionPorcentaje activo mustChangePassword ultimoAcceso createdAt')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({ success: true, data: usuarios });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error listando equipo.' });
    }
});

// 9. CREAR USUARIO INTERNO (CLAVE TEMPORAL AUTOMÁTICA O MANUAL)
router.post('/users', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) {
            return res.status(400).json({ success: false, message: 'Negocio no especificado.' });
        }

        const { nombre, email, password, rol, registroProfesional, comisionPorcentaje } = req.body;
        const rolesValidos = ['admin_tienda', 'veterinario', 'groomer', 'recepcion_caja'];

        if (!nombre || !email || !rolesValidos.includes(rol)) {
            return res.status(400).json({ success: false, message: 'Completa nombre, correo y un rol válido.' });
        }

        const emailLimpio = String(email).trim().toLowerCase();
        if (await User.findOne({ email: emailLimpio })) {
            return res.status(400).json({ success: false, message: 'Ya existe un usuario con ese correo.' });
        }

        const usarTemporal = !password || String(password).trim().length === 0;
        const clavePlano = usarTemporal ? User.generarClaveTemporal() : String(password);

        if (clavePlano.length < 8) {
            return res.status(400).json({ success: false, message: 'La contraseña debe tener al menos 8 caracteres.' });
        }

        const passwordHash = await User.hashPassword(clavePlano);
        const nuevo = await User.create({
            tenantId: req.tenantId,
            nombre: String(nombre).trim(),
            email: emailLimpio,
            passwordHash,
            rol,
            registroProfesional: String(registroProfesional || '').trim(),
            comisionPorcentaje: Number(comisionPorcentaje) || 0,
            mustChangePassword: usarTemporal,
            tempPasswordExpiresAt: usarTemporal ? new Date(Date.now() + 72 * 60 * 60 * 1000) : null,
            activo: true
        });

        const tenant = await Tenant.findOne({ tenantId: req.tenantId }).select('nombreNegocio slug').lean();
        const baseUrl = construirBaseUrl(req);
        const loginUrl = `${baseUrl}/login`;
        const portalUrl = tenant?.slug ? `${baseUrl}/c/${tenant.slug}` : '';

        let emailResult = { sent: false };
        if (usarTemporal) {
            emailResult = await enviarCredencialesTemporales({
                to: nuevo.email,
                nombre: nuevo.nombre,
                nombreNegocio: tenant?.nombreNegocio || 'Tu Veterinaria',
                tempPassword: clavePlano,
                loginUrl,
                portalUrl
            });
        }

        await registrarAuditoria(req, { accion: 'USER_CREATED', detalles: { email: nuevo.email, rol: nuevo.rol, claveTemporal: usarTemporal } });

        res.status(201).json({
            success: true,
            message: usarTemporal ? 'Miembro creado con clave temporal de 72h.' : 'Miembro del equipo creado con éxito.',
            data: {
                _id: nuevo._id,
                nombre: nuevo.nombre,
                email: nuevo.email,
                rol: nuevo.rol,
                registroProfesional: nuevo.registroProfesional,
                comisionPorcentaje: nuevo.comisionPorcentaje,
                mustChangePassword: nuevo.mustChangePassword,
                activo: nuevo.activo
            },
            credencialesTemporales: usarTemporal ? {
                email: nuevo.email,
                tempPassword: clavePlano,
                loginUrl,
                emailSent: emailResult.sent
            } : null
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error creando usuario.' });
    }
});

// 10. RESTABLECER CLAVE TEMPORAL DE UN MIEMBRO DEL EQUIPO (72H + CIERRA SESIONES)
router.post('/users/:userId/reset-temp-password', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        const filtro = { _id: req.params.userId };
        if (req.user.rol !== 'superadmin') filtro.tenantId = req.tenantId;

        const usuario = await User.findOne(filtro);
        if (!usuario) {
            return res.status(404).json({ success: false, message: 'Usuario no encontrado en este negocio.' });
        }

        const tempPassword = User.generarClaveTemporal();
        usuario.passwordHash = await User.hashPassword(tempPassword);
        usuario.mustChangePassword = true;
        usuario.tempPasswordExpiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
        usuario.intentosFallidos = 0;
        usuario.bloqueadoHasta = null;
        usuario.tokenVersion = (usuario.tokenVersion || 0) + 1;
        await usuario.save();

        const tenant = usuario.tenantId
            ? await Tenant.findOne({ tenantId: usuario.tenantId }).select('nombreNegocio slug telefonoWhatsAppPublico').lean()
            : null;
        const baseUrl = construirBaseUrl(req);
        const loginUrl = `${baseUrl}/login`;
        const portalUrl = tenant?.slug ? `${baseUrl}/c/${tenant.slug}` : '';

        const emailResult = await enviarCredencialesTemporales({
            to: usuario.email,
            nombre: usuario.nombre,
            nombreNegocio: tenant?.nombreNegocio || 'MascotasIA',
            tempPassword,
            loginUrl,
            portalUrl,
            esRestablecimiento: true
        });

        await registrarAuditoria(req, {
            tenantId: usuario.tenantId,
            accion: 'USER_TEMP_PASSWORD_RESET',
            detalles: { targetEmail: usuario.email, emailSent: emailResult.sent }
        });

        res.status(200).json({
            success: true,
            message: 'Nueva clave temporal generada (válida 72h).',
            credenciales: {
                nombre: usuario.nombre,
                email: usuario.email,
                tempPassword,
                nombreNegocio: tenant?.nombreNegocio || '',
                telefonoWhatsApp: tenant?.telefonoWhatsAppPublico || '',
                loginUrl,
                portalUrl,
                emailSent: emailResult.sent
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error generando clave temporal.' });
    }
});

// 11. ACTUALIZAR / DESACTIVAR USUARIO (REVOCA SESIÓN AL DESACTIVAR O CAMBIAR CLAVE)
router.put('/users/:userId', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        const filtro = { _id: req.params.userId };
        if (req.user.rol !== 'superadmin') filtro.tenantId = req.tenantId;

        const usuario = await User.findOne(filtro);
        if (!usuario) {
            return res.status(404).json({ success: false, message: 'Usuario no encontrado en este negocio.' });
        }

        const rolesValidos = ['admin_tienda', 'veterinario', 'groomer', 'recepcion_caja'];
        if (req.body.nombre) usuario.nombre = String(req.body.nombre).trim();
        if (req.body.rol && rolesValidos.includes(req.body.rol)) usuario.rol = req.body.rol;
        if (req.body.activo !== undefined) {
            usuario.activo = Boolean(req.body.activo);
            if (!usuario.activo) usuario.tokenVersion = (usuario.tokenVersion || 0) + 1;
        }
        if (req.body.registroProfesional !== undefined) usuario.registroProfesional = String(req.body.registroProfesional).trim();
        if (req.body.comisionPorcentaje !== undefined) usuario.comisionPorcentaje = Math.max(0, Math.min(100, Number(req.body.comisionPorcentaje) || 0));
        if (req.body.password && String(req.body.password).length >= 8) {
            usuario.passwordHash = await User.hashPassword(req.body.password);
            usuario.mustChangePassword = false;
            usuario.tempPasswordExpiresAt = null;
            usuario.tokenVersion = (usuario.tokenVersion || 0) + 1;
        }

        await usuario.save();
        await registrarAuditoria(req, { accion: 'USER_UPDATED', detalles: { targetEmail: usuario.email, activo: usuario.activo, rol: usuario.rol } });

        res.status(200).json({ success: true, message: 'Usuario actualizado.' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error actualizando usuario.' });
    }
});

module.exports = router;
