const mongoose = require('mongoose');

const VitalSignSchema = new mongoose.Schema({
    fecha: { type: Date, default: Date.now },
    temperaturaC: { type: Number, min: 30, max: 45, default: null },
    frecuenciaCardiaca: { type: Number, min: 0, max: 400, default: null }, // lpm
    frecuenciaRespiratoria: { type: Number, min: 0, max: 200, default: null }, // rpm
    pesoKg: { type: Number, min: 0, max: 200, default: null },
    mucosas: { type: String, trim: true, maxlength: 40, default: '' },
    hidratacion: { type: String, trim: true, maxlength: 40, default: '' },
    dolor: { type: Number, min: 0, max: 10, default: null },
    nota: { type: String, trim: true, maxlength: 300, default: '' },
    registradoPor: { type: String, trim: true, maxlength: 80, default: '' }
}, { _id: true });

const KardexDoseSchema = new mongoose.Schema({
    medicamento: { type: String, required: true, trim: true, maxlength: 120 },
    dosis: { type: String, required: true, trim: true, maxlength: 80 },
    via: {
        type: String,
        enum: ['Oral', 'IV', 'IM', 'SC', 'Tópica', 'Oftálmica', 'Fluido', 'Otro'],
        default: 'IV'
    },
    programadaPara: { type: Date, required: true },
    estado: {
        type: String,
        enum: ['pendiente', 'aplicada', 'omitida'],
        default: 'pendiente'
    },
    aplicadaEn: { type: Date, default: null },
    aplicadaPor: { type: String, trim: true, maxlength: 80, default: '' },
    observacion: { type: String, trim: true, maxlength: 200, default: '' }
}, { _id: true });

const HospitalizationSchema = new mongoose.Schema({
    tenantId: { type: String, required: true, index: true },
    petId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pet', required: true, index: true },

    // Snapshot para lectura rápida en tablero
    nombreMascota: { type: String, required: true, trim: true, maxlength: 80 },
    especie: { type: String, trim: true, maxlength: 30, default: 'perro' },
    raza: { type: String, trim: true, maxlength: 80, default: '' },
    fotoUrl: { type: String, default: '' },
    duenoNombre: { type: String, trim: true, maxlength: 80, default: '' },
    duenoTelefono: { type: String, trim: true, maxlength: 30, default: '' },

    tipo: {
        type: String,
        enum: ['hospitalizacion', 'cirugia', 'observacion', 'uci'],
        default: 'hospitalizacion'
    },
    jaula: { type: String, trim: true, maxlength: 40, default: 'Box 1' },
    motivoIngreso: { type: String, required: true, trim: true, maxlength: 240 },
    diagnosticoIngreso: { type: String, trim: true, maxlength: 500, default: '' },
    dietaEspecial: { type: String, trim: true, maxlength: 200, default: '' },
    alergias: { type: String, trim: true, maxlength: 240, default: '' },

    gravedad: {
        type: String,
        enum: ['estable', 'observacion', 'delicado', 'critico'],
        default: 'estable'
    },
    estado: {
        type: String,
        enum: ['internado', 'alta_medica', 'remitido', 'fallecido'],
        default: 'internado',
        index: true
    },

    veterinarioId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    veterinarioNombre: { type: String, trim: true, maxlength: 80, default: '' },

    fechaIngreso: { type: Date, default: Date.now },
    fechaAlta: { type: Date, default: null },
    resumenAlta: { type: String, trim: true, maxlength: 1000, default: '' },
    recomendacionesAlta: { type: String, trim: true, maxlength: 1000, default: '' },

    // Ficha quirúrgica opcional
    cirugia: {
        procedimiento: { type: String, trim: true, maxlength: 180, default: '' },
        cirujano: { type: String, trim: true, maxlength: 80, default: '' },
        anestesiologo: { type: String, trim: true, maxlength: 80, default: '' },
        protocoloAnestesico: { type: String, trim: true, maxlength: 400, default: '' },
        hallazgos: { type: String, trim: true, maxlength: 800, default: '' },
        horaInicio: { type: String, trim: true, maxlength: 20, default: '' },
        horaFin: { type: String, trim: true, maxlength: 20, default: '' }
    },

    signosVitales: { type: [VitalSignSchema], default: [] },
    kardex: { type: [KardexDoseSchema], default: [] }
}, { timestamps: true });

HospitalizationSchema.index({ tenantId: 1, estado: 1, fechaIngreso: -1 });
HospitalizationSchema.index({ tenantId: 1, petId: 1, fechaIngreso: -1 });

module.exports = mongoose.model('Hospitalization', HospitalizationSchema);
