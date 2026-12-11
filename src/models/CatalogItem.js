const mongoose = require('mongoose');

const CatalogItemSchema = new mongoose.Schema({
    tenantId: {
        type: String,
        required: true,
        index: true
    },
    tipo: {
        type: String,
        enum: ['servicio', 'producto'],
        default: 'servicio'
    },
    modulo: {
        type: String,
        enum: ['veterinaria', 'spa', 'shop', 'guarderia'],
        required: true
    },
    sku: {
        type: String,
        trim: true,
        default: ''
    },
    nombre: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    // Sinónimos para que la IA entienda jerga de clientes (ej. ["RM", "escáner", "resonancia"])
    sinonimos: {
        type: [String],
        default: []
    },
    descripcionCorta: {
        type: String,
        trim: true,
        maxlength: 300,
        default: ''
    },
    // Preparación previa que la IA avisa al agendar (ej. "Ayuno de 8 horas")
    requisitosPrevios: {
        type: String,
        trim: true,
        maxlength: 300,
        default: ''
    },
    precio: {
        type: Number,
        required: true,
        min: 0
    },
    costoCompra: {
        type: Number,
        default: 0,
        min: 0
    },
    impuestoAplicable: {
        type: Boolean,
        default: true // false = Exento 0% (médico/alimentos base), true = Gravado 15% EC / 19% CO
    },
    requiereCita: {
        type: Boolean,
        default: true // false para ventas de Pet Shop o toma rápida sin bloqueo de agenda
    },
    duracionMinutos: {
        type: Number,
        default: 30,
        min: 5,
        max: 480
    },
    comisionPorcentaje: {
        type: Number,
        default: 0,
        min: 0,
        max: 100
    },
    // Control de inventario normal + venta fraccionada (bulto -> kilos/gramos) + caducidad
    inventario: {
        controlarStock: { type: Boolean, default: false },
        stockActual: { type: Number, default: 0 },
        stockMinimo: { type: Number, default: 3 },
        esFraccionado: { type: Boolean, default: false }, // true para bultos vendidos al peso
        pesoPorBultoGramos: { type: Number, default: 0 }, // ej. 20000 para bulto de 20kg
        gramosDisponibles: { type: Number, default: 0 },
        precioPorKilo: { type: Number, default: 0 },
        fechaVencimientoLote: { type: Date, default: null },
        proveedorNombre: { type: String, trim: true, default: '' }
    },
    notasInternas: {
        type: String,
        trim: true,
        maxlength: 300,
        default: '' // Solo visible para el equipo, jamás se muestra al cliente
    },
    activo: {
        type: Boolean,
        default: true
    }
}, { timestamps: true });

CatalogItemSchema.index({ tenantId: 1, modulo: 1, activo: 1 });

module.exports = mongoose.model('CatalogItem', CatalogItemSchema);