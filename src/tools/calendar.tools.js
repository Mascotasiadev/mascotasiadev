/**
 * Herramientas de Agenda para Gemini (Function Calling Blindado + Anti-Sabotaje + UTC-5)
 */
const CalendarEngineService = require('../services/CalendarEngine');
const Appointment = require('../models/Appointment');
const CatalogItem = require('../models/CatalogItem');
const Tenant = require('../models/Tenant');
const { escapeRegex } = require('../utils/crypto');

const MAX_ACTIVE_APPOINTMENTS_PER_CLIENT = 2;

const calendarToolsDefinition = [
    {
        name: 'consultar_disponibilidad',
        description: 'Consulta las horas disponibles en la agenda del negocio para una fecha específica.',
        parameters: {
            type: 'OBJECT',
            properties: {
                fecha: { type: 'STRING', description: 'Fecha exacta en formato YYYY-MM-DD' },
                servicio_solicitado: { type: 'STRING', description: 'Nombre del servicio solicitado' }
            },
            required: ['fecha', 'servicio_solicitado']
        }
    },
    {
        name: 'agendar_cita_oficial',
        description: 'Guarda la cita de forma definitiva en MongoDB tras verificar que la hora esté libre.',
        parameters: {
            type: 'OBJECT',
            properties: {
                fecha: { type: 'STRING', description: 'Fecha en formato YYYY-MM-DD' },
                hora: { type: 'STRING', description: 'Hora de inicio en formato HH:MM (24 horas)' },
                servicio: { type: 'STRING', description: 'Nombre del servicio acordado' },
                nombre_dueno: { type: 'STRING', description: 'Nombre del cliente dueño de la mascota' },
                nombre_mascota: { type: 'STRING', description: 'Nombre de la mascota' },
                notas: { type: 'STRING', description: 'Alergias, raza o notas relevantes (opcional)' }
            },
            required: ['fecha', 'hora', 'servicio', 'nombre_dueno', 'nombre_mascota']
        }
    }
];

async function buscarItemCatalogo(tenantId, textoServicio) {
    const seguro = escapeRegex(String(textoServicio || '').trim());
    if (!seguro) return null;
    const regex = new RegExp(seguro, 'i');

    return CatalogItem.findOne({
        tenantId,
        activo: true,
        $or: [{ nombre: regex }, { sinonimos: regex }]
    }).lean();
}

async function ejecutarHerramientaCalendario(nombreFuncion, args = {}, tenantId, fromPhone) {
    try {
        const tenant = await Tenant.findOne({ tenantId }).select('horario').lean();
        const apertura = tenant?.horario?.apertura ?? 9;
        const cierre = tenant?.horario?.cierre ?? 18;

        if (nombreFuncion === 'consultar_disponibilidad') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.fecha || ''))) {
                return { estado: 'error_formato', mensaje: 'La fecha debe tener formato YYYY-MM-DD.' };
            }

            const item = await buscarItemCatalogo(tenantId, args.servicio_solicitado);
            const duracion = item?.duracionMinutos
                ? item.duracionMinutos
                : CalendarEngineService.calcularDuracionMinutos('general', args.servicio_solicitado);

            const disponibles = await CalendarEngineService.consultarDisponibilidad(
                tenantId, args.fecha, duracion, apertura, cierre
            );

            if (disponibles.length === 0) {
                return { estado: 'sin_turnos', mensaje: 'No hay horarios libres para esa fecha. Sugiere el siguiente día hábil.' };
            }

            return {
                estado: 'disponible',
                servicio_encontrado: item ? item.nombre : args.servicio_solicitado,
                opciones_hora_libre: disponibles,
                duracion_minutos: duracion,
                requisitos_previos: item?.requisitosPrevios || ''
            };
        }

        if (nombreFuncion === 'agendar_cita_oficial') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.fecha || '')) || !/^\d{2}:\d{2}$/.test(String(args.hora || ''))) {
                return { estado: 'error_formato', mensaje: 'Fecha u hora con formato inválido.' };
            }

            // Escudo Anti-Sabotaje: máximo 2 citas activas futuras por cliente/sesión
            const citasActivas = await Appointment.countDocuments({
                tenantId,
                clienteTelefono: fromPhone,
                estado: { $in: ['Pendiente', 'Confirmada', 'En Curso'] },
                fechaInicio: { $gte: new Date() }
            });

            if (citasActivas >= MAX_ACTIVE_APPOINTMENTS_PER_CLIENT) {
                return {
                    estado: 'limite_citas',
                    mensaje: `Ya registras ${MAX_ACTIVE_APPOINTMENTS_PER_CLIENT} citas activas próximas. Para agendar más turnos o modificar uno existente, escríbenos directo por WhatsApp.`
                };
            }

            const item = await buscarItemCatalogo(tenantId, args.servicio);
            const duracion = item?.duracionMinutos
                ? item.duracionMinutos
                : CalendarEngineService.calcularDuracionMinutos('general', args.servicio);

            const [h, m] = args.hora.split(':').map(Number);
            const fechaInicio = CalendarEngineService.construirFechaLocal(args.fecha, h, m);
            const fechaFin = new Date(fechaInicio.getTime() + duracion * 60000);

            if (isNaN(fechaInicio.getTime()) || fechaInicio < new Date()) {
                return { estado: 'hora_pasada', mensaje: 'No se puede agendar en una fecha u hora que ya pasó.' };
            }

            const libre = await CalendarEngineService.verificarBloqueLibre(tenantId, fechaInicio, fechaFin);
            if (!libre) {
                return { estado: 'ocupado', mensaje: 'Ese horario acaba de ocuparse. Por favor consulta otra hora disponible.' };
            }

            const modulosValidos = ['veterinaria', 'spa', 'guarderia', 'domicilios'];
            const moduloCita = modulosValidos.includes(item?.modulo) ? item.modulo : 'general';
            const nombreCliente = String(args.nombre_dueno || args['nombre_dueño'] || 'Cliente').trim().slice(0, 80);

            const nuevaCita = await Appointment.create({
                tenantId,
                clienteTelefono: fromPhone,
                nombreCliente,
                nombreMascota: String(args.nombre_mascota || 'Mascota').trim().slice(0, 60),
                servicio: item ? item.nombre : String(args.servicio).trim().slice(0, 100),
                modulo: moduloCita,
                fechaInicio,
                fechaFin,
                duracionMinutos: duracion,
                estado: 'Confirmada',
                origen: 'ia',
                creadoPor: 'Asistente IA',
                notasIA: String(args.notas || '').trim().slice(0, 200)
            });

            const horaFinTxt = CalendarEngineService.formatearHoraLocal(fechaFin);
            return {
                estado: 'exito',
                id_cita_mongodb: nuevaCita._id,
                requisitos_previos: item?.requisitosPrevios || '',
                mensaje: `Cita confirmada para ${nuevaCita.nombreMascota} el ${args.fecha} de ${args.hora} a ${horaFinTxt}.`
            };
        }

        return { estado: 'no_encontrada', mensaje: 'Herramienta desconocida.' };
    } catch (error) {
        console.error(`❌ Error ejecutando herramienta ${nombreFuncion}:`, error.message);
        return { estado: 'error', mensaje: 'Error interno verificando agenda.' };
    }
}

module.exports = {
    calendarToolsDefinition,
    ejecutarHerramientaCalendario
};
