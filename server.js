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

const Tenant = require('./src/models/Tenant');
const User = require('./src/models/User');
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

app.use(express.json({
    limit: '150kb',
    verify: (req, res, buf) => {
        if (req.originalUrl && req.originalUrl.startsWith('/api/whatsapp/webhook')) {
            req.rawBody = buf;
        }
    }
}));

app.use(noSqlSanitize);

app.use((req, res, next) => {
    console.log(`📡 [${req.method}] ${req.path}`);
    next();
});

// 2. ESTÁTICOS Y RUTAS DE PANTALLAS
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => res.redirect('/login'));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/superadmin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'superadmin.html')));
app.get('/panel', (req, res) => res.render('panel'));
app.get('/c/:slug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'tienda.html')));
app.get('/p/:codigo', (req, res) => res.sendFile(path.join(__dirname, 'public', 'placa-qr.html')));
app.get('/mi-mascota/:token', (req, res) => {
    // Evita que el token privado se filtre en cabeceras Referer al abrir WhatsApp o Google Maps
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'public', 'carnet.html'));
});

// 3. API BLINDADA (Rate Limit + Anti-CSRF)
app.use('/api', generalApiLimiter);
app.use('/api', verifySameOrigin);
app.use('/api/auth', authRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/pets', petRoutes);
app.use('/api/spa', spaRoutes);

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
    res.status(500).json({ success: false, message: 'Error interno del servidor.' });
});

// 4. SEMILLA SEGURA INICIAL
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
            bancos: 'Banco Pichincha Cta. Corriente #2100456789 · Envíanos el comprobante por aquí.',
            modulos: { vet: true, spa: true, shop: true, guarderia: true, domicilios: true },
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
            console.log(`🚀 MascotasIADev blindado (v3.5) corriendo en http://localhost:${PORT}`);
        });
    })
    .catch(err => {
        console.error('❌ Error conectando a MongoDB:', err.message);
        process.exit(1);
    });