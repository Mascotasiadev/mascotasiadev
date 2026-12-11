const crypto = require('crypto');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');

const IS_PROD = process.env.NODE_ENV === 'production';

// 1. CABECERAS HTTP SEGURAS (Helmet)
const helmetMiddleware = helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                "'unsafe-inline'",
                "'unsafe-eval'",
                "https://cdn.tailwindcss.com",
                "https://challenges.cloudflare.com"
            ],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://cdnjs.cloudflare.com",
                "https://fonts.googleapis.com"
            ],
            fontSrc: [
                "'self'",
                "https://cdnjs.cloudflare.com",
                "https://fonts.gstatic.com",
                "data:"
            ],
            imgSrc: [
                "'self'",
                "data:",
                "blob:",
                "https://res.cloudinary.com",
                "https://*.r2.dev"
            ],
            connectSrc: [
                "'self'",
                "https://challenges.cloudflare.com",
                "https://mascotasiadev.onrender.com"
            ],
            frameSrc: ["https://challenges.cloudflare.com"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"]
        }
    }
});

// 2. CORS RESTRICTIVO
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://localhost:10000,https://mascotasiadev.onrender.com')
    .split(',')
    .map(o => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

const corsMiddleware = cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) {
            return callback(null, true);
        }
        return callback(new Error('Origen bloqueado por política CORS'));
    },
    credentials: true
});

// 3. PROTECCIÓN ANTI-CSRF POR VERIFICACIÓN DE ORIGIN/REFERER EN ESCRITURAS
function verifySameOrigin(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.path.startsWith('/whatsapp/webhook')) return next(); // Servidor de Meta

    const origin = req.headers.origin ? req.headers.origin.replace(/\/$/, '') : '';
    if (origin && !allowedOrigins.includes(origin)) {
        return res.status(403).json({ success: false, message: 'Petición bloqueada (origen no autorizado).' });
    }

    if (!origin && req.headers.referer) {
        const refOk = allowedOrigins.some(ao => req.headers.referer.startsWith(ao));
        if (!refOk) {
            return res.status(403).json({ success: false, message: 'Petición bloqueada (referer inválido).' });
        }
    }

    next();
}

// 4. SANITIZADOR ANTI-INYECCIÓN NOSQL (Express 5 safe)
function limpiarObjetoNoSQL(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
        obj.forEach(item => limpiarObjetoNoSQL(item));
        return;
    }
    for (const key of Object.keys(obj)) {
        if (key.startsWith('$') || key.includes('.')) {
            delete obj[key];
        } else if (typeof obj[key] === 'object' && obj[key] !== null) {
            limpiarObjetoNoSQL(obj[key]);
        }
    }
}

function tieneClavesPeligrosas(obj) {
    if (!obj || typeof obj !== 'object') return false;
    for (const key of Object.keys(obj)) {
        if (key.startsWith('$') || key.includes('.')) return true;
        if (typeof obj[key] === 'object' && tieneClavesPeligrosas(obj[key])) return true;
    }
    return false;
}

function noSqlSanitize(req, res, next) {
    if (tieneClavesPeligrosas(req.query)) {
        return res.status(400).json({ success: false, message: 'Parámetros de consulta inválidos.' });
    }
    limpiarObjetoNoSQL(req.body);
    limpiarObjetoNoSQL(req.params);
    next();
}

// 5. LÍMITES DE VELOCIDAD ANTI-BOTS
const generalApiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Demasiadas peticiones. Intenta en un minuto.' }
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Demasiados intentos de acceso. Espera 15 minutos.' }
});

const publicChatMinuteLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 8,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Estás enviando mensajes muy rápido. Espera unos segundos.' }
});

const publicChatDailyLimiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Límite diario de chat alcanzado. Escríbenos directo por WhatsApp.' }
});

const qrScanLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Demasiados escaneos desde esta conexión.' }
});

// 6. VERIFICACIÓN CRIPTOGRÁFICA DE WEBHOOK META (FAIL-CLOSED EN PRODUCCIÓN)
function verifyMetaSignature(req, res, next) {
    const appSecret = process.env.META_APP_SECRET;
    if (!appSecret) {
        if (IS_PROD) {
            console.error('🚨 META_APP_SECRET no configurado en producción. Webhook rechazado (Fail-Closed).');
            return res.sendStatus(403);
        }
        console.warn('⚠️ META_APP_SECRET no configurado (solo permitido en desarrollo local).');
        return next();
    }

    const signature = req.headers['x-hub-signature-256'];
    if (!signature || !req.rawBody) {
        return res.sendStatus(403);
    }

    const expectedHash = 'sha256=' + crypto
        .createHmac('sha256', appSecret)
        .update(req.rawBody)
        .digest('hex');

    const sigBuffer = Buffer.from(signature);
    const expBuffer = Buffer.from(expectedHash);

    if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) {
        console.warn('🚨 Firma de Webhook Meta inválida. Petición rechazada.');
        return res.sendStatus(403);
    }

    next();
}

// 7. VALIDACIÓN DE CLOUDFLARE TURNSTILE (Anti-Bot invisible)
async function verifyTurnstileToken(token, remoteIp) {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) return true; // Se activa automáticamente al configurar TURNSTILE_SECRET_KEY en Render
    if (!token) return false;

    try {
        const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                secret,
                response: String(token),
                remoteip: remoteIp || ''
            })
        });
        const data = await res.json();
        return data.success === true;
    } catch (err) {
        console.error('❌ Error validando Turnstile:', err.message);
        return false;
    }
}

module.exports = {
    helmetMiddleware,
    corsMiddleware,
    verifySameOrigin,
    noSqlSanitize,
    generalApiLimiter,
    authLimiter,
    publicChatMinuteLimiter,
    publicChatDailyLimiter,
    qrScanLimiter,
    verifyMetaSignature,
    verifyTurnstileToken
};