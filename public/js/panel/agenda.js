/**
 * Módulo de Agenda Visual Interactiva (Día / Semana Multi-Doctor + WhatsApp Express 1-Clic)
 */
const AGENDA_TZ = 'America/Guayaquil';

function obtenerHoyLocalISO() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: AGENDA_TZ }).format(new Date());
}

window.AgendaState = {
    vista: 'dia',
    fechaBase: obtenerHoyLocalISO(),
    horario: { apertura: 9, cierre: 18, diasLaborales: [1, 2, 3, 4, 5, 6] },
    profesionales: [],
    citas: [],
    confirmarEliminarActivo: false,
    confirmarEliminarTimer: null
};

function sumarDiasISO(iso, dias) {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}

function obtenerLunesSemanaISO(iso) {
    const d = new Date(`${iso}T12:00:00Z`);
    const dia = d.getUTCDay(); // 0=Dom, 1=Lun ... 6=Sáb
    const diff = dia === 0 ? -6 : 1 - dia;
    d.setUTCDate(d.getUTCDate() + diff);
    return d.toISOString().slice(0, 10);
}

function extraerFechaHoraLocal(dateValue) {
    const dt = new Date(dateValue);
    const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: AGENDA_TZ }).format(dt);
    const hora = new Intl.DateTimeFormat('es-EC', {
        timeZone: AGENDA_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(dt);
    const [hStr, mStr] = hora.split(':');
    return { fecha, hora, hour: parseInt(hStr, 10) || 0, minute: parseInt(mStr, 10) || 0 };
}

function formatearFechaHumana(iso, incluirAnio = true) {
    const d = new Date(`${iso}T12:00:00-05:00`);
    const opts = incluirAnio
        ? { timeZone: AGENDA_TZ, weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }
        : { timeZone: AGENDA_TZ, weekday: 'short', day: '2-digit', month: 'short' };
    return new Intl.DateTimeFormat('es-EC', opts).format(d);
}

// ==========================================================
// 1. NAVEGACIÓN Y CARGA DESDE MONGODB
// ==========================================================
function cambiarModoVistaAgenda(modo) {
    window.AgendaState.vista = modo === 'semana' ? 'semana' : 'dia';
    const bDia = document.getElementById('btn-vista-dia');
    const bSem = document.getElementById('btn-vista-semana');
    if (bDia && bSem) {
        bDia.className = window.AgendaState.vista === 'dia'
            ? 'btn-brand px-3 py-1.5 rounded-lg cursor-pointer transition'
            : 'text-slate-600 px-3 py-1.5 rounded-lg cursor-pointer transition';
        bSem.className = window.AgendaState.vista === 'semana'
            ? 'btn-brand px-3 py-1.5 rounded-lg cursor-pointer transition'
            : 'text-slate-600 px-3 py-1.5 rounded-lg cursor-pointer transition';
    }
    cargarAgenda();
}

function moverFechaAgenda(direccion) {
    const salto = window.AgendaState.vista === 'semana' ? 7 * direccion : direccion;
    window.AgendaState.fechaBase = sumarDiasISO(window.AgendaState.fechaBase, salto);
    cargarAgenda();
}

function irAHoyAgenda() {
    window.AgendaState.fechaBase = obtenerHoyLocalISO();
    cargarAgenda();
}

function seleccionarFechaAgenda(val) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(val || ''))) {
        window.AgendaState.fechaBase = val;
        cargarAgenda();
    }
}

async function cargarAgenda() {
    const picker = document.getElementById('agenda-fecha-picker');
    if (picker) picker.value = window.AgendaState.fechaBase;

    const esSemana = window.AgendaState.vista === 'semana';
    const desde = esSemana ? obtenerLunesSemanaISO(window.AgendaState.fechaBase) : window.AgendaState.fechaBase;
    const hasta = esSemana ? sumarDiasISO(desde, 6) : desde;

    const lbl = document.getElementById('agenda-rango-label');
    if (lbl) {
        lbl.textContent = esSemana
            ? `${formatearFechaHumana(desde, false)} — ${formatearFechaHumana(hasta, false)}`
            : formatearFechaHumana(desde, true);
    }

    try {
        const url = apiUrl(`/api/agenda/bootstrap?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`);
        const res = await fetch(url, { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success) {
            toast(json.message || 'No se pudo cargar la agenda', 'error');
            return;
        }

        window.AgendaState.horario = json.data.horario || { apertura: 9, cierre: 18 };
        window.AgendaState.profesionales = json.data.profesionales || [];
        window.AgendaState.citas = json.data.citas || [];

        poblarSelectoresAgenda();
        renderizarAgenda();
    } catch (_) {
        toast('Error de conexión cargando agenda', 'error');
    }
}

function poblarSelectoresAgenda() {
    const profs = window.AgendaState.profesionales || [];

    // Filtro superior de profesionales
    const selFiltro = document.getElementById('agenda-filtro-prof');
    if (selFiltro) {
        const actual = selFiltro.value || 'todos';
        selFiltro.innerHTML = '<option value="todos">👥 Todos los profesionales</option>' +
            '<option value="sin_asignar">📌 Sin asignar (General)</option>' +
            profs.map(p => `<option value="${p._id}">👤 ${escapeHtml(p.nombre)} (${escapeHtml(p.rol.replace('_', ' '))})</option>`).join('');
        selFiltro.value = actual;
        if (!selFiltro.value) selFiltro.value = 'todos';
    }

    // Selector dentro del modal
    const selModalProf = document.getElementById('cita-profesional');
    if (selModalProf) {
        const val = selModalProf.value || '';
        selModalProf.innerHTML = '<option value="">Sin asignar (Agenda general)</option>' +
            profs.map(p => `<option value="${p._id}">${escapeHtml(p.nombre)} (${escapeHtml(p.rol.replace('_', ' '))})</option>`).join('');
        selModalProf.value = val;
    }

    // Selector de mascotas en modal
    const selPets = document.getElementById('cita-pet-select');
    if (selPets) {
        const pets = window.PanelState.pets || [];
        selPets.innerHTML = '<option value="">— Cliente nuevo / escribir manualmente —</option>' +
            pets.map(p => `<option value="${p._id}">🐾 ${escapeHtml(p.nombre)} — ${escapeHtml(p.dueno?.nombre || '')} (${escapeHtml(p.dueno?.telefono || '')})</option>`).join('');
    }

    // Selector de servicios con cita del catálogo (respetando módulos activos)
    const selServ = document.getElementById('cita-servicio-select');
    if (selServ) {
        const mod = window.PanelState.currentTenant?.modulos || {};
        const permitidos = new Set();
        if (mod.vet) permitidos.add('veterinaria');
        if (mod.spa) permitidos.add('spa');
        if (mod.guarderia) permitidos.add('guarderia');
        if (mod.domicilios) permitidos.add('domicilios');

        const servicios = (window.PanelState.catalogItems || []).filter(it =>
            it.activo !== false && it.tipo !== 'producto' && (permitidos.size === 0 || permitidos.has(it.modulo))
        );
        selServ.innerHTML = '<option value="">— Escribir servicio personalizado —</option>' +
            servicios.map(s => `<option value="${s._id}">${escapeHtml(s.nombre)} (${s.duracionMinutos || 30} min)</option>`).join('');
    }

    // Ocultar módulos desactivados en el desplegable de área
    const selMod = document.getElementById('cita-modulo');
    if (selMod) {
        const mod = window.PanelState.currentTenant?.modulos || {};
        const mapa = { veterinaria: mod.vet, spa: mod.spa, guarderia: mod.guarderia, domicilios: mod.domicilios, general: true };
        Array.from(selMod.options).forEach(opt => {
            const visible = Boolean(mapa[opt.value]);
            opt.hidden = !visible;
            opt.disabled = !visible;
        });
    }
}

// ==========================================================
// 2. RENDERIZADO VISUAL (DÍA POR HORAS / SEMANA 7 COLUMNAS)
// ==========================================================
function obtenerCitasFiltradasAgenda() {
    const profFiltro = document.getElementById('agenda-filtro-prof')?.value || 'todos';
    const verCanceladas = Boolean(document.getElementById('agenda-mostrar-canceladas')?.checked);

    return (window.AgendaState.citas || []).filter(c => {
        if (!verCanceladas && ['Cancelada', 'No Asistió'].includes(c.estado)) return false;
        if (profFiltro === 'sin_asignar' && c.profesionalId) return false;
        if (profFiltro !== 'todos' && profFiltro !== 'sin_asignar' && String(c.profesionalId || '') !== profFiltro) return false;
        return true;
    });
}

function estilosModuloCita(modulo) {
    const mapa = {
        veterinaria: { border: 'border-l-emerald-500', bg: 'bg-emerald-50/50', badge: 'bg-emerald-100 text-emerald-800', icono: '🏥' },
        spa: { border: 'border-l-purple-500', bg: 'bg-purple-50/50', badge: 'bg-purple-100 text-purple-800', icono: '✂️' },
        guarderia: { border: 'border-l-sky-500', bg: 'bg-sky-50/50', badge: 'bg-sky-100 text-sky-800', icono: '🏡' },
        domicilios: { border: 'border-l-rose-500', bg: 'bg-rose-50/50', badge: 'bg-rose-100 text-rose-800', icono: '🚐' }
    };
    return mapa[modulo] || { border: 'border-l-blue-500', bg: 'bg-blue-50/40', badge: 'bg-slate-100 text-slate-700', icono: '📅' };
}

function estiloEstadoCita(estado) {
    const mapa = {
        'Confirmada': 'bg-emerald-100 text-emerald-800',
        'Pendiente': 'bg-amber-100 text-amber-800',
        'En Curso': 'bg-blue-100 text-blue-800',
        'Completada': 'bg-slate-200 text-slate-700',
        'Cancelada': 'bg-red-100 text-red-700 line-through',
        'No Asistió': 'bg-red-100 text-red-700'
    };
    return mapa[estado] || 'bg-slate-100 text-slate-700';
}

function htmlTarjetaCita(c, compacta = false) {
    const ini = extraerFechaHoraLocal(c.fechaInicio);
    const fin = extraerFechaHoraLocal(c.fechaFin);
    const stMod = estilosModuloCita(c.modulo);
    const stEst = estiloEstadoCita(c.estado);
    const telLimpio = String(c.clienteTelefono || '').replace(/\D/g, '');
    const tieneTel = telLimpio.length >= 8 && !String(c.clienteTelefono).startsWith('web_') && !String(c.clienteTelefono).startsWith('sim_');
    const esIA = c.origen === 'ia';
    const inactiva = ['Cancelada', 'No Asistió'].includes(c.estado);

    return `
        <article onclick="abrirModalEditarCita('${c._id}')"
            class="border border-slate-200/90 border-l-4 ${stMod.border} ${stMod.bg} rounded-xl ${compacta ? 'p-2.5' : 'p-3'} hover:shadow-md transition cursor-pointer ${inactiva ? 'opacity-60' : ''}">
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <span class="font-mono font-extrabold text-[11px] text-slate-800">${ini.hora}–${fin.hora}</span>
                        ${esIA ? '<span class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[9px] font-extrabold">🤖 IA</span>' : ''}
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-extrabold ${stEst}">${escapeHtml(c.estado)}</span>
                    </div>
                    <p class="font-extrabold text-slate-900 text-xs mt-1 truncate">${stMod.icono} ${escapeHtml(c.nombreMascota || 'Mascota')} · ${escapeHtml(c.servicio)}</p>
                    <p class="text-[11px] text-slate-600 truncate">👤 ${escapeHtml(c.nombreCliente || 'Cliente')}${c.profesionalNombre ? ` · 👨‍⚕️ ${escapeHtml(c.profesionalNombre)}` : ''}</p>
                </div>
                ${tieneTel ? `
                    <button type="button" onclick="event.stopPropagation(); enviarRecordatorioCitaWhatsApp('${c._id}')"
                        title="Enviar recordatorio por WhatsApp"
                        class="w-7 h-7 rounded-lg bg-emerald-100 hover:bg-emerald-600 text-emerald-700 hover:text-white flex items-center justify-center shrink-0 transition cursor-pointer">
                        <i class="fa-brands fa-whatsapp text-xs"></i>
                    </button>
                ` : ''}
            </div>
            ${!compacta && c.notasIA ? `<p class="text-[10px] text-slate-500 mt-1.5 line-clamp-1 italic">📝 ${escapeHtml(c.notasIA)}</p>` : ''}
        </article>
    `;
}

function renderizarAgenda() {
    const cont = document.getElementById('agenda-contenedor');
    if (!cont) return;

    const citas = obtenerCitasFiltradasAgenda();
    const countEl = document.getElementById('agenda-resumen-count');
    if (countEl) {
        const activas = citas.filter(c => !['Cancelada', 'No Asistió'].includes(c.estado)).length;
        countEl.textContent = `${activas} cita(s) activa(s) en vista`;
    }

    if (window.AgendaState.vista === 'semana') {
        renderizarAgendaSemana(cont, citas);
    } else {
        renderizarAgendaDia(cont, citas);
    }
}

function renderizarAgendaDia(cont, citas) {
    const apertura = Math.max(6, Math.min(20, Number(window.AgendaState.horario?.apertura ?? 9)));
    const cierre = Math.max(apertura + 1, Math.min(23, Number(window.AgendaState.horario?.cierre ?? 18)));
    const fecha = window.AgendaState.fechaBase;

    const porHora = new Map();
    const fueraHorario = [];

    for (const c of citas) {
        const info = extraerFechaHoraLocal(c.fechaInicio);
        if (info.hour < apertura || info.hour >= cierre) {
            fueraHorario.push(c);
        } else {
            if (!porHora.has(info.hour)) porHora.set(info.hour, []);
            porHora.get(info.hour).push(c);
        }
    }

    let html = '<div class="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-xs divide-y divide-slate-100">';

    if (fueraHorario.length) {
        html += `
            <div class="p-3.5 bg-amber-50/60 flex flex-col sm:flex-row gap-3">
                <div class="sm:w-20 shrink-0 text-[11px] font-extrabold text-amber-800 pt-1">Fuera de horario</div>
                <div class="flex-1 grid grid-cols-1 md:grid-cols-2 gap-2">
                    ${fueraHorario.map(c => htmlTarjetaCita(c, false)).join('')}
                </div>
            </div>
        `;
    }

    for (let h = apertura; h < cierre; h++) {
        const horaStr = `${String(h).padStart(2, '0')}:00`;
        const delBloque = porHora.get(h) || [];

        const contenido = delBloque.length
            ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-2">${delBloque.map(c => htmlTarjetaCita(c, false)).join('')}</div>`
            : `<button type="button" onclick="abrirModalCita({ fecha: '${fecha}', hora: '${horaStr}' })"
                   class="w-full text-left px-3 py-2 rounded-xl border border-dashed border-transparent hover:border-slate-300 hover:bg-slate-50 text-[11px] text-slate-400 hover:text-slate-600 transition cursor-pointer">
                   + Libre — clic para agendar a las ${horaStr}
               </button>`;

        html += `
            <div class="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-start gap-2.5">
                <div class="sm:w-20 shrink-0 flex items-center justify-between sm:block">
                    <span class="font-mono text-xs font-extrabold text-slate-500">${horaStr}</span>
                    ${delBloque.length ? `<button type="button" onclick="abrirModalCita({ fecha: '${fecha}', hora: '${horaStr}' })" title="Agregar cita en esta hora" class="sm:mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-brand hover:underline cursor-pointer">+ Otra</button>` : ''}
                </div>
                <div class="flex-1 min-w-0">${contenido}</div>
            </div>
        `;
    }

    html += '</div>';
    cont.innerHTML = html;
}

function renderizarAgendaSemana(cont, citas) {
    const lunes = obtenerLunesSemanaISO(window.AgendaState.fechaBase);
    const hoy = obtenerHoyLocalISO();
    const porDia = new Map();

    for (const c of citas) {
        const info = extraerFechaHoraLocal(c.fechaInicio);
        if (!porDia.has(info.fecha)) porDia.set(info.fecha, []);
        porDia.get(info.fecha).push(c);
    }

    const cols = [];
    for (let i = 0; i < 7; i++) {
        const diaIso = sumarDiasISO(lunes, i);
        const delDia = porDia.get(diaIso) || [];
        const esHoy = diaIso === hoy;
        const titulo = formatearFechaHumana(diaIso, false);

        cols.push(`
            <div class="bg-white border ${esHoy ? 'border-blue-400 ring-2 ring-blue-100' : 'border-slate-200/80'} rounded-2xl p-3 flex flex-col gap-2.5 min-h-[220px]">
                <div class="flex items-center justify-between border-b border-slate-100 pb-2">
                    <button type="button" onclick="window.AgendaState.fechaBase='${diaIso}'; cambiarModoVistaAgenda('dia')"
                        class="text-left cursor-pointer group">
                        <p class="text-xs font-extrabold capitalize ${esHoy ? 'text-brand' : 'text-slate-800'} group-hover:underline">${escapeHtml(titulo)}</p>
                        <p class="text-[10px] text-slate-400">${delDia.length} cita(s)</p>
                    </button>
                    <button type="button" onclick="abrirModalCita({ fecha: '${diaIso}', hora: '09:00' })"
                        title="Nueva cita este día"
                        class="w-7 h-7 rounded-lg bg-slate-100 hover:bg-blue-600 text-slate-600 hover:text-white flex items-center justify-center text-xs transition cursor-pointer">
                        <i class="fa-solid fa-plus"></i>
                    </button>
                </div>
                <div class="space-y-2 flex-1">
                    ${delDia.length
                        ? delDia.map(c => htmlTarjetaCita(c, true)).join('')
                        : '<p class="text-[11px] text-slate-300 text-center py-8">Sin citas</p>'}
                </div>
            </div>
        `);
    }

    cont.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">${cols.join('')}</div>`;
}

// ==========================================================
// 3. MODAL DE CITA (CREAR, EDITAR, RECORDATORIO WHATSAPP Y BORRAR)
// ==========================================================
function resetConfirmEliminarCita() {
    window.AgendaState.confirmarEliminarActivo = false;
    if (window.AgendaState.confirmarEliminarTimer) clearTimeout(window.AgendaState.confirmarEliminarTimer);
    const btn = document.getElementById('btn-cita-eliminar');
    if (btn) {
        btn.innerHTML = '<i class="fa-solid fa-trash mr-1"></i> Eliminar';
        btn.className = 'bg-red-50 hover:bg-red-100 text-red-600 px-3 py-2 rounded-xl font-bold cursor-pointer' + (document.getElementById('cita-id')?.value ? '' : ' hidden');
    }
}

function mostrarErrorCita(msg) {
    const box = document.getElementById('cita-error-box');
    if (!box) return;
    if (!msg) {
        box.classList.add('hidden');
        box.textContent = '';
    } else {
        box.textContent = msg;
        box.classList.remove('hidden');
    }
}

function abrirModalCita(preset = {}) {
    poblarSelectoresAgenda();
    document.getElementById('form-cita')?.reset();
    document.getElementById('cita-id').value = '';
    document.getElementById('modal-cita-titulo').textContent = 'Nueva Cita';
    document.getElementById('modal-cita-origen').classList.add('hidden');
    document.getElementById('btn-cita-wapp').classList.add('hidden');
    document.getElementById('btn-cita-eliminar').classList.add('hidden');
    mostrarErrorCita('');
    resetConfirmEliminarCita();

    document.getElementById('cita-fecha').value = preset.fecha || window.AgendaState.fechaBase || obtenerHoyLocalISO();
    document.getElementById('cita-hora').value = preset.hora || '09:00';
    document.getElementById('cita-duracion').value = 30;
    document.getElementById('cita-estado').value = 'Confirmada';

    const mod = window.PanelState.currentTenant?.modulos || {};
    const selMod = document.getElementById('cita-modulo');
    if (selMod) {
        if (mod.vet) selMod.value = 'veterinaria';
        else if (mod.spa) selMod.value = 'spa';
        else if (mod.guarderia) selMod.value = 'guarderia';
        else selMod.value = 'general';
    }

    document.getElementById('modal-cita').classList.remove('hidden');
}

function abrirModalEditarCita(citaId) {
    const c = (window.AgendaState.citas || []).find(x => x._id === citaId);
    if (!c) return;

    poblarSelectoresAgenda();
    mostrarErrorCita('');
    resetConfirmEliminarCita();

    const ini = extraerFechaHoraLocal(c.fechaInicio);
    const dur = c.duracionMinutos || Math.max(15, Math.round((new Date(c.fechaFin) - new Date(c.fechaInicio)) / 60000));

    document.getElementById('cita-id').value = c._id;
    document.getElementById('modal-cita-titulo').textContent = `Editar Cita · ${c.nombreMascota || 'Mascota'}`;
    document.getElementById('modal-cita-origen').classList.toggle('hidden', c.origen !== 'ia');

    document.getElementById('cita-pet-select').value = c.petId || '';
    document.getElementById('cita-mascota').value = c.nombreMascota || '';
    document.getElementById('cita-cliente').value = c.nombreCliente || '';
    document.getElementById('cita-telefono').value = c.clienteTelefono && c.clienteTelefono !== 'sin_telefono' ? c.clienteTelefono : '';
    document.getElementById('cita-servicio-select').value = '';
    document.getElementById('cita-servicio').value = c.servicio || '';
    document.getElementById('cita-modulo').value = c.modulo || 'general';
    document.getElementById('cita-fecha').value = ini.fecha;
    document.getElementById('cita-hora').value = ini.hora;
    document.getElementById('cita-duracion').value = dur;
    document.getElementById('cita-profesional').value = c.profesionalId || '';
    document.getElementById('cita-estado').value = c.estado || 'Confirmada';
    document.getElementById('cita-notas').value = c.notasIA || '';
    document.getElementById('cita-sobrecupo').checked = false;

    const telLimpio = String(c.clienteTelefono || '').replace(/\D/g, '');
    const btnWapp = document.getElementById('btn-cita-wapp');
    if (telLimpio.length >= 8 && !String(c.clienteTelefono).startsWith('web_') && !String(c.clienteTelefono).startsWith('sim_')) {
        btnWapp.classList.remove('hidden');
        btnWapp.classList.add('inline-flex');
    } else {
        btnWapp.classList.add('hidden');
        btnWapp.classList.remove('inline-flex');
    }

    const esAdmin = ['superadmin', 'admin_tienda'].includes(window.PanelState.currentUser?.rol || '');
    const btnDel = document.getElementById('btn-cita-eliminar');
    btnDel.classList.toggle('hidden', !esAdmin);

    document.getElementById('modal-cita').classList.remove('hidden');
}

function cerrarModalCita() {
    resetConfirmEliminarCita();
    document.getElementById('modal-cita')?.classList.add('hidden');
}

function autocompletarMascotaCita() {
    const petId = document.getElementById('cita-pet-select').value;
    if (!petId) return;
    const pet = (window.PanelState.pets || []).find(p => p._id === petId);
    if (!pet) return;
    document.getElementById('cita-mascota').value = pet.nombre || '';
    document.getElementById('cita-cliente').value = pet.dueno?.nombre || '';
    document.getElementById('cita-telefono').value = pet.dueno?.telefono || '';
}

function autocompletarServicioCita() {
    const itemId = document.getElementById('cita-servicio-select').value;
    if (!itemId) return;
    const it = (window.PanelState.catalogItems || []).find(x => x._id === itemId);
    if (!it) return;
    document.getElementById('cita-servicio').value = it.nombre || '';
    document.getElementById('cita-duracion').value = it.duracionMinutos || 30;
    const selMod = document.getElementById('cita-modulo');
    if (selMod && ['veterinaria', 'spa', 'guarderia', 'domicilios'].includes(it.modulo)) {
        selMod.value = it.modulo;
    }
}

function enviarRecordatorioCitaWhatsApp(citaId) {
    const c = (window.AgendaState.citas || []).find(x => x._id === citaId);
    if (!c) return;
    const tel = String(c.clienteTelefono || '').replace(/\D/g, '');
    if (tel.length < 8) {
        toast('Esta cita no tiene un teléfono de WhatsApp válido', 'error');
        return;
    }

    const t = window.PanelState.currentTenant || {};
    const clinica = t.nombreNegocio || 'nuestro local';
    const portalUrl = t.slug ? `${window.location.origin}/c/${t.slug}` : window.location.origin;
    const ini = extraerFechaHoraLocal(c.fechaInicio);
    const fechaTxt = `${formatearFechaHumana(ini.fecha, false)} a las ${ini.hora}`;
    const plantilla = (t.mensajeria?.plantillas?.recordatorio_cita || '').trim();

    let msg = '';
    if (plantilla) {
        msg = plantilla
            .replace(/\{dueno\}/gi, c.nombreCliente || 'Cliente')
            .replace(/\{mascota\}/gi, c.nombreMascota || 'tu mascota')
            .replace(/\{clinica\}/gi, clinica)
            .replace(/\{fecha\}/gi, fechaTxt)
            .replace(/\{servicio\}/gi, c.servicio || 'tu cita')
            .replace(/\{link_portal\}/gi, portalUrl);
    } else {
        msg = `Hola ${c.nombreCliente || ''} 👋 Te recordamos la cita de *${c.nombreMascota || 'tu mascota'}* en *${clinica}* el ${fechaTxt} (${c.servicio}). ¡Te esperamos! 🐾`;
    }

    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
}

function enviarRecordatorioCitaModal() {
    const id = document.getElementById('cita-id')?.value;
    if (id) enviarRecordatorioCitaWhatsApp(id);
}

async function eliminarCitaActual() {
    const id = document.getElementById('cita-id')?.value;
    if (!id) return;
    const btn = document.getElementById('btn-cita-eliminar');

    if (!window.AgendaState.confirmarEliminarActivo) {
        window.AgendaState.confirmarEliminarActivo = true;
        btn.innerHTML = '<i class="fa-solid fa-triangle-exclamation mr-1"></i> ¿Confirmar?';
        btn.className = 'bg-red-600 text-white px-3 py-2 rounded-xl font-bold cursor-pointer';
        window.AgendaState.confirmarEliminarTimer = setTimeout(resetConfirmEliminarCita, 4500);
        return;
    }

    resetConfirmEliminarCita();
    const res = await fetch(apiUrl(`/api/agenda/${id}`), {
        method: 'DELETE',
        credentials: 'include'
    });
    const json = await res.json();
    if (res.ok && json.success) {
        toast('Cita eliminada del calendario');
        cerrarModalCita();
        await cargarAgenda();
        cargarResumen();
    } else {
        toast(json.message || 'No se pudo eliminar la cita', 'error');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('form-cita')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        mostrarErrorCita('');

        const id = document.getElementById('cita-id').value;
        const btn = document.getElementById('btn-cita-guardar');
        btn.disabled = true;
        btn.textContent = 'Guardando...';

        const payload = {
            petId: document.getElementById('cita-pet-select').value || null,
            nombreMascota: document.getElementById('cita-mascota').value.trim(),
            nombreCliente: document.getElementById('cita-cliente').value.trim(),
            clienteTelefono: document.getElementById('cita-telefono').value.trim(),
            servicio: document.getElementById('cita-servicio').value.trim(),
            modulo: document.getElementById('cita-modulo').value,
            fecha: document.getElementById('cita-fecha').value,
            hora: document.getElementById('cita-hora').value,
            duracionMinutos: parseInt(document.getElementById('cita-duracion').value, 10) || 30,
            profesionalId: document.getElementById('cita-profesional').value || null,
            estado: document.getElementById('cita-estado').value,
            notas: document.getElementById('cita-notas').value.trim(),
            forzarSobrecupo: document.getElementById('cita-sobrecupo').checked
        };

        try {
            const url = id ? apiUrl(`/api/agenda/${id}`) : apiUrl('/api/agenda');
            const res = await fetch(url, {
                method: id ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            const json = await res.json();

            if (res.ok && json.success) {
                toast(id ? 'Cita actualizada en calendario' : '📅 Cita agendada correctamente');
                cerrarModalCita();
                await cargarAgenda();
                cargarResumen();
            } else {
                mostrarErrorCita(json.message || 'No se pudo guardar la cita.');
            }
        } catch (_) {
            mostrarErrorCita('Error de conexión al guardar la cita.');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Guardar Cita';
        }
    });
});
