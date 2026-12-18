require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
const path = require('path');

if (process.env.NODE_ENV === 'production') {
    const obligatorias = ['MONGO_URI', 'JWT_SECRET', 'ENCRYPTION_KEY', 'GEMINI_API_KEY', 'META_VERIFY_TOKEN'];
    const faltantes = obligatorias.filter(k => !process.env[k] || process.env[k].trim().length < 8);
    if (faltantes.length > 0) {
        console.error('🚨 ARRANQUE DETENIDO (Fail-Closed). Faltan variables seguras en Render:', faltantes.join(', '));
        process.exit(1);
    }
}

const {
    helmetMiddleware,
    corsMiddleware,
    verifySameOrigin,
    noSqlSanitize,
    generalApiLimiter
} = require('./src/middleware/security');

const authRoutes = require('./src/routes/authRoutes');
const tenantRoutes = require('./src/routes/tenantRoutes');
const catalogRoutes = require('./src/routes/catalogRoutes');
const dashboardRoutes = require('./src/routes/dashboardRoutes');
const whatsappRoutes = require('./src/routes/whatsappRoutes');
const petRoutes = require('./src/routes/petRoutes');
const spaRoutes = require('./src/routes/spaRoutes');
const posRoutes = require('./src/routes/posRoutes');
const agendaRoutes = require('./src/routes/agendaRoutes');
const hospitalRoutes = require('./src/routes/hospitalRoutes');
const labRoutes = require('./src/routes/labRoutes');

const Tenant = require('./src/models/Tenant');
const User = require('./src/models/User');
const Pet = require('./src/models/Pet');
const { slugify } = require('./src/utils/crypto');

const app = express();
const PORT = process.env.PORT || 10000;

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// 1. ESCUDO PERIMETRAL
app.use(helmetMiddleware);
app.use(corsMiddleware);
app.use(cookieParser());

app.use((req, res, next) => {
    console.log(`📡 [${req.method}] ${req.path}`);
    next();
});

// Ruta aislada de Laboratorio e Imágenes (permite hasta 6MB para Rx/PDFs en Cloudinary sin relajar el resto del servidor)
app.use(
    '/api/labs',
    express.json({ limit: '6mb' }),
    noSqlSanitize,
    generalApiLimiter,
    verifySameOrigin,
    labRoutes
);

app.use(express.json({
    limit: '150kb',
    verify: (req, res, buf) => {
        if (req.originalUrl && req.originalUrl.startsWith('/api/whatsapp/webhook')) {
            req.rawBody = buf;
        }
    }
}));

app.use(noSqlSanitize);

// 2. SERVICE WORKER + ÍCONO Y MANIFIESTOS PWA MARCA BLANCA
app.get('/sw.js', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});

app.get('/pwa-icon.svg', (req, res) => {
    const rawColor = String(req.query.color || '#2563eb').trim();
    const color = /^#[0-9A-Fa-f]{6}$/.test(rawColor) ? rawColor : '#2563eb';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
        <rect width="512" height="512" rx="112" fill="${color}"/>
        <g fill="#ffffff">
            <circle cx="164" cy="196" r="40"/>
            <circle cx="256" cy="152" r="42"/>
            <circle cx="348" cy="196" r="40"/>
            <circle cx="128" cy="284" r="34"/>
            <path d="M256 232c-56 0-104 48-104 100 0 36 28 58 62 58 18 0 30-6 42-6s24 6 42 6c34 0 62-22 62-58 0-52-48-100-104-100z"/>
        </g>
    </svg>`;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.status(200).send(svg);
});

app.get('/c/:slug/manifest.json', async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const tenant = await Tenant.findOne({ slug }).select('nombreNegocio slug branding').lean();
        const nombre = tenant?.nombreNegocio || 'MascotasIA';
        const color = /^#[0-9A-Fa-f]{6}$/.test(tenant?.branding?.colorPrimario || '') ? tenant.branding.colorPrimario : '#2563eb';

        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.status(200).json({
            name: nombre,
            short_name: nombre.slice(0, 16),
            description: tenant?.branding?.eslogan || 'Citas, catálogo y atención 24/7 para tu mascota.',
            start_url: `/c/${encodeURIComponent(slug)}`,
            scope: `/c/${encodeURIComponent(slug)}`,
            display: 'standalone',
            background_color: '#ffffff',
            theme_color: color,
            icons: [{
                src: `/pwa-icon.svg?color=${encodeURIComponent(color)}`,
                sizes: 'any',
                type: 'image/svg+xml',
                purpose: 'any maskable'
            }]
        });
    } catch (_) {
        res.sendStatus(404);
    }
});

app.get('/mi-mascota/:token/manifest.json', async (req, res) => {
    try {
        const token = String(req.params.token || '').trim().toLowerCase();
        if (!/^[a-f0-9]{48}$/.test(token)) return res.sendStatus(404);

        const pet = await Pet.findOne({ ownerAccessToken: token, activo: true }).select('nombre tenantId').lean();
        if (!pet) return res.sendStatus(404);

        const tenant = await Tenant.findOne({ tenantId: pet.tenantId }).select('nombreNegocio branding').lean();
        const color = /^#[0-9A-Fa-f]{6}$/.test(tenant?.branding?.colorPrimario || '') ? tenant.branding.colorPrimario : '#2563eb';

        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.status(200).json({
            name: `Carnet de ${pet.nombre} · ${tenant?.nombreNegocio || 'MascotasIA'}`,
            short_name: pet.nombre.slice(0, 14),
            description: 'Carnet digital de vacunas, citas, recetas y placa QR.',
            start_url: `/mi-mascota/${token}`,
            scope: `/mi-mascota/${token}`,
            display: 'standalone',
            background_color: '#f1f5f9',
            theme_color: color,
            icons: [{
                src: `/pwa-icon.svg?color=${encodeURIComponent(color)}`,
                sizes: 'any',
                type: 'image/svg+xml',
                purpose: 'any maskable'
            }]
        });
    } catch (_) {
        res.sendStatus(404);
    }
});

// 3. ESTÁTICOS Y RUTAS DE PANTALLAS
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => res.redirect('/login'));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/superadmin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'superadmin.html')));
app.get('/panel', (req, res) => res.render('panel'));
app.get('/c/:slug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'tienda.html')));
app.get('/p/:codigo', (req, res) => res.sendFile(path.join(__dirname, 'public', 'placa-qr.html')));
app.get('/mi-mascota/:token', (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'carnet.html'));
});

// 4. API BLINDADA (Rate Limit + Anti-CSRF)
app.use('/api', generalApiLimiter);
app.use('/api', verifySameOrigin);
app.use('/api/auth', authRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/pets', petRoutes);
app.use('/api/spa', spaRoutes);
app.use('/api/pos', posRoutes);
app.use('/api/agenda', agendaRoutes);
app.use('/api/hospital', hospitalRoutes);

app.get('/api/health', (req, res) => {
    res.status(200).json({ status: 'ok', service: 'MascotasIADev', timestamp: new Date().toISOString() });
});

app.get('/privacidad', (req, res) => {
    res.status(200).send(`
        <!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Privacidad - MascotasIADev</title></head>
        <body style="font-family:sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#1e293b;">
            <h1>Política de Privacidad y Términos de Servicio</h1>
            <p>MascotasIADev protege la información de cada veterinaria, pet shop, peluquería y sus clientes bajo aislamiento estricto multi-tenant.</p>
        </body></html>
    `);
});

app.use((err, req, res, next) => {
    console.error('🚨 Error no controlado:', err.message);
    if (err.message && err.message.includes('CORS')) {
        return res.status(403).json({ success: false, message: 'Origen no permitido.' });
    }
    if (err.type === 'entity.too.large') {
        return res.status(413).json({ success: false, message: 'El archivo adjunto excede el tamaño máximo permitido.' });
    }
    res.status(500).json({ success: false, message: 'Error interno del servidor.' });
});

// 5. SEMILLA SEGURA INICIAL
async function inicializarDatosBase() {
    const superEmail = (process.env.SUPERADMIN_EMAIL || 'superadmin@mascotasia.demo').trim().toLowerCase();
    const superPass = process.env.SUPERADMIN_PASSWORD || 'SuperAdmin#2026!';

    const existeSuper = await User.findOne({ rol: 'superadmin' });
    if (!existeSuper) {
        const passwordHash = await User.hashPassword(superPass);
        await User.create({
            tenantId: null,
            nombre: 'SuperAdmin Master',
            email: superEmail,
            passwordHash,
            rol: 'superadmin',
            activo: true
        });
        console.log(`👑 SuperAdmin inicial creado: ${superEmail}`);
    }

    const demoTenantId = process.env.WHATSAPP_PHONE_ID || '1433813413148961';
    let demoTenant = await Tenant.findOne({ tenantId: demoTenantId });
    if (!demoTenant) {
        demoTenant = await Tenant.create({
            tenantId: demoTenantId,
            slug: 'clinica-spa-huellitas',
            nombreNegocio: 'Clínica & Spa Huellitas',
            pais: 'EC',
            ciudad: 'Quito, Ecuador',
            telefonoWhatsAppPublico: '593983881967',
            fiscal: { responsableIva: true },
            bancos: 'Banco Pichincha Cta. Corriente #2100456789 · Envíanos el comprobante por aquí.',
            modulos: { vet: true, spa: true, shop: true, guarderia: true, domicilios: true },
            mensajeria: { modo: 'express' },
            erp: 'Excel / CSV Manual',
            activo: true
        });
        console.log('🐾 Tenant demo creado: /c/clinica-spa-huellitas');
    } else if (!demoTenant.slug) {
        demoTenant.slug = slugify(demoTenant.nombreNegocio);
        await demoTenant.save();
    }

    const demoAdminEmail = 'admin@huellitas.demo';
    if (!(await User.findOne({ email: demoAdminEmail }))) {
        const passwordHash = await User.hashPassword('Huellitas#2026');
        await User.create({
            tenantId: demoTenant.tenantId,
            nombre: 'Dueño Huellitas',
            email: demoAdminEmail,
            passwordHash,
            rol: 'admin_tienda',
            activo: true
        });
        console.log(`🏪 Admin demo creado: ${demoAdminEmail}`);
    }
}

mongoose.connect(process.env.MONGO_URI)
    .then(async () => {
        console.log('✅ Base de datos Multi-Tenant conectada con éxito');
        await inicializarDatosBase();

        app.listen(PORT, () => {
            console.log(`🚀 MascotasIADev blindado (v5.2) corriendo en http://localhost:${PORT}`);
        });
    })
    .catch(err => {
        console.error('❌ Error conectando a MongoDB:', err.message);
        process.exit(1);
    });
