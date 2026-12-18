/**
 * Módulo de Catálogo Camaleón (Servicios, Tiempos, Sinónimos e Inventario Fraccionado)
 */
let filtroCatModulo = 'todos';

function obtenerModulosCatalogoActivosUI() {
    const mod = window.PanelState.currentTenant?.modulos || {};
    const activos = [];
    if (mod.vet) activos.push('veterinaria');
    if (mod.spa) activos.push('spa');
    if (mod.shop) activos.push('shop');
    if (mod.guarderia) activos.push('guarderia');
    if (mod.domicilios) activos.push('domicilios');
    return activos;
}

function obtenerTasaIvaCatalogo() {
    const t = window.PanelState.currentTenant;
    if (t?.fiscal?.responsableIva === false) return 0;
    return t?.pais === 'CO' ? 19 : 15;
}

function sincronizarCatalogoPorModulos() {
    const activos = obtenerModulosCatalogoActivosUI();
    const setActivos = new Set(activos);
    const mod = window.PanelState.currentTenant?.modulos || {};

    // Ocultar pestañas de filtro cuyos módulos estén apagados
    document.querySelectorAll('.cat-tab').forEach(btn => {
        const attr = btn.getAttribute('onclick') || '';
        const match = attr.match(/filtrarCatalogo\(['"]([^'"]+)['"]/);
        const key = match ? match[1] : 'todos';
        if (key === 'todos') {
            btn.classList.remove('hidden');
        } else {
            btn.classList.toggle('hidden', setActivos.size > 0 && !setActivos.has(key));
        }
    });

    if (filtroCatModulo !== 'todos' && setActivos.size > 0 && !setActivos.has(filtroCatModulo)) {
        filtroCatModulo = 'todos';
        const btnTodos = document.querySelector('.cat-tab[onclick*="\'todos\'"]');
        filtrarCatalogo('todos', btnTodos);
        return;
    }

    // Ajustar selector de módulo en el modal de creación
    const selMod = document.getElementById('cat-modulo');
    if (selMod) {
        Array.from(selMod.options).forEach(opt => {
            const visible = setActivos.size === 0 || setActivos.has(opt.value);
            opt.hidden = !visible;
            opt.disabled = !visible;
        });
        if (setActivos.size > 0 && !setActivos.has(selMod.value)) {
            selMod.value = activos[0];
        }
    }

    // Si Pet Shop está apagado, ocultar opción "producto" en el modal
    const selTipo = document.getElementById('cat-tipo');
    if (selTipo) {
        const optProd = Array.from(selTipo.options).find(o => o.value === 'producto');
        if (optProd) {
            optProd.hidden = !mod.shop;
            optProd.disabled = !mod.shop;
        }
        if (!mod.shop && selTipo.value === 'producto') {
            selTipo.value = 'servicio';
            toggleCamposTipo();
        }
    }

    renderizarCatalogo();
}

async function cargarCatalogo() {
    try {
        const res = await fetch(apiUrl('/api/catalog'), { credentials: 'include' });
        const json = await res.json();
        if (res.ok && json.success) {
            window.PanelState.catalogItems = json.data || [];
            sincronizarCatalogoPorModulos();
            if (typeof actualizarOnboardingPasos === 'function') actualizarOnboardingPasos();
        }
    } catch (_) {
        toast('Error cargando catálogo', 'error');
    }
}

function filtrarCatalogo(mod, btn) {
    filtroCatModulo = mod;
    document.querySelectorAll('.cat-tab').forEach(b => {
        const oculto = b.classList.contains('hidden');
        b.className = 'cat-tab px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 text-slate-600 cursor-pointer' + (oculto ? ' hidden' : '');
    });
    if (btn) {
        btn.className = 'cat-tab px-3 py-1.5 rounded-lg text-xs font-bold btn-brand cursor-pointer';
    }
    renderizarCatalogo();
}

function renderizarCatalogo() {
    const tbody = document.getElementById('tabla-catalogo-body');
    if (!tbody) return;
    const q = (document.getElementById('cat-search')?.value || '').trim().toLowerCase();
    const iva = obtenerTasaIvaCatalogo();
    const setActivos = new Set(obtenerModulosCatalogoActivosUI());
    const items = window.PanelState.catalogItems || [];

    const lista = items.filter(it => {
        if (setActivos.size > 0 && !setActivos.has(it.modulo)) return false;
        const okMod = filtroCatModulo === 'todos' || it.modulo === filtroCatModulo;
        const txt = `${it.nombre} ${(it.sinonimos || []).join(' ')} ${it.sku || ''}`.toLowerCase();
        return okMod && (!q || txt.includes(q));
    });

    if (lista.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="5" class="p-10 text-center">
                    <p class="text-sm font-bold text-slate-700">No tienes ítems en tus líneas activas todavía</p>
                    <p class="text-xs text-slate-400 mt-1 mb-4">Haz clic en "Plantillas 1-Clic" para cargar servicios listos según tu país o crea el primero.</p>
                    <button onclick="cargarPlantillasBase()" class="btn-brand px-4 py-2 rounded-xl text-xs font-bold cursor-pointer">
                        ✨ Cargar Plantillas 1-Clic
                    </button>
                </td>
            </tr>
        `;
        return;
    }

    const badges = {
        veterinaria: 'bg-emerald-50 text-emerald-700',
        spa: 'bg-purple-50 text-purple-700',
        shop: 'bg-amber-50 text-amber-800',
        guarderia: 'bg-sky-50 text-sky-700',
        domicilios: 'bg-rose-50 text-rose-700'
    };

    tbody.innerHTML = lista.map(it => {
        const cobraIvaItem = iva > 0 && Boolean(it.impuestoAplicable);
        const pvp = cobraIvaItem ? it.precio * (1 + iva / 100) : it.precio;
        const colTiempoStock = it.tipo === 'producto'
            ? `<span class="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 text-xs font-bold">Stock: ${it.inventario?.stockActual ?? 0}${it.inventario?.esFraccionado ? ' · Al peso' : ''}</span>`
            : `<span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-bold">${it.duracionMinutos} min</span>`;

        return `
            <tr class="hover:bg-slate-50/70 transition">
                <td class="p-4">
                    <div class="flex items-center gap-2">
                        <span class="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${badges[it.modulo] || 'bg-slate-100 text-slate-600'}">${escapeHtml(it.modulo)}</span>
                        <span class="font-bold text-slate-800 text-xs sm:text-sm">${escapeHtml(it.nombre)}</span>
                    </div>
                    ${it.sinonimos?.length ? `<p class="text-[11px] text-slate-400 mt-1">Sinónimos IA: ${escapeHtml(it.sinonimos.join(', '))}</p>` : ''}
                    ${it.requisitosPrevios ? `<p class="text-[11px] text-amber-600 mt-0.5"><i class="fa-solid fa-circle-info mr-1"></i>${escapeHtml(it.requisitosPrevios)}</p>` : ''}
                </td>
                <td class="p-4 text-xs">
                    <p class="font-semibold text-slate-700">${formatearMoneda(it.precio)}</p>
                    <span class="text-[10px] font-bold ${cobraIvaItem ? 'text-amber-600' : 'text-emerald-600'}">
                        ${cobraIvaItem ? `Gravado +${iva}%` : 'Exento 0%'}
                    </span>
                </td>
                <td class="p-4 font-extrabold text-slate-900 text-sm">${formatearMoneda(pvp)}</td>
                <td class="p-4">${colTiempoStock}</td>
                <td class="p-4 text-right space-x-2">
                    <button onclick="editarItemCatalogo('${it._id}')" class="text-xs font-bold text-blue-600 hover:bg-blue-50 px-2.5 py-1.5 rounded-lg cursor-pointer"><i class="fa-solid fa-pen"></i></button>
                    <button onclick="eliminarItemCatalogo('${it._id}')" class="text-xs font-bold text-red-500 hover:bg-red-50 px-2.5 py-1.5 rounded-lg cursor-pointer"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
        `;
    }).join('');
}

async function cargarPlantillasBase() {
    const res = await fetch(apiUrl('/api/catalog/seed-defaults'), { method: 'POST', credentials: 'include' });
    const json = await res.json();
    if (res.ok && json.success) {
        toast(json.message);
        await cargarCatalogo();
        if (typeof renderizarCatalogoPos === 'function') renderizarCatalogoPos();
        cargarResumen();
    } else {
        toast(json.message || 'No se pudieron cargar plantillas', 'error');
    }
}

function toggleCamposTipo() {
    const esProd = document.getElementById('cat-tipo').value === 'producto';
    document.getElementById('bloque-inventario').classList.toggle('hidden', !esProd);
    document.getElementById('wrap-duracion').classList.toggle('hidden', esProd);
    if (esProd && window.PanelState.currentTenant?.modulos?.shop) {
        document.getElementById('cat-modulo').value = 'shop';
    }
}

function sugerirIvaPorModulo() {
    const mod = document.getElementById('cat-modulo').value;
    const responsableIva = window.PanelState.currentTenant?.fiscal?.responsableIva !== false;
    document.getElementById('cat-iva').value = (!responsableIva || mod === 'veterinaria') ? 'false' : 'true';
}

function abrirModalCatalogo() {
    document.getElementById('form-catalogo').reset();
    document.getElementById('cat-id').value = '';
    document.getElementById('modal-cat-titulo').textContent = 'Nuevo Ítem de Catálogo';
    document.getElementById('wrap-fraccionado').classList.add('hidden');
    sincronizarCatalogoPorModulos();
    const activos = obtenerModulosCatalogoActivosUI();
    if (activos.length) {
        document.getElementById('cat-modulo').value = activos[0];
        if (activos.length === 1 && activos[0] === 'shop') {
            document.getElementById('cat-tipo').value = 'producto';
        } else {
            document.getElementById('cat-tipo').value = 'servicio';
        }
    }
    toggleCamposTipo();
    sugerirIvaPorModulo();
    document.getElementById('modal-catalogo').classList.remove('hidden');
}

function cerrarModalCatalogo() {
    document.getElementById('modal-catalogo').classList.add('hidden');
}

function editarItemCatalogo(id) {
    const it = (window.PanelState.catalogItems || []).find(x => x._id === id);
    if (!it) return;
    sincronizarCatalogoPorModulos();
    document.getElementById('cat-id').value = it._id;
    document.getElementById('modal-cat-titulo').textContent = 'Editar Ítem de Catálogo';
    document.getElementById('cat-tipo').value = it.tipo || 'servicio';
    document.getElementById('cat-modulo').value = it.modulo;
    document.getElementById('cat-nombre').value = it.nombre;
    document.getElementById('cat-precio').value = it.precio;
    document.getElementById('cat-duracion').value = it.duracionMinutos || 30;
    document.getElementById('cat-iva').value = String(Boolean(it.impuestoAplicable));
    document.getElementById('cat-sinonimos').value = (it.sinonimos || []).join(', ');
    document.getElementById('cat-desc').value = it.descripcionCorta || '';
    document.getElementById('cat-req').value = it.requisitosPrevios || '';
    document.getElementById('cat-sku').value = it.sku || '';
    document.getElementById('cat-stock').value = it.inventario?.stockActual ?? 0;
    document.getElementById('cat-stock-min').value = it.inventario?.stockMinimo ?? 3;
    document.getElementById('cat-costo').value = it.costoCompra ?? 0;
    document.getElementById('cat-fraccionado').checked = Boolean(it.inventario?.esFraccionado);
    document.getElementById('cat-peso-bulto').value = it.inventario?.pesoPorBultoGramos ?? '';
    document.getElementById('cat-precio-kilo').value = it.inventario?.precioPorKilo ?? '';
    document.getElementById('wrap-fraccionado').classList.toggle('hidden', !it.inventario?.esFraccionado);
    toggleCamposTipo();
    document.getElementById('modal-catalogo').classList.remove('hidden');
}

async function eliminarItemCatalogo(id) {
    const res = await fetch(apiUrl(`/api/catalog/${id}`), { method: 'DELETE', credentials: 'include' });
    if (res.ok) {
        toast('Ítem eliminado del catálogo');
        await cargarCatalogo();
        if (typeof renderizarCatalogoPos === 'function') renderizarCatalogoPos();
        cargarResumen();
    } else {
        toast('No se pudo eliminar el ítem', 'error');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('form-catalogo')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = document.getElementById('cat-id').value;
        const esProd = document.getElementById('cat-tipo').value === 'producto';
        const esFracc = document.getElementById('cat-fraccionado').checked;

        const payload = {
            tipo: document.getElementById('cat-tipo').value,
            modulo: document.getElementById('cat-modulo').value,
            nombre: document.getElementById('cat-nombre').value.trim(),
            precio: parseFloat(document.getElementById('cat-precio').value),
            duracionMinutos: parseInt(document.getElementById('cat-duracion').value, 10) || 30,
            impuestoAplicable: document.getElementById('cat-iva').value === 'true',
            requiereCita: !esProd,
            sinonimos: document.getElementById('cat-sinonimos').value,
            descripcionCorta: document.getElementById('cat-desc').value.trim(),
            requisitosPrevios: document.getElementById('cat-req').value.trim(),
            sku: document.getElementById('cat-sku').value.trim(),
            costoCompra: parseFloat(document.getElementById('cat-costo').value) || 0,
            inventario: {
                controlarStock: esProd,
                stockActual: Number(document.getElementById('cat-stock').value) || 0,
                stockMinimo: Number(document.getElementById('cat-stock-min').value) || 3,
                esFraccionado: esProd && esFracc,
                pesoPorBultoGramos: Number(document.getElementById('cat-peso-bulto').value) || 0,
                gramosDisponibles: Number(document.getElementById('cat-peso-bulto').value) || 0,
                precioPorKilo: Number(document.getElementById('cat-precio-kilo').value) || 0
            }
        };

        const url = id ? apiUrl(`/api/catalog/${id}`) : apiUrl('/api/catalog');
        const res = await fetch(url, {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (res.ok && json.success) {
            toast(id ? 'Ítem actualizado en MongoDB' : 'Ítem guardado en MongoDB');
            cerrarModalCatalogo();
            await cargarCatalogo();
            if (typeof renderizarCatalogoPos === 'function') renderizarCatalogoPos();
            cargarResumen();
        } else {
            toast(json.message || 'Error guardando ítem', 'error');
        }
    });
});
