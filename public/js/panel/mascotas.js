/**
 * Módulo Camaleón de Mascotas, Dueños, Placas QR, Carnet Privado, Vacunas, Recetas IA, Firma Táctil y Laboratorio & Rx
 */
let petFotoBase64 = '';
let fichaPetActual = null;
let qrActualCache = { qrDataUrl: '', urlPublica: '', urlCarnetPrivado: '', qrCode: '' };
let firmaDibujando = false;
let firmaTieneTrazos = false;
let confirmarRotacionTimer = null;
let confirmarRotacionActivo = false;

// Estado Laboratorio & Imágenes Diagnósticas
let labCloudinaryEnabled = false;
let labStatusConsultado = false;
let labArchivoDataUri = '';
let labArchivoNombre = '';
let labArchivoEsPdf = false;

function tieneModuloVetActivo() {
    return window.PanelState.currentTenant?.modulos?.vet !== false;
}

async function cargarMascotas() {
    try {
        const res = await fetch(apiUrl('/api/pets'), { credentials: 'include' });
        const json = await res.json();
        if (res.ok && json.success) {
            window.PanelState.pets = json.data || [];
            const badge = document.getElementById('badge-pets-count');
            if (badge) badge.textContent = window.PanelState.pets.length;
            renderizarMascotas();
        }
    } catch (_) {
        toast('Error cargando mascotas', 'error');
    }
}

function iconoEspecie(especie) {
    const mapa = { perro: '🐶', gato: '🐱', ave: '🦜', roedor: '🐹', otro: '🐾' };
    return mapa[especie] || '🐾';
}

function renderizarMascotas() {
    const grid = document.getElementById('grid-mascotas');
    if (!grid) return;

    const q = (document.getElementById('pet-search')?.value || '').trim().toLowerCase();
    const filtro = document.getElementById('pet-filter')?.value || 'todos';
    const pets = window.PanelState.pets || [];
    const esVet = tieneModuloVetActivo();

    const lista = pets.filter(p => {
        if (filtro === 'perdidos' && !p.modoPerdido?.activo) return false;
        if ((filtro === 'perro' || filtro === 'gato') && p.especie !== filtro) return false;
        if (!q) return true;
        const txt = `${p.nombre} ${p.raza} ${p.qrCode} ${p.dueno?.nombre || ''} ${p.dueno?.telefono || ''}`.toLowerCase();
        return txt.includes(q);
    });

    if (lista.length === 0) {
        grid.innerHTML = `
            <div class="col-span-full bg-white border border-slate-200/80 rounded-2xl p-10 text-center space-y-3">
                <div class="w-12 h-12 rounded-2xl bg-brand-soft text-brand mx-auto flex items-center justify-center text-xl">
                    <i class="fa-solid fa-paw"></i>
                </div>
                <p class="text-sm font-bold text-slate-800">Aún no hay mascotas con ese criterio</p>
                <p class="text-xs text-slate-400">Registra la primera mascota para generar su Placa QR inteligente y su Carnet Digital.</p>
                <button onclick="abrirModalNuevaMascota()" class="btn-brand px-4 py-2 rounded-xl text-xs font-bold cursor-pointer">
                    <i class="fa-solid fa-plus mr-1"></i> Nueva Mascota + QR
                </button>
            </div>
        `;
        return;
    }

    grid.innerHTML = lista.map(p => {
        const perdido = Boolean(p.modoPerdido?.activo);
        const foto = p.fotoUrl
            ? `<img src="${escapeHtml(p.fotoUrl)}" alt="${escapeHtml(p.nombre)}" class="w-full h-full object-cover">`
            : `<span class="text-2xl">${iconoEspecie(p.especie)}</span>`;

        const vacunasCount = (p.vacunas || []).length;
        const consultasCount = (p.consultas || []).length;
        const labsCount = (p.laboratorio || []).length;
        const telLimpio = String(p.dueno?.telefono || '').replace(/\D/g, '');

        const badgesClinicos = esVet
            ? `<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">💉 ${vacunasCount}</span>
               <span class="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-bold">🩺 ${consultasCount}</span>
               <span class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">🧪 ${labsCount}</span>`
            : `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">🪪 Carnet QR</span>`;

        const btnClinica = esVet
            ? `<button onclick="abrirFichaMascota('${p._id}', 'consultas')" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer" title="Consultas y Recetas IA">
                   <i class="fa-solid fa-stethoscope"></i>
               </button>
               <button onclick="abrirFichaMascota('${p._id}', 'laboratorio')" class="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer" title="Laboratorio e Imágenes">
                   <i class="fa-solid fa-flask-vial"></i>
               </button>`
            : '';

        return `
            <article class="bg-white border ${perdido ? 'border-red-400 ring-2 ring-red-100' : 'border-slate-200/80'} rounded-2xl p-4 shadow-xs hover:shadow-md transition flex flex-col justify-between gap-3">
                <div class="space-y-3">
                    <div class="flex items-start gap-3">
                        <div class="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                            ${foto}
                        </div>
                        <div class="min-w-0 flex-1">
                            <div class="flex items-center justify-between gap-2">
                                <h3 class="font-extrabold text-sm text-slate-900 truncate">${escapeHtml(p.nombre)}</h3>
                                <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 shrink-0">${escapeHtml(p.qrCode)}</span>
                            </div>
                            <p class="text-xs text-slate-500 truncate">${escapeHtml(p.raza || 'Mestizo')} ${p.pesoKg ? '· ' + p.pesoKg + ' kg' : ''}</p>
                            <div class="flex flex-wrap gap-1.5 mt-1.5">
                                ${perdido ? '<span class="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold animate-pulse">🚨 PERDIDO</span>' : ''}
                                ${badgesClinicos}
                            </div>
                        </div>
                    </div>

                    <div class="bg-slate-50 rounded-xl px-3 py-2 text-[11px] flex items-center justify-between gap-2">
                        <div class="min-w-0">
                            <p class="font-bold text-slate-700 truncate">👤 ${escapeHtml(p.dueno?.nombre || '')}</p>
                            <p class="text-slate-400 font-mono truncate">${escapeHtml(p.dueno?.telefono || '')}</p>
                        </div>
                        ${telLimpio ? `<a href="https://wa.me/${telLimpio}" target="_blank" rel="noopener noreferrer" title="WhatsApp al dueño" class="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 hover:bg-emerald-600 hover:text-white flex items-center justify-center transition shrink-0"><i class="fa-brands fa-whatsapp"></i></a>` : ''}
                    </div>
                </div>

                <div class="flex gap-2 pt-2 border-t border-slate-100">
                    <button onclick="abrirFichaMascota('${p._id}', 'qr')" class="flex-1 btn-brand py-2 rounded-xl text-xs font-bold cursor-pointer">
                        <i class="fa-solid fa-qrcode mr-1"></i> Ficha & QR
                    </button>
                    ${btnClinica}
                </div>
            </article>
        `;
    }).join('');
}

// ==========================================================
// CREAR / EDITAR MASCOTA + COMPRESIÓN WEBP DE FOTO
// ==========================================================
function procesarFotoMascotaWebP(input) {
    const file = input.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        toast('Solo se permiten imágenes PNG, JPG o WebP', 'error');
        input.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
            const maxDim = 260;
            let w = img.width;
            let h = img.height;
            if (w > maxDim || h > maxDim) {
                const ratio = Math.min(maxDim / w, maxDim / h);
                w = Math.round(w * ratio);
                h = Math.round(h * ratio);
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);

            let dataUrl = canvas.toDataURL('image/webp', 0.75);
            if (dataUrl.length > 48000) dataUrl = canvas.toDataURL('image/webp', 0.5);

            petFotoBase64 = dataUrl;
            const kb = Math.round((dataUrl.length * 3) / 4 / 1024);
            document.getElementById('pet-foto-preview').innerHTML = `<img src="${escapeHtml(dataUrl)}" class="w-full h-full object-cover" alt="Foto">`;
            document.getElementById('pet-foto-info').textContent = `✅ Lista en WebP (${w}×${h}px · ~${kb} KB).`;
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
}

function quitarFotoMascota() {
    petFotoBase64 = '';
    const inp = document.getElementById('pet-foto-input');
    if (inp) inp.value = '';
    document.getElementById('pet-foto-preview').innerHTML = '<i class="fa-solid fa-dog"></i>';
    document.getElementById('pet-foto-info').textContent = 'Sin foto asignada.';
}

function abrirModalNuevaMascota() {
    document.getElementById('form-mascota').reset();
    document.getElementById('pet-id').value = '';
    document.getElementById('modal-pet-titulo').textContent = 'Registrar Nueva Mascota';
    quitarFotoMascota();
    document.getElementById('modal-mascota').classList.remove('hidden');
}

function cerrarModalMascota() {
    document.getElementById('modal-mascota').classList.add('hidden');
}

function editarMascotaActual() {
    if (!fichaPetActual) return;
    const p = fichaPetActual;
    cerrarFichaMascota();

    document.getElementById('pet-id').value = p._id;
    document.getElementById('modal-pet-titulo').textContent = `Editar Ficha: ${p.nombre}`;
    document.getElementById('pet-nombre').value = p.nombre || '';
    document.getElementById('pet-especie').value = p.especie || 'perro';
    document.getElementById('pet-raza').value = p.raza || '';
    document.getElementById('pet-sexo').value = p.sexo || 'desconocido';
    document.getElementById('pet-color').value = p.color || '';
    document.getElementById('pet-peso').value = p.pesoKg ?? '';
    document.getElementById('pet-nacimiento').value = p.fechaNacimiento ? String(p.fechaNacimiento).slice(0, 10) : '';
    document.getElementById('pet-alergias').value = p.alergias || '';
    document.getElementById('pet-condiciones').value = p.condicionesMedicas || '';
    document.getElementById('pet-esterilizado').checked = Boolean(p.esterilizado);
    document.getElementById('pet-dueno-nombre').value = p.dueno?.nombre || '';
    document.getElementById('pet-dueno-tel').value = p.dueno?.telefono || '';
    document.getElementById('pet-dueno-email').value = p.dueno?.email || '';
    document.getElementById('pet-dueno-dir').value = p.dueno?.direccion || '';

    petFotoBase64 = p.fotoUrl || '';
    document.getElementById('pet-foto-preview').innerHTML = petFotoBase64
        ? `<img src="${escapeHtml(petFotoBase64)}" class="w-full h-full object-cover" alt="Foto">`
        : '<i class="fa-solid fa-dog"></i>';
    document.getElementById('pet-foto-info').textContent = petFotoBase64 ? 'Foto actual cargada.' : 'Sin foto asignada.';

    document.getElementById('modal-mascota').classList.remove('hidden');
}

// ==========================================================
// FICHA 360° CAMALEÓN (QR + CARNET + VACUNAS + CONSULTAS + LAB & RX)
// ==========================================================
function actualizarPetEnMemoria(petActualizado) {
    const lista = window.PanelState.pets || [];
    const idx = lista.findIndex(x => x._id === petActualizado._id);
    if (idx >= 0) lista[idx] = petActualizado;
    else lista.unshift(petActualizado);
    fichaPetActual = petActualizado;
    const badge = document.getElementById('badge-pets-count');
    if (badge) badge.textContent = lista.length;
    renderizarMascotas();
}

async function verificarEstadoCloudinaryLab() {
    const badge = document.getElementById('lab-storage-badge');
    if (!badge) return;
    if (!labStatusConsultado) {
        try {
            const res = await fetch('/api/labs/status', { credentials: 'include' });
            const json = await res.json();
            if (res.ok && json.success) {
                labCloudinaryEnabled = Boolean(json.cloudinaryEnabled);
                labStatusConsultado = true;
            }
        } catch (_) {}
    }

    if (labCloudinaryEnabled) {
        badge.textContent = '☁️ Cloudinary HD + PDF Activo';
        badge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800';
    } else {
        badge.textContent = '💾 Modo WebP Local (imágenes optimizadas)';
        badge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800';
    }
}

async function abrirFichaMascota(petId, tabInicial = 'qr') {
    const pet = (window.PanelState.pets || []).find(x => x._id === petId);
    if (!pet) return;
    fichaPetActual = pet;
    resetBotonRotar();

    const esVet = tieneModuloVetActivo();
    const rol = window.PanelState.currentUser?.rol || '';
    const puedeClinica = esVet && ['superadmin', 'admin_tienda', 'veterinario'].includes(rol);

    document.querySelector('.ficha-tab[data-tab="vacunas"]')?.classList.toggle('hidden', !esVet);
    document.querySelector('.ficha-tab[data-tab="consultas"]')?.classList.toggle('hidden', !esVet);
    document.querySelector('.ficha-tab[data-tab="laboratorio"]')?.classList.toggle('hidden', !esVet);

    document.getElementById('wrap-form-vacuna')?.classList.toggle('hidden', !puedeClinica);
    document.getElementById('wrap-form-consulta')?.classList.toggle('hidden', !puedeClinica);
    document.getElementById('wrap-form-lab')?.classList.toggle('hidden', !puedeClinica);

    const tabDestino = esVet ? tabInicial : 'qr';
    const hoyISO = new Date().toISOString().slice(0, 10);

    pintarEncabezadoFicha(pet);
    pintarModoPerdidoYGps(pet);
    if (esVet) {
        pintarVacunas(pet);
        pintarConsultas(pet);
        pintarLaboratorio(pet);
        quitarArchivoLab();
        verificarEstadoCloudinaryLab();
    }

    document.getElementById('con-firmante').value = pet.dueno?.nombre || '';
    document.getElementById('con-peso').value = pet.pesoKg ?? '';
    document.getElementById('vac-fecha').value = hoyISO;
    const labFecha = document.getElementById('lab-fecha');
    if (labFecha) labFecha.value = hoyISO;

    document.getElementById('modal-ficha-mascota').classList.remove('hidden');

    const btnTab = document.querySelector(`.ficha-tab[data-tab="${tabDestino}"]`);
    cambiarTabFicha(tabDestino, btnTab);
    await cargarImagenQR(pet._id);
}

function cerrarFichaMascota() {
    resetBotonRotar();
    document.getElementById('modal-ficha-mascota').classList.add('hidden');
}

function cambiarTabFicha(tab, btn) {
    if (!tieneModuloVetActivo() && tab !== 'qr') tab = 'qr';
    ['qr', 'vacunas', 'consultas', 'laboratorio'].forEach(t => {
        document.getElementById(`tab-ficha-${t}`)?.classList.toggle('hidden', t !== tab);
    });
    document.querySelectorAll('.ficha-tab').forEach(b => {
        b.classList.remove('border-blue-600', 'text-blue-600');
        b.classList.add('border-transparent', 'text-slate-500');
    });
    if (btn) {
        btn.classList.add('border-blue-600', 'text-blue-600');
        btn.classList.remove('border-transparent', 'text-slate-500');
    }
}

function pintarEncabezadoFicha(p) {
    document.getElementById('ficha-nombre').textContent = p.nombre;
    document.getElementById('ficha-qr-badge').textContent = p.qrCode;
    document.getElementById('ficha-sub').textContent = `${p.especie.toUpperCase()} · ${p.raza || 'Mestizo'} · Dueño: ${p.dueno?.nombre || ''} (${p.dueno?.telefono || ''})`;
    document.getElementById('ficha-avatar').innerHTML = p.fotoUrl
        ? `<img src="${escapeHtml(p.fotoUrl)}" class="w-full h-full object-cover" alt="${escapeHtml(p.nombre)}">`
        : `<span>${iconoEspecie(p.especie)}</span>`;
}

async function cargarImagenQR(petId) {
    const box = document.getElementById('qr-img-box');
    const urlEl = document.getElementById('qr-public-url');
    const btnCarnet = document.getElementById('btn-abrir-carnet');
    box.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin text-slate-400 text-xl"></i>';
    try {
        const res = await fetch(apiUrl(`/api/pets/${petId}/qr-image`), { credentials: 'include' });
        const json = await res.json();
        if (res.ok && json.success) {
            qrActualCache = json;
            box.innerHTML = `<img src="${json.qrDataUrl}" alt="Código QR ${escapeHtml(json.qrCode)}" class="w-full h-full object-contain">`;
            urlEl.href = json.urlPublica;
            urlEl.textContent = json.urlPublica;
            if (btnCarnet && json.urlCarnetPrivado) {
                btnCarnet.href = json.urlCarnetPrivado;
            }
        }
    } catch (_) {
        box.innerHTML = '<span class="text-xs text-red-500">Error generando QR</span>';
    }
}

function copiarLinkCarnet() {
    if (!qrActualCache.urlCarnetPrivado) return;
    navigator.clipboard.writeText(qrActualCache.urlCarnetPrivado)
        .then(() => toast('🔒 Enlace privado del Carnet copiado'))
        .catch(() => toast(qrActualCache.urlCarnetPrivado));
}

function enviarCarnetWhatsApp() {
    if (!fichaPetActual || !qrActualCache.urlCarnetPrivado) return;
    const tel = String(fichaPetActual.dueno?.telefono || '').replace(/\D/g, '');
    if (!tel) {
        toast('Esta ficha no tiene número de WhatsApp registrado', 'error');
        return;
    }

    const t = window.PanelState.currentTenant || {};
    const clinica = t.nombreNegocio || 'tu veterinaria';
    const portalUrl = t.slug ? `${window.location.origin}/c/${t.slug}` : window.location.origin;
    const plantilla = (t.mensajeria?.plantillas?.bienvenida_carnet || '').trim();

    let msg = '';
    if (plantilla) {
        msg = plantilla
            .replace(/\{dueno\}/gi, fichaPetActual.dueno?.nombre || '')
            .replace(/\{mascota\}/gi, fichaPetActual.nombre || '')
            .replace(/\{clinica\}/gi, clinica)
            .replace(/\{link_carnet\}/gi, qrActualCache.urlCarnetPrivado)
            .replace(/\{link_portal\}/gi, portalUrl);
        msg += `\n\n_(Código de placa: ${fichaPetActual.qrCode})_`;
    } else {
        msg = `¡Hola ${fichaPetActual.dueno?.nombre || ''}! 🐾\n\nAquí tienes el *Carnet Digital Privado de ${fichaPetActual.nombre}* en *${clinica}*:\n\n🔒 ${qrActualCache.urlCarnetPrivado}\n\n_(Guarda este enlace en tu celular y no lo compartas con desconocidos. Código de placa: ${fichaPetActual.qrCode})_`;
    }

    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
}

function resetBotonRotar() {
    confirmarRotacionActivo = false;
    if (confirmarRotacionTimer) clearTimeout(confirmarRotacionTimer);
    const btn = document.getElementById('btn-rotar-carnet');
    if (btn) {
        btn.innerHTML = '<i class="fa-solid fa-rotate mr-1"></i> Revocar enlace';
        btn.className = 'ml-auto bg-white border border-amber-300 text-amber-700 hover:bg-amber-50 font-bold px-3 py-2 rounded-xl cursor-pointer text-[11px]';
    }
}

async function rotarEnlaceCarnet() {
    if (!fichaPetActual) return;
    const btn = document.getElementById('btn-rotar-carnet');

    if (!confirmarRotacionActivo) {
        confirmarRotacionActivo = true;
        btn.innerHTML = '<i class="fa-solid fa-triangle-exclamation mr-1"></i> ¿Confirmar revocación?';
        btn.className = 'ml-auto bg-red-600 text-white font-bold px-3 py-2 rounded-xl cursor-pointer text-[11px]';
        confirmarRotacionTimer = setTimeout(resetBotonRotar, 4500);
        return;
    }

    resetBotonRotar();
    const res = await fetch(apiUrl(`/api/pets/${fichaPetActual._id}/rotate-owner-link`), {
        method: 'POST',
        credentials: 'include'
    });
    const json = await res.json();
    if (res.ok && json.success) {
        qrActualCache.urlCarnetPrivado = json.urlCarnetPrivado;
        const btnCarnet = document.getElementById('btn-abrir-carnet');
        if (btnCarnet) btnCarnet.href = json.urlCarnetPrivado;
        toast('🔒 Enlace anterior anulado. Ya puedes enviar el nuevo al dueño.');
    } else {
        toast(json.message || 'No se pudo revocar el enlace', 'error');
    }
}

function descargarPlacaQR() {
    if (!qrActualCache.qrDataUrl || !fichaPetActual) return;
    const a = document.createElement('a');
    a.href = qrActualCache.qrDataUrl;
    a.download = `Placa-QR-${fichaPetActual.nombre}-${qrActualCache.qrCode}.png`;
    a.click();
}

function copiarLinkQR() {
    if (!qrActualCache.urlPublica) return;
    navigator.clipboard.writeText(qrActualCache.urlPublica)
        .then(() => toast('Enlace de la Placa QR copiado'))
        .catch(() => toast(qrActualCache.urlPublica));
}

function imprimirPlacaQR() {
    if (!qrActualCache.qrDataUrl || !fichaPetActual) return;
    const clinica = escapeHtml(window.PanelState.currentTenant?.nombreNegocio || 'MascotasIADev');
    const nombre = escapeHtml(fichaPetActual.nombre);
    const codigo = escapeHtml(fichaPetActual.qrCode);

    const win = window.open('', '_blank', 'width=420,height=560');
    if (!win) {
        toast('Permite ventanas emergentes para imprimir la placa', 'error');
        return;
    }
    win.document.write(`
        <!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Placa QR ${nombre}</title>
        <style>
            body { font-family: sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; }
            .card { background: #fff; border: 2px solid #0f172a; border-radius: 20px; padding: 24px; text-align: center; width: 260px; }
            h2 { margin: 8px 0 4px; font-size: 20px; }
            p { margin: 4px 0; font-size: 12px; color: #475569; }
            .code { font-family: monospace; font-weight: bold; background: #f1f5f9; display: inline-block; padding: 4px 10px; border-radius: 8px; margin-top: 8px; }
        </style></head><body>
            <div class="card">
                <p><strong>${clinica}</strong></p>
                <h2>🐾 ${nombre}</h2>
                <p>Si me encontré solo, escanea mi código:</p>
                <img src="${qrActualCache.qrDataUrl}" style="width:200px;height:200px;margin:10px auto;display:block;">
                <div class="code">${codigo}</div>
            </div>
        </body></html>
    `);
    win.document.close();
    setTimeout(() => win.print(), 300);
}

function pintarModoPerdidoYGps(p) {
    document.getElementById('qr-perdido-activo').checked = Boolean(p.modoPerdido?.activo);
    document.getElementById('qr-perdido-msg').value = p.modoPerdido?.mensajeAlerta || '';
    document.getElementById('qr-perdido-recompensa').value = p.modoPerdido?.recompensa || '';

    const box = document.getElementById('qr-ultimo-gps');
    const gps = p.modoPerdido?.ultimoEscaneoGps;
    if (!gps || (!gps.fecha && !gps.lat)) {
        box.innerHTML = '<p class="font-bold text-slate-700 mb-1"><i class="fa-solid fa-location-dot text-blue-600 mr-1.5"></i>Último Escaneo GPS</p><p class="text-slate-400">Sin escaneos registrados todavía.</p>';
        return;
    }

    const fechaTxt = gps.fecha ? new Date(gps.fecha).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }) : '';
    const mapsLink = (gps.lat !== null && gps.lng !== null)
        ? `<a href="https://maps.google.com/?q=${gps.lat},${gps.lng}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 mt-2 bg-blue-600 text-white px-3 py-1.5 rounded-lg font-bold">🗺️ Abrir en Google Maps ↗</a>`
        : '';

    box.innerHTML = `
        <p class="font-bold text-slate-800 mb-1"><i class="fa-solid fa-location-dot text-red-600 mr-1.5"></i>Último Escaneo Registrado</p>
        <p class="text-slate-500">Fecha: <strong>${escapeHtml(fechaTxt)}</strong></p>
        ${gps.telefonoReportante ? `<p class="text-slate-700 mt-1">📞 Reportante: <strong class="font-mono">${escapeHtml(gps.telefonoReportante)}</strong></p>` : ''}
        ${gps.notaReportante ? `<p class="text-slate-600 mt-1">💬 "${escapeHtml(gps.notaReportante)}"</p>` : ''}
        ${mapsLink}
    `;
}

async function guardarModoPerdido() {
    if (!fichaPetActual) return;
    const payload = {
        modoPerdido: {
            activo: document.getElementById('qr-perdido-activo').checked,
            mensajeAlerta: document.getElementById('qr-perdido-msg').value.trim(),
            recompensa: document.getElementById('qr-perdido-recompensa').value.trim()
        }
    };

    const res = await fetch(apiUrl(`/api/pets/${fichaPetActual._id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (res.ok && json.success) {
        actualizarPetEnMemoria(json.data);
        pintarModoPerdidoYGps(json.data);
        toast(payload.modoPerdido.activo ? '🚨 Modo Perdido ACTIVADO en la Placa QR' : '✅ Modo Perdido desactivado');
    } else {
        toast(json.message || 'No se pudo actualizar el estado', 'error');
    }
}

// ==========================================================
// VACUNAS
// ==========================================================
function pintarVacunas(p) {
    const cont = document.getElementById('lista-vacunas');
    const lista = p.vacunas || [];
    if (lista.length === 0) {
        cont.innerHTML = '<p class="text-center text-slate-400 py-6">No hay vacunas registradas en esta cartilla aún.</p>';
        return;
    }

    const hoy = new Date();
    cont.innerHTML = lista.map(v => {
        const fApl = v.fechaAplicacion ? new Date(v.fechaAplicacion).toLocaleDateString('es-EC') : '-';
        const fProx = v.proximaDosis ? new Date(v.proximaDosis) : null;
        const vencida = fProx && fProx < hoy;
        const fProxTxt = fProx ? fProx.toLocaleDateString('es-EC') : 'Sin refuerzo';

        return `
            <div class="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                    <p class="font-extrabold text-slate-800">💉 ${escapeHtml(v.nombre)} ${v.lote ? `<span class="font-mono text-[10px] text-slate-400 ml-1">Lote: ${escapeHtml(v.lote)}</span>` : ''}</p>
                    <p class="text-[11px] text-slate-500 mt-0.5">Aplicada: ${escapeHtml(fApl)} · Vet: ${escapeHtml(v.veterinario || '-')}</p>
                    ${v.notas ? `<p class="text-[11px] text-slate-500 italic mt-0.5">${escapeHtml(v.notas)}</p>` : ''}
                </div>
                <span class="px-3 py-1 rounded-full text-[11px] font-bold self-start sm:self-center ${vencida ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-700'}">
                    Próxima: ${escapeHtml(fProxTxt)}
                </span>
            </div>
        `;
    }).join('');
}

// ==========================================================
// CONSULTAS, RECETAS IA Y FIRMA TÁCTIL
// ==========================================================
function toggleBloqueFirma() {
    const activo = document.getElementById('con-incluir-firma').checked;
    document.getElementById('wrap-firma-tactil').classList.toggle('hidden', !activo);
    if (activo) limpiarFirma();
}

function limpiarFirma() {
    const canvas = document.getElementById('canvas-firma');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    firmaTieneTrazos = false;
}

function inicializarLienzoFirma() {
    const canvas = document.getElementById('canvas-firma');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    limpiarFirma();

    const getPos = (ev) => {
        const rect = canvas.getBoundingClientRect();
        const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
        const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
        return {
            x: (clientX - rect.left) * (canvas.width / rect.width),
            y: (clientY - rect.top) * (canvas.height / rect.height)
        };
    };

    const iniciar = (ev) => {
        ev.preventDefault();
        firmaDibujando = true;
        firmaTieneTrazos = true;
        const pos = getPos(ev);
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
    };

    const mover = (ev) => {
        if (!firmaDibujando) return;
        ev.preventDefault();
        const pos = getPos(ev);
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#0f172a';
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
    };

    const terminar = () => { firmaDibujando = false; };

    canvas.addEventListener('mousedown', iniciar);
    canvas.addEventListener('mousemove', mover);
    window.addEventListener('mouseup', terminar);

    canvas.addEventListener('touchstart', iniciar, { passive: false });
    canvas.addEventListener('touchmove', mover, { passive: false });
    canvas.addEventListener('touchend', terminar);
}

async function generarRecetaIA() {
    if (!fichaPetActual) return;
    const diagnostico = document.getElementById('con-diagnostico').value.trim();
    const tratamiento = document.getElementById('con-tratamiento').value.trim();
    if (!diagnostico && !tratamiento) {
        toast('Escribe primero el diagnóstico o tratamiento base', 'error');
        return;
    }

    const btn = document.getElementById('btn-generar-receta-ia');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Redactando...';

    try {
        const res = await fetch(apiUrl(`/api/pets/${fichaPetActual._id}/ai-recipe`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ diagnostico, tratamiento })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            document.getElementById('con-receta-ia').value = json.recetaIA;
            toast('✨ Receta estructurada con IA. Revísala antes de guardar.');
        } else {
            toast(json.message || 'No se pudo generar el borrador', 'error');
        }
    } catch (_) {
        toast('Error de conexión con la IA', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-sparkles"></i> Redactar claro con IA';
    }
}

function pintarConsultas(p) {
    const cont = document.getElementById('lista-consultas');
    const lista = p.consultas || [];
    if (lista.length === 0) {
        cont.innerHTML = '<p class="text-center text-slate-400 py-6">Sin consultas clínicas registradas aún.</p>';
        return;
    }

    cont.innerHTML = lista.map((c, idx) => {
        const fecha = c.fecha ? new Date(c.fecha).toLocaleString('es-EC', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
        const tel = String(p.dueno?.telefono || '').replace(/\D/g, '');
        const textoReceta = c.recetaIA || c.tratamiento || '';
        const waMsg = textoReceta
            ? encodeURIComponent(`🐾 *Receta de ${p.nombre}* (${window.PanelState.currentTenant?.nombreNegocio || ''})\n\n${textoReceta}\n\n👨‍⚕️ ${c.veterinarioNombre || ''}${c.registroProfesional ? ' · Reg: ' + c.registroProfesional : ''}`)
            : '';

        return `
            <article class="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <div>
                        <p class="font-extrabold text-slate-900">🩺 ${escapeHtml(c.motivo)}</p>
                        <p class="text-[11px] text-slate-500">${escapeHtml(fecha)} · Dr/a. ${escapeHtml(c.veterinarioNombre || '')} ${c.registroProfesional ? `(${escapeHtml(c.registroProfesional)})` : ''}</p>
                    </div>
                    <div class="flex items-center gap-1.5 text-[11px] font-mono">
                        ${c.pesoKg ? `<span class="px-2 py-0.5 rounded-md bg-slate-100">${c.pesoKg} kg</span>` : ''}
                        ${c.temperaturaC ? `<span class="px-2 py-0.5 rounded-md bg-slate-100">${c.temperaturaC} °C</span>` : ''}
                    </div>
                </div>
                ${c.diagnostico ? `<p class="text-slate-700"><strong>Diagnóstico:</strong> ${escapeHtml(c.diagnostico)}</p>` : ''}
                ${c.tratamiento ? `<p class="text-slate-700"><strong>Tratamiento:</strong> ${escapeHtml(c.tratamiento)}</p>` : ''}
                ${c.recetaIA ? `
                    <div class="bg-indigo-50/60 border border-indigo-100 rounded-xl p-3 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                            <span class="font-extrabold text-indigo-800 text-[11px]">📋 Receta / Indicaciones</span>
                            <div class="flex gap-1.5">
                                ${tel ? `<a href="https://wa.me/${tel}?text=${waMsg}" target="_blank" rel="noopener noreferrer" class="bg-emerald-600 text-white px-2.5 py-1 rounded-lg font-bold text-[10px] inline-flex items-center gap-1"><i class="fa-brands fa-whatsapp"></i> Enviar</a>` : ''}
                                <button onclick="imprimirReceta(${idx})" class="bg-slate-800 text-white px-2.5 py-1 rounded-lg font-bold text-[10px] cursor-pointer"><i class="fa-solid fa-print mr-1"></i>Imprimir</button>
                            </div>
                        </div>
                        <p class="whitespace-pre-wrap text-slate-700 leading-relaxed">${escapeHtml(c.recetaIA)}</p>
                    </div>
                ` : ''}
                ${c.consentimiento?.firmaBase64 ? `
                    <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                            <p class="font-bold text-slate-800 text-[11px]">✍️ ${escapeHtml(c.consentimiento.titulo || 'Consentimiento Informado')}</p>
                            <p class="text-[10px] text-slate-500">Firmado por: ${escapeHtml(c.consentimiento.firmanteNombre || '')}</p>
                        </div>
                        <img src="${escapeHtml(c.consentimiento.firmaBase64)}" alt="Firma" class="h-12 bg-white border border-slate-200 rounded-lg px-2 py-1 object-contain">
                    </div>
                ` : ''}
            </article>
        `;
    }).join('');
}

function imprimirReceta(idx) {
    const p = fichaPetActual;
    const c = p?.consultas?.[idx];
    if (!p || !c) return;
    const t = window.PanelState.currentTenant || {};
    const win = window.open('', '_blank', 'width=680,height=780');
    if (!win) return;

    win.document.write(`
        <!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Receta ${escapeHtml(p.nombre)}</title>
        <style>
            body { font-family: sans-serif; padding: 32px; color: #0f172a; max-width: 640px; margin: 0 auto; }
            .head { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; }
            .box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 14px; margin-bottom: 16px; font-size: 13px; }
            pre { white-space: pre-wrap; font-family: sans-serif; line-height: 1.6; font-size: 14px; }
            .foot { margin-top: 36px; border-top: 1px solid #cbd5e1; padding-top: 12px; font-size: 12px; color: #475569; }
        </style></head><body>
            <div class="head">
                <div><h2 style="margin:0;">${escapeHtml(t.nombreNegocio || 'Clínica Veterinaria')}</h2><p style="margin:4px 0 0;font-size:12px;">${escapeHtml(t.ciudad || '')} ${t.direccion ? '· ' + escapeHtml(t.direccion) : ''}</p></div>
                <div style="text-align:right;font-size:12px;"><strong>RECETA MÉDICA</strong><br>${new Date(c.fecha).toLocaleDateString('es-EC')}</div>
            </div>
            <div class="box">
                <strong>Paciente:</strong> ${escapeHtml(p.nombre)} (${escapeHtml(p.especie)} · ${escapeHtml(p.raza || '')}) · <strong>Peso:</strong> ${c.pesoKg || p.pesoKg || 'N/D'} kg<br>
                <strong>Dueño:</strong> ${escapeHtml(p.dueno?.nombre || '')} · <strong>Tel:</strong> ${escapeHtml(p.dueno?.telefono || '')}<br>
                <strong>Motivo:</strong> ${escapeHtml(c.motivo)}
            </div>
            <pre>${escapeHtml(c.recetaIA || c.tratamiento || '')}</pre>
            <div class="foot">
                <strong>Médico Veterinario:</strong> ${escapeHtml(c.veterinarioNombre || '')} ${c.registroProfesional ? '· Reg. Prof.: ' + escapeHtml(c.registroProfesional) : ''}
            </div>
        </body></html>
    `);
    win.document.close();
    setTimeout(() => win.print(), 300);
}

// ==========================================================
// LABORATORIO E IMÁGENES DIAGNÓSTICAS (HÍBRIDO WEBP / CLOUDINARY)
// ==========================================================
function iconoCategoriaLab(cat) {
    const mapa = {
        hemograma: '🩸 Hemograma',
        quimica: '🧪 Química',
        uroanalisis: '💧 Uroanálisis',
        coprologico: '🔬 Coprológico',
        radiografia: '🦴 Radiografía',
        ecografia: '📡 Ecografía',
        citologia: '🧬 Citología',
        otro: '📄 Estudio'
    };
    return mapa[cat] || '📄 Estudio';
}

function badgeEstadoLab(estado) {
    const mapa = {
        normal: 'bg-emerald-100 text-emerald-800',
        alterado: 'bg-amber-100 text-amber-800',
        critico: 'bg-red-600 text-white',
        pendiente: 'bg-slate-200 text-slate-700'
    };
    const etiquetas = {
        normal: '🟢 Normal',
        alterado: '🟠 Alterado',
        critico: '🔴 Crítico',
        pendiente: '⏳ Pendiente'
    };
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${mapa[estado] || mapa.normal}">${etiquetas[estado] || estado}</span>`;
}

function quitarArchivoLab() {
    labArchivoDataUri = '';
    labArchivoNombre = '';
    labArchivoEsPdf = false;
    const inp = document.getElementById('lab-archivo-input');
    if (inp) inp.value = '';
    const prev = document.getElementById('lab-archivo-preview');
    if (prev) prev.innerHTML = '<i class="fa-solid fa-file-medical"></i>';
    const info = document.getElementById('lab-archivo-info');
    if (info) info.textContent = 'Opcional: radiografía, ecografía o foto de resultados.';
    document.getElementById('btn-lab-quitar-archivo')?.classList.add('hidden');
}

function procesarArchivoLab(input) {
    const file = input.files?.[0];
    if (!file) return;

    const esPdf = file.type === 'application/pdf';
    const esImg = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
    if (!esPdf && !esImg) {
        toast('Solo se permiten imágenes JPG, PNG, WebP o documentos PDF', 'error');
        input.value = '';
        return;
    }

    if (esPdf) {
        if (!labCloudinaryEnabled) {
            toast('Para subir PDFs activa Cloudinary primero. Hoy puedes adjuntar una foto/captura del resultado.', 'error');
            input.value = '';
            return;
        }
        if (file.size > 4.2 * 1024 * 1024) {
            toast('El PDF supera el límite de 4 MB', 'error');
            input.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = (ev) => {
            labArchivoDataUri = ev.target.result;
            labArchivoNombre = file.name.slice(0, 100);
            labArchivoEsPdf = true;
            const kb = Math.round(file.size / 1024);
            document.getElementById('lab-archivo-preview').innerHTML = '<i class="fa-solid fa-file-pdf text-red-600 text-2xl"></i>';
            document.getElementById('lab-archivo-info').textContent = `✅ PDF listo (${labArchivoNombre} · ${kb} KB)`;
            document.getElementById('btn-lab-quitar-archivo')?.classList.remove('hidden');
        };
        reader.readAsDataURL(file);
        return;
    }

    // Compresión inteligente: HD si hay Cloudinary, WebP ligero (<100 KB) en modo local
    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
            const maxDimInicial = labCloudinaryEnabled ? 1600 : 960;
            const topeChars = labCloudinaryEnabled ? 4200000 : 128000;

            let maxDim = maxDimInicial;
            let dataUrl = '';

            for (let intento = 0; intento < 3; intento++) {
                let w = img.width;
                let h = img.height;
                if (w > maxDim || h > maxDim) {
                    const ratio = Math.min(maxDim / w, maxDim / h);
                    w = Math.round(w * ratio);
                    h = Math.round(h * ratio);
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);

                const calidades = labCloudinaryEnabled ? [0.86, 0.72] : [0.74, 0.56, 0.42];
                for (const q of calidades) {
                    dataUrl = canvas.toDataURL('image/webp', q);
                    if (dataUrl.length <= topeChars) break;
                }
                if (dataUrl.length <= topeChars) break;
                maxDim = Math.round(maxDim * 0.7);
            }

            if (dataUrl.length > topeChars) {
                toast('Imagen muy pesada para modo local. Prueba recortarla un poco.', 'error');
                quitarArchivoLab();
                return;
            }

            labArchivoDataUri = dataUrl;
            labArchivoNombre = file.name.slice(0, 100);
            labArchivoEsPdf = false;
            const kb = Math.round((dataUrl.length * 3) / 4 / 1024);
            document.getElementById('lab-archivo-preview').innerHTML = `<img src="${escapeHtml(dataUrl)}" class="w-full h-full object-cover" alt="Preview">`;
            document.getElementById('lab-archivo-info').textContent = `✅ Imagen lista (~${kb} KB · ${labCloudinaryEnabled ? 'HD Cloudinary' : 'WebP Local'})`;
            document.getElementById('btn-lab-quitar-archivo')?.classList.remove('hidden');
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
}

function pintarLaboratorio(p) {
    const cont = document.getElementById('lista-laboratorio');
    if (!cont) return;
    const lista = p.laboratorio || [];
    const rol = window.PanelState.currentUser?.rol || '';
    const puedeEditar = ['superadmin', 'admin_tienda', 'veterinario'].includes(rol);
    const tel = String(p.dueno?.telefono || '').replace(/\D/g, '');

    if (!lista.length) {
        cont.innerHTML = '<div class="bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-400">Sin exámenes de laboratorio ni imágenes registradas todavía.</div>';
        return;
    }

    cont.innerHTML = lista.map((ex, idx) => {
        const fecha = ex.fecha ? new Date(ex.fecha).toLocaleDateString('es-EC', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
        const visible = ex.visibleEnCarnet !== false;

        let adjuntoHtml = '';
        if (ex.archivoUrl && ex.archivoTipo === 'imagen') {
            adjuntoHtml = `
                <div class="pt-1 flex items-center gap-3">
                    <button type="button" onclick="abrirVisorLabDesdeFicha(${idx})" class="group relative w-24 h-20 rounded-xl overflow-hidden border border-slate-200 bg-slate-900 shrink-0 cursor-pointer">
                        <img src="${escapeHtml(ex.archivoUrl)}" alt="${escapeHtml(ex.titulo)}" class="w-full h-full object-cover group-hover:opacity-80 transition">
                        <span class="absolute bottom-1 right-1 bg-black/70 text-white text-[9px] px-1.5 py-0.5 rounded font-bold"><i class="fa-solid fa-magnifying-glass-plus"></i></span>
                    </button>
                    <button type="button" onclick="abrirVisorLabDesdeFicha(${idx})" class="text-[11px] font-bold text-brand hover:underline cursor-pointer">
                        Ampliar placa / imagen diagnóstica ↗
                    </button>
                </div>
            `;
        } else if (ex.archivoUrl && ex.archivoTipo === 'pdf') {
            adjuntoHtml = `
                <div class="pt-1">
                    <a href="${escapeHtml(ex.archivoUrl)}" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center gap-1.5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 px-3 py-1.5 rounded-xl font-bold text-[11px]">
                        <i class="fa-solid fa-file-pdf"></i> Abrir Documento PDF (${escapeHtml(ex.archivoNombre || 'resultado.pdf')}) ↗
                    </a>
                </div>
            `;
        }

        return `
            <article class="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 shadow-xs">
                <div class="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2">
                    <div>
                        <div class="flex flex-wrap items-center gap-1.5">
                            <span class="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-bold text-[10px]">${iconoCategoriaLab(ex.categoria)}</span>
                            ${badgeEstadoLab(ex.estado)}
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${visible ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500'}">
                                ${visible ? '👁️ En Carnet' : '🙈 Solo Clínica'}
                            </span>
                        </div>
                        <h4 class="font-extrabold text-sm text-slate-900 mt-1">${escapeHtml(ex.titulo)}</h4>
                        <p class="text-[11px] text-slate-500">${escapeHtml(fecha)}${ex.laboratorioExterno ? ' · ' + escapeHtml(ex.laboratorioExterno) : ''}${ex.veterinarioNombre ? ' · Vet: ' + escapeHtml(ex.veterinarioNombre) : ''}</p>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        ${tel ? `<button type="button" onclick="enviarLabWhatsApp(${idx})" title="Enviar resumen por WhatsApp" class="bg-emerald-100 hover:bg-emerald-200 text-emerald-700 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer"><i class="fa-brands fa-whatsapp"></i></button>` : ''}
                        ${puedeEditar ? `
                            <button type="button" onclick="toggleVisibilidadLab('${ex._id}', ${!visible})" title="${visible ? 'Ocultar del Carnet' : 'Mostrar en Carnet'}"
                                class="bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer text-[11px]">
                                <i class="fa-solid ${visible ? 'fa-eye-slash' : 'fa-eye'}"></i>
                            </button>
                            <button type="button" onclick="eliminarExamenLab('${ex._id}')" title="Eliminar examen"
                                class="bg-red-50 hover:bg-red-100 text-red-600 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer text-[11px]">
                                <i class="fa-solid fa-trash"></i>
                            </button>
                        ` : ''}
                    </div>
                </div>

                ${ex.resultadoResumen ? `<div class="bg-slate-50 border border-slate-200/70 rounded-xl p-3 text-slate-700 whitespace-pre-wrap leading-relaxed"><strong class="text-slate-900">Resultados:</strong>\n${escapeHtml(ex.resultadoResumen)}</div>` : ''}
                ${ex.interpretacion ? `<p class="text-slate-700 leading-relaxed"><strong class="text-indigo-800">Interpretación:</strong> ${escapeHtml(ex.interpretacion)}</p>` : ''}
                ${adjuntoHtml}
            </article>
        `;
    }).join('');
}

function abrirVisorLabDesdeFicha(idx) {
    const ex = fichaPetActual?.laboratorio?.[idx];
    if (!ex || !ex.archivoUrl) return;
    document.getElementById('visor-lab-titulo').textContent = `${fichaPetActual.nombre} · ${ex.titulo}`;
    document.getElementById('visor-lab-img').src = ex.archivoUrl;
    const dl = document.getElementById('visor-lab-descargar');
    if (dl) {
        dl.href = ex.archivoUrl;
        dl.download = `${fichaPetActual.nombre}-${ex.titulo}.webp`.replace(/[^a-zA-Z0-9._-]/g, '_');
    }
    document.getElementById('modal-visor-imagen')?.classList.remove('hidden');
}

function cerrarVisorImagenLab() {
    document.getElementById('modal-visor-imagen')?.classList.add('hidden');
    const img = document.getElementById('visor-lab-img');
    if (img) img.src = '';
}

function enviarLabWhatsApp(idx) {
    const p = fichaPetActual;
    const ex = p?.laboratorio?.[idx];
    if (!p || !ex) return;
    const tel = String(p.dueno?.telefono || '').replace(/\D/g, '');
    if (!tel) return;

    const clinica = window.PanelState.currentTenant?.nombreNegocio || 'tu veterinaria';
    const linkCarnet = (ex.visibleEnCarnet !== false && qrActualCache.urlCarnetPrivado)
        ? `\n\n🔒 Puedes ver este estudio y la imagen completa en el Carnet Digital:\n${qrActualCache.urlCarnetPrivado}`
        : '';

    const msg = `🧪 *Resultado de ${p.nombre}* — *${clinica}*\n*Estudio:* ${ex.titulo}\n${ex.resultadoResumen ? `\n📋 *Resultados:*\n${ex.resultadoResumen}` : ''}${ex.interpretacion ? `\n\n🩺 *Conclusión:* ${ex.interpretacion}` : ''}${linkCarnet}`;
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
}

async function toggleVisibilidadLab(examId, nuevoVisible) {
    if (!fichaPetActual) return;
    const res = await fetch(apiUrl(`/api/labs/${fichaPetActual._id}/${examId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ visibleEnCarnet: nuevoVisible })
    });
    const json = await res.json();
    if (res.ok && json.success) {
        actualizarPetEnMemoria(json.data);
        pintarLaboratorio(json.data);
        toast(json.message);
    } else {
        toast(json.message || 'No se pudo actualizar visibilidad', 'error');
    }
}

async function eliminarExamenLab(examId) {
    if (!fichaPetActual) return;
    if (!confirm('¿Eliminar este examen de laboratorio de la ficha del paciente?')) return;
    const res = await fetch(apiUrl(`/api/labs/${fichaPetActual._id}/${examId}`), {
        method: 'DELETE',
        credentials: 'include'
    });
    const json = await res.json();
    if (res.ok && json.success) {
        actualizarPetEnMemoria(json.data);
        pintarLaboratorio(json.data);
        toast('Examen eliminado');
    } else {
        toast(json.message || 'No se pudo eliminar', 'error');
    }
}

// ==========================================================
// LISTENERS DE FORMULARIOS
// ==========================================================
document.addEventListener('DOMContentLoaded', () => {
    inicializarLienzoFirma();

    document.getElementById('form-mascota')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = document.getElementById('pet-id').value;
        const payload = {
            nombre: document.getElementById('pet-nombre').value.trim(),
            especie: document.getElementById('pet-especie').value,
            raza: document.getElementById('pet-raza').value.trim(),
            sexo: document.getElementById('pet-sexo').value,
            color: document.getElementById('pet-color').value.trim(),
            pesoKg: document.getElementById('pet-peso').value || null,
            fechaNacimiento: document.getElementById('pet-nacimiento').value || null,
            alergias: document.getElementById('pet-alergias').value.trim(),
            condicionesMedicas: document.getElementById('pet-condiciones').value.trim(),
            esterilizado: document.getElementById('pet-esterilizado').checked,
            fotoUrl: petFotoBase64,
            dueno: {
                nombre: document.getElementById('pet-dueno-nombre').value.trim(),
                telefono: document.getElementById('pet-dueno-tel').value.trim(),
                email: document.getElementById('pet-dueno-email').value.trim(),
                direccion: document.getElementById('pet-dueno-dir').value.trim()
            }
        };

        const url = id ? apiUrl(`/api/pets/${id}`) : apiUrl('/api/pets');
        const res = await fetch(url, {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            toast(json.message);
            cerrarModalMascota();
            actualizarPetEnMemoria(json.data);
            if (!id) abrirFichaMascota(json.data._id, 'qr');
        } else {
            toast(json.message || 'Error guardando mascota', 'error');
        }
    });

    document.getElementById('form-vacuna')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!fichaPetActual) return;
        const payload = {
            nombre: document.getElementById('vac-nombre').value.trim(),
            fechaAplicacion: document.getElementById('vac-fecha').value || null,
            proximaDosis: document.getElementById('vac-proxima').value || null,
            lote: document.getElementById('vac-lote').value.trim(),
            notas: document.getElementById('vac-notas').value.trim()
        };

        const res = await fetch(apiUrl(`/api/pets/${fichaPetActual._id}/vaccines`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            e.target.reset();
            document.getElementById('vac-fecha').value = new Date().toISOString().slice(0, 10);
            actualizarPetEnMemoria(json.data);
            pintarVacunas(json.data);
            toast('💉 Vacuna registrada en la cartilla');
        } else {
            toast(json.message || 'Error guardando vacuna', 'error');
        }
    });

    document.getElementById('form-consulta')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!fichaPetActual) return;

        let consentimiento = null;
        if (document.getElementById('con-incluir-firma').checked) {
            if (!firmaTieneTrazos) {
                toast('Solicita al dueño que firme dentro del recuadro', 'error');
                return;
            }
            const canvas = document.getElementById('canvas-firma');
            consentimiento = {
                titulo: document.getElementById('con-firma-titulo').value.trim(),
                firmanteNombre: document.getElementById('con-firmante').value.trim(),
                firmaBase64: canvas.toDataURL('image/webp', 0.75)
            };
        }

        const payload = {
            motivo: document.getElementById('con-motivo').value.trim(),
            pesoKg: document.getElementById('con-peso').value || null,
            temperaturaC: document.getElementById('con-temp').value || null,
            diagnostico: document.getElementById('con-diagnostico').value.trim(),
            tratamiento: document.getElementById('con-tratamiento').value.trim(),
            recetaIA: document.getElementById('con-receta-ia').value.trim(),
            consentimiento
        };

        const res = await fetch(apiUrl(`/api/pets/${fichaPetActual._id}/records`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            e.target.reset();
            document.getElementById('wrap-firma-tactil').classList.add('hidden');
            limpiarFirma();
            actualizarPetEnMemoria(json.data);
            pintarEncabezadoFicha(json.data);
            pintarConsultas(json.data);
            toast('🩺 Consulta guardada en el historial clínico');
        } else {
            toast(json.message || 'Error guardando consulta', 'error');
        }
    });

    document.getElementById('form-laboratorio')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!fichaPetActual) return;

        const btn = document.getElementById('btn-lab-guardar');
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-1"></i> Guardando...';

        const payload = {
            categoria: document.getElementById('lab-categoria').value,
            titulo: document.getElementById('lab-titulo').value.trim(),
            fecha: document.getElementById('lab-fecha').value || null,
            estado: document.getElementById('lab-estado').value,
            laboratorioExterno: document.getElementById('lab-externo').value.trim(),
            resultadoResumen: document.getElementById('lab-resultado').value.trim(),
            interpretacion: document.getElementById('lab-interpretacion').value.trim(),
            visibleEnCarnet: document.getElementById('lab-visible-carnet').checked,
            archivoDataUri: labArchivoDataUri,
            archivoNombre: labArchivoNombre
        };

        try {
            const res = await fetch(apiUrl(`/api/labs/${fichaPetActual._id}`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (res.ok && json.success) {
                e.target.reset();
                document.getElementById('lab-fecha').value = new Date().toISOString().slice(0, 10);
                document.getElementById('lab-visible-carnet').checked = true;
                quitarArchivoLab();
                actualizarPetEnMemoria(json.data);
                pintarLaboratorio(json.data);
                toast('🧪 Examen guardado en la ficha del paciente');
            } else {
                toast(json.message || 'No se pudo guardar el examen', 'error');
            }
        } catch (_) {
            toast('Error de conexión subiendo examen', 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Guardar Examen en Ficha';
        }
    });
});
