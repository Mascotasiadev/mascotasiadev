/**
 * Módulo de Hospitalización, Cirugías y Kardex de Dosis por Hora
 */
window.HospitalState = {
    activos: [],
    historial: [],
    veterinarios: [],
    resumen: { totalInternados: 0, criticos: 0, dosisAtrasadas: 0, dosisProximas: 0 },
    fichaActualId: null
};

const HOSP_TZ = 'America/Guayaquil';

function puedeEditarHospital() {
    return ['superadmin', 'admin_tienda', 'veterinario'].includes(window.PanelState.currentUser?.rol || '');
}

function cerrarModalHospital(id) {
    document.getElementById(id)?.classList.add('hidden');
}

function formatearFechaHoraHosp(val) {
    if (!val) return '-';
    return new Intl.DateTimeFormat('es-EC', {
        timeZone: HOSP_TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(new Date(val));
}

function obtenerHoraActualLocal() {
    return new Intl.DateTimeFormat('es-EC', {
        timeZone: HOSP_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(new Date());
}

function obtenerHoyLocalHosp() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: HOSP_TZ }).format(new Date());
}

function estiloGravedad(g) {
    const mapa = {
        estable: { cls: 'bg-emerald-100 text-emerald-800', border: 'border-l-emerald-500', label: '🟢 Estable' },
        observacion: { cls: 'bg-amber-100 text-amber-800', border: 'border-l-amber-500', label: '🟡 Observación' },
        delicado: { cls: 'bg-orange-100 text-orange-800', border: 'border-l-orange-500', label: '🟠 Delicado' },
        critico: { cls: 'bg-red-600 text-white animate-pulse', border: 'border-l-red-600', label: '🔴 Crítico' }
    };
    return mapa[g] || mapa.estable;
}

function etiquetaTipoHosp(t) {
    const mapa = {
        hospitalizacion: '🏥 Hospitalización',
        cirugia: '🔪 Cirugía',
        observacion: '👁️ Observación',
        uci: '🚨 UCI'
    };
    return mapa[t] || '🏥 Hospitalización';
}

function buscarHospitalPorId(id) {
    return (window.HospitalState.activos || []).find(x => x._id === id)
        || (window.HospitalState.historial || []).find(x => x._id === id)
        || null;
}

function cambiarTabHospital(tab, btn) {
    ['activos', 'kardex', 'historial'].forEach(t => {
        document.getElementById(`hosp-tab-${t}`)?.classList.toggle('hidden', t !== tab);
    });
    document.querySelectorAll('.hosp-tab').forEach(b => {
        b.className = 'hosp-tab text-slate-600 hover:bg-slate-100 px-4 py-2 rounded-xl cursor-pointer';
    });
    if (btn) btn.className = 'hosp-tab btn-brand px-4 py-2 rounded-xl cursor-pointer';
}

// 1. CARGA Y RENDER DEL TABLERO PRINCIPAL
async function cargarHospital() {
    try {
        const res = await fetch(apiUrl('/api/hospital/bootstrap'), { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success) return;

        window.HospitalState.activos = json.data.activos || [];
        window.HospitalState.historial = json.data.historial || [];
        window.HospitalState.veterinarios = json.data.veterinarios || [];
        window.HospitalState.resumen = json.data.resumen || { totalInternados: 0, criticos: 0, dosisAtrasadas: 0, dosisProximas: 0 };

        document.getElementById('btn-hosp-nuevo-ingreso')?.classList.toggle('hidden', !puedeEditarHospital());

        pintarKpisHospital();
        renderizarTableroHospital();
        renderizarKardexGlobal();
        renderizarHistorialHospital();

        if (window.HospitalState.fichaActualId) {
            const actualizada = buscarHospitalPorId(window.HospitalState.fichaActualId);
            if (actualizada) pintarFichaHospital(actualizada);
        }
    } catch (_) {
        toast('Error cargando hospitalización', 'error');
    }
}

function pintarKpisHospital() {
    const r = window.HospitalState.resumen;
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt('hosp-kpi-internados', r.totalInternados);
    setTxt('hosp-kpi-criticos', r.criticos);
    setTxt('hosp-kpi-atrasadas', r.dosisAtrasadas);
    setTxt('hosp-kpi-proximas', r.dosisProximas);
    setTxt('badge-hospital-count', r.totalInternados);

    const cardAtr = document.getElementById('hosp-card-atrasadas');
    if (cardAtr) {
        cardAtr.className = r.dosisAtrasadas > 0
            ? 'bg-red-50/70 border border-red-300 rounded-2xl p-4 shadow-xs'
            : 'bg-white border border-slate-200/80 rounded-2xl p-4 shadow-xs';
    }
}

function renderizarTableroHospital() {
    const grid = document.getElementById('hosp-tab-activos');
    if (!grid) return;

    const activos = window.HospitalState.activos || [];
    if (!activos.length) {
        grid.innerHTML = `
            <div class="col-span-full bg-white border border-slate-200/80 rounded-2xl p-10 text-center space-y-3">
                <div class="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 mx-auto flex items-center justify-center text-xl">
                    <i class="fa-solid fa-bed-pulse"></i>
                </div>
                <p class="text-sm font-bold text-slate-800">No hay pacientes internados en este momento</p>
                <p class="text-xs text-slate-400">Cuando ingreses una mascota a hospitalización, observación o cirugía aparecerá aquí con su Kardex por hora.</p>
                ${puedeEditarHospital() ? `<button type="button" onclick="abrirModalIngresoHospital()" class="btn-brand px-4 py-2 rounded-xl text-xs font-bold cursor-pointer">+ Ingresar Paciente</button>` : ''}
            </div>
        `;
        return;
    }

    const ahora = Date.now();
    grid.innerHTML = activos.map(h => {
        const grav = estiloGravedad(h.gravedad);
        const foto = h.fotoUrl
            ? `<img src="${escapeHtml(h.fotoUrl)}" class="w-full h-full object-cover" alt="${escapeHtml(h.nombreMascota)}">`
            : '<span class="text-xl">🐾</span>';

        const pendientes = (h.kardex || []).filter(d => d.estado === 'pendiente');
        const atrasadas = pendientes.filter(d => new Date(d.programadaPara).getTime() < ahora).length;
        const proxDosis = pendientes[0] || null;
        const ultimoSigno = (h.signosVitales || [])[0] || null;

        let badgeKardex = '<span class="text-[10px] text-slate-400">Sin dosis pendientes</span>';
        if (atrasadas > 0) {
            badgeKardex = `<span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-extrabold text-[10px]">⚠️ ${atrasadas} dosis atrasada(s)</span>`;
        } else if (proxDosis) {
            badgeKardex = `<span class="text-[10px] text-indigo-700 font-bold truncate">💉 Próx: ${escapeHtml(proxDosis.medicamento)} (${formatearFechaHoraHosp(proxDosis.programadaPara)})</span>`;
        }

        const signosHtml = ultimoSigno
            ? `<div class="flex flex-wrap gap-1.5 text-[10px] font-mono text-slate-600">
                   ${ultimoSigno.temperaturaC !== null ? `<span class="bg-slate-100 px-2 py-0.5 rounded">🌡️ ${ultimoSigno.temperaturaC}°C</span>` : ''}
                   ${ultimoSigno.frecuenciaCardiaca !== null ? `<span class="bg-slate-100 px-2 py-0.5 rounded">❤️ ${ultimoSigno.frecuenciaCardiaca} lpm</span>` : ''}
                   ${ultimoSigno.frecuenciaRespiratoria !== null ? `<span class="bg-slate-100 px-2 py-0.5 rounded">🫁 ${ultimoSigno.frecuenciaRespiratoria} rpm</span>` : ''}
               </div>`
            : '<p class="text-[10px] text-slate-400 italic">Sin control de signos vitales aún</p>';

        return `
            <article class="bg-white border border-slate-200/90 border-l-4 ${grav.border} rounded-2xl p-4 shadow-xs hover:shadow-md transition flex flex-col justify-between gap-3 text-xs">
                <div class="space-y-2.5">
                    <div class="flex items-start gap-3">
                        <div class="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center overflow-hidden shrink-0">${foto}</div>
                        <div class="min-w-0 flex-1">
                            <div class="flex items-center justify-between gap-1.5">
                                <h3 class="font-extrabold text-sm text-slate-900 truncate">${escapeHtml(h.nombreMascota)}</h3>
                                <span class="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono font-bold text-[10px] shrink-0">${escapeHtml(h.jaula)}</span>
                            </div>
                            <p class="text-[11px] text-slate-500 truncate">${escapeHtml(h.raza || h.especie)} · 👤 ${escapeHtml(h.duenoNombre)}</p>
                            <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                                <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${grav.cls}">${grav.label}</span>
                                <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">${etiquetaTipoHosp(h.tipo)}</span>
                            </div>
                        </div>
                    </div>

                    <div class="bg-slate-50 rounded-xl p-2.5 space-y-1">
                        <p class="font-bold text-slate-800 line-clamp-1">${escapeHtml(h.motivoIngreso)}</p>
                        <p class="text-[10px] text-slate-500">Ingreso: ${formatearFechaHoraHosp(h.fechaIngreso)} · Vet: ${escapeHtml(h.veterinarioNombre || '-')}</p>
                    </div>

                    ${signosHtml}
                    <div class="pt-1 flex items-center justify-between gap-2">${badgeKardex}</div>
                </div>

                <div class="flex gap-2 pt-2.5 border-t border-slate-100">
                    <button type="button" onclick="abrirFichaHospital('${h._id}', 'kardex')" class="flex-1 btn-brand py-2 rounded-xl font-bold cursor-pointer">
                        <i class="fa-solid fa-syringe mr-1"></i> Kardex & Ficha
                    </button>
                    <button type="button" onclick="abrirFichaHospital('${h._id}', 'signos')" class="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer" title="Registrar signos vitales">
                        <i class="fa-solid fa-heart-pulse"></i>
                    </button>
                </div>
            </article>
        `;
    }).join('');
}

function renderizarKardexGlobal() {
    const cont = document.getElementById('hosp-kardex-global-list');
    if (!cont) return;

    const todas = [];
    for (const h of window.HospitalState.activos || []) {
        for (const d of h.kardex || []) {
            if (d.estado === 'pendiente') {
                todas.push({ hosp: h, dose: d });
            }
        }
    }
    todas.sort((a, b) => new Date(a.dose.programadaPara) - new Date(b.dose.programadaPara));

    if (!todas.length) {
        cont.innerHTML = '<div class="p-8 text-center text-slate-400">No hay dosis pendientes programadas en este turno.</div>';
        return;
    }

    const ahora = Date.now();
    const en60Min = ahora + 60 * 60 * 1000;
    const puedeEditar = puedeEditarHospital();

    cont.innerHTML = todas.map(({ hosp, dose }) => {
        const ts = new Date(dose.programadaPara).getTime();
        const atrasada = ts < ahora;
        const pronta = !atrasada && ts <= en60Min;
        const badgeHora = atrasada
            ? 'bg-red-100 text-red-700'
            : pronta ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700';

        return `
            <div class="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${atrasada ? 'bg-red-50/40' : 'hover:bg-slate-50'}">
                <div class="flex items-start gap-3 min-w-0">
                    <span class="px-2.5 py-1 rounded-lg font-mono font-extrabold text-[11px] shrink-0 ${badgeHora}">
                        ${formatearFechaHoraHosp(dose.programadaPara)}
                    </span>
                    <div class="min-w-0">
                        <p class="font-extrabold text-slate-900 truncate">
                            🐾 ${escapeHtml(hosp.nombreMascota)} <span class="text-slate-400 font-mono text-[10px]">(${escapeHtml(hosp.jaula)})</span>
                            — ${escapeHtml(dose.medicamento)} <span class="text-brand">${escapeHtml(dose.dosis)}</span>
                        </p>
                        <p class="text-[11px] text-slate-500">Vía ${escapeHtml(dose.via)}${dose.observacion ? ' · ' + escapeHtml(dose.observacion) : ''}</p>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    ${puedeEditar ? `
                        <button type="button" onclick="actualizarEstadoDosis('${hosp._id}', '${dose._id}', 'aplicada')"
                            class="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-xl font-bold cursor-pointer">
                            <i class="fa-solid fa-check mr-1"></i> Aplicada
                        </button>
                    ` : ''}
                    <button type="button" onclick="abrirFichaHospital('${hosp._id}', 'kardex')"
                        class="bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-1.5 rounded-xl font-bold cursor-pointer">
                        Ver ficha
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function renderizarHistorialHospital() {
    const tbody = document.getElementById('hosp-tabla-historial');
    if (!tbody) return;

    const lista = window.HospitalState.historial || [];
    if (!lista.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-400">Sin altas hospitalarias registradas todavía.</td></tr>';
        return;
    }

    const badgesEstado = {
        alta_medica: '<span class="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">✅ Alta Médica</span>',
        remitido: '<span class="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">🚑 Remitido</span>',
        fallecido: '<span class="px-2.5 py-1 rounded-full bg-slate-200 text-slate-700 font-bold text-[10px]">🕊️ Fallecido</span>'
    };

    tbody.innerHTML = lista.map(h => `
        <tr class="hover:bg-slate-50">
            <td class="p-3.5">
                <p class="font-extrabold text-slate-900">🐾 ${escapeHtml(h.nombreMascota)} <span class="text-slate-400 font-mono text-[10px]">(${escapeHtml(h.jaula)})</span></p>
                <p class="text-[11px] text-slate-500">👤 ${escapeHtml(h.duenoNombre)}</p>
            </td>
            <td class="p-3.5">
                <p class="font-bold text-slate-800">${etiquetaTipoHosp(h.tipo)}</p>
                <p class="text-[11px] text-slate-500 max-w-xs truncate">${escapeHtml(h.motivoIngreso)}</p>
            </td>
            <td class="p-3.5 whitespace-nowrap text-[11px] text-slate-600">
                <p>In: ${formatearFechaHoraHosp(h.fechaIngreso)}</p>
                <p>Alta: <strong>${formatearFechaHoraHosp(h.fechaAlta)}</strong></p>
            </td>
            <td class="p-3.5">${badgesEstado[h.estado] || escapeHtml(h.estado)}</td>
            <td class="p-3.5 text-right whitespace-nowrap space-x-1">
                <button type="button" onclick="abrirFichaHospital('${h._id}', 'kardex')" class="bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer">Ver</button>
                <button type="button" onclick="imprimirEpicrisisHospital('${h._id}')" class="bg-slate-900 hover:bg-slate-800 text-white px-2.5 py-1.5 rounded-lg font-bold cursor-pointer" title="Imprimir Epicrisis">
                    <i class="fa-solid fa-print"></i>
                </button>
            </td>
        </tr>
    `).join('');
}

// 2. MODAL INGRESO HOSPITALARIO
function toggleCamposCirugiaIngreso() {
    const tipo = document.getElementById('hi-tipo')?.value;
    document.getElementById('wrap-hi-cirugia')?.classList.toggle('hidden', tipo !== 'cirugia');
}

function poblarSelectoresIngresoHospital() {
    const selPet = document.getElementById('hi-pet');
    if (selPet) {
        const pets = window.PanelState.pets || [];
        selPet.innerHTML = '<option value="">Selecciona una mascota...</option>' +
            pets.map(p => `<option value="${p._id}">🐾 ${escapeHtml(p.nombre)} — ${escapeHtml(p.dueno?.nombre || '')} (${escapeHtml(p.raza || p.especie)})</option>`).join('');
    }

    const vets = window.HospitalState.veterinarios || [];
    const optsVet = vets.length
        ? vets.map(v => `<option value="${v._id}">${escapeHtml(v.nombre)}</option>`).join('')
        : `<option value="">${escapeHtml(window.PanelState.currentUser?.nombre || 'Veterinario')}</option>`;

    const hiVet = document.getElementById('hi-vet');
    const heVet = document.getElementById('he-vet');
    if (hiVet) hiVet.innerHTML = optsVet;
    if (heVet) heVet.innerHTML = optsVet;
}

function abrirModalIngresoHospital() {
    if (!puedeEditarHospital()) {
        toast('Solo veterinarios o administradores pueden ingresar pacientes', 'error');
        return;
    }
    poblarSelectoresIngresoHospital();
    document.getElementById('form-hospital-ingreso')?.reset();
    document.getElementById('hi-jaula').value = `Box ${(window.HospitalState.activos?.length || 0) + 1}`;
    toggleCamposCirugiaIngreso();
    document.getElementById('modal-hospital-ingreso')?.classList.remove('hidden');
}

// 3. FICHA HOSPITALARIA (KARDEX + SIGNOS + CIRUGÍA)
function cambiarTabFichaHospital(tab, btn) {
    ['kardex', 'signos', 'cirugia'].forEach(t => {
        document.getElementById(`hf-panel-${t}`)?.classList.toggle('hidden', t !== tab);
    });
    document.querySelectorAll('.hf-tab').forEach(b => {
        b.classList.remove('border-blue-600', 'text-blue-600');
        b.classList.add('border-transparent', 'text-slate-500');
    });
    if (btn) {
        btn.classList.add('border-blue-600', 'text-blue-600');
        btn.classList.remove('border-transparent', 'text-slate-500');
    }
}

function toggleCantidadKardex() {
    const freq = Number(document.getElementById('hk-freq')?.value || 0);
    document.getElementById('wrap-hk-cant')?.classList.toggle('hidden', freq === 0);
}

function abrirFichaHospital(id, tabInicial = 'kardex') {
    const h = buscarHospitalPorId(id);
    if (!h) return;

    window.HospitalState.fichaActualId = h._id;
    poblarSelectoresIngresoHospital();
    pintarFichaHospital(h);

    const btnTab = document.querySelector(`.hf-tab[data-hftab="${tabInicial}"]`);
    cambiarTabFichaHospital(tabInicial, btnTab);
    document.getElementById('modal-hospital-ficha')?.classList.remove('hidden');
}

function pintarFichaHospital(h) {
    const grav = estiloGravedad(h.gravedad);
    const internado = h.estado === 'internado';
    const puedeEditar = puedeEditarHospital();

    document.getElementById('hf-nombre').textContent = h.nombreMascota;
    document.getElementById('hf-jaula-badge').textContent = h.jaula;
    const gBadge = document.getElementById('hf-gravedad-badge');
    gBadge.className = `px-2 py-0.5 rounded-full text-[10px] font-extrabold ${grav.cls}`;
    gBadge.textContent = internado ? grav.label : h.estado.replace('_', ' ').toUpperCase();

    document.getElementById('hf-sub').textContent =
        `${etiquetaTipoHosp(h.tipo)} · Dueño: ${h.duenoNombre} (${h.duenoTelefono || 'Sin tel.'}) · Vet: ${h.veterinarioNombre || '-'}`;

    document.getElementById('hf-avatar').innerHTML = h.fotoUrl
        ? `<img src="${escapeHtml(h.fotoUrl)}" class="w-full h-full object-cover" alt="${escapeHtml(h.nombreMascota)}">`
        : '🐾';

    const alertasBox = document.getElementById('hf-alertas');
    const partesAlerta = [];
    if (h.alergias) partesAlerta.push(`<span>⚠️ <strong>Alergias:</strong> ${escapeHtml(h.alergias)}</span>`);
    if (h.dietaEspecial) partesAlerta.push(`<span>🥣 <strong>Dieta:</strong> ${escapeHtml(h.dietaEspecial)}</span>`);
    if (partesAlerta.length) {
        alertasBox.innerHTML = partesAlerta.join('');
        alertasBox.classList.remove('hidden');
    } else {
        alertasBox.classList.add('hidden');
    }

    document.getElementById('btn-hf-alta')?.classList.toggle('hidden', !internado || !puedeEditar);
    document.getElementById('btn-hf-epicrisis')?.classList.toggle('hidden', internado);
    document.getElementById('form-hosp-kardex')?.classList.toggle('hidden', !internado || !puedeEditar);
    document.getElementById('form-hosp-signos')?.classList.toggle('hidden', !internado || !puedeEditar);
    document.getElementById('btn-he-guardar')?.classList.toggle('hidden', !puedeEditar);

    const fk = document.getElementById('hk-fecha');
    const hk = document.getElementById('hk-hora');
    if (fk && !fk.value) fk.value = obtenerHoyLocalHosp();
    if (hk && !hk.value) hk.value = obtenerHoraActualLocal();
    toggleCantidadKardex();

    document.getElementById('he-tipo').value = h.tipo || 'hospitalizacion';
    document.getElementById('he-jaula').value = h.jaula || '';
    document.getElementById('he-gravedad').value = h.gravedad || 'estable';
    if (h.veterinarioId) document.getElementById('he-vet').value = h.veterinarioId;
    document.getElementById('he-diagnostico').value = h.diagnosticoIngreso || '';
    document.getElementById('he-dieta').value = h.dietaEspecial || '';
    document.getElementById('he-cir-proc').value = h.cirugia?.procedimiento || '';
    document.getElementById('he-cir-cirujano').value = h.cirugia?.cirujano || '';
    document.getElementById('he-cir-anest').value = h.cirugia?.anestesiologo || '';
    document.getElementById('he-cir-proto').value = h.cirugia?.protocoloAnestesico || '';
    document.getElementById('he-cir-ini').value = h.cirugia?.horaInicio || '';
    document.getElementById('he-cir-fin').value = h.cirugia?.horaFin || '';
    document.getElementById('he-cir-hallazgos').value = h.cirugia?.hallazgos || '';

    pintarListaKardexPaciente(h);
    pintarListaSignosPaciente(h);
}

function pintarListaKardexPaciente(h) {
    const cont = document.getElementById('hf-lista-kardex');
    if (!cont) return;
    const dosis = h.kardex || [];
    const puedeEditar = puedeEditarHospital();
    const internado = h.estado === 'internado';

    if (!dosis.length) {
        cont.innerHTML = '<div class="bg-white border border-slate-200 rounded-2xl p-6 text-center text-slate-400">Sin medicamentos programados en el Kardex todavía.</div>';
        return;
    }

    const ahora = Date.now();
    cont.innerHTML = dosis.map(d => {
        const atrasada = d.estado === 'pendiente' && new Date(d.programadaPara).getTime() < ahora;
        let badge = '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px]">⏳ Pendiente</span>';
        let borde = 'border-slate-200 bg-white';

        if (d.estado === 'aplicada') {
            badge = '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[10px]">✓ Aplicada</span>';
            borde = 'border-emerald-200 bg-emerald-50/40';
        } else if (d.estado === 'omitida') {
            badge = '<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 font-bold text-[10px]">✕ Omitida</span>';
            borde = 'border-slate-200 bg-slate-100/70 opacity-75';
        } else if (atrasada) {
            badge = '<span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-extrabold text-[10px]">⚠️ Atrasada</span>';
            borde = 'border-red-300 bg-red-50/40';
        }

        const acciones = (puedeEditar && internado) ? `
            <div class="flex items-center gap-1 shrink-0">
                ${d.estado !== 'aplicada' ? `<button type="button" onclick="actualizarEstadoDosis('${h._id}', '${d._id}', 'aplicada')" class="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg font-bold cursor-pointer">✓ Aplicada</button>` : ''}
                ${d.estado === 'pendiente' ? `<button type="button" onclick="actualizarEstadoDosis('${h._id}', '${d._id}', 'omitida')" class="bg-slate-200 hover:bg-slate-300 text-slate-700 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer" title="Omitir toma">✕</button>` : ''}
                ${d.estado !== 'pendiente' ? `<button type="button" onclick="actualizarEstadoDosis('${h._id}', '${d._id}', 'pendiente')" class="bg-white border border-slate-300 text-slate-600 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer" title="Volver a pendiente">↺</button>` : ''}
                <button type="button" onclick="eliminarDosisKardex('${h._id}', '${d._id}')" class="text-slate-400 hover:text-red-600 px-1.5 py-1.5 cursor-pointer" title="Eliminar toma"><i class="fa-solid fa-trash"></i></button>
            </div>
        ` : '';

        return `
            <div class="border ${borde} rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div class="space-y-1 min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="font-mono font-extrabold text-slate-700">${formatearFechaHoraHosp(d.programadaPara)}</span>
                        ${badge}
                        <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-bold text-[10px]">${escapeHtml(d.via)}</span>
                    </div>
                    <p class="font-extrabold text-slate-900 text-xs">💊 ${escapeHtml(d.medicamento)} — <span class="text-brand">${escapeHtml(d.dosis)}</span></p>
                    ${d.observacion ? `<p class="text-[11px] text-slate-500 italic">${escapeHtml(d.observacion)}</p>` : ''}
                    ${d.aplicadaEn ? `<p class="text-[10px] text-emerald-700 font-semibold">${d.estado === 'aplicada' ? 'Aplicada' : 'Omitida'} el ${formatearFechaHoraHosp(d.aplicadaEn)} por ${escapeHtml(d.aplicadaPor || '-')}</p>` : ''}
                </div>
                ${acciones}
            </div>
        `;
    }).join('');
}

function pintarListaSignosPaciente(h) {
    const cont = document.getElementById('hf-lista-signos');
    if (!cont) return;
    const lista = h.signosVitales || [];
    if (!lista.length) {
        cont.innerHTML = '<div class="bg-white border border-slate-200 rounded-2xl p-6 text-center text-slate-400">Aún no se han registrado controles de signos vitales.</div>';
        return;
    }

    cont.innerHTML = lista.map(s => `
        <div class="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2">
            <div class="flex items-center justify-between text-[11px] text-slate-500 border-b border-slate-100 pb-1.5">
                <span class="font-mono font-bold text-slate-700">${formatearFechaHoraHosp(s.fecha)}</span>
                <span>Por: <strong>${escapeHtml(s.registradoPor || '-')}</strong></span>
            </div>
            <div class="flex flex-wrap gap-2 text-[11px] font-mono">
                ${s.temperaturaC !== null ? `<span class="px-2 py-1 rounded-lg bg-rose-50 text-rose-800 font-bold">🌡️ ${s.temperaturaC} °C</span>` : ''}
                ${s.frecuenciaCardiaca !== null ? `<span class="px-2 py-1 rounded-lg bg-red-50 text-red-700 font-bold">❤️ ${s.frecuenciaCardiaca} lpm</span>` : ''}
                ${s.frecuenciaRespiratoria !== null ? `<span class="px-2 py-1 rounded-lg bg-sky-50 text-sky-700 font-bold">🫁 ${s.frecuenciaRespiratoria} rpm</span>` : ''}
                ${s.pesoKg !== null ? `<span class="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 font-bold">⚖️ ${s.pesoKg} kg</span>` : ''}
                ${s.dolor !== null ? `<span class="px-2 py-1 rounded-lg bg-amber-50 text-amber-800 font-bold">⚡ Dolor ${s.dolor}/10</span>` : ''}
                ${s.mucosas ? `<span class="px-2 py-1 rounded-lg bg-slate-100 text-slate-700">Mucosas: ${escapeHtml(s.mucosas)}</span>` : ''}
                ${s.hidratacion ? `<span class="px-2 py-1 rounded-lg bg-slate-100 text-slate-700">Hidr.: ${escapeHtml(s.hidratacion)}</span>` : ''}
            </div>
            ${s.nota ? `<p class="text-xs text-slate-700 leading-relaxed">${escapeHtml(s.nota)}</p>` : ''}
        </div>
    `).join('');
}

async function actualizarEstadoDosis(hospId, doseId, estado) {
    try {
        const res = await fetch(apiUrl(`/api/hospital/${hospId}/kardex/${doseId}`), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ estado })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            toast(estado === 'aplicada' ? '✅ Dosis marcada como aplicada' : `Dosis marcada como ${estado}`);
            await cargarHospital();
        } else {
            toast(json.message || 'No se pudo actualizar la dosis', 'error');
        }
    } catch (_) {
        toast('Error de conexión', 'error');
    }
}

async function eliminarDosisKardex(hospId, doseId) {
    try {
        const res = await fetch(apiUrl(`/api/hospital/${hospId}/kardex/${doseId}`), {
            method: 'DELETE',
            credentials: 'include'
        });
        const json = await res.json();
        if (res.ok && json.success) {
            toast('Toma eliminada del Kardex');
            await cargarHospital();
        } else {
            toast(json.message || 'No se pudo eliminar', 'error');
        }
    } catch (_) {
        toast('Error de conexión', 'error');
    }
}

// 4. REPORTE WHATSAPP AL DUEÑO + ALTA + IMPRESIÓN EPICRISIS
function enviarReporteHospitalWhatsApp() {
    const h = buscarHospitalPorId(window.HospitalState.fichaActualId);
    if (!h) return;
    const tel = String(h.duenoTelefono || '').replace(/\D/g, '');
    if (tel.length < 8) {
        toast('El dueño no tiene teléfono de WhatsApp registrado', 'error');
        return;
    }

    const clinica = window.PanelState.currentTenant?.nombreNegocio || 'tu veterinaria';
    const ultimoSigno = (h.signosVitales || [])[0];
    const dosisAplicadas = (h.kardex || []).filter(d => d.estado === 'aplicada').length;
    const estadoTxt = h.estado === 'internado'
        ? `se encuentra *${h.gravedad}* bajo cuidado en ${h.jaula}`
        : 'ya cuenta con su alta médica';

    let detalle = '';
    if (ultimoSigno?.nota) detalle += `\n📋 *Última evolución:* ${ultimoSigno.nota}`;
    if (dosisAplicadas > 0) detalle += `\n💊 *Medicación:* ${dosisAplicadas} dosis aplicadas al día.`;
    if (h.recomendacionesAlta && h.estado !== 'internado') detalle += `\n🏠 *Indicaciones en casa:* ${h.recomendacionesAlta}`;

    const msg = `Hola ${h.duenoNombre || ''} 🐾 Te escribimos desde *${clinica}* para darte el parte médico de *${h.nombreMascota}*.\n\nActualmente ${estadoTxt}.${detalle}\n\nCualquier consulta estamos atentos por aquí.`;
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
}

function abrirModalAltaHospital() {
    const h = buscarHospitalPorId(window.HospitalState.fichaActualId);
    if (!h) return;
    document.getElementById('ha-titulo').textContent = `Dar de Alta · ${h.nombreMascota}`;
    document.getElementById('form-hospital-alta')?.reset();
    document.getElementById('ha-guardar-historial').checked = true;
    document.getElementById('modal-hospital-alta')?.classList.remove('hidden');
}

function imprimirEpicrisisActual() {
    if (window.HospitalState.fichaActualId) imprimirEpicrisisHospital(window.HospitalState.fichaActualId);
}

function imprimirEpicrisisHospital(id) {
    const h = buscarHospitalPorId(id);
    if (!h) return;
    const t = window.PanelState.currentTenant || {};
    const win = window.open('', '_blank', 'width=700,height=820');
    if (!win) return;

    const aplicadas = (h.kardex || []).filter(d => d.estado === 'aplicada');
    const listaMedHtml = aplicadas.length
        ? aplicadas.map(d => `<li><strong>${escapeHtml(d.medicamento)}</strong> (${escapeHtml(d.dosis)} · ${escapeHtml(d.via)}) — ${escapeHtml(formatearFechaHoraHosp(d.aplicadaEn || d.programadaPara))}</li>`).join('')
        : '<li>Sin medicación aplicada registrada en Kardex.</li>';

    const bloqueCir = h.cirugia?.procedimiento ? `
        <div class="sec">
            <h4>Hoja Quirúrgica</h4>
            <p><strong>Procedimiento:</strong> ${escapeHtml(h.cirugia.procedimiento)} · <strong>Cirujano:</strong> ${escapeHtml(h.cirugia.cirujano || h.veterinarioNombre || '-')}</p>
            ${h.cirugia.protocoloAnestesico ? `<p><strong>Anestesia:</strong> ${escapeHtml(h.cirugia.protocoloAnestesico)}</p>` : ''}
            ${h.cirugia.hallazgos ? `<p>${escapeHtml(h.cirugia.hallazgos)}</p>` : ''}
        </div>
    ` : '';

    win.document.write(`
        <!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Epicrisis ${escapeHtml(h.nombreMascota)}</title>
        <style>
            body { font-family: sans-serif; padding: 30px; color: #0f172a; max-width: 680px; margin: 0 auto; font-size: 13px; }
            .head { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; display: flex; justify-content: space-between; }
            .sec { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
            h4 { margin: 0 0 6px; font-size: 12px; text-transform: uppercase; color: #334155; }
            p { margin: 4px 0; line-height: 1.5; }
            ul { margin: 6px 0 0 18px; padding: 0; line-height: 1.5; }
        </style></head><body>
            <div class="head">
                <div><h2 style="margin:0;">${escapeHtml(t.nombreNegocio || 'Clínica Veterinaria')}</h2><p>${escapeHtml(t.ciudad || '')} ${t.direccion ? '· ' + escapeHtml(t.direccion) : ''}</p></div>
                <div style="text-align:right;"><strong>EPICRISIS / ALTA HOSPITALARIA</strong><br>Egreso: ${escapeHtml(formatearFechaHoraHosp(h.fechaAlta || new Date()))}</div>
            </div>
            <div class="sec">
                <h4>Paciente</h4>
                <p><strong>Nombre:</strong> ${escapeHtml(h.nombreMascota)} (${escapeHtml(h.especie)} · ${escapeHtml(h.raza || 'Mestizo')}) · <strong>Dueño:</strong> ${escapeHtml(h.duenoNombre)} (${escapeHtml(h.duenoTelefono)})</p>
                <p><strong>Ingreso:</strong> ${escapeHtml(formatearFechaHoraHosp(h.fechaIngreso))} · <strong>Box:</strong> ${escapeHtml(h.jaula)} · <strong>Médico:</strong> ${escapeHtml(h.veterinarioNombre || '-')}</p>
                <p><strong>Motivo:</strong> ${escapeHtml(h.motivoIngreso)}</p>
                ${h.diagnosticoIngreso ? `<p><strong>Diagnóstico:</strong> ${escapeHtml(h.diagnosticoIngreso)}</p>` : ''}
            </div>
            ${bloqueCir}
            <div class="sec">
                <h4>Medicación Administrada (${aplicadas.length} dosis)</h4>
                <ul>${listaMedHtml}</ul>
            </div>
            <div class="sec">
                <h4>Resumen de Alta</h4>
                <p>${escapeHtml(h.resumenAlta || 'Paciente egresado según criterio médico.')}</p>
            </div>
            ${h.recomendacionesAlta ? `<div class="sec"><h4>Indicaciones y Cuidados en Casa</h4><p style="white-space:pre-wrap;">${escapeHtml(h.recomendacionesAlta)}</p></div>` : ''}
        </body></html>
    `);
    win.document.close();
    setTimeout(() => win.print(), 300);
}

// 5. LISTENERS DE FORMULARIOS
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('form-hospital-ingreso')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('btn-hi-guardar');
        btn.disabled = true;

        const tipo = document.getElementById('hi-tipo').value;
        const payload = {
            petId: document.getElementById('hi-pet').value,
            tipo,
            jaula: document.getElementById('hi-jaula').value.trim(),
            gravedad: document.getElementById('hi-gravedad').value,
            veterinarioId: document.getElementById('hi-vet').value || null,
            motivoIngreso: document.getElementById('hi-motivo').value.trim(),
            diagnosticoIngreso: document.getElementById('hi-diagnostico').value.trim(),
            dietaEspecial: document.getElementById('hi-dieta').value.trim(),
            cirugia: tipo === 'cirugia' ? {
                procedimiento: document.getElementById('hi-cir-proc').value.trim(),
                protocoloAnestesico: document.getElementById('hi-cir-proto').value.trim()
            } : undefined
        };

        try {
            const res = await fetch(apiUrl('/api/hospital'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (res.ok && json.success) {
                toast(json.message);
                cerrarModalHospital('modal-hospital-ingreso');
                await cargarHospital();
                if (json.data?._id) abrirFichaHospital(json.data._id, 'kardex');
            } else {
                toast(json.message || 'No se pudo registrar el ingreso', 'error');
            }
        } catch (_) {
            toast('Error de conexión', 'error');
        } finally {
            btn.disabled = false;
        }
    });

    document.getElementById('form-hosp-kardex')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = window.HospitalState.fichaActualId;
        if (!id) return;

        const payload = {
            medicamento: document.getElementById('hk-med').value.trim(),
            dosis: document.getElementById('hk-dosis').value.trim(),
            via: document.getElementById('hk-via').value,
            fechaInicio: document.getElementById('hk-fecha').value,
            horaInicio: document.getElementById('hk-hora').value,
            frecuenciaHoras: Number(document.getElementById('hk-freq').value) || 0,
            cantidadDosis: Number(document.getElementById('hk-cant').value) || 1,
            observacion: document.getElementById('hk-obs').value.trim()
        };

        const res = await fetch(apiUrl(`/api/hospital/${id}/kardex`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            e.target.reset();
            document.getElementById('hk-fecha').value = obtenerHoyLocalHosp();
            document.getElementById('hk-hora').value = obtenerHoraActualLocal();
            document.getElementById('hk-freq').value = '8';
            document.getElementById('hk-cant').value = '3';
            toggleCantidadKardex();
            toast(json.message);
            await cargarHospital();
        } else {
            toast(json.message || 'Error agregando orden', 'error');
        }
    });

    document.getElementById('form-hosp-signos')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = window.HospitalState.fichaActualId;
        if (!id) return;

        const payload = {
            temperaturaC: document.getElementById('hs-temp').value,
            frecuenciaCardiaca: document.getElementById('hs-fc').value,
            frecuenciaRespiratoria: document.getElementById('hs-fr').value,
            pesoKg: document.getElementById('hs-peso').value,
            mucosas: document.getElementById('hs-mucosas').value.trim(),
            hidratacion: document.getElementById('hs-hidratacion').value.trim(),
            dolor: document.getElementById('hs-dolor').value,
            nota: document.getElementById('hs-nota').value.trim()
        };

        const res = await fetch(apiUrl(`/api/hospital/${id}/vitals`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            e.target.reset();
            toast('❤️ Signos vitales registrados');
            await cargarHospital();
        } else {
            toast(json.message || 'Error guardando signos', 'error');
        }
    });

    document.getElementById('form-hosp-editar')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = window.HospitalState.fichaActualId;
        if (!id) return;

        const payload = {
            tipo: document.getElementById('he-tipo').value,
            jaula: document.getElementById('he-jaula').value.trim(),
            gravedad: document.getElementById('he-gravedad').value,
            veterinarioId: document.getElementById('he-vet').value || null,
            diagnosticoIngreso: document.getElementById('he-diagnostico').value.trim(),
            dietaEspecial: document.getElementById('he-dieta').value.trim(),
            cirugia: {
                procedimiento: document.getElementById('he-cir-proc').value.trim(),
                cirujano: document.getElementById('he-cir-cirujano').value.trim(),
                anestesiologo: document.getElementById('he-cir-anest').value.trim(),
                protocoloAnestesico: document.getElementById('he-cir-proto').value.trim(),
                horaInicio: document.getElementById('he-cir-ini').value.trim(),
                horaFin: document.getElementById('he-cir-fin').value.trim(),
                hallazgos: document.getElementById('he-cir-hallazgos').value.trim()
            }
        };

        const res = await fetch(apiUrl(`/api/hospital/${id}`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            toast('Ficha hospitalaria actualizada');
            await cargarHospital();
        } else {
            toast(json.message || 'Error actualizando ficha', 'error');
        }
    });

    document.getElementById('form-hospital-alta')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = window.HospitalState.fichaActualId;
        if (!id) return;

        const btn = document.getElementById('btn-ha-confirmar');
        btn.disabled = true;

        const guardarEnHistorial = document.getElementById('ha-guardar-historial').checked;
        const payload = {
            estado: document.getElementById('ha-estado').value,
            resumenAlta: document.getElementById('ha-resumen').value.trim(),
            recomendacionesAlta: document.getElementById('ha-recomendaciones').value.trim(),
            guardarEnHistorial
        };

        try {
            const res = await fetch(apiUrl(`/api/hospital/${id}/discharge`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (res.ok && json.success) {
                cerrarModalHospital('modal-hospital-alta');
                toast('✅ Alta médica registrada');
                await cargarHospital();
                if (guardarEnHistorial && typeof cargarMascotas === 'function') await cargarMascotas();
            } else {
                toast(json.message || 'No se pudo dar de alta', 'error');
            }
        } catch (_) {
            toast('Error de conexión', 'error');
        } finally {
            btn.disabled = false;
        }
    });
});
