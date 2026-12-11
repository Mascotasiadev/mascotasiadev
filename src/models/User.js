const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const UserSchema = new mongoose.Schema({
    tenantId: {
        type: String,
        index: true,
        default: null
    },
    nombre: {
        type: String,
        required: true,
        trim: true,
        maxlength: 80
    },
    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true,
        maxlength: 120
    },
    passwordHash: {
        type: String,
        required: true,
        select: false
    },
    rol: {
        type: String,
        enum: ['superadmin', 'admin_tienda', 'veterinario', 'groomer', 'recepcion_caja'],
        required: true
    },
    registroProfesional: {
        type: String,
        trim: true,
        default: ''
    },
    comisionPorcentaje: {
        type: Number,
        default: 0,
        min: 0,
        max: 100
    },
    activo: {
        type: Boolean,
        default: true
    },
    // Al incrementar tokenVersion se revocan de inmediato TODAS las sesiones abiertas
    tokenVersion: {
        type: Number,
        default: 0
    },
    intentosFallidos: {
        type: Number,
        default: 0
    },
    bloqueadoHasta: {
        type: Date,
        default: null
    },
    ultimoAcceso: {
        type: Date,
        default: null
    }
}, { timestamps: true });

UserSchema.statics.hashPassword = async function (plainPassword) {
    const salt = await bcrypt.genSalt(12);
    return bcrypt.hash(String(plainPassword), salt);
};

UserSchema.methods.compararPassword = async function (plainPassword) {
    return bcrypt.compare(String(plainPassword), this.passwordHash);
};

UserSchema.methods.estaBloqueado = function () {
    return Boolean(this.bloqueadoHasta && this.bloqueadoHasta > new Date());
};

UserSchema.methods.registrarIntentoFallido = async function () {
    this.intentosFallidos = (this.intentosFallidos || 0) + 1;
    if (this.intentosFallidos >= 5) {
        this.bloqueadoHasta = new Date(Date.now() + 15 * 60 * 1000);
        this.intentosFallidos = 0;
    }
    await this.save();
};

UserSchema.methods.reiniciarIntentos = async function () {
    this.intentosFallidos = 0;
    this.bloqueadoHasta = null;
    this.ultimoAcceso = new Date();
    await this.save();
};

module.exports = mongoose.model('User', UserSchema);