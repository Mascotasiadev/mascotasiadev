/**
 * Módulo Camaleón de Caja POS, Venta por Gramos, Cierres de Caja y Comisiones de Equipo
 */
window.PosState = {
    turnoAbierto: null,
    resumenEnVivo: null,
    equipo: [],
    ultimasVentas: [],
    carrito: []
};

function obtenerModulosPosActivos() {
    const mod = window.PanelState.currentTenant?.modulos || {};
    const activos = [];
    if (mod.vet) activos.push('veterinaria');
    if (mod.spa) activos.push('spa');
    if (mod.shop) activos.push('shop');
    if (mod.guarderia) activos.push('guarderia');
    if (mod.domicilios) activos.push('domicilios');
    return activos;
}

function obtenerTasaIvaPos() {
    const t = window.PanelState.currentTenant;
    if (t?.fiscal?.responsableIva === false) return 0;
    return t?.pais === 'CO' ? 19 : 15;
}

function sincronizarPosPorModulos() {
    const activos = obtenerModulosPosActivos();
    const setActivos = new Set(activos);
    const sel = document.getElementById('pos-filter-mod');

    if (sel) {
        Array.from(sel.options).forEach(opt => {
            if (opt.value === 'todos') {
                opt.hidden = false;
                opt.disabled = false;
            } else {
                const visible = setActivos.size === 0 || setActivos.has(opt.value);
                opt.hidden = !visible;
                opt.disabled = !visible;
            }
        });
        if (sel.value !== 'todos' && setActivos.size > 0 && !setActivos.has(sel.value)) {
            sel.value = 'todos';
        }
    }

    renderizarCatalogoPos();
    renderizarCarritoPos();
}

function asegurarAvisoCajaCerrada(abierta) {
    const btnCobrar = document.getElementById('btn-cobrar-pos');
    if (!btnCobrar || !btnCobrar.parentElement) return;

    let hint = document.getElementById('pos-closed-hint');
    if (!hint) {
        hint = document.createElement('div');
        hint.id = 'pos-closed-hint';
        hint.className = 'bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-[11px] text-amber-900 flex items-center justify-between gap-2';
        hint.innerHTML = `
            <span><i class="fa-solid fa-lock text-amber-600 mr-1.5"></i><strong>Caja cerrada.</strong> Abre tu turno para cobrar.</span>
            <button type="button" onclick="abrirModalAbrirCaja()" class="bg-amber-600 hover:bg-amber-700 text-white font-bold px-2.5 py-1 rounded-lg text-[10px] shrink-0 cursor-pointer">Abrir ahora</button>
        `;
        btnCobrar.parentElement.insertBefore(hint, btnCobrar);
    }
    hint.classList.toggle('hidden', Boolean(abierta));
}

function cerrarModalPos(id) {
    document.getElementById(id)?.classList.add('hidden');
}

function cambiarTabPos(tab, btn) {
    ['caja', 'ventas', 'cierres', 'comisiones'].forEach(t => {
        document.getElementById(`pos-tab-${t}`)?.classList.toggle('hidden', t !== tab);
    });
    document.querySelectorAll('.pos-tab').forEach(b => {
        b.className = 'pos-tab text-slate-600 hover:bg-slate-100 px-4 py-2 rounded-xl cursor-pointer';
    });
    if (btn) btn.className = 'pos-tab btn-brand px-4 py-2 rounded-xl cursor-pointer';

    if (tab === 'cierres') cargarHistorialCierres();
    if (tab === 'comisiones') cargarComisiones();
}

// ==========================================================
// 1. CARGA INICIAL Y ESTADO DEL TURNO DE CAJA
// ==========================================================
async function cargarPos() {
    try {
        const res = await fetch(apiUrl('/api/pos/bootstrap'), { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success) return;

        window.PosState.turnoAbierto = json.data.turnoAbierto || null;
        window.PosState.resumenEnVivo = json.data.resumenEnVivo || null;
        window.PosState.equipo = json.data.equipo || [];
        window.PosState.ultimasVentas = json.data.ultimasVentas || [];

        pintarEstadoTurnoPos();
        poblarSelectorMascotasPos();
        sincronizarPosPorModulos();
        renderizarVentasRecientesPos();
    } catch (_) {
        toast('Error cargando Caja POS', 'error');
    }
}

function pintarEstadoTurnoPos() {
    const turno = window.PosState.turnoAbierto;
    const res = window.PosState.resumenEnVivo;
    const badge = document.getElementById('pos-shift-badge');
    const btnAbrir = document.getElementById('btn-abrir-caja');
    const btnMov = document.getElementById('btn-mov-caja');
    const btnCerrar = document.getElementById('btn-cerrar-caja');
    const kpis = document.getElementById('pos-kpis-turno');

    asegurarAvisoCajaCerrada(Boolean(turno));

    if (turno) {
        badge.className = 'px-3 py-2 rounded-xl bg-emerald-100 text-emerald-800 text-xs font-extrabold flex items-center gap-2';
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> Caja Abierta (${escapeHtml(turno.abiertaPorNombre)})`;
        btnAbrir.classList.add('hidden');
        btnMov.classList.remove('hidden');
        btnCerrar.classList.remove('hidden');
        kpis.classList.remove('hidden');

        if (res) {
            document.getElementById('pos-kpi-total').textContent = formatearMoneda(res.totalVentas);
            document.getElementById('pos-kpi-cant').textContent = `${res.cantidadVentas} venta(s)`;
            document.getElementById('pos-kpi-efectivo').textContent = formatearMoneda(res.efectivoEsperado);
            document.getElementById('pos-kpi-transf').textContent = formatearMoneda(res.ventasTransferencia);
            document.getElementById('pos-kpi-tarjeta').textContent = formatearMoneda((res.ventasTarjeta || 0) + (res.ventasOtros || 0));
        }
    } else {
        badge.className = 'px-3 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-extrabold flex items-center gap-2';
        badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-slate-500"></span> Caja Cerrada';
        btnAbrir.classList.remove('hidden');
        btnMov.classList.add('hidden');
        btnCerrar.classList.add('hidden');
        kpis.classList.add('hidden');
    }
}

function poblarSelectorMascotasPos() {
    const sel = document.getElementById('pos-pet-select');
    if (!sel) return;
    const pets = window.PanelState.pets || [];
    const actual = sel.value;
    const opciones = pets.map(p => {
        const duenoNombre = escapeHtml(p.dueno?.nombre || '');
        const duenoTel = escapeHtml(p.dueno?.telefono || '');
        return `<option value="${p._id}">🐾 ${escapeHtml(p.nombre)} — ${duenoNombre} (${duenoTel})</option>`;
    }).join('');
    sel.innerHTML = '<option value="">👤 Consumidor Final (o elige una mascota)</option>' + opciones;
    if (actual) sel.value = actual;
}

function autocompletarClientePos() {
    const petId = document.getElementById('pos-pet-select').value;
    if (!petId) {
        document.getElementById('pos-cliente-nombre').value = 'Consumidor Final';
        document.getElementById('pos-cliente-tel').value = '';
        return;
    }
    const pet = (window.PanelState.pets || []).find(p => p._id === petId);
    if (!pet) return;
    document.getElementById('pos-cliente-nombre').value = pet.dueno?.nombre || 'Cliente';
    document.getElementById('pos-cliente-tel').value = pet.dueno?.telefono || '';
}

// ==========================================================
// 2. CATÁLOGO RÁPIDO POS + APERTURA DE BULTO + GRANEL
// ==========================================================
function renderizarCatalogoPos() {
    const grid = document.getElementById('pos-catalog-grid');
    if (!grid) return;

    const q = (document.getElementById('pos-search')?.value || '').trim().toLowerCase();
    const mod = document.getElementById('pos-filter-mod')?.value || 'todos';
    const iva = obtenerTasaIvaPos();
    const setActivos = new Set(obtenerModulosPosActivos());
    const shopActivo = window.PanelState.currentTenant?.modulos?.shop !== false;

    const items = (window.PanelState.catalogItems || []).filter(it => {
        if (it.activo === false) return false;
        if (setActivos.size > 0 && !setActivos.has(it.modulo)) return false;
        const okMod = mod === 'todos' || it.modulo === mod;
        const txt = `${it.nombre} ${it.sku || ''} ${(it.sinonimos || []).join(' ')}`.toLowerCase();
        return okMod && (!q || txt.includes(q));
    });

    if (!items.length) {
        grid.innerHTML = '<div class="col-span-full bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-400">Sin ítems encontrados en tus líneas activas. Agrégalos en Precios y Stock.</div>';
        return;
    }

    grid.innerHTML = items.map(it => {
        const cobraIvaItem = iva > 0 && Boolean(it.impuestoAplicable);
        const pvp = cobraIvaItem ? it.precio * (1 + iva / 100) : it.precio;
        const esProd = it.tipo === 'producto';
        const esFracc = shopActivo && esProd && Boolean(it.inventario?.esFraccionado);
        const stock = it.inventario?.stockActual ?? 0;
        const stockMin = it.inventario?.stockMinimo ?? 3;
        const gramos = it.inventario?.gramosDisponibles ?? 0;

        const badgeDerecha = esProd
            ? `<span class="text-[10px] font-bold ${stock <= stockMin ? 'text-red-600' : 'text-slate-500'}">Stock: ${stock}${esFracc ? ' · ' + gramos + 'g' : ''}</span>`
            : `<span class="text-[10px] text-slate-400">${it.duracionMinutos || 30} min</span>`;

        const textoGranel = (esFracc && it.inventario?.precioPorKilo)
            ? `<p class="text-[10px] text-amber-700 font-semibold">Granel: ${formatearMoneda(it.inventario.precioPorKilo)} / kg</p>`
            : '';

        const botonesGranel = esFracc
            ? `<button onclick="abrirModalGramos('${it._id}')" class="bg-amber-100 hover:bg-amber-200 text-amber-900 py-1.5 px-2.5 rounded-xl font-bold text-[11px] cursor-pointer">⚖️ Gramos</button>
               <button onclick="abrirBultoPos('${it._id}')" title="Abrir 1 bulto cerrado para granel" class="bg-slate-100 hover:bg-slate-200 text-slate-700 py-1.5 px-2 rounded-xl font-bold text-[11px] cursor-pointer">📦+</button>`
            : '';

        return `
            <article class="bg-white border border-slate-200/80 rounded-2xl p-3.5 shadow-xs flex flex-col justify-between gap-2.5 text-xs">
                <div>
                    <div class="flex items-center justify-between gap-2">
                        <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-extrabold uppercase">${escapeHtml(it.modulo)}</span>
                        ${badgeDerecha}
                    </div>
                    <p class="font-extrabold text-slate-900 mt-1.5 leading-snug">${escapeHtml(it.nombre)}</p>
                    <p class="text-sm font-extrabold text-brand mt-1">${formatearMoneda(pvp)} <span class="text-[10px] font-normal text-slate-400">${cobraIvaItem ? 'IVA inc.' : '0% IVA'}</span></p>
                    ${textoGranel}
                </div>

                <div class="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                    <button onclick="agregarUnidadAlCarrito('${it._id}')" class="flex-1 btn-brand py-1.5 px-2.5 rounded-xl font-bold text-[11px] cursor-pointer">
                        + Agregar
                    </button>
                    ${botonesGranel}
                </div>
            </article>
        `;
    }).join('');
}

async function abrirBultoPos(itemId) {
    const res = await fetch(apiUrl(`/api/pos/inventory/${itemId}/open-bag`), {
        method: 'POST',
        credentials: 'include'
    });
    const json = await res.json();
    if (res.ok && json.success) {
        toast(json.message);
        if (typeof cargarCatalogo === 'function') await cargarCatalogo();
        renderizarCatalogoPos();
    } else {
        toast(json.message || 'No se pudo abrir el bulto', 'error');
    }
}

function abrirModalGramos(itemId) {
    const it = (window.PanelState.catalogItems || []).find(x => x._id === itemId);
    if (!it) return;
    document.getElementById('gramos-item-id').value = it._id;
    document.getElementById('gramos-titulo').textContent = it.nombre;
    document.getElementById('gramos-sub').textContent = `Precio x kilo: ${formatearMoneda(it.inventario?.precioPorKilo || 0)} · Abiertos: ${it.inventario?.gramosDisponibles || 0} g`;
    document.getElementById('gramos-input').value = 500;
    actualizarPreviewGramos();
    document.getElementById('modal-gramos').classList.remove('hidden');
}

function setGramosRapido(g) {
    document.getElementById('gramos-input').value = g;
    actualizarPreviewGramos();
}

function actualizarPreviewGramos() {
    const id = document.getElementById('gramos-item-id').value;
    const it = (window.PanelState.catalogItems || []).find(x => x._id === id);
    const g = Number(document.getElementById('gramos-input').value) || 0;
    if (!it || g <= 0) return;
    const base = (g / 1000) * Number(it.inventario?.precioPorKilo || 0);
    const iva = obtenerTasaIvaPos();
    const cobraIvaItem = iva > 0 && Boolean(it.impuestoAplicable);
    const total = cobraIvaItem ? base * (1 + iva / 100) : base;
    document.getElementById('gramos-precio-preview').textContent = `Estimado: ${formatearMoneda(total)} (${cobraIvaItem ? 'IVA inc.' : '0% IVA'})`;
}

function confirmarAgregarGramos() {
    const id = document.getElementById('gramos-item-id').value;
    const it = (window.PanelState.catalogItems || []).find(x => x._id === id);
    const gramos = Math.round(Number(document.getElementById('gramos-input').value) || 0);
    if (!it || gramos < 10) {
        toast('Ingresa al menos 10 gramos', 'error');
        return;
    }

    window.PosState.carrito.push({
        uid: Date.now() + Math.random(),
        catalogItemId: it._id,
        nombre: it.nombre,
        tipo: it.tipo,
        modoVenta: 'gramos',
        cantidad: 1,
        gramos,
        precioBase: Number(it.inventario?.precioPorKilo || 0),
        impuestoAplicable: Boolean(it.impuestoAplicable),
        profesionalId: ''
    });

    cerrarModalPos('modal-gramos');
    renderizarCarritoPos();
}

function agregarUnidadAlCarrito(itemId) {
    const it = (window.PanelState.catalogItems || []).find(x => x._id === itemId);
    if (!it) return;

    const existente = window.PosState.carrito.find(c => c.catalogItemId === itemId && c.modoVenta === 'unidad');
    if (existente) {
        existente.cantidad += 1;
    } else {
        window.PosState.carrito.push({
            uid: Date.now() + Math.random(),
            catalogItemId: it._id,
            nombre: it.nombre,
            tipo: it.tipo || 'servicio',
            modoVenta: 'unidad',
            cantidad: 1,
            gramos: 0,
            precioBase: Number(it.precio || 0),
            impuestoAplicable: Boolean(it.impuestoAplicable),
            profesionalId: ''
        });
    }
    renderizarCarritoPos();
}

function cambiarCantidadCarrito(idx, delta) {
    const it = window.PosState.carrito[idx];
    if (!it) return;
    it.cantidad += delta;
    if (it.cantidad <= 0) window.PosState.carrito.splice(idx, 1);
    renderizarCarritoPos();
}

function quitarDelCarrito(idx) {
    window.PosState.carrito.splice(idx, 1);
    renderizarCarritoPos();
}

function asignarProfesionalCarrito(idx, userId) {
    if (window.PosState.carrito[idx]) {
        window.PosState.carrito[idx].profesionalId = userId;
    }
}

function vaciarCarritoPos() {
    window.PosState.carrito = [];
    document.getElementById('pos-descuento').value = 0;
    document.getElementById('pos-recibido').value = '';
    document.getElementById('pos-referencia').value = '';
    renderizarCarritoPos();
}

// ==========================================================
// 3. RENDER DEL CARRITO, CÁLCULO DE TOTALES Y COBRO
// ==========================================================
function calcularTotalesCarrito() {
    const tasaIva = obtenerTasaIvaPos();
    const descPct = Math.max(0, Math.min(100, Number(document.getElementById('pos-descuento')?.value) || 0));
    const factor = 1 - (descPct / 100);

    let subtotal = 0;
    let ivaTotal = 0;
    let total = 0;

    for (const it of window.PosState.carrito) {
        const sub = it.modoVenta === 'gramos'
            ? (it.gramos / 1000) * it.precioBase
            : it.precioBase * it.cantidad;
        const baseNeta = sub * factor;
        const iva = (tasaIva > 0 && it.impuestoAplicable) ? baseNeta * (tasaIva / 100) : 0;
        subtotal += sub;
        ivaTotal += iva;
        total += baseNeta + iva;
    }

    return { subtotal, ivaTotal, total, descPct };
}

function renderizarCarritoPos() {
    const box = document.getElementById('pos-cart-items');
    if (!box) return;

    const carrito = window.PosState.carrito;
    const equipo = window.PosState.equipo || [];

    if (!carrito.length) {
        box.innerHTML = '<div class="border border-dashed border-slate-200 rounded-2xl p-6 text-center text-slate-400">Agrega servicios o productos desde la izquierda.</div>';
    } else {
        box.innerHTML = carrito.map((it, idx) => {
            const sub = it.modoVenta === 'gramos'
                ? (it.gramos / 1000) * it.precioBase
                : it.precioBase * it.cantidad;

            const optsProf = '<option value="">Sin comisión</option>' + equipo.map(u =>
                `<option value="${u._id}" ${it.profesionalId === u._id ? 'selected' : ''}>${escapeHtml(u.nombre)} (${u.comisionPorcentaje || 0}%)</option>`
            ).join('');

            const etiquetaPrecio = it.modoVenta === 'gramos'
                ? `⚖️ ${it.gramos} g (${formatearMoneda(it.precioBase)}/kg)`
                : `${formatearMoneda(it.precioBase)} c/u`;

            const controlCantidad = it.modoVenta === 'unidad'
                ? `<div class="inline-flex items-center border border-slate-200 bg-white rounded-lg overflow-hidden">
                       <button onclick="cambiarCantidadCarrito(${idx}, -1)" class="px-2 py-0.5 hover:bg-slate-100 font-bold cursor-pointer">-</button>
                       <span class="px-2.5 font-mono font-bold">${it.cantidad}</span>
                       <button onclick="cambiarCantidadCarrito(${idx}, 1)" class="px-2 py-0.5 hover:bg-slate-100 font-bold cursor-pointer">+</button>
                   </div>`
                : '<span class="text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-md">Granel</span>';

            const selectorProf = it.tipo === 'servicio'
                ? `<select onchange="asignarProfesionalCarrito(${idx}, this.value)" class="border border-slate-200 bg-white rounded-lg px-2 py-1 text-[10px] font-semibold max-w-[140px]">${optsProf}</select>`
                : '';

            return `
                <div class="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 space-y-2">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <p class="font-bold text-slate-800 truncate">${escapeHtml(it.nombre)}</p>
                            <p class="text-[10px] text-slate-500">${etiquetaPrecio}</p>
                        </div>
                        <button onclick="quitarDelCarrito(${idx})" class="text-slate-400 hover:text-red-600 cursor-pointer"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                        ${controlCantidad}
                        ${selectorProf}
                        <span class="font-extrabold text-slate-900">${formatearMoneda(sub)}</span>
                    </div>
                </div>
            `;
        }).join('');
    }

    const { subtotal, ivaTotal, total } = calcularTotalesCarrito();
    document.getElementById('pos-sum-subtotal').textContent = formatearMoneda(subtotal);
    document.getElementById('pos-sum-iva').textContent = formatearMoneda(ivaTotal);
    document.getElementById('pos-sum-total').textContent = formatearMoneda(total);
    calcularVueltoPos();
}

function toggleCamposPagoPos() {
    const metodo = document.getElementById('pos-metodo-pago').value;
    document.getElementById('wrap-pos-recibido').classList.toggle('hidden', metodo !== 'efectivo');
    document.getElementById('wrap-pos-ref').classList.toggle('hidden', metodo === 'efectivo');
    calcularVueltoPos();
}

function calcularVueltoPos() {
    const metodo = document.getElementById('pos-metodo-pago')?.value;
    const box = document.getElementById('pos-vuelto-box');
    if (metodo !== 'efectivo') {
        box?.classList.add('hidden');
        return;
    }
    const { total } = calcularTotalesCarrito();
    const recibido = Number(document.getElementById('pos-recibido')?.value) || 0;
    if (total > 0 && recibido >= total) {
        document.getElementById('pos-vuelto-monto').textContent = formatearMoneda(recibido - total);
        box.classList.remove('hidden');
    } else {
        box.classList.add('hidden');
    }
}

async function procesarCobroPos() {
    if (!window.PosState.turnoAbierto) {
        toast('Primero abre la caja para poder cobrar', 'error');
        abrirModalAbrirCaja();
        return;
    }
    if (!window.PosState.carrito.length) {
        toast('Agrega al menos un servicio o producto al ticket', 'error');
        return;
    }

    const btn = document.getElementById('btn-cobrar-pos');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i> Procesando...';

    try {
        const petId = document.getElementById('pos-pet-select').value || null;
        const pet = petId ? (window.PanelState.pets || []).find(p => p._id === petId) : null;

        const payload = {
            petId,
            clienteNombre: document.getElementById('pos-cliente-nombre').value.trim() || 'Consumidor Final',
            clienteTelefono: document.getElementById('pos-cliente-tel').value.trim(),
            nombreMascota: pet ? pet.nombre : '',
            descuentoPorcentaje: Number(document.getElementById('pos-descuento').value) || 0,
            metodoPago: document.getElementById('pos-metodo-pago').value,
            montoRecibido: Number(document.getElementById('pos-recibido').value) || 0,
            referenciaPago: document.getElementById('pos-referencia').value.trim(),
            items: window.PosState.carrito.map(it => ({
                catalogItemId: it.catalogItemId,
                modoVenta: it.modoVenta,
                cantidad: it.cantidad,
                gramos: it.gramos,
                profesionalId: it.profesionalId || null
            }))
        };

        const res = await fetch(apiUrl('/api/pos/sales'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        const json = await res.json();

        if (res.ok && json.success) {
            const venta = json.data.venta;
            window.PosState.resumenEnVivo = json.data.resumenEnVivo;
            window.PosState.ultimasVentas.unshift(venta);
            vaciarCarritoPos();
            pintarEstadoTurnoPos();
            renderizarVentasRecientesPos();
            if (typeof cargarCatalogo === 'function') await cargarCatalogo();
            renderizarCatalogoPos();
            cargarResumen();
            toast(`✅ Cobro exitoso · Recibo ${venta.numeroRecibo}`);
            imprimirReciboPos(venta._id);
        } else {
            toast(json.message || 'No se pudo procesar el cobro', 'error');
        }
    } catch (_) {
        toast('Error de conexión al cobrar', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-check-circle mr-1.5"></i> Cobrar y Emitir Recibo';
    }
}

// ==========================================================
// 4. VENTAS RECIENTES, RECIBO TÉRMICO, WHATSAPP Y ANULACIÓN
// ==========================================================
function renderizarVentasRecientesPos() {
    const tbody = document.getElementById('tabla-pos-ventas');
    if (!tbody) return;

    const ventas = window.PosState.ultimasVentas || [];
    const esAdmin = ['superadmin', 'admin_tienda'].includes(window.PanelState.currentUser?.rol || '');

    if (!ventas.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-400">Sin ventas registradas todavía.</td></tr>';
        return;
    }

    tbody.innerHTML = ventas.map(v => {
        const fecha = new Date(v.createdAt).toLocaleString('es-EC', {
            timeZone: 'America/Guayaquil', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
        });
        const anulada = v.estado === 'anulada';
        const resumenItems = (v.items || []).map(it =>
            it.modoVenta === 'gramos' ? `${it.nombre} (${it.gramosVendidos}g)` : `${it.cantidad}x ${it.nombre}`
        ).join(', ');
        const tel = String(v.clienteTelefono || '').replace(/\D/g, '');
        const btnWapp = tel
            ? `<button onclick="enviarReciboWhatsApp('${v._id}')" title="Enviar por WhatsApp" class="bg-emerald-100 hover:bg-emerald-200 text-emerald-700 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer"><i class="fa-brands fa-whatsapp"></i></button>`
            : '';
        const btnAnular = (esAdmin && !anulada)
            ? `<button onclick="abrirModalAnularVenta('${v._id}', '${escapeHtml(v.numeroRecibo)}')" title="Anular venta" class="bg-red-50 hover:bg-red-100 text-red-600 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer"><i class="fa-solid fa-ban"></i></button>`
            : '';

        return `
            <tr class="${anulada ? 'bg-red-50/50 opacity-70' : 'hover:bg-slate-50'}">
                <td class="p-3.5 whitespace-nowrap">
                    <p class="font-mono font-extrabold text-slate-900">${escapeHtml(v.numeroRecibo)}</p>
                    <p class="text-[10px] text-slate-400">${escapeHtml(fecha)}</p>
                </td>
                <td class="p-3.5">
                    <p class="font-bold text-slate-800">${escapeHtml(v.clienteNombre)}</p>
                    ${v.nombreMascota ? `<p class="text-[10px] text-slate-500">🐾 ${escapeHtml(v.nombreMascota)}</p>` : ''}
                </td>
                <td class="p-3.5 max-w-xs truncate text-slate-600" title="${escapeHtml(resumenItems)}">${escapeHtml(resumenItems)}</td>
                <td class="p-3.5 whitespace-nowrap">
                    <p class="font-extrabold ${anulada ? 'line-through text-red-600' : 'text-slate-900'}">${formatearMoneda(v.total)}</p>
                    <span class="text-[10px] uppercase font-bold ${anulada ? 'text-red-600' : 'text-slate-500'}">${anulada ? 'ANULADA' : escapeHtml(v.metodoPago)}</span>
                </td>
                <td class="p-3.5 text-right whitespace-nowrap space-x-1">
                    <button onclick="imprimirReciboPos('${v._id}')" title="Imprimir recibo" class="bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1.5 rounded-lg font-bold cursor-pointer"><i class="fa-solid fa-print"></i></button>
                    ${btnWapp}
                    ${btnAnular}
                </td>
            </tr>
        `;
    }).join('');
}

function imprimirReciboPos(saleId) {
    const v = (window.PosState.ultimasVentas || []).find(x => x._id === saleId);
    if (!v) return;
    const t = window.PanelState.currentTenant || {};
    const win = window.open('', '_blank', 'width=360,height=600');
    if (!win) return;

    const filas = (v.items || []).map(it => {
        const desc = it.modoVenta === 'gramos'
            ? `${escapeHtml(it.nombre)} (${it.gramosVendidos}g)`
            : `${it.cantidad}x ${escapeHtml(it.nombre)}`;
        return `<tr><td>${desc}</td><td style="text-align:right;">${formatearMoneda(it.totalLinea)}</td></tr>`;
    }).join('');

    const filaDesc = v.descuentoMonto > 0
        ? `<tr><td>Descuento (${v.descuentoPorcentaje}%)</td><td style="text-align:right;">-${formatearMoneda(v.descuentoMonto)}</td></tr>`
        : '';
    const filaVuelto = (v.metodoPago === 'efectivo' && v.vuelto > 0)
        ? `<tr><td>Vuelto</td><td style="text-align:right;">${formatearMoneda(v.vuelto)}</td></tr>`
        : '';

    win.document.write(`
        <!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Recibo ${escapeHtml(v.numeroRecibo)}</title>
        <style>
            body { font-family: monospace; font-size: 12px; width: 280px; margin: 16px auto; color: #0f172a; }
            .c { text-align: center; }
            hr { border: none; border-top: 1px dashed #64748b; margin: 10px 0; }
            table { width: 100%; border-collapse: collapse; }
            td { padding: 3px 0; vertical-align: top; }
        </style></head><body>
            <div class="c">
                <strong style="font-size:14px;">${escapeHtml(t.nombreNegocio || 'MascotasIADev')}</strong><br>
                ${escapeHtml(t.ciudad || '')}<br>
                ${t.direccion ? escapeHtml(t.direccion) + '<br>' : ''}
                Recibo: <strong>${escapeHtml(v.numeroRecibo)}</strong><br>
                ${new Date(v.createdAt).toLocaleString('es-EC')}
            </div>
            <hr>
            <div>Cliente: ${escapeHtml(v.clienteNombre)}</div>
            ${v.nombreMascota ? `<div>Mascota: ${escapeHtml(v.nombreMascota)}</div>` : ''}
            <div>Pago: ${escapeHtml(v.metodoPago).toUpperCase()}</div>
            <hr>
            <table>${filas}</table>
            <hr>
            <table>
                <tr><td>Subtotal</td><td style="text-align:right;">${formatearMoneda(v.subtotal)}</td></tr>
                ${filaDesc}
                <tr><td>IVA</td><td style="text-align:right;">${formatearMoneda(v.ivaTotal)}</td></tr>
                <tr><td><strong>TOTAL</strong></td><td style="text-align:right;"><strong>${formatearMoneda(v.total)}</strong></td></tr>
                ${filaVuelto}
            </table>
            <hr>
            <div class="c">¡Gracias por confiar en nosotros! 🐾</div>
        </body></html>
    `);
    win.document.close();
    setTimeout(() => win.print(), 250);
}

function enviarReciboWhatsApp(saleId) {
    const v = (window.PosState.ultimasVentas || []).find(x => x._id === saleId);
    if (!v) return;
    const tel = String(v.clienteTelefono || '').replace(/\D/g, '');
    if (!tel) return;
    const negocio = window.PanelState.currentTenant?.nombreNegocio || 'nuestra tienda';
    const detalle = (v.items || []).map(it => {
        const desc = it.modoVenta === 'gramos'
            ? `${it.nombre} (${it.gramosVendidos}g)`
            : `${it.cantidad}x ${it.nombre}`;
        return `• ${desc}: ${formatearMoneda(it.totalLinea)}`;
    }).join('\n');
    const mascotaTxt = v.nombreMascota ? ` (🐾 ${v.nombreMascota})` : '';
    const msg = `🧾 *Comprobante ${v.numeroRecibo}* — *${negocio}*\nCliente: ${v.clienteNombre}${mascotaTxt}\n\n${detalle}\n\n*Total pagado:* ${formatearMoneda(v.total)} (${v.metodoPago})\n¡Gracias por tu visita! 🐾`;
    window.open(`https://wa.me/${tel}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
}

function abrirModalAnularVenta(saleId, numeroRecibo) {
    document.getElementById('void-sale-id').value = saleId;
    document.getElementById('void-sale-label').textContent = `Vas a anular el recibo ${numeroRecibo}. El stock descontado volverá al inventario.`;
    document.getElementById('void-motivo').value = '';
    document.getElementById('modal-anular-venta').classList.remove('hidden');
}

// ==========================================================
// 5. MODALES DE TURNO, HISTORIAL DE CIERRES Y COMISIONES
// ==========================================================
function abrirModalAbrirCaja() {
    document.getElementById('open-shift-monto').value = 0;
    document.getElementById('modal-abrir-caja').classList.remove('hidden');
}

function abrirModalMovimientoCaja() {
    document.getElementById('form-mov-caja').reset();
    document.getElementById('modal-mov-caja').classList.remove('hidden');
}

function abrirModalCerrarCaja() {
    const r = window.PosState.resumenEnVivo;
    const t = window.PosState.turnoAbierto;
    if (!r || !t) return;
    document.getElementById('close-shift-summary').innerHTML = `
        <div class="flex justify-between"><span>Base inicial:</span><strong>${formatearMoneda(t.montoInicial)}</strong></div>
        <div class="flex justify-between"><span>Ventas en efectivo:</span><strong>${formatearMoneda(r.ventasEfectivo)}</strong></div>
        <div class="flex justify-between"><span>Ingresos extra:</span><strong class="text-emerald-700">+${formatearMoneda(r.totalIngresosExtra)}</strong></div>
        <div class="flex justify-between"><span>Egresos caja chica:</span><strong class="text-red-600">-${formatearMoneda(r.totalEgresos)}</strong></div>
        <div class="flex justify-between pt-2 border-t border-slate-200 text-sm"><span>Efectivo esperado:</span><strong class="text-brand">${formatearMoneda(r.efectivoEsperado)}</strong></div>
    `;
    document.getElementById('close-shift-contado').value = r.efectivoEsperado;
    document.getElementById('close-shift-notas').value = '';
    document.getElementById('modal-cerrar-caja').classList.remove('hidden');
}

async function cargarHistorialCierres() {
    const tbody = document.getElementById('tabla-pos-cierres');
    if (!tbody) return;
    try {
        const res = await fetch(apiUrl('/api/pos/shifts/history'), { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-400">Sin cierres de caja registrados todavía.</td></tr>';
            return;
        }
        tbody.innerHTML = json.data.map(s => {
            const c = s.resumenCierre || {};
            const fCierre = s.fechaCierre ? new Date(s.fechaCierre).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
            const diff = Number(c.diferencia || 0);
            const diffCls = diff === 0 ? 'bg-emerald-100 text-emerald-700' : diff > 0 ? 'bg-blue-100 text-blue-700' : 'bg-red-100 text-red-700';
            return `
                <tr class="hover:bg-slate-50">
                    <td class="p-3.5 whitespace-nowrap font-mono text-[11px] text-slate-600">${escapeHtml(fCierre)}</td>
                    <td class="p-3.5"><p class="font-bold text-slate-800">${escapeHtml(s.cerradaPorNombre || s.abiertaPorNombre)}</p><p class="text-[10px] text-slate-400">${c.cantidadVentas || 0} ventas</p></td>
                    <td class="p-3.5 font-extrabold text-slate-900">${formatearMoneda(c.totalVentas)}</td>
                    <td class="p-3.5 text-slate-600">Esp: <strong>${formatearMoneda(c.efectivoEsperado)}</strong> · Cont: <strong>${formatearMoneda(c.efectivoContado)}</strong></td>
                    <td class="p-3.5 text-right"><span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold ${diffCls}">${diff >= 0 ? '+' : ''}${formatearMoneda(diff)}</span></td>
                </tr>
            `;
        }).join('');
    } catch (_) {}
}

async function cargarComisiones() {
    const grid = document.getElementById('grid-comisiones');
    if (!grid) return;

    const desdeEl = document.getElementById('com-desde');
    const hastaEl = document.getElementById('com-hasta');
    if (!desdeEl.value) {
        const hoy = new Date();
        desdeEl.value = new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().slice(0, 10);
        hastaEl.value = hoy.toISOString().slice(0, 10);
    }

    try {
        const url = apiUrl(`/api/pos/commissions?desde=${encodeURIComponent(desdeEl.value)}&hasta=${encodeURIComponent(hastaEl.value)}`);
        const res = await fetch(url, { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data.length) {
            grid.innerHTML = '<div class="col-span-full bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-400">Sin comisiones generadas en este rango de fechas.</div>';
            return;
        }

        grid.innerHTML = json.data.map(p => {
            const filasDetalle = (p.detalle || []).map(d => `
                <div class="flex items-center justify-between text-[11px] bg-slate-50 rounded-lg px-2.5 py-1.5">
                    <span class="truncate mr-2">${escapeHtml(d.servicio)} (${d.porcentaje}%)</span>
                    <strong class="text-emerald-700 shrink-0">${formatearMoneda(d.comision)}</strong>
                </div>
            `).join('');

            return `
                <article class="bg-white border border-slate-200/80 rounded-2xl p-5 space-y-3 shadow-xs">
                    <div class="flex items-center justify-between border-b border-slate-100 pb-3">
                        <div>
                            <h4 class="font-extrabold text-sm text-slate-900">👤 ${escapeHtml(p.profesionalNombre)}</h4>
                            <p class="text-[11px] text-slate-500">${p.serviciosRealizados} servicio(s) · Base: ${formatearMoneda(p.baseGenerada)}</p>
                        </div>
                        <span class="px-3 py-1.5 rounded-xl bg-emerald-100 text-emerald-800 font-extrabold text-sm">${formatearMoneda(p.totalComision)}</span>
                    </div>
                    <div class="space-y-1.5 max-h-44 overflow-y-auto pr-1">${filasDetalle}</div>
                </article>
            `;
        }).join('');
    } catch (_) {
        toast('Error calculando comisiones', 'error');
    }
}

// ==========================================================
// 6. LISTENERS DE FORMULARIOS POS
// ==========================================================
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('form-abrir-caja')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const montoInicial = Number(document.getElementById('open-shift-monto').value) || 0;
        const res = await fetch(apiUrl('/api/pos/shifts/open'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ montoInicial })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            window.PosState.turnoAbierto = json.data.turno;
            window.PosState.resumenEnVivo = json.data.resumenEnVivo;
            pintarEstadoTurnoPos();
            cerrarModalPos('modal-abrir-caja');
            toast('🔓 Caja abierta con éxito');
        } else {
            toast(json.message || 'No se pudo abrir caja', 'error');
        }
    });

    document.getElementById('form-mov-caja')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const res = await fetch(apiUrl('/api/pos/shifts/movement'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
                tipo: document.getElementById('mov-tipo').value,
                monto: Number(document.getElementById('mov-monto').value),
                motivo: document.getElementById('mov-motivo').value.trim()
            })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            window.PosState.turnoAbierto = json.data.turno;
            window.PosState.resumenEnVivo = json.data.resumenEnVivo;
            pintarEstadoTurnoPos();
            cerrarModalPos('modal-mov-caja');
            toast('Movimiento registrado en caja');
        } else {
            toast(json.message || 'Error registrando movimiento', 'error');
        }
    });

    document.getElementById('form-cerrar-caja')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const res = await fetch(apiUrl('/api/pos/shifts/close'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
                efectivoContado: Number(document.getElementById('close-shift-contado').value) || 0,
                notasCierre: document.getElementById('close-shift-notas').value.trim()
            })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            window.PosState.turnoAbierto = null;
            window.PosState.resumenEnVivo = null;
            pintarEstadoTurnoPos();
            cerrarModalPos('modal-cerrar-caja');
            toast('🔒 Cierre de caja registrado');
            cargarHistorialCierres();
        } else {
            toast(json.message || 'Error cerrando caja', 'error');
        }
    });

    document.getElementById('form-anular-venta')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saleId = document.getElementById('void-sale-id').value;
        const motivo = document.getElementById('void-motivo').value.trim();
        const res = await fetch(apiUrl(`/api/pos/sales/${saleId}/void`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ motivo })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            cerrarModalPos('modal-anular-venta');
            toast(json.message);
            await cargarPos();
            if (typeof cargarCatalogo === 'function') await cargarCatalogo();
            renderizarCatalogoPos();
        } else {
            toast(json.message || 'No se pudo anular la venta', 'error');
        }
    });
});
