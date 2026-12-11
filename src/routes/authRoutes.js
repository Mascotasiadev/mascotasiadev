const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Tenant = require('../models/Tenant');
const { authLimiter } = require('../middleware/security');
const { registrarAuditoria } = require('../utils/audit');
const {
    signAuthToken,
    setAuthCookie,
    clearAuthCookie,
    requireAuth,
    requireRole,
    resolveTenantScope
} = require('../middleware/auth');

// 1. INICIO DE SESIÓN SEGURO + BITÁCORA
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

        await user.reiniciarIntentos();

        const token = signAuthToken(user);
        setAuthCookie(res, token);

        await registrarAuditoria(req, { user, tenantId: user.tenantId, accion: 'LOGIN_OK' });

        let tenantInfo = null;
        if (user.tenantId) {
            tenantInfo = await Tenant.findOne({ tenantId: user.tenantId })
                .select('tenantId slug nombreNegocio pais modulos branding activo')
                .lean();
        }

        res.status(200).json({
            success: true,
            user: {
                id: user._id,
                nombre: user.nombre,
                email: user.email,
                rol: user.rol,
                tenantId: user.tenantId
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

// 4. CAMBIAR CONTRASEÑA PROPIA (INVALIDA TODAS LAS SESIONES ANTERIORES)
router.post('/change-password', requireAuth, authLimiter, async (req, res) => {
    try {
        const actual = String(req.body.currentPassword || '');
        const nueva = String(req.body.newPassword || '');

        if (!actual || nueva.length < 8) {
            return res.status(400).json({ success: false, message: 'Ingresa tu contraseña actual y una nueva de mínimo 8 caracteres.' });
        }

        const user = await User.findById(req.user._id).select('+passwordHash');
        if (!user || !(await user.compararPassword(actual))) {
            return res.status(401).json({ success: false, message: 'La contraseña actual no coincide.' });
        }

        user.passwordHash = await User.hashPassword(nueva);
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        await user.save();

        setAuthCookie(res, signAuthToken(user));
        await registrarAuditoria(req, { accion: 'PASSWORD_CHANGED' });

        res.status(200).json({ success: true, message: 'Contraseña actualizada. Todas las demás sesiones se cerraron.' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error cambiando contraseña.' });
    }
});

// 5. CONSULTAR SESIÓN ACTIVA
router.get('/me', requireAuth, async (req, res) => {
    try {
        let tenant = null;
        if (req.user.tenantId) {
            tenant = await Tenant.findOne({ tenantId: req.user.tenantId }).lean();
        }
        res.status(200).json({ success: true, user: req.user, tenant });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error consultando sesión.' });
    }
});

// 6. LISTAR EQUIPO DE LA TIENDA
router.get('/users', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) {
            return res.status(400).json({ success: false, message: 'Debes indicar un tenantId.' });
        }
        const usuarios = await User.find({ tenantId: req.tenantId })
            .select('nombre email rol registroProfesional comisionPorcentaje activo ultimoAcceso createdAt')
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({ success: true, data: usuarios });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error listando equipo.' });
    }
});

// 7. CREAR USUARIO INTERNO
router.post('/users', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) {
            return res.status(400).json({ success: false, message: 'Negocio no especificado.' });
        }

        const { nombre, email, password, rol, registroProfesional, comisionPorcentaje } = req.body;
        const rolesValidos = ['admin_tienda', 'veterinario', 'groomer', 'recepcion_caja'];

        if (!nombre || !email || !password || !rolesValidos.includes(rol)) {
            return res.status(400).json({ success: false, message: 'Completa nombre, correo, contraseña y un rol válido.' });
        }
        if (String(password).length < 8) {
            return res.status(400).json({ success: false, message: 'La contraseña debe tener al menos 8 caracteres.' });
        }

        const emailLimpio = String(email).trim().toLowerCase();
        if (await User.findOne({ email: emailLimpio })) {
            return res.status(400).json({ success: false, message: 'Ya existe un usuario con ese correo.' });
        }

        const passwordHash = await User.hashPassword(password);
        const nuevo = await User.create({
            tenantId: req.tenantId,
            nombre: String(nombre).trim(),
            email: emailLimpio,
            passwordHash,
            rol,
            registroProfesional: String(registroProfesional || '').trim(),
            comisionPorcentaje: Number(comisionPorcentaje) || 0,
            activo: true
        });

        await registrarAuditoria(req, { accion: 'USER_CREATED', detalles: { email: nuevo.email, rol: nuevo.rol } });

        res.status(201).json({
            success: true,
            message: 'Miembro del equipo creado con éxito.',
            data: {
                _id: nuevo._id,
                nombre: nuevo.nombre,
                email: nuevo.email,
                rol: nuevo.rol,
                registroProfesional: nuevo.registroProfesional,
                comisionPorcentaje: nuevo.comisionPorcentaje,
                activo: nuevo.activo
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error creando usuario.' });
    }
});

// 8. ACTUALIZAR / DESACTIVAR USUARIO (REVOCA SESIÓN AL DESACTIVAR O CAMBIAR CLAVE)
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