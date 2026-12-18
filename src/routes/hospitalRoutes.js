const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();
const Hospitalization = require('../models/Hospitalization');
const Pet = require('../models/Pet');
const User = require('../models/User');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');
const { registrarAuditoria } = require('../utils/audit');

const TIPOS_VALIDOS = ['hospitalizacion', 'cirugia', 'observacion', 'uci'];
const GRAVEDADES_VALIDAS = ['estable', 'observacion', 'delicado', 'critico'];
const VIAS_VALIDAS = ['Oral', 'IV', 'IM', 'SC', 'Tópica', 'Oftálmica', 'Fluido', 'Otro'];
const ESTADOS_ALTA = ['alta_medica', 'remitido', 'fallecido'];

function construirFechaLocal(fechaStr, horaStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaStr || ''))) return null;
    if (!/^\d{2}:\d{2}$/.test(String(horaStr || ''))) return null;
    const d = new Date(`${fechaStr}T${horaStr}:00-05:00`);
    return isNaN(d.getTime()) ? null : d;
}

function numeroOpcional(val, min, max) {
    if (val === '' || val === null || val === undefined) return null;
    const n = Number(val);
    if (!Number.isFinite(n) || n < min || n > max) return null;
    return n;
}

// =========================================================================
// 1. BOOTSTRAP DEL TABLERO DE HOSPITALIZACIÓN, CIRUGÍA Y KARDEX
// =========================================================================
router.get('/bootstrap', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const [activos, historial, veterinarios] = await Promise.all([
            Hospitalization.find({ tenantId: req.tenantId, estado: 'internado' })
                .sort({ fechaIngreso: -1 })
                .lean(),
            Hospitalization.find({ tenantId: req.tenantId, estado: { $ne: 'internado' } })
                .sort({ fechaAlta: -1, updatedAt: -1 })
                .limit(30)
                .lean(),
            User.find({
                tenantId: req.tenantId,
                activo: true,
                rol: { $in: ['admin_tienda', 'veterinario'] }
            }).select('_id nombre rol registroProfesional').sort({ nombre: 1 }).lean()
        ]);

        const ahora = Date.now();
        const en60Min = ahora + 60 * 60 * 1000;
        let dosisAtrasadas = 0;
        let dosisProximas = 0;

        for (const h of activos) {
            for (const d of h.kardex || []) {
                if (d.estado !== 'pendiente') continue;
                const ts = new Date(d.programadaPara).getTime();
                if (ts < ahora) dosisAtrasadas++;
                else if (ts <= en60Min) dosisProximas++;
            }
        }

        res.status(200).json({
            success: true,
            data: {
                activos,
                historial,
                veterinarios,
                resumen: {
                    totalInternados: activos.length,
                    criticos: activos.filter(x => x.gravedad === 'critico' || x.gravedad === 'delicado').length,
                    dosisAtrasadas,
                    dosisProximas
                }
            }
        });
    } catch (error) {
        console.error('❌ Error cargando hospitalización:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando módulo de hospitalización.' });
    }
});

// =========================================================================
// 2. INGRESAR PACIENTE A HOSPITALIZACIÓN O CIRUGÍA
// =========================================================================
router.post('/', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const {
            petId, tipo, jaula, motivoIngreso, diagnosticoIngreso,
            dietaEspecial, gravedad, veterinarioId, cirugia
        } = req.body;

        if (!petId || !mongoose.Types.ObjectId.isValid(petId)) {
            return res.status(400).json({ success: false, message: 'Selecciona una mascota registrada.' });
        }
        if (!motivoIngreso || !String(motivoIngreso).trim()) {
            return res.status(400).json({ success: false, message: 'Indica el motivo de ingreso.' });
        }

        const pet = await Pet.findOne({ _id: petId, tenantId: req.tenantId, activo: true }).lean();
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada en esta clínica.' });

        const yaInternado = await Hospitalization.findOne({
            tenantId: req.tenantId,
            petId: pet._id,
            estado: 'internado'
        }).lean();

        if (yaInternado) {
            return res.status(400).json({
                success: false,
                message: `${pet.nombre} ya se encuentra internado en ${yaInternado.jaula || 'Hospitalización'}.`
            });
        }

        let vetId = req.user._id;
        let vetNombre = req.user.nombre;
        if (veterinarioId && mongoose.Types.ObjectId.isValid(veterinarioId)) {
            const vet = await User.findOne({ _id: veterinarioId, tenantId: req.tenantId, activo: true })
                .select('_id nombre').lean();
            if (vet) {
                vetId = vet._id;
                vetNombre = vet.nombre;
            }
        }

        const cirugiaLimpia = cirugia && typeof cirugia === 'object' ? {
            procedimiento: String(cirugia.procedimiento || '').trim().slice(0, 180),
            cirujano: String(cirugia.cirujano || '').trim().slice(0, 80),
            anestesiologo: String(cirugia.anestesiologo || '').trim().slice(0, 80),
            protocoloAnestesico: String(cirugia.protocoloAnestesico || '').trim().slice(0, 400),
            hallazgos: String(cirugia.hallazgos || '').trim().slice(0, 800),
            horaInicio: String(cirugia.horaInicio || '').trim().slice(0, 20),
            horaFin: String(cirugia.horaFin || '').trim().slice(0, 20)
        } : {};

        const registro = await Hospitalization.create({
            tenantId: req.tenantId,
            petId: pet._id,
            nombreMascota: pet.nombre,
            especie: pet.especie || 'perro',
            raza: pet.raza || '',
            fotoUrl: pet.fotoUrl || '',
            duenoNombre: pet.dueno?.nombre || '',
            duenoTelefono: pet.dueno?.telefono || '',
            tipo: TIPOS_VALIDOS.includes(tipo) ? tipo : 'hospitalizacion',
            jaula: String(jaula || 'Box 1').trim().slice(0, 40) || 'Box 1',
            motivoIngreso: String(motivoIngreso).trim().slice(0, 240),
            diagnosticoIngreso: String(diagnosticoIngreso || '').trim().slice(0, 500),
            dietaEspecial: String(dietaEspecial || '').trim().slice(0, 200),
            alergias: pet.alergias || '',
            gravedad: GRAVEDADES_VALIDAS.includes(gravedad) ? gravedad : 'estable',
            estado: 'internado',
            veterinarioId: vetId,
            veterinarioNombre: vetNombre,
            fechaIngreso: new Date(),
            cirugia: cirugiaLimpia
        });

        await registrarAuditoria(req, {
            accion: 'HOSPITAL_ADMITTED',
            detalles: { mascota: pet.nombre, tipo: registro.tipo, jaula: registro.jaula, gravedad: registro.gravedad }
        });

        res.status(201).json({ success: true, message: `${pet.nombre} ingresado en ${registro.jaula}.`, data: registro });
    } catch (error) {
        console.error('❌ Error ingresando paciente:', error.message);
        res.status(500).json({ success: false, message: 'Error registrando ingreso hospitalario.' });
    }
});

// =========================================================================
// 3. ACTUALIZAR DATOS GENERALES, JAULA, GRAVEDAD O FICHA QUIRÚRGICA
// =========================================================================
router.put('/:id', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }

        const hosp = await Hospitalization.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!hosp) return res.status(404).json({ success: false, message: 'Registro no encontrado.' });

        const { tipo, jaula, diagnosticoIngreso, dietaEspecial, gravedad, veterinarioId, cirugia } = req.body;

        if (tipo && TIPOS_VALIDOS.includes(tipo)) hosp.tipo = tipo;
        if (jaula !== undefined) hosp.jaula = String(jaula).trim().slice(0, 40) || hosp.jaula;
        if (diagnosticoIngreso !== undefined) hosp.diagnosticoIngreso = String(diagnosticoIngreso).trim().slice(0, 500);
        if (dietaEspecial !== undefined) hosp.dietaEspecial = String(dietaEspecial).trim().slice(0, 200);
        if (gravedad && GRAVEDADES_VALIDAS.includes(gravedad)) hosp.gravedad = gravedad;

        if (veterinarioId && mongoose.Types.ObjectId.isValid(veterinarioId)) {
            const vet = await User.findOne({ _id: veterinarioId, tenantId: req.tenantId, activo: true })
                .select('_id nombre').lean();
            if (vet) {
                hosp.veterinarioId = vet._id;
                hosp.veterinarioNombre = vet.nombre;
            }
        }

        if (cirugia && typeof cirugia === 'object') {
            hosp.cirugia = {
                procedimiento: String(cirugia.procedimiento ?? hosp.cirugia?.procedimiento ?? '').trim().slice(0, 180),
                cirujano: String(cirugia.cirujano ?? hosp.cirugia?.cirujano ?? '').trim().slice(0, 80),
                anestesiologo: String(cirugia.anestesiologo ?? hosp.cirugia?.anestesiologo ?? '').trim().slice(0, 80),
                protocoloAnestesico: String(cirugia.protocoloAnestesico ?? hosp.cirugia?.protocoloAnestesico ?? '').trim().slice(0, 400),
                hallazgos: String(cirugia.hallazgos ?? hosp.cirugia?.hallazgos ?? '').trim().slice(0, 800),
                horaInicio: String(cirugia.horaInicio ?? hosp.cirugia?.horaInicio ?? '').trim().slice(0, 20),
                horaFin: String(cirugia.horaFin ?? hosp.cirugia?.horaFin ?? '').trim().slice(0, 20)
            };
        }

        await hosp.save();
        await registrarAuditoria(req, {
            accion: 'HOSPITAL_UPDATED',
            detalles: { id: hosp._id, mascota: hosp.nombreMascota, gravedad: hosp.gravedad, jaula: hosp.jaula }
        });

        res.status(200).json({ success: true, message: 'Ficha hospitalaria actualizada.', data: hosp });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error actualizando ficha.' });
    }
});

// =========================================================================
// 4. REGISTRAR CONTROL DE SIGNOS VITALES
// =========================================================================
router.post('/:id/vitals', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }

        const hosp = await Hospitalization.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!hosp) return res.status(404).json({ success: false, message: 'Paciente no encontrado.' });
        if ((hosp.signosVitales || []).length >= 150) {
            return res.status(400).json({ success: false, message: 'Límite máximo de registros de signos alcanzado para esta estadía.' });
        }

        const temperaturaC = numeroOpcional(req.body.temperaturaC, 30, 45);
        const frecuenciaCardiaca = numeroOpcional(req.body.frecuenciaCardiaca, 0, 400);
        const frecuenciaRespiratoria = numeroOpcional(req.body.frecuenciaRespiratoria, 0, 200);
        const pesoKg = numeroOpcional(req.body.pesoKg, 0, 200);
        const dolor = numeroOpcional(req.body.dolor, 0, 10);
        const mucosas = String(req.body.mucosas || '').trim().slice(0, 40);
        const hidratacion = String(req.body.hidratacion || '').trim().slice(0, 40);
        const nota = String(req.body.nota || '').trim().slice(0, 300);

        if (temperaturaC === null && frecuenciaCardiaca === null && frecuenciaRespiratoria === null && !nota) {
            return res.status(400).json({ success: false, message: 'Registra al menos un signo vital o nota de evolución.' });
        }

        hosp.signosVitales.unshift({
            fecha: new Date(),
            temperaturaC,
            frecuenciaCardiaca,
            frecuenciaRespiratoria,
            pesoKg,
            mucosas,
            hidratacion,
            dolor,
            nota,
            registradoPor: req.user.nombre
        });

        await hosp.save();

        if (pesoKg !== null) {
            await Pet.updateOne({ _id: hosp.petId, tenantId: req.tenantId }, { $set: { pesoKg } }).catch(() => {});
        }

        res.status(201).json({ success: true, message: 'Signos vitales registrados.', data: hosp });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error guardando signos vitales.' });
    }
});

// =========================================================================
// 5. PROGRAMAR ORDEN EN KARDEX (1 DOSIS O SERIE AUTOMÁTICA CADA X HORAS)
// =========================================================================
router.post('/:id/kardex', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }

        const hosp = await Hospitalization.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!hosp) return res.status(404).json({ success: false, message: 'Paciente no encontrado.' });
        if (hosp.estado !== 'internado') {
            return res.status(400).json({ success: false, message: 'No se pueden agregar dosis a una hospitalización cerrada.' });
        }

        const medicamento = String(req.body.medicamento || '').trim().slice(0, 120);
        const dosis = String(req.body.dosis || '').trim().slice(0, 80);
        const via = VIAS_VALIDAS.includes(req.body.via) ? req.body.via : 'IV';
        const observacion = String(req.body.observacion || '').trim().slice(0, 200);
        const frecuenciaHoras = Math.max(0, Math.min(72, Number(req.body.frecuenciaHoras) || 0));
        const cantidadDosis = frecuenciaHoras > 0
            ? Math.max(1, Math.min(14, parseInt(req.body.cantidadDosis, 10) || 1))
            : 1;

        if (!medicamento || !dosis) {
            return res.status(400).json({ success: false, message: 'Indica el medicamento/procedimiento y la dosis.' });
        }
        if ((hosp.kardex || []).length + cantidadDosis > 120) {
            return res.status(400).json({ success: false, message: 'Límite máximo de 120 tomas en el Kardex de esta estadía.' });
        }

        let inicio = construirFechaLocal(req.body.fechaInicio, req.body.horaInicio);
        if (!inicio) inicio = new Date();

        for (let i = 0; i < cantidadDosis; i++) {
            const fechaToma = new Date(inicio.getTime() + i * frecuenciaHoras * 60 * 60 * 1000);
            hosp.kardex.push({
                medicamento,
                dosis,
                via,
                programadaPara: fechaToma,
                estado: 'pendiente',
                observacion
            });
        }

        hosp.kardex.sort((a, b) => new Date(a.programadaPara) - new Date(b.programadaPara));
        await hosp.save();

        await registrarAuditoria(req, {
            accion: 'KARDEX_ORDER_ADDED',
            detalles: { mascota: hosp.nombreMascota, medicamento, dosis, cantidadDosis, frecuenciaHoras }
        });

        res.status(201).json({
            success: true,
            message: cantidadDosis > 1
                ? `Se programaron ${cantidadDosis} tomas de ${medicamento} en el Kardex.`
                : `${medicamento} agregado al Kardex.`,
            data: hosp
        });
    } catch (error) {
        console.error('❌ Error agregando orden al Kardex:', error.message);
        res.status(500).json({ success: false, message: 'Error programando dosis.' });
    }
});

// =========================================================================
// 6. MARCAR DOSIS COMO APLICADA / OMITIDA / PENDIENTE
// =========================================================================
router.patch('/:id/kardex/:doseId', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.doseId)) {
            return res.status(400).json({ success: false, message: 'IDs inválidos.' });
        }

        const hosp = await Hospitalization.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!hosp) return res.status(404).json({ success: false, message: 'Registro no encontrado.' });

        const dose = hosp.kardex.id(req.params.doseId);
        if (!dose) return res.status(404).json({ success: false, message: 'Dosis no encontrada en el Kardex.' });

        const estado = ['pendiente', 'aplicada', 'omitida'].includes(req.body.estado) ? req.body.estado : 'aplicada';
        dose.estado = estado;
        if (estado === 'aplicada' || estado === 'omitida') {
            dose.aplicadaEn = new Date();
            dose.aplicadaPor = req.user.nombre;
        } else {
            dose.aplicadaEn = null;
            dose.aplicadaPor = '';
        }
        if (req.body.observacion !== undefined) {
            dose.observacion = String(req.body.observacion).trim().slice(0, 200);
        }

        await hosp.save();

        await registrarAuditoria(req, {
            accion: 'KARDEX_DOSE_UPDATED',
            detalles: { mascota: hosp.nombreMascota, medicamento: dose.medicamento, estado }
        });

        res.status(200).json({ success: true, message: `Dosis marcada como ${estado}.`, data: hosp });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error actualizando dosis.' });
    }
});

// =========================================================================
// 7. ELIMINAR DOSIS PENDIENTE DEL KARDEX
// =========================================================================
router.delete('/:id/kardex/:doseId', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id) || !mongoose.Types.ObjectId.isValid(req.params.doseId)) {
            return res.status(400).json({ success: false, message: 'IDs inválidos.' });
        }

        const hosp = await Hospitalization.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!hosp) return res.status(404).json({ success: false, message: 'Registro no encontrado.' });

        const dose = hosp.kardex.id(req.params.doseId);
        if (!dose) return res.status(404).json({ success: false, message: 'Dosis no encontrada.' });

        if (dose.estado === 'aplicada' && !['superadmin', 'admin_tienda'].includes(req.user.rol)) {
            return res.status(403).json({ success: false, message: 'Solo un administrador puede eliminar una dosis ya aplicada.' });
        }

        dose.deleteOne();
        await hosp.save();

        res.status(200).json({ success: true, message: 'Toma eliminada del Kardex.', data: hosp });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error eliminando toma.' });
    }
});

// =========================================================================
// 8. DAR DE ALTA (CON EPICRISIS AUTOMÁTICA EN EL HISTORIAL DE LA MASCOTA)
// =========================================================================
router.post('/:id/discharge', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID inválido.' });
        }

        const hosp = await Hospitalization.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!hosp) return res.status(404).json({ success: false, message: 'Registro no encontrado.' });
        if (hosp.estado !== 'internado') {
            return res.status(400).json({ success: false, message: 'Este paciente ya fue dado de alta.' });
        }

        const estadoFinal = ESTADOS_ALTA.includes(req.body.estado) ? req.body.estado : 'alta_medica';
        const resumenAlta = String(req.body.resumenAlta || '').trim().slice(0, 1000);
        const recomendacionesAlta = String(req.body.recomendacionesAlta || '').trim().slice(0, 1000);
        const guardarEnHistorial = req.body.guardarEnHistorial !== false;

        hosp.estado = estadoFinal;
        hosp.fechaAlta = new Date();
        hosp.resumenAlta = resumenAlta;
        hosp.recomendacionesAlta = recomendacionesAlta;
        await hosp.save();

        if (guardarEnHistorial) {
            const pet = await Pet.findOne({ _id: hosp.petId, tenantId: req.tenantId });
            if (pet) {
                const ultimoSigno = (hosp.signosVitales || [])[0] || {};
                const dosisAplicadas = (hosp.kardex || []).filter(d => d.estado === 'aplicada').length;
                const tipoTxt = hosp.tipo === 'cirugia' ? 'Cirugía' : hosp.tipo === 'uci' ? 'UCI' : 'Hospitalización';
                const resumenTratamiento = [
                    hosp.cirugia?.procedimiento ? `Procedimiento: ${hosp.cirugia.procedimiento}.` : '',
                    `Estadía en ${hosp.jaula} (${dosisAplicadas} dosis aplicadas en Kardex).`,
                    resumenAlta ? `Resumen de alta: ${resumenAlta}` : ''
                ].filter(Boolean).join(' ');

                pet.consultas.unshift({
                    fecha: new Date(),
                    motivo: `Alta de ${tipoTxt}: ${hosp.motivoIngreso}`.slice(0, 180),
                    pesoKg: ultimoSigno.pesoKg ?? pet.pesoKg ?? null,
                    temperaturaC: ultimoSigno.temperaturaC ?? null,
                    diagnostico: (hosp.diagnosticoIngreso || resumenAlta).slice(0, 600),
                    tratamiento: resumenTratamiento.slice(0, 1200),
                    recetaIA: recomendacionesAlta.slice(0, 2000),
                    veterinarioNombre: req.user.nombre,
                    registroProfesional: req.user.registroProfesional || ''
                });
                await pet.save();
            }
        }

        await registrarAuditoria(req, {
            accion: 'HOSPITAL_DISCHARGED',
            detalles: { mascota: hosp.nombreMascota, estadoFinal, guardarEnHistorial }
        });

        res.status(200).json({
            success: true,
            message: `Alta registrada para ${hosp.nombreMascota}.`,
            data: hosp
        });
    } catch (error) {
        console.error('❌ Error registrando alta:', error.message);
        res.status(500).json({ success: false, message: 'Error registrando alta.' });
    }
});

module.exports = router;
