const AuditLog = require('../models/AuditLog');

async function registrarAuditoria(req, { tenantId = null, user = null, accion, detalles = {} }) {
    try {
        const actor = user || req?.user || null;
        await AuditLog.create({
            tenantId: tenantId ?? req?.tenantId ?? actor?.tenantId ?? null,
            userId: actor?._id || null,
            userEmail: actor?.email || '',
            userRol: actor?.rol || '',
            accion: String(accion || 'EVENTO'),
            detalles,
            ip: req?.ip || req?.headers?.['x-forwarded-for'] || '',
            userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 180)
        });
    } catch (err) {
        console.error('⚠️ Error escribiendo AuditLog:', err.message);
    }
}

module.exports = { registrarAuditoria };