require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
const path = require('path');

const {
    helmetMiddleware,
    corsMiddleware,
    noSqlSanitize,
    generalApiLimiter
} = require('./src/middleware/security');

const authRoutes = require('./src/routes/authRoutes');
const tenantRoutes = require('./src/routes/tenantRoutes');
const catalogRoutes = require('./src/routes/catalogRoutes');
const dashboardRoutes = require('./src/routes/dashboardRoutes');
const whatsappRoutes = require('./src/routes/whatsappRoutes');

const Tenant = require('./src/models/Tenant');
const User = require('./src/models/User');
const { slugify } = require('./src/utils/crypto');

const app = express();
const PORT = process.env.PORT || 10000;

// 1. CONFIGURACIÓN DE PROXY (Vital para que el Rate Limit funcione por IP real en Render/Cloudflare)
app.set('trust proxy', 1);

// 2. ESCUDO PERIMETRAL DE SEGURIDAD
app.use(helmetMiddleware);
app.use(corsMiddleware);
app.use(cookieParser());

// Límite de 100KB para frenar ataques de memoria + captura rawBody solo para firmar Webhooks de Meta
app.use(express.json({
    limit: '100kb',
    verify: (req, res, buf) => {
        if (req.originalUrl && req.originalUrl.startsWith('/api/whatsapp/webhook')) {
            req.rawBody = buf;
        }
    }
}));

app.use(noSqlSanitize);

// Log limpio (sin imprimir jamás contraseñas, tokens ni cuerpos POST)
app.use((req, res, next) => {
    console.log(`📡 [${req.method}] ${req.path}`);
    next();
});

// 3. ARCHIVOS ESTÁTICOS DEL FRONTEND
app.use(express.static(path.join(__dirname, 'public')));

// 4. RUTAS DE LA API BLINDADAS
app.use('/api', generalApiLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/whatsapp', whatsappRoutes);

// 5. RUTAS PÚBLICAS DE SALUD Y PRIVACIDAD
app.get('/', (req, res) => res.redirect('/login'));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/superadmin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'superadmin.html')));
app.get('/panel', (req, res) => res.sendFile(path.join(__dirname, 'public', 'app-cliente.html')));
app.get('/c/:slug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'tienda.html')));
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

// 6. MANEJO GLOBAL DE ERRORES (Nunca expone stack traces al cliente)
app.use((err, req, res, next) => {
    console.error('🚨 Error no controlado:', err.message);
    if (err.message && err.message.includes('CORS')) {
        return res.status(403).json({ success: false, message: 'Origen no permitido.' });
    }
    res.status(500).json({ success: false, message: 'Error interno del servidor.' });
});

// 7. CONEXIÓN A MONGODB ATLAS + SEMILLA SEGURA INICIAL
async function inicializarDatosBase() {
    // A. Asegurar SuperAdmin inicial desde .env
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

    // B. Asegurar Tenant Demo actualizado con slug y marca blanca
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
        console.log('🐾 Tenant demo creado con marca blanca y slug: /c/clinica-spa-huellitas');
    } else if (!demoTenant.slug) {
        demoTenant.slug = slugify(demoTenant.nombreNegocio);
        await demoTenant.save();
        console.log(`🔧 Slug asignado al tenant existente: /c/${demoTenant.slug}`);
    }

    // C. Asegurar usuario dueño de prueba para entrar al panel de tienda
    const demoAdminEmail = 'admin@huellitas.demo';
    const existeDemoAdmin = await User.findOne({ email: demoAdminEmail });
    if (!existeDemoAdmin) {
        const passwordHash = await User.hashPassword('Huellitas#2026');
        await User.create({
            tenantId: demoTenant.tenantId,
            nombre: 'Dueño Huellitas',
            email: demoAdminEmail,
            passwordHash,
            rol: 'admin_tienda',
            activo: true
        });
        console.log(`🏪 Admin demo de tienda creado: ${demoAdminEmail} / Huellitas#2026`);
    }
}

mongoose.connect(process.env.MONGO_URI)
    .then(async () => {
        console.log('✅ Base de datos Multi-Tenant conectada con éxito');
        await inicializarDatosBase();

        app.listen(PORT, () => {
            console.log(`🚀 MascotasIADev blindado corriendo en http://localhost:${PORT}`);
        });
    })
    .catch(err => {
        console.error('❌ Error conectando a MongoDB:', err.message);
        process.exit(1);
    });