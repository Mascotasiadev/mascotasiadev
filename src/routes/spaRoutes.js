const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const SpaTicket = require('../models/SpaTicket');
const Pet = require('../models/Pet');
const { requireAuth, resolveTenantScope } = require('../middleware/auth');

const ESTADOS_VALIDOS = ['espera', 'bano', 'secado_corte', 'listo', 'entregado'];

// 1. LISTAR TURNOS ACTIVOS + ENTREGADOS DE HOY
router.get('/', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const inicioHoy = new Date();
        inicioHoy.setHours(0, 0, 0, 0);

        const tickets = await SpaTicket.find({
            tenantId: req.tenantId,
            $or: [
                { estado: { $ne: 'entregado' } },
                { horaEntrega: { $gte: inicioHoy } }
            ]
        })
            .sort({ horaIngreso: 1 })
            .limit(100)
            .lean();

        res.status(200).json({ success: true, data: tickets });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error cargando Monitor Pet Spa.' });
    }
});

// 2. REGISTRAR INGRESO AL SPA (INICIA CRONÓMETRO)
router.post('/', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        let { petId, nombreMascota, especieRaza, nombreDueno, telefonoDueno, servicio, groomerNombre, duracionEstimadaMin, notas } = req.body;

        if (petId && mongoose.Types.ObjectId.isValid(petId)) {
            const pet = await Pet.findOne({ _id: petId, tenantId: req.tenantId }).lean();
            if (pet) {
                nombreMascota = nombreMascota || pet.nombre;
                especieRaza = especieRaza || `${pet.especie} · ${pet.raza}`;
                nombreDueno = nombreDueno || pet.dueno?.nombre;
                telefonoDueno = telefonoDueno || pet.dueno?.telefono;
            }
        }

        if (!nombreMascota || !nombreDueno || !telefonoDueno || !servicio) {
            return res.status(400).json({ success: false, message: 'Completa mascota, dueño, teléfono y servicio.' });
        }

        const ticket = await SpaTicket.create({
            tenantId: req.tenantId,
            petId: petId && mongoose.Types.ObjectId.isValid(petId) ? petId : null,
            nombreMascota: String(nombreMascota).trim(),
            especieRaza: String(especieRaza || '').trim(),
            nombreDueno: String(nombreDueno).trim(),
            telefonoDueno: String(telefonoDueno).replace(/[^\d+]/g, ''),
            servicio: String(servicio).trim(),
            groomerNombre: String(groomerNombre || req.user.nombre || 'Equipo Spa').trim(),
            duracionEstimadaMin: Math.max(15, Math.min(360, parseInt(duracionEstimadaMin, 10) || 60)),
            estado: 'espera',
            horaIngreso: new Date(),
            notas: String(notas || '').trim()
        });

        res.status(201).json({ success: true, message: `${ticket.nombreMascota} ingresó al Monitor Spa.`, data: ticket });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error registrando ingreso al Spa.' });
    }
});

// 3. MOVER ETAPA DEL SPA (ESPERA -> BAÑO -> SECADO -> LISTO -> ENTREGADO)
router.put('/:id/status', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }

        const nuevoEstado = String(req.body.estado || '').trim();
        if (!ESTADOS_VALIDOS.includes(nuevoEstado)) {
            return res.status(400).json({ success: false, message: 'Estado de Spa inválido.' });
        }

        const ticket = await SpaTicket.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!ticket) return res.status(404).json({ success: false, message: 'Turno no encontrado.' });

        ticket.estado = nuevoEstado;
        if (nuevoEstado === 'listo' && !ticket.horaListo) ticket.horaListo = new Date();
        if (nuevoEstado === 'entregado') ticket.horaEntrega = new Date();
        if (req.body.groomerNombre) ticket.groomerNombre = String(req.body.groomerNombre).trim();

        await ticket.save();
        res.status(200).json({ success: true, message: 'Estado actualizado.', data: ticket });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error actualizando estado.' });
    }
});

module.exports = router;