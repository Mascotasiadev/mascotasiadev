const mongoose = require('mongoose');

const CashMovementSchema = new mongoose.Schema({
    tipo: { type: String, enum: ['ingreso_extra', 'egreso'], required: true },
    monto: { type: Number, required: true, min: 0.01 },
    motivo: { type: String, required: true, trim: true, maxlength: 180 },
    registradoPor: { type: String, required: true, trim: true },
    fecha: { type: Date, default: Date.now }
}, { _id: true });

const CashShiftSchema = new mongoose.Schema({
    tenantId: { type: String, required: true, index: true },
    estado: { type: String, enum: ['abierta', 'cerrada'], default: 'abierta', index: true },
    moneda: { type: String, enum: ['USD', 'COP'], default: 'USD' },

    abiertaPorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    abiertaPorNombre: { type: String, required: true, trim: true },
    fechaApertura: { type: Date, default: Date.now },
    montoInicial: { type: Number, required: true, min: 0, default: 0 },

    movimientos: { type: [CashMovementSchema], default: [] },

    // Resumen congelado al momento del cierre
    cerradaPorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    cerradaPorNombre: { type: String, default: '' },
    fechaCierre: { type: Date, default: null },

    resumenCierre: {
        cantidadVentas: { type: Number, default: 0 },
        ventasEfectivo: { type: Number, default: 0 },
        ventasTransferencia: { type: Number, default: 0 },
        ventasTarjeta: { type: Number, default: 0 },
        ventasOtros: { type: Number, default: 0 },
        totalVentas: { type: Number, default: 0 },
        totalIngresosExtra: { type: Number, default: 0 },
        totalEgresos: { type: Number, default: 0 },
        efectivoEsperado: { type: Number, default: 0 },
        efectivoContado: { type: Number, default: 0 },
        diferencia: { type: Number, default: 0 }
    },
    notasCierre: { type: String, trim: true, maxlength: 300, default: '' }
}, { timestamps: true });

CashShiftSchema.index({ tenantId: 1, estado: 1, fechaApertura: -1 });

module.exports = mongoose.model('CashShift', CashShiftSchema);