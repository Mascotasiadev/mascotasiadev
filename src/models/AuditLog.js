const mongoose = require('mongoose');

const AuditLogSchema = new mongoose.Schema({
    tenantId: { type: String, index: true, default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    userEmail: { type: String, default: '' },
    userRol: { type: String, default: '' },
    accion: {
        type: String,
        required: true,
        index: true
    },
    detalles: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now }
});

// Auto-limpieza a los 180 días para proteger el espacio de MongoDB Atlas
AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });
AuditLogSchema.index({ tenantId: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', AuditLogSchema);