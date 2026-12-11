const crypto = require('crypto');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');

// 1. CABECERAS HTTP SEGURAS (Helmet adaptado a Tailwind, FontAwesome, Fonts y Cloudinary)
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

// 2. CORS RESTRICTIVO (Solo dominios autorizados)
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:10000,https://mascotasiadev.onrender.com')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);

const corsMiddleware = cors({
    origin: (origin, callback) => {
        // Permite peticiones del mismo servidor, apps móviles o webhooks sin header Origin
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(new Error('Origen bloqueado por política CORS'));
    },
    credentials: true
});

// 3. SANITIZADOR ANTI-INYECCIÓN NOSQL (100% compatible con Express 5)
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

// 4. LÍMITES DE VELOCIDAD ANTI-BOTS Y ANTI-SPAM (RATE LIMITING)
const generalApiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Demasiadas peticiones. Intenta en un minuto.' }
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Demasiados intentos de acceso. Espera 15 minutos.' }
});

// Escudo directo contra bots que intentan quemar tu saldo de Gemini en /c/:slug
const publicChatMinuteLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Estás enviando mensajes demasiado rápido. Espera unos segundos.' }
});

const publicChatDailyLimiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000, // 24 horas
    max: 35,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Límite diario de chat alcanzado. Escribe directamente al WhatsApp de la tienda.' }
});

const qrScanLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 minutos
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Demasiados escaneos desde esta conexión.' }
});

// 5. VERIFICACIÓN CRIPTOGRÁFICA DE WEBHOOK DE META (x-hub-signature-256)
function verifyMetaSignature(req, res, next) {
    const appSecret = process.env.META_APP_SECRET;
    if (!appSecret) {
        // Si aún no configuras META_APP_SECRET en pruebas locales, avisa pero deja pasar
        console.warn('⚠️ META_APP_SECRET no configurado. Actívalo en Render antes de conectar WhatsApp Cloud API.');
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

// 6. VALIDACIÓN DE CLOUDFLARE TURNSTILE (Anti-Bot invisible para chat público)
async function verifyTurnstileToken(token, remoteIp) {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) return true; // Modo local sin Turnstile configurado todavía
    if (!token) return false;

    try {
        const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                secret,
                response: token,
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
    noSqlSanitize,
    generalApiLimiter,
    authLimiter,
    publicChatMinuteLimiter,
    publicChatDailyLimiter,
    qrScanLimiter,
    verifyMetaSignature,
    verifyTurnstileToken
};