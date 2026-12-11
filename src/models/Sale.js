const mongoose = require('mongoose');

const SaleItemSchema = new mongoose.Schema({
    catalogItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem', required: true },
    nombre: { type: String, required: true, trim: true, maxlength: 140 },
    tipo: { type: String, enum: ['servicio', 'producto'], required: true },
    modulo: { type: String, default: 'shop' },

    // Unidad normal o venta al granel por gramos
    modoVenta: { type: String, enum: ['unidad', 'gramos'], default: 'unidad' },
    cantidad: { type: Number, required: true, min: 0.01 },       // unidades (o 1 si es gramos)
    gramosVendidos: { type: Number, default: 0, min: 0 },        // gramos descontados del bulto

    precioUnitarioBase: { type: Number, required: true, min: 0 }, // sin IVA (o precio por kilo si es gramos)
    impuestoAplicable: { type: Boolean, default: false },
    tasaIva: { type: Number, default: 0 },
    subtotalLinea: { type: Number, required: true, min: 0 },
    ivaLinea: { type: Number, required: true, min: 0 },
    totalLinea: { type: Number, required: true, min: 0 },

    // Comisión congelada del groomer / veterinario (calculada sobre base sin IVA)
    profesionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    profesionalNombre: { type: String, trim: true, default: '' },
    comisionPorcentaje: { type: Number, default: 0, min: 0, max: 100 },
    comisionMonto: { type: Number, default: 0, min: 0 }
}, { _id: false });

const SaleSchema = new mongoose.Schema({
    tenantId: { type: String, required: true, index: true },
    shiftId: { type: mongoose.Schema.Types.ObjectId, ref: 'CashShift', default: null, index: true },
    numeroRecibo: { type: String, required: true, trim: true },

    // Cliente / Mascota opcionales
    petId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pet', default: null },
    clienteNombre: { type: String, trim: true, maxlength: 100, default: 'Consumidor Final' },
    clienteTelefono: { type: String, trim: true, maxlength: 30, default: '' },
    nombreMascota: { type: String, trim: true, maxlength: 60, default: '' },

    items: { type: [SaleItemSchema], required: true },

    moneda: { type: String, enum: ['USD', 'COP'], default: 'USD' },
    subtotal: { type: Number, required: true, min: 0 },
    descuentoPorcentaje: { type: Number, default: 0, min: 0, max: 100 },
    descuentoMonto: { type: Number, default: 0, min: 0 },
    ivaTotal: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },

    metodoPago: {
        type: String,
        enum: ['efectivo', 'transferencia', 'tarjeta', 'otros'],
        default: 'efectivo'
    },
    montoRecibido: { type: Number, default: 0, min: 0 },
    vuelto: { type: Number, default: 0, min: 0 },
    referenciaPago: { type: String, trim: true, maxlength: 80, default: '' },
    notas: { type: String, trim: true, maxlength: 240, default: '' },

    cajeroId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    cajeroNombre: { type: String, required: true, trim: true },

    estado: { type: String, enum: ['completada', 'anulada'], default: 'completada', index: true },
    anuladaPor: { type: String, default: '' },
    motivoAnulacion: { type: String, trim: true, maxlength: 200, default: '' },
    anuladaEn: { type: Date, default: null }
}, { timestamps: true });

SaleSchema.index({ tenantId: 1, createdAt: -1 });
SaleSchema.index({ tenantId: 1, numeroRecibo: 1 }, { unique: true });

module.exports = mongoose.model('Sale', SaleSchema);