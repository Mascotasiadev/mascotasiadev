/**
 * Módulo de Monitor Pet Spa en Vivo (Etapas, Temporizador y Aviso WhatsApp)
 */
const SIGUIENTE_ETAPA_SPA = {
    espera: { estado: 'bano', texto: 'Iniciar Baño 🫧', cls: 'bg-sky-600 hover:bg-sky-700 text-white' },
    bano: { estado: 'secado_corte', texto: 'A Secado/Corte ✂️', cls: 'bg-purple-600 hover:bg-purple-700 text-white' },
    secado_corte: { estado: 'listo', texto: 'Marcar Listo ✨', cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
    listo: { estado: 'entregado', texto: 'Entregado ✓', cls: 'bg-slate-800 hover:bg-slate-900 text-white' }
};

async function cargarSpa() {
    try {
        const res = await fetch(apiUrl('/api/spa'), { credentials: 'include' });
        const json = await res.json();
        if (res.ok && json.success) {
            window.PanelState.spaTickets = json.data || [];
            renderizarSpa();
        }
    } catch (_) {
        toast('Error cargando Monitor Pet Spa', 'error');
    }
}

function minutosTranscurridos(fechaInicio) {
    if (!fechaInicio) return 0;
    return Math.max(0, Math.floor((Date.now() - new Date(fechaInicio).getTime()) / 60000));
}

function formatearCronometro(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
}

function renderizarSpa() {
    const tickets = window.PanelState.spaTickets || [];
    const cols = { espera: [], bano: [], secado_corte: [], listo: [], entregado: [] };

    tickets.forEach(t => {
        if (cols[t.estado]) cols[t.estado].push(t);
    });

    const activos = cols.espera.length + cols.bano.length + cols.secado_corte.length + cols.listo.length;
    const badge = document.getElementById('badge-spa-count');
    if (badge) badge.textContent = activos;

    document.getElementById('spa-kpi-espera').textContent = cols.espera.length;
    document.getElementById('spa-kpi-proceso').textContent = cols.bano.length + cols.secado_corte.length;
    document.getElementById('spa-kpi-listo').textContent = cols.listo.length;
    document.getElementById('spa-kpi-entregado').textContent = cols.entregado.length;

    ['espera', 'bano', 'secado_corte', 'listo'].forEach(estado => {
        const el = document.getElementById(`spa-col-${estado}`);
        if (!el) return;
        const lista = cols[estado];
        if (lista.length === 0) {
            el.innerHTML = '<div class="border border-dashed border-slate-300/80 rounded-xl p-5 text-center text-[11px] text-slate-400">Sin mascotas aquí</div>';
            return;
        }

        el.innerHTML = lista.map(t => {
            const mins = minutosTranscurridos(t.horaIngreso);
            const atrasado = mins > (t.duracionEstimadaMin || 60);
            const sig = SIGUIENTE_ETAPA_SPA[t.estado];
            const tel = String(t.telefonoDueno || '').replace(/\D/g, '');
            const negocio = window.PanelState.currentTenant?.nombreNegocio || 'nuestro Pet Spa';
            const msgWapp = t.estado === 'listo'
                ? encodeURIComponent(`¡Hola ${t.nombreDueno}! ✨🐾 *${t.nombreMascota}* ya está limpiecito/a, perfumado/a y listo/a para recoger en ${negocio}.`)
                : encodeURIComponent(`Hola ${t.nombreDueno}, te saludamos de ${negocio} respecto al turno de spa de ${t.nombreMascota} 🐾`);

            return `
                <article class="bg-white border border-slate-200/90 rounded-2xl p-3.5 shadow-xs space-y-2.5 text-xs">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <p class="font-extrabold text-slate-900 truncate">🐾 ${escapeHtml(t.nombreMascota)}</p>
                            ${t.especieRaza ? `<p class="text-[10px] text-slate-400 truncate">${escapeHtml(t.especieRaza)}</p>` : ''}
                        </div>
                        <span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-extrabold shrink-0 ${atrasado ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'}">
                            ⏱ ${formatearCronometro(mins)}
                        </span>
                    </div>

                    <div class="text-[11px] text-slate-600 space-y-0.5">
                        <p class="font-semibold text-slate-800">${escapeHtml(t.servicio)}</p>
                        <p class="text-slate-500">👤 ${escapeHtml(t.nombreDueno)} · Estilista: ${escapeHtml(t.groomerNombre || '-')}</p>
                        ${t.notas ? `<p class="text-amber-700 bg-amber-50 rounded-lg px-2 py-1 mt-1">${escapeHtml(t.notas)}</p>` : ''}
                    </div>

                    <div class="flex gap-1.5 pt-2 border-t border-slate-100">
                        ${sig ? `<button onclick="moverEtapaSpa('${t._id}', '${sig.estado}')" class="flex-1 py-1.5 px-2.5 rounded-xl font-bold text-[11px] transition cursor-pointer ${sig.cls}">${sig.texto}</button>` : ''}
                        ${tel ? `<a href="https://wa.me/${tel}?text=${msgWapp}" target="_blank" rel="noopener noreferrer" title="Avisar por WhatsApp" class="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 hover:bg-emerald-600 hover:text-white flex items-center justify-center transition shrink-0"><i class="fa-brands fa-whatsapp"></i></a>` : ''}
                    </div>
                </article>
            `;
        }).join('');
    });

    const boxEnt = document.getElementById('spa-lista-entregados');
    if (boxEnt) {
        if (cols.entregado.length === 0) {
            boxEnt.innerHTML = '<p class="text-slate-400 col-span-full text-center py-3">Aún no hay entregas finalizadas hoy.</p>';
        } else {
            boxEnt.innerHTML = cols.entregado.map(t => {
                const horaEnt = t.horaEntrega
                    ? new Date(t.horaEntrega).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })
                    : '';
                return `
                    <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-2">
                        <div class="min-w-0">
                            <p class="font-bold text-slate-800 truncate">✓ ${escapeHtml(t.nombreMascota)} (${escapeHtml(t.nombreDueno)})</p>
                            <p class="text-[11px] text-slate-500 truncate">${escapeHtml(t.servicio)} · ${escapeHtml(t.groomerNombre || '')}</p>
                        </div>
                        <span class="font-mono text-[10px] text-emerald-700 font-bold shrink-0">${escapeHtml(horaEnt)}</span>
                    </div>
                `;
            }).join('');
        }
    }
}

async function moverEtapaSpa(ticketId, nuevoEstado) {
    const res = await fetch(apiUrl(`/api/spa/${ticketId}/status`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ estado: nuevoEstado })
    });
    const json = await res.json();
    if (res.ok && json.success) {
        const idx = (window.PanelState.spaTickets || []).findIndex(x => x._id === ticketId);
        if (idx >= 0) window.PanelState.spaTickets[idx] = json.data;
        renderizarSpa();
        toast(nuevoEstado === 'listo' ? '✨ ¡Listo! Ya puedes avisar al dueño por WhatsApp' : 'Etapa actualizada');
    } else {
        toast(json.message || 'Error moviendo turno', 'error');
    }
}

function abrirModalNuevoSpa() {
    document.getElementById('form-spa').reset();
    document.getElementById('spa-groomer').value = window.PanelState.currentUser?.nombre || '';

    const sel = document.getElementById('spa-pet-select');
    const pets = window.PanelState.pets || [];
    sel.innerHTML = '<option value="">-- Ingreso rápido sin ficha --</option>' + pets.map(p =>
        `<option value="${p._id}">${escapeHtml(p.nombre)} (${escapeHtml(p.dueno?.nombre || '')} · ${escapeHtml(p.qrCode)})</option>`
    ).join('');

    document.getElementById('modal-spa').classList.remove('hidden');
}

function cerrarModalSpa() {
    document.getElementById('modal-spa').classList.add('hidden');
}

function autocompletarSpaDesdeMascota() {
    const petId = document.getElementById('spa-pet-select').value;
    if (!petId) return;
    const p = (window.PanelState.pets || []).find(x => x._id === petId);
    if (!p) return;
    document.getElementById('spa-mascota').value = p.nombre || '';
    document.getElementById('spa-raza').value = `${p.especie} · ${p.raza || 'Mestizo'}`;
    document.getElementById('spa-dueno').value = p.dueno?.nombre || '';
    document.getElementById('spa-tel').value = p.dueno?.telefono || '';
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('form-spa')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
            petId: document.getElementById('spa-pet-select').value || null,
            nombreMascota: document.getElementById('spa-mascota').value.trim(),
            especieRaza: document.getElementById('spa-raza').value.trim(),
            nombreDueno: document.getElementById('spa-dueno').value.trim(),
            telefonoDueno: document.getElementById('spa-tel').value.trim(),
            servicio: document.getElementById('spa-servicio').value.trim(),
            groomerNombre: document.getElementById('spa-groomer').value.trim(),
            duracionEstimadaMin: parseInt(document.getElementById('spa-duracion').value, 10) || 60,
            notas: document.getElementById('spa-notas').value.trim()
        };

        const res = await fetch(apiUrl('/api/spa'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            toast(json.message);
            cerrarModalSpa();
            (window.PanelState.spaTickets = window.PanelState.spaTickets || []).push(json.data);
            renderizarSpa();
        } else {
            toast(json.message || 'No se pudo registrar el turno', 'error');
        }
    });

    // Actualiza el reloj del Monitor Spa cada 30 segundos
    setInterval(() => {
        const secSpa = document.getElementById('vista-spa');
        if (secSpa && !secSpa.classList.contains('hidden')) {
            renderizarSpa();
        }
    }, 30000);
});