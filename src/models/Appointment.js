const mongoose = require('mongoose');

const AppointmentSchema = new mongoose.Schema({
    tenantId: {
        type: String,
        required: true,
        index: true
    },
    petId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Pet',
        default: null
    },
    clienteTelefono: {
        type: String,
        required: true,
        trim: true,
        maxlength: 40
    },
    nombreCliente: {
        type: String,
        trim: true,
        maxlength: 100,
        default: ''
    },
    nombreMascota: {
        type: String,
        trim: true,
        maxlength: 80,
        default: ''
    },
    servicio: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    modulo: {
        type: String,
        enum: ['veterinaria', 'spa', 'guarderia', 'domicilios', 'general'],
        default: 'general'
    },
    profesionalId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    profesionalNombre: {
        type: String,
        trim: true,
        maxlength: 80,
        default: ''
    },
    fechaInicio: {
        type: Date,
        required: true
    },
    fechaFin: {
        type: Date,
        required: true
    },
    duracionMinutos: {
        type: Number,
        default: 30,
        min: 5,
        max: 480
    },
    estado: {
        type: String,
        enum: ['Pendiente', 'Confirmada', 'En Curso', 'Completada', 'Cancelada', 'No Asistió'],
        default: 'Confirmada'
    },
    origen: {
        type: String,
        enum: ['ia', 'manual'],
        default: 'ia'
    },
    notasIA: {
        type: String,
        trim: true,
        maxlength: 400,
        default: ''
    },
    creadoPor: {
        type: String,
        trim: true,
        maxlength: 80,
        default: 'Asistente IA'
    }
}, { timestamps: true });

AppointmentSchema.index({ tenantId: 1, fechaInicio: 1 });
AppointmentSchema.index({ tenantId: 1, profesionalId: 1, fechaInicio: 1 });

module.exports = mongoose.model('Appointment', AppointmentSchema);
