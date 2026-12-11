const mongoose = require('mongoose');

const contactSchema = new mongoose.Schema({
    tenantId: { type: String, required: true, index: true },
    phoneNumber: { type: String, required: true },
    name: { type: String, default: 'Cliente' },
    lastInteraction: { type: Date, default: Date.now },
    history: { type: Array, default: [] },
    // Solo se llena en chats web anónimos o simulador; MongoDB los elimina automáticamente al expirar
    expiresAt: { type: Date, default: undefined }
});

contactSchema.index({ tenantId: 1, phoneNumber: 1 }, { unique: true });
contactSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

contactSchema.pre('save', function () {
    if (this.phoneNumber && (this.phoneNumber.startsWith('web_') || this.phoneNumber.startsWith('sim_'))) {
        this.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    } else {
        this.expiresAt = undefined;
    }
});

module.exports = mongoose.model('Contact', contactSchema);