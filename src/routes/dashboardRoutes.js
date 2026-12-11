const express = require('express');
const router = express.Router();
const Contact = require('../models/Contact');
const Lead = require('../models/Lead');
const Appointment = require('../models/Appointment');
const CatalogItem = require('../models/CatalogItem');
const { requireAuth, resolveTenantScope } = require('../middleware/auth');

// 1. Obtener Leads (prospectos) exclusivamente del negocio autenticado
router.get('/leads/:tenantId', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        const leads = await Lead.find({ tenantId: req.tenantId }).sort({ createdAt: -1 }).limit(100).lean();
        res.status(200).json({ success: true, count: leads.length, data: leads });
    } catch (error) {
        console.error('❌ Error al obtener leads:', error.message);
        res.status(500).json({ success: false, message: 'Error interno del servidor' });
    }
});

// 2. Obtener Contactos (historial de chats) del negocio autenticado
router.get('/contacts/:tenantId', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        const contacts = await Contact.find({ tenantId: req.tenantId }).sort({ lastInteraction: -1 }).limit(100).lean();
        res.status(200).json({ success: true, count: contacts.length, data: contacts });
    } catch (error) {
        console.error('❌ Error al obtener contactos:', error.message);
        res.status(500).json({ success: false, message: 'Error interno del servidor' });
    }
});

// 3. Resumen rápido para el Tablero "Buenos Días"
router.get('/summary', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        const hoyISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
        const inicioHoy = new Date(`${hoyISO}T00:00:00-05:00`);
        const finHoy = new Date(`${hoyISO}T23:59:59-05:00`);

        const [citasHoy, totalLeads, totalCatalogo, stockCritico] = await Promise.all([
            Appointment.find({
                tenantId: req.tenantId,
                fechaInicio: { $gte: inicioHoy, $lte: finHoy },
                estado: { $ne: 'Cancelada' }
            }).sort({ fechaInicio: 1 }).lean(),
            Lead.countDocuments({ tenantId: req.tenantId }),
            CatalogItem.countDocuments({ tenantId: req.tenantId, activo: true }),
            CatalogItem.countDocuments({
                tenantId: req.tenantId,
                activo: true,
                'inventario.controlarStock': true,
                $expr: { $lte: ['$inventario.stockActual', '$inventario.stockMinimo'] }
            })
        ]);

        res.status(200).json({
            success: true,
            data: {
                fechaLocal: hoyISO,
                citasHoy,
                totalLeads,
                totalCatalogo,
                stockCritico
            }
        });
    } catch (error) {
        console.error('❌ Error en summary:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando resumen.' });
    }
});

module.exports = router;