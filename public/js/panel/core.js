/**
 * Núcleo del Panel de Tienda: Sesión, Navegación, Toast, Resumen y CRM
 */
window.PanelState = {
    currentUser: null,
    currentTenant: null,
    currentTenantId: new URLSearchParams(window.location.search).get('tenantId') || '',
    catalogItems: [],
    pets: [],
    spaTickets: [],
    logoBase64Temporal: '',
    pendingConfigPayload: null
};

function apiUrl(ruta) {
    const tid = window.PanelState.currentTenantId;
    if (!tid) return ruta;
    const sep = ruta.includes('?') ? '&' : '?';
    return `${ruta}${sep}tenantId=${encodeURIComponent(tid)}`;
}

function escapeHtml(str = '') {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function toast(msg, tipo = 'ok') {
    const cont = document.getElementById('toast-container');
    if (!cont) return;
    const el = document.createElement('div');
    const cls = tipo === 'error' ? 'bg-red-600 text-white' : 'bg-slate-900 text-white';
    el.className = `${cls} px-4 py-3 rounded-2xl shadow-xl text-xs font-semibold flex items-center gap-2.5`;
    el.innerHTML = `<i class="fa-solid ${tipo === 'error' ? 'fa-circle-xmark' : 'fa-circle-check text-emerald-400'}"></i><span>${escapeHtml(msg)}</span>`;
    cont.appendChild(el);
    setTimeout(() => el.remove(), 3800);
}

function formatearMoneda(valor) {
    const esCO = window.PanelState.currentTenant?.pais === 'CO';
    return esCO
        ? '$ ' + Math.round(Number(valor || 0)).toLocaleString('es-CO') + ' COP'
        : '$' + Number(valor || 0).toFixed(2) + ' USD';
}

function toggleSidebar() {
    document.getElementById('sidebar')?.classList.toggle('-translate-x-full');
    document.getElementById('sidebar-overlay')?.classList.toggle('hidden');
}

function mostrarVista(idVista, btn) {
    document.querySelectorAll('main > section').forEach(s => s.classList.add('hidden'));
    document.getElementById(idVista)?.classList.remove('hidden');

    document.querySelectorAll('.nav-btn').forEach(b => {
        b.classList.remove('nav-active');
        b.classList.add('text-slate-600');
    });
    if (btn) {
        btn.classList.add('nav-active');
        btn.classList.remove('text-slate-600');
    }

    if (idVista === 'vista-seguridad' && typeof cargarAuditoria === 'function') cargarAuditoria();
    if (idVista === 'vista-mascotas' && typeof cargarMascotas === 'function') cargarMascotas();
    if (idVista === 'vista-spa' && typeof cargarSpa === 'function') cargarSpa();
    if (idVista === 'vista-pos' && typeof cargarPos === 'function') cargarPos();

    if (window.innerWidth < 1024) {
        document.getElementById('sidebar')?.classList.add('-translate-x-full');
        document.getElementById('sidebar-overlay')?.classList.add('hidden');
    }
}

function irAVista(idVista) {
    const btn = document.querySelector(`.nav-btn[data-vista="${idVista}"]`);
    mostrarVista(idVista, btn);
}

async function cerrarSesion() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    window.location.href = '/login';
}

function copiarEnlacePortal() {
    const slug = window.PanelState.currentTenant?.slug;
    if (!slug) return;
    const url = `${window.location.origin}/c/${slug}`;
    navigator.clipboard.writeText(url)
        .then(() => toast('Enlace público copiado al portapapeles'))
        .catch(() => toast(url));
}

function pintarDatosTenant() {
    const t = window.PanelState.currentTenant;
    if (!t) return;
    const b = t.branding || {};
    const esCO = t.pais === 'CO';
    const cobraIva = t.fiscal?.responsableIva !== false;

    document.documentElement.style.setProperty('--brand-primary', b.colorPrimario || '#2563eb');
    document.documentElement.style.setProperty('--brand-secondary', b.colorSecundario || '#0f172a');

    document.getElementById('ui-nombre-negocio').textContent = t.nombreNegocio;
    document.getElementById('mobile-brand-name').textContent = t.nombreNegocio;

    const sidebarLogo = document.getElementById('sidebar-logo-box');
    sidebarLogo.innerHTML = b.logoUrl
        ? `<img src="${escapeHtml(b.logoUrl)}" class="w-full h-full object-cover bg-white" alt="Logo">`
        : '<i class="fa-solid fa-paw"></i>';

    const portalPath = `/c/${t.slug}`;
    document.getElementById('btn-abrir-portal').href = portalPath;
    document.getElementById('mobile-portal-link').href = portalPath;
    document.getElementById('card-url-portal').textContent = `${window.location.origin}${portalPath}`;
    document.getElementById('lbl-slug-actual').textContent = portalPath;

    if (t.activo === false) {
        document.getElementById('banner-suspendido').classList.remove('hidden');
        document.getElementById('ui-estado-ia').innerHTML = '<span class="w-2 h-2 bg-red-500 rounded-full mr-1.5"></span> <span class="text-red-600">IA Pausada</span>';
    }

    const ivaLabel = cobraIva ? (esCO ? 'IVA 19%' : 'IVA 15%') : 'Exento 0%';
    document.getElementById('badge-fiscal').innerHTML = esCO
        ? `<span>🇨🇴 DIAN Colombia</span><span class="text-brand font-extrabold">COP · ${ivaLabel}</span>`
        : `<span>🇪🇨 SRI Ecuador</span><span class="text-brand font-extrabold">USD · ${ivaLabel}</span>`;

    const usadas = t.iaControl?.conversacionesUsadas || 0;
    const limite = (t.iaControl?.limiteMensual || 400) + (t.iaControl?.recargasExtra || 0);
    const pct = Math.min(100, Math.round((usadas / Math.max(1, limite)) * 100));
    const bar = document.getElementById('ia-meter-bar');
    document.getElementById('ia-meter-text').textContent = `${usadas} / ${limite}`;
    bar.style.width = `${pct}%`;

    if (pct >= 100) {
        bar.className = 'h-full bg-red-500 rounded-full transition-all';
        document.getElementById('ia-meter-hint').textContent = 'Cupo alcanzado · Recarga +500 chats ($2,99 USD).';
    } else if (pct >= 80) {
        bar.className = 'h-full bg-amber-500 rounded-full transition-all';
        document.getElementById('ia-meter-hint').textContent = `Vas al ${pct}% de tu cupo mensual. Puedes ampliar +500 chats.`;
    } else {
        bar.className = 'h-full bg-emerald-500 rounded-full transition-all';
        document.getElementById('ia-meter-hint').textContent = `${Math.max(0, limite - usadas)} clientes IA disponibles este mes.`;
    }

    const mod = t.modulos || {};
    const chips = [];
    if (mod.vet) chips.push('<span class="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[10px] font-bold">🏥 Vet</span>');
    if (mod.spa) chips.push('<span class="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 text-[10px] font-bold">✂️ Spa</span>');
    if (mod.shop) chips.push('<span class="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 text-[10px] font-bold">🛍️ Shop</span>');
    if (mod.guarderia) chips.push('<span class="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 text-[10px] font-bold">🏡 Hotel</span>');
    if (mod.domicilios) chips.push('<span class="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 text-[10px] font-bold">🚐 Ruta</span>');
    document.getElementById('chips-modulos-activos').innerHTML = chips.join('') || '<span class="text-[10px] text-slate-400">Sin módulos</span>';

    if (typeof cargarFormularioBrandingYConfig === 'function') {
        cargarFormularioBrandingYConfig(t);
    }
}

async function cargarResumen() {
    try {
        const res = await fetch(apiUrl('/api/dashboard/summary'), { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success) return;

        const d = json.data;
        document.getElementById('kpi-citas-hoy').textContent = d.citasHoy.length;
        document.getElementById('kpi-total-leads').textContent = d.totalLeads;
        document.getElementById('kpi-total-catalogo').textContent = d.totalCatalogo;
        document.getElementById('kpi-stock-critico').textContent = d.stockCritico;
        document.getElementById('badge-leads-count').textContent = d.totalLeads;

        const cont = document.getElementById('lista-citas-hoy');
        if (d.citasHoy.length === 0) {
            cont.innerHTML = `
                <div class="text-center py-8 text-slate-400">
                    <i class="fa-regular fa-calendar text-2xl mb-2 opacity-60"></i>
                    <p class="text-xs font-semibold">No tienes citas programadas para hoy (${escapeHtml(d.fechaLocal)}).</p>
                    <p class="text-[11px] mt-1">Comparte tu enlace público o prueba agendar desde el Simulador IA.</p>
                </div>
            `;
            return;
        }

        cont.innerHTML = d.citasHoy.map(c => {
            const hora = new Intl.DateTimeFormat('es-EC', {
                timeZone: 'America/Guayaquil', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
            }).format(new Date(c.fechaInicio));
            return `
                <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                        <span class="px-2.5 py-1 rounded-lg btn-brand font-mono text-xs font-bold shrink-0">${hora}</span>
                        <div class="min-w-0">
                            <p class="font-bold text-slate-800 text-xs truncate">🐾 ${escapeHtml(c.nombreMascota || 'Mascota')} · ${escapeHtml(c.servicio)}</p>
                            <p class="text-[11px] text-slate-500 truncate">Dueño: ${escapeHtml(c.nombreCliente || c.clienteTelefono)}</p>
                        </div>
                    </div>
                    <span class="text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 shrink-0">${escapeHtml(c.estado)}</span>
                </div>
            `;
        }).join('');
    } catch (_) {}
}

async function cargarLeads() {
    const tbody = document.getElementById('tabla-crm-body');
    const tid = window.PanelState.currentTenantId;
    try {
        const res = await fetch(`/api/dashboard/leads/${encodeURIComponent(tid)}`, { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-400 text-xs">Aún no hay prospectos registrados por tu IA.</td></tr>';
            return;
        }

        tbody.innerHTML = json.data.map(l => {
            const fecha = new Date(l.createdAt).toLocaleDateString('es-EC', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
            const esUrg = String(l.status || '').includes('URGENCIA');
            const telLimpio = String(l.phoneNumber || '').replace(/\D/g, '');
            const btnWapp = telLimpio.length >= 9 && !String(l.phoneNumber).startsWith('web_') && !String(l.phoneNumber).startsWith('qr_')
                ? `<a href="https://wa.me/${telLimpio}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 rounded-lg"><i class="fa-brands fa-whatsapp"></i> Escribir</a>`
                : `<span class="text-[11px] text-slate-400">Alerta web / QR</span>`;

            return `
                <tr class="hover:bg-slate-50">
                    <td class="p-4 text-xs text-slate-500 whitespace-nowrap">${escapeHtml(fecha)}</td>
                    <td class="p-4">
                        <p class="font-bold text-slate-800 text-xs">${escapeHtml(l.name)}</p>
                        <p class="text-[11px] text-slate-400 font-mono">${escapeHtml(l.phoneNumber)}</p>
                    </td>
                    <td class="p-4">
                        <span class="px-2.5 py-1 rounded-full text-[10px] font-bold ${esUrg ? 'bg-red-100 text-red-700' : 'bg-blue-50 text-blue-700'}">
                            ${escapeHtml(l.status || l.businessType || 'Lead')}
                        </span>
                    </td>
                    <td class="p-4 text-xs text-slate-600 max-w-md">${escapeHtml(l.summary)}</td>
                    <td class="p-4 text-right">${btnWapp}</td>
                </tr>
            `;
        }).join('');
    } catch (_) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-red-500 text-xs">Error cargando leads.</td></tr>';
    }
}

async function inicializarApp() {
    try {
        const resMe = await fetch('/api/auth/me', { credentials: 'include' });
        if (!resMe.ok) {
            window.location.href = '/login';
            return;
        }
        const dataMe = await resMe.json();
        if (!dataMe.success || !dataMe.user) {
            window.location.href = '/login';
            return;
        }

        const user = dataMe.user;
        if (user.mustChangePassword) {
            window.location.href = '/login';
            return;
        }

        window.PanelState.currentUser = user;
        document.getElementById('ui-user-name').textContent = user.nombre;
        document.getElementById('ui-user-rol').textContent = user.rol.replace('_', ' ');
        document.getElementById('saludo-buenos-dias').textContent = `¡Hola, ${user.nombre.split(' ')[0]}! ☀️`;

        if (user.rol === 'superadmin') {
            document.getElementById('btn-volver-hq').classList.remove('hidden');
            if (!window.PanelState.currentTenantId) {
                window.location.href = '/superadmin';
                return;
            }
        } else {
            window.PanelState.currentTenantId = user.tenantId;
        }

        window.CURRENT_TENANT_ID = window.PanelState.currentTenantId;

        const esAdmin = ['superadmin', 'admin_tienda'].includes(user.rol);
        if (!esAdmin) {
            document.getElementById('nav-branding')?.classList.add('hidden');
            document.getElementById('nav-equipo')?.classList.add('hidden');
            document.getElementById('nav-whatsapp')?.classList.add('hidden');
            document.getElementById('bloque-bitacora-auditoria')?.classList.add('hidden');
        }

        const resCfg = await fetch(apiUrl('/api/tenants/me/config'), { credentials: 'include' });
        const dataCfg = await resCfg.json();
        if (!resCfg.ok || !dataCfg.success) {
            toast(dataCfg.message || 'No se pudo cargar la tienda', 'error');
            return;
        }

        window.PanelState.currentTenant = dataCfg.data;
        pintarDatosTenant();

        await Promise.all([
            cargarResumen(),
            typeof cargarMascotas === 'function' ? cargarMascotas() : Promise.resolve(),
            typeof cargarSpa === 'function' ? cargarSpa() : Promise.resolve(),
            typeof cargarCatalogo === 'function' ? cargarCatalogo() : Promise.resolve(),
            cargarLeads(),
            esAdmin && typeof cargarEquipo === 'function' ? cargarEquipo() : Promise.resolve(),
            esAdmin && typeof cargarAuditoria === 'function' ? cargarAuditoria() : Promise.resolve()
        ]);

        if (typeof cargarPos === 'function') await cargarPos();
    } catch (err) {
        console.error(err);
        toast('Error conectando con el servidor', 'error');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    inicializarApp();
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
});
