const crypto = require('crypto');
const mongoose = require('mongoose');

const VaccineSchema = new mongoose.Schema({
    nombre: { type: String, required: true, trim: true, maxlength: 100 },
    fechaAplicacion: { type: Date, required: true, default: Date.now },
    proximaDosis: { type: Date, default: null },
    lote: { type: String, trim: true, maxlength: 60, default: '' },
    veterinario: { type: String, trim: true, maxlength: 80, default: '' },
    notas: { type: String, trim: true, maxlength: 200, default: '' }
}, { _id: true });

const ClinicalRecordSchema = new mongoose.Schema({
    fecha: { type: Date, default: Date.now },
    motivo: { type: String, required: true, trim: true, maxlength: 180 },
    pesoKg: { type: Number, min: 0, max: 200, default: null },
    temperaturaC: { type: Number, min: 30, max: 45, default: null },
    diagnostico: { type: String, trim: true, maxlength: 600, default: '' },
    tratamiento: { type: String, trim: true, maxlength: 1200, default: '' },
    recetaIA: { type: String, trim: true, maxlength: 2000, default: '' },
    veterinarioNombre: { type: String, trim: true, maxlength: 80, default: '' },
    registroProfesional: { type: String, trim: true, maxlength: 80, default: '' },
    consentimiento: {
        titulo: { type: String, trim: true, maxlength: 120, default: '' },
        firmanteNombre: { type: String, trim: true, maxlength: 80, default: '' },
        firmaBase64: { type: String, default: '' },
        fechaFirma: { type: Date, default: null }
    }
}, { _id: true });

const LabExamSchema = new mongoose.Schema({
    fecha: { type: Date, default: Date.now },
    categoria: {
        type: String,
        enum: ['hemograma', 'quimica', 'uroanalisis', 'coprologico', 'radiografia', 'ecografia', 'citologia', 'otro'],
        default: 'hemograma'
    },
    titulo: { type: String, required: true, trim: true, maxlength: 140 },
    laboratorioExterno: { type: String, trim: true, maxlength: 100, default: '' },
    estado: {
        type: String,
        enum: ['pendiente', 'normal', 'alterado', 'critico'],
        default: 'normal'
    },
    resultadoResumen: { type: String, trim: true, maxlength: 1500, default: '' },
    interpretacion: { type: String, trim: true, maxlength: 800, default: '' },
    archivoUrl: { type: String, default: '' },
    archivoPublicId: { type: String, default: '' },
    archivoResourceType: { type: String, enum: ['image', 'raw', ''], default: '' },
    archivoTipo: { type: String, enum: ['ninguno', 'imagen', 'pdf'], default: 'ninguno' },
    archivoNombre: { type: String, trim: true, maxlength: 120, default: '' },
    visibleEnCarnet: { type: Boolean, default: true },
    veterinarioNombre: { type: String, trim: true, maxlength: 80, default: '' }
}, { _id: true });

const PetSchema = new mongoose.Schema({
    tenantId: { type: String, required: true, index: true },
    qrCode: { type: String, required: true, unique: true, uppercase: true, trim: true },

    // Token criptográfico privado del dueño (192 bits) - distinto al QR público y revocable
    ownerAccessToken: {
        type: String,
        unique: true,
        sparse: true,
        default: () => crypto.randomBytes(24).toString('hex')
    },
    ownerLookupFails: { type: Number, default: 0 },
    ownerLookupLockedUntil: { type: Date, default: null },

    // Datos de la mascota
    nombre: { type: String, required: true, trim: true, maxlength: 60 },
    especie: {
        type: String,
        enum: ['perro', 'gato', 'ave', 'roedor', 'otro'],
        default: 'perro'
    },
    raza: { type: String, trim: true, maxlength: 80, default: 'Mestizo' },
    sexo: { type: String, enum: ['macho', 'hembra', 'desconocido'], default: 'desconocido' },
    esterilizado: { type: Boolean, default: false },
    color: { type: String, trim: true, maxlength: 60, default: '' },
    pesoKg: { type: Number, min: 0, max: 200, default: null },
    fechaNacimiento: { type: Date, default: null },
    alergias: { type: String, trim: true, maxlength: 240, default: '' },
    condicionesMedicas: { type: String, trim: true, maxlength: 240, default: '' },
    fotoUrl: { type: String, default: '' },

    // Datos del dueño
    dueno: {
        nombre: { type: String, required: true, trim: true, maxlength: 80 },
        telefono: { type: String, required: true, trim: true, maxlength: 30 },
        email: { type: String, trim: true, lowercase: true, maxlength: 120, default: '' },
        direccion: { type: String, trim: true, maxlength: 160, default: '' }
    },

    // Placa QR Inteligente y Modo Perdido
    modoPerdido: {
        activo: { type: Boolean, default: false },
        mensajeAlerta: { type: String, trim: true, maxlength: 240, default: '' },
        recompensa: { type: String, trim: true, maxlength: 80, default: '' },
        activadoEn: { type: Date, default: null },
        ultimoEscaneoGps: {
            lat: { type: Number, default: null },
            lng: { type: Number, default: null },
            fecha: { type: Date, default: null },
            telefonoReportante: { type: String, trim: true, maxlength: 30, default: '' },
            notaReportante: { type: String, trim: true, maxlength: 200, default: '' }
        }
    },

    vacunas: { type: [VaccineSchema], default: [] },
    consultas: { type: [ClinicalRecordSchema], default: [] },
    laboratorio: { type: [LabExamSchema], default: [] },
    activo: { type: Boolean, default: true }
}, { timestamps: true });

PetSchema.index({ tenantId: 1, nombre: 1 });
PetSchema.index({ tenantId: 1, 'dueno.telefono': 1 });

module.exports = mongoose.model('Pet', PetSchema);
