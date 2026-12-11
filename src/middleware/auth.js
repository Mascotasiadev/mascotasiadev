const jwt = require('jsonwebtoken');
const User = require('../models/User');

const COOKIE_NAME = 'mascotia_session';

function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('JWT_SECRET es obligatorio en producción');
    }
    return secret || 'dev_jwt_secret_solo_local_no_produccion';
}

function signAuthToken(user) {
    return jwt.sign(
        {
            userId: user._id.toString(),
            tenantId: user.tenantId || null,
            rol: user.rol,
            tv: user.tokenVersion || 0
        },
        getJwtSecret(),
        { expiresIn: '12h' }
    );
}

function setAuthCookie(res, token) {
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 12 * 60 * 60 * 1000
    });
}

function clearAuthCookie(res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax'
    });
}

async function requireAuth(req, res, next) {
    try {
        const token = req.cookies?.[COOKIE_NAME];
        if (!token) {
            return res.status(401).json({ success: false, message: 'Sesión requerida. Inicia sesión para continuar.' });
        }

        const decoded = jwt.verify(token, getJwtSecret());
        const user = await User.findById(decoded.userId)
            .select('_id tenantId nombre email rol activo registroProfesional tokenVersion')
            .lean();

        if (!user || !user.activo) {
            clearAuthCookie(res);
            return res.status(401).json({ success: false, message: 'Cuenta inactiva o sesión revocada.' });
        }

        // Revocación instantánea si se cambió contraseña o se cerraron todas las sesiones
        if ((decoded.tv || 0) !== (user.tokenVersion || 0)) {
            clearAuthCookie(res);
            return res.status(401).json({ success: false, message: 'Tu sesión fue cerrada por seguridad. Vuelve a ingresar.' });
        }

        req.user = user;
        next();
    } catch (error) {
        clearAuthCookie(res);
        return res.status(401).json({ success: false, message: 'Sesión expirada o inválida.' });
    }
}

function requireRole(...rolesPermitidos) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ success: false, message: 'No autenticado.' });
        }
        if (!rolesPermitidos.includes(req.user.rol)) {
            return res.status(403).json({ success: false, message: 'No tienes permisos para realizar esta acción.' });
        }
        next();
    };
}

function resolveTenantScope(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ success: false, message: 'No autenticado.' });
    }

    if (req.user.rol === 'superadmin') {
        req.tenantId = req.params.tenantId || req.query.tenantId || req.body?.tenantId || null;
        return next();
    }

    if (!req.user.tenantId) {
        return res.status(403).json({ success: false, message: 'Usuario sin negocio asignado.' });
    }

    if (req.params.tenantId && req.params.tenantId !== req.user.tenantId) {
        return res.status(403).json({ success: false, message: 'Acceso denegado a los datos de otro negocio.' });
    }

    req.tenantId = req.user.tenantId;
    next();
}

module.exports = {
    COOKIE_NAME,
    signAuthToken,
    setAuthCookie,
    clearAuthCookie,
    requireAuth,
    requireRole,
    resolveTenantScope
};