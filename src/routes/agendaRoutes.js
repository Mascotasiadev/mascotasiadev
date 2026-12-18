const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();
const Appointment = require('../models/Appointment');
const Tenant = require('../models/Tenant');
const User = require('../models/User');
const Pet = require('../models/Pet');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');
const { registrarAuditoria } = require('../utils/audit');

const ESTADOS_VALIDOS = ['Pendiente', 'Confirmada', 'En Curso', 'Completada', 'Cancelada', 'No Asistió'];
const MODULOS_VALIDOS = ['veterinaria', 'spa', 'guarderia', 'domicilios', 'general'];

function construirFechaLocal(fechaStr, horaStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaStr || ''))) return null;
    if (!/^\d{2}:\d{2}$/.test(String(horaStr || ''))) return null;
    const d = new Date(`${fechaStr}T${horaStr}:00-05:00`);
    return isNaN(d.getTime()) ? null : d;
}

async function verificarCruceAgenda({ tenantId, fechaInicio, fechaFin, profesionalId = null, excludeId = null }) {
    const filtro = {
        tenantId,
        estado: { $nin: ['Cancelada', 'No Asistió'] },
        fechaInicio: { $lt: fechaFin },
        fechaFin: { $gt: fechaInicio }
    };

    if (excludeId && mongoose.Types.ObjectId.isValid(excludeId)) {
        filtro._id = { $ne: excludeId };
    }

    // En modo multi-doctor, si hay profesional asignado solo verifica cruces de ese profesional
    if (profesionalId && mongoose.Types.ObjectId.isValid(profesionalId)) {
        filtro.profesionalId = profesionalId;
    } else {
        filtro.profesionalId = null;
    }

    return Appointment.findOne(filtro)
        .select('nombreMascota servicio fechaInicio fechaFin profesionalNombre')
        .lean();
}

// =========================================================================
// 1. CARGAR CITAS DE UN RANGO (DÍA / SEMANA) + PROFESIONALES + HORARIO
// =========================================================================
router.get('/bootstrap', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const hoyStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
        const desdeStr = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.desde || '')) ? String(req.query.desde) : hoyStr;
        const hastaStr = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.hasta || '')) ? String(req.query.hasta) : desdeStr;

        const fechaDesde = new Date(`${desdeStr}T00:00:00-05:00`);
        const fechaHasta = new Date(`${hastaStr}T23:59:59-05:00`);

        const [tenant, profesionales, citas] = await Promise.all([
            Tenant.findOne({ tenantId: req.tenantId }).select('horario modulos nombreNegocio slug').lean(),
            User.find({
                tenantId: req.tenantId,
                activo: true,
                rol: { $in: ['admin_tienda', 'veterinario', 'groomer'] }
            }).select('_id nombre rol').sort({ nombre: 1 }).lean(),
            Appointment.find({
                tenantId: req.tenantId,
                fechaInicio: { $gte: fechaDesde, $lte: fechaHasta }
            }).sort({ fechaInicio: 1 }).limit(300).lean()
        ]);

        res.status(200).json({
            success: true,
            data: {
                horario: tenant?.horario || { apertura: 9, cierre: 18, diasLaborales: [1, 2, 3, 4, 5, 6] },
                profesionales,
                citas
            }
        });
    } catch (error) {
        console.error('❌ Error cargando agenda:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando agenda visual.' });
    }
});

// =========================================================================
// 2. CREAR CITA MANUAL DESDE EL CALENDARIO
// =========================================================================
router.post('/', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const {
            petId,
            nombreCliente,
            clienteTelefono,
            nombreMascota,
            servicio,
            modulo,
            profesionalId,
            fecha,
            hora,
            duracionMinutos,
            estado,
            notas,
            forzarSobrecupo
        } = req.body;

        if (!servicio || !String(servicio).trim()) {
            return res.status(400).json({ success: false, message: 'Indica el servicio o motivo de la cita.' });
        }

        const fechaInicio = construirFechaLocal(fecha, hora);
        if (!fechaInicio) {
            return res.status(400).json({ success: false, message: 'Fecha u hora inválida.' });
        }

        const duracion = Math.max(10, Math.min(480, parseInt(duracionMinutos, 10) || 30));
        const fechaFin = new Date(fechaInicio.getTime() + duracion * 60000);

        let cliNombre = String(nombreCliente || '').trim().slice(0, 100);
        let cliTel = String(clienteTelefono || '').replace(/[^\d+]/g, '').slice(0, 40);
        let petNombre = String(nombreMascota || '').trim().slice(0, 80);
        let petObjId = null;

        if (petId && mongoose.Types.ObjectId.isValid(petId)) {
            const pet = await Pet.findOne({ _id: petId, tenantId: req.tenantId }).select('nombre dueno').lean();
            if (pet) {
                petObjId = pet._id;
                if (!petNombre) petNombre = pet.nombre;
                if (!cliNombre) cliNombre = pet.dueno?.nombre || 'Cliente';
                if (!cliTel) cliTel = pet.dueno?.telefono || '';
            }
        }

        if (!cliNombre) cliNombre = 'Cliente';
        if (!petNombre) petNombre = 'Mascota';
        if (!cliTel) cliTel = 'sin_telefono';

        let profObjId = null;
        let profNombre = '';
        if (profesionalId && mongoose.Types.ObjectId.isValid(profesionalId)) {
            const prof = await User.findOne({ _id: profesionalId, tenantId: req.tenantId, activo: true })
                .select('_id nombre').lean();
            if (prof) {
                profObjId = prof._id;
                profNombre = prof.nombre;
            }
        }

        if (!forzarSobrecupo) {
            const cruce = await verificarCruceAgenda({
                tenantId: req.tenantId,
                fechaInicio,
                fechaFin,
                profesionalId: profObjId
            });
            if (cruce) {
                const quien = profNombre ? profNombre : 'el horario general';
                return res.status(409).json({
                    success: false,
                    conflict: true,
                    message: `Choque de horario en ${quien} con "${cruce.nombreMascota} (${cruce.servicio})". Elige otra hora, asigna otro profesional o marca "Permitir sobrecupo / urgencia".`
                });
            }
        }

        const cita = await Appointment.create({
            tenantId: req.tenantId,
            petId: petObjId,
            clienteTelefono: cliTel,
            nombreCliente: cliNombre,
            nombreMascota: petNombre,
            servicio: String(servicio).trim().slice(0, 120),
            modulo: MODULOS_VALIDOS.includes(modulo) ? modulo : 'general',
            profesionalId: profObjId,
            profesionalNombre: profNombre,
            fechaInicio,
            fechaFin,
            duracionMinutos: duracion,
            estado: ESTADOS_VALIDOS.includes(estado) ? estado : 'Confirmada',
            origen: 'manual',
            creadoPor: req.user.nombre,
            notasIA: String(notas || '').trim().slice(0, 400)
        });

        await registrarAuditoria(req, {
            accion: 'APPOINTMENT_CREATED',
            detalles: { id: cita._id, mascota: cita.nombreMascota, servicio: cita.servicio, profesional: profNombre }
        });

        res.status(201).json({ success: true, message: 'Cita agendada en calendario.', data: cita });
    } catch (error) {
        console.error('❌ Error creando cita manual:', error.message);
        res.status(500).json({ success: false, message: 'Error creando cita.' });
    }
});

// =========================================================================
// 3. ACTUALIZAR, REPROGRAMAR O CAMBIAR ESTADO DE UNA CITA
// =========================================================================
router.put('/:id', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID de cita inválido.' });
        }

        const cita = await Appointment.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!cita) return res.status(404).json({ success: false, message: 'Cita no encontrada.' });

        const {
            nombreCliente,
            clienteTelefono,
            nombreMascota,
            servicio,
            modulo,
            profesionalId,
            fecha,
            hora,
            duracionMinutos,
            estado,
            notas,
            forzarSobrecupo
        } = req.body;

        let nuevaFechaInicio = cita.fechaInicio;
        let nuevaDuracion = cita.duracionMinutos || Math.max(15, Math.round((cita.fechaFin - cita.fechaInicio) / 60000));
        let cambioHorario = false;

        if (duracionMinutos !== undefined) {
            nuevaDuracion = Math.max(10, Math.min(480, parseInt(duracionMinutos, 10) || nuevaDuracion));
            cambioHorario = true;
        }
        if (fecha && hora) {
            const parsed = construirFechaLocal(fecha, hora);
            if (!parsed) return res.status(400).json({ success: false, message: 'Fecha u hora inválida.' });
            nuevaFechaInicio = parsed;
            cambioHorario = true;
        }
        const nuevaFechaFin = new Date(nuevaFechaInicio.getTime() + nuevaDuracion * 60000);

        let nuevoProfId = cita.profesionalId;
        let nuevoProfNombre = cita.profesionalNombre || '';
        if (profesionalId !== undefined) {
            if (!profesionalId) {
                nuevoProfId = null;
                nuevoProfNombre = '';
            } else if (mongoose.Types.ObjectId.isValid(profesionalId)) {
                const prof = await User.findOne({ _id: profesionalId, tenantId: req.tenantId, activo: true })
                    .select('_id nombre').lean();
                if (prof) {
                    nuevoProfId = prof._id;
                    nuevoProfNombre = prof.nombre;
                }
            }
            cambioHorario = true;
        }

        const nuevoEstado = ESTADOS_VALIDOS.includes(estado) ? estado : cita.estado;
        const activa = !['Cancelada', 'No Asistió'].includes(nuevoEstado);

        if (cambioHorario && activa && !forzarSobrecupo) {
            const cruce = await verificarCruceAgenda({
                tenantId: req.tenantId,
                fechaInicio: nuevaFechaInicio,
                fechaFin: nuevaFechaFin,
                profesionalId: nuevoProfId,
                excludeId: cita._id
            });
            if (cruce) {
                const quien = nuevoProfNombre ? nuevoProfNombre : 'el horario general';
                return res.status(409).json({
                    success: false,
                    conflict: true,
                    message: `Choque de horario en ${quien} con "${cruce.nombreMascota} (${cruce.servicio})". Marca "Permitir sobrecupo" si deseas agendar igual.`
                });
            }
        }

        if (nombreCliente !== undefined) cita.nombreCliente = String(nombreCliente).trim().slice(0, 100);
        if (clienteTelefono !== undefined) cita.clienteTelefono = String(clienteTelefono).replace(/[^\d+]/g, '').slice(0, 40) || cita.clienteTelefono;
        if (nombreMascota !== undefined) cita.nombreMascota = String(nombreMascota).trim().slice(0, 80);
        if (servicio !== undefined && String(servicio).trim()) cita.servicio = String(servicio).trim().slice(0, 120);
        if (modulo && MODULOS_VALIDOS.includes(modulo)) cita.modulo = modulo;
        if (notas !== undefined) cita.notasIA = String(notas).trim().slice(0, 400);

        cita.profesionalId = nuevoProfId;
        cita.profesionalNombre = nuevoProfNombre;
        cita.fechaInicio = nuevaFechaInicio;
        cita.fechaFin = nuevaFechaFin;
        cita.duracionMinutos = nuevaDuracion;
        cita.estado = nuevoEstado;

        await cita.save();

        await registrarAuditoria(req, {
            accion: 'APPOINTMENT_UPDATED',
            detalles: { id: cita._id, estado: cita.estado, profesional: cita.profesionalNombre }
        });

        res.status(200).json({ success: true, message: 'Cita actualizada.', data: cita });
    } catch (error) {
        console.error('❌ Error actualizando cita:', error.message);
        res.status(500).json({ success: false, message: 'Error actualizando cita.' });
    }
});

// =========================================================================
// 4. ELIMINAR CITA (SOLO ADMIN / SUPERADMIN)
// =========================================================================
router.delete('/:id', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID de cita inválido.' });
        }
        const eliminada = await Appointment.findOneAndDelete({ _id: req.params.id, tenantId: req.tenantId });
        if (!eliminada) return res.status(404).json({ success: false, message: 'Cita no encontrada.' });

        await registrarAuditoria(req, {
            accion: 'APPOINTMENT_DELETED',
            detalles: { mascota: eliminada.nombreMascota, servicio: eliminada.servicio }
        });

        res.status(200).json({ success: true, message: 'Cita eliminada del calendario.' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error eliminando cita.' });
    }
});

module.exports = router;
