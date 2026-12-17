const mongoose = require('mongoose');

const tenantSchema = new mongoose.Schema({
    tenantId: { type: String, required: true, unique: true, index: true },
    slug: { type: String, unique: true, sparse: true, lowercase: true, trim: true, index: true },
    nombreNegocio: { type: String, required: true, trim: true, maxlength: 100 },
    pais: { type: String, enum: ['EC', 'CO'], default: 'EC' },
    ciudad: { type: String, default: 'Quito, Ecuador', trim: true },
    direccion: { type: String, default: '', trim: true },
    telefonoWhatsAppPublico: { type: String, default: '', trim: true }, // Número normal para enlaces wa.me ($0 costo)
    emailContacto: { type: String, default: '', trim: true },

    // Configuración fiscal por negocio (true = cobra IVA según catálogo; false = negocio exento / RIMPE Popular)
    fiscal: {
        responsableIva: { type: Boolean, default: true }
    },

    // Medios de pago configurables por cada tienda
    bancos: {
        type: String,
        default: ''
    },

    // Horario operativo en hora local (UTC-5 EC/CO)
    horario: {
        apertura: { type: Number, default: 9, min: 0, max: 23 },
        cierre: { type: Number, default: 18, min: 1, max: 24 },
        diasLaborales: { type: [Number], default: [1, 2, 3, 4, 5, 6] } // 0=Dom, 1=Lun ... 6=Sáb
    },

    // Módulos activables de forma modular
    modulos: {
        vet: { type: Boolean, default: true },
        spa: { type: Boolean, default: true },
        shop: { type: Boolean, default: true },
        guarderia: { type: Boolean, default: false },
        domicilios: { type: Boolean, default: false }
    },

    // Personalización de Marca Blanca para el panel, recetas, PWA y portal /c/:slug
    branding: {
        logoUrl: { type: String, default: '' },
        logoPublicId: { type: String, default: '' },
        colorPrimario: { type: String, default: '#2563eb' },
        colorSecundario: { type: String, default: '#0f172a' },
        temaFondo: { type: String, enum: ['claro', 'calido', 'oscuro'], default: 'claro' },
        fuente: { type: String, enum: ['moderna', 'amigable', 'clasica'], default: 'moderna' },
        distribucion: {
            type: String,
            enum: ['chat_directo', 'boutique_tarjetas', 'tienda_hibrida'],
            default: 'boutique_tarjetas'
        },
        eslogan: { type: String, default: 'Cuidamos a tu mejor amigo como parte de nuestra familia', maxlength: 140 },
        mensajeBienvenida: { type: String, default: '¡Hola! 🐾 ¿En qué podemos ayudarte hoy con tu mascota?', maxlength: 220 }
    },

    // Motor de Mensajería Híbrido (WhatsApp Express $0 por defecto + Cloud API opcional)
    mensajeria: {
        modo: { type: String, enum: ['express', 'cloud_api'], default: 'express' },
        plantillas: {
            bienvenida_carnet: {
                type: String,
                maxlength: 400,
                default: '¡Hola {dueno}! 🐾 Aquí tienes el Carnet Digital privado de {mascota} en {clinica}: {link_carnet}'
            },
            recordatorio_cita: {
                type: String,
                maxlength: 400,
                default: 'Hola {dueno} 👋 Te recordamos la cita de {mascota} en {clinica} el {fecha} ({servicio}). ¡Te esperamos!'
            },
            recordatorio_vacuna: {
                type: String,
                maxlength: 400,
                default: 'Hola {dueno} 💉 A {mascota} le corresponde pronto su refuerzo de {vacuna} ({fecha}). Agenda en {clinica}: {link_portal}'
            },
            spa_listo: {
                type: String,
                maxlength: 400,
                default: '¡Hola {dueno}! ✨🐾 {mascota} ya está limpiecito/a, perfumado/a y listo/a para recoger en {clinica}.'
            },
            cliente_inactivo: {
                type: String,
                maxlength: 400,
                default: '¡Hola {dueno}! 🐾 En {clinica} extrañamos a {mascota}. Cuando gustes pasar por baño o chequeo, agenda aquí: {link_portal}'
            },
            promocion: {
                type: String,
                maxlength: 400,
                default: 'Hola {dueno} 🎉 Tenemos una promoción especial para {mascota} esta semana en {clinica}. Consulta aquí: {link_portal}'
            }
        }
    },

    // Plan y Facturación SaaS ($11.99 USD EC / $39.900 COP CO)
    plan: {
        tipo: { type: String, enum: ['emprendedor', 'pro_api'], default: 'emprendedor' },
        precioMensual: { type: Number, default: 11.99 },
        moneda: { type: String, enum: ['USD', 'COP'], default: 'USD' }
    },

    // Control de consumo de IA (Protege tus márgenes)
    iaControl: {
        conversacionesUsadas: { type: Number, default: 0, min: 0 },
        limiteMensual: { type: Number, default: 400, min: 0 },
        recargasExtra: { type: Number, default: 0, min: 0 },
        ultimoReinicio: { type: Date, default: Date.now }
    },

    // Canal Híbrido de WhatsApp (Opcional para clínicas medianas con su propia tarjeta en Meta)
    whatsappApi: {
        usaApiPropia: { type: Boolean, default: false },
        phoneNumberId: { type: String, default: '', trim: true },
        tokenCifrado: { type: String, default: '', select: false } // Cifrado con AES-256-GCM
    },

    erp: { type: String, default: 'Excel / CSV Manual' },
    activo: { type: Boolean, default: true },
    fechaCreacion: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('Tenant', tenantSchema);
