const mongoose = require('mongoose');

const SpaTicketSchema = new mongoose.Schema({
    tenantId: { type: String, required: true, index: true },
    petId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pet', default: null },
    nombreMascota: { type: String, required: true, trim: true, maxlength: 60 },
    especieRaza: { type: String, trim: true, maxlength: 80, default: '' },
    nombreDueno: { type: String, required: true, trim: true, maxlength: 80 },
    telefonoDueno: { type: String, required: true, trim: true, maxlength: 30 },
    servicio: { type: String, required: true, trim: true, maxlength: 120 },
    groomerNombre: { type: String, trim: true, maxlength: 80, default: 'Sin asignar' },
    estado: {
        type: String,
        enum: ['espera', 'bano', 'secado_corte', 'listo', 'entregado'],
        default: 'espera',
        index: true
    },
    duracionEstimadaMin: { type: Number, min: 15, max: 360, default: 60 },
    horaIngreso: { type: Date, default: Date.now },
    horaListo: { type: Date, default: null },
    horaEntrega: { type: Date, default: null },
    notas: { type: String, trim: true, maxlength: 240, default: '' }
}, { timestamps: true });

SpaTicketSchema.index({ tenantId: 1, estado: 1, horaIngreso: -1 });

module.exports = mongoose.model('SpaTicket', SpaTicketSchema);