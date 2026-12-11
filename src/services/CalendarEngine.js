/**
 * Motor Matemático de Disponibilidad y Agenda (CalendarEngine)
 * Fijado a UTC-5 (Ecuador / Colombia) para evitar desfases horarios en Render.
 */
const Appointment = require('../models/Appointment');

const TIMEZONE_LOCAL = 'America/Guayaquil'; // UTC-5 permanente (misma hora que America/Bogota)

function construirFechaLocal(fechaString, hora = 0, minuto = 0) {
    const h = String(hora).padStart(2, '0');
    const m = String(minuto).padStart(2, '0');
    return new Date(`${fechaString}T${h}:${m}:00-05:00`);
}

function formatearHoraLocal(fechaDate) {
    return new Intl.DateTimeFormat('es-EC', {
        timeZone: TIMEZONE_LOCAL,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).format(fechaDate);
}

class CalendarEngineService {

    static calcularDuracionMinutos(modulo, detalles = '') {
        const texto = String(detalles).toLowerCase();
        if (modulo === 'veterinaria') {
            if (texto.includes('vacuna') || texto.includes('desparasita')) return 15;
            if (texto.includes('control') || texto.includes('rutina')) return 30;
            return 45;
        }
        if (modulo === 'spa') {
            if (texto.includes('grande') || texto.includes('deslanado') || texto.includes('husky') || texto.includes('golden')) return 90;
            if (texto.includes('mediano')) return 60;
            return 45;
        }
        return 30;
    }

    static async consultarDisponibilidad(tenantId, fechaString, duracionNecesaria, horarioApertura = 9, horarioCierre = 18) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaString))) {
            return [];
        }

        const inicioDia = construirFechaLocal(fechaString, horarioApertura, 0);
        const finDia = construirFechaLocal(fechaString, horarioCierre, 0);

        const citasExistentes = await Appointment.find({
            tenantId,
            fechaInicio: { $lt: finDia },
            fechaFin: { $gt: inicioDia },
            estado: { $ne: 'Cancelada' }
        }).lean();

        const ahora = new Date();
        const slotsDisponibles = [];
        let horaActual = new Date(inicioDia);

        while (horaActual < finDia) {
            const finPosibleSlot = new Date(horaActual.getTime() + duracionNecesaria * 60000);

            // Evita ofrecer horas que ya pasaron hoy y valida que termine antes del cierre
            if (horaActual > ahora && finPosibleSlot <= finDia) {
                const hayChoque = citasExistentes.some(cita => {
                    return horaActual < cita.fechaFin && finPosibleSlot > cita.fechaInicio;
                });

                if (!hayChoque) {
                    slotsDisponibles.push(formatearHoraLocal(horaActual));
                }
            }
            horaActual = new Date(horaActual.getTime() + 30 * 60000);
        }

        return slotsDisponibles;
    }

    /**
     * Doble validación anti-choque justo antes de guardar en MongoDB
     */
    static async verificarBloqueLibre(tenantId, fechaInicio, fechaFin) {
        const choque = await Appointment.findOne({
            tenantId,
            estado: { $ne: 'Cancelada' },
            fechaInicio: { $lt: fechaFin },
            fechaFin: { $gt: fechaInicio }
        }).lean();

        return !choque;
    }
}

CalendarEngineService.construirFechaLocal = construirFechaLocal;
CalendarEngineService.formatearHoraLocal = formatearHoraLocal;

module.exports = CalendarEngineService;