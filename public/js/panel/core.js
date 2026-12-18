/**
 * Núcleo del Panel de Tienda: Sesión, Camaleón por Módulos, Configuración con Pestañas, Resumen y CRM
 */
window.PanelState = {
    currentUser: null,
    currentTenant: null,
    currentTenantId: new URLSearchParams(window.location.search).get('tenantId') || '',
    vistaActual: 'vista-resumen',
    catalogItems: [],
    pets: [],
    spaTickets: [],
    logoBase64Temporal: '',
    pendingConfigPayload: null
};

const VISTAS_CONFIG = ['vista-config', 'vista-branding', 'vista-equipo', 'vista-seguridad'];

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

function esUsuarioAdmin() {
    return ['superadmin', 'admin_tienda'].includes(window.PanelState.currentUser?.rol || '');
}

function toggleSidebar() {
    document.getElementById('sidebar')?.classList.toggle('-translate-x-full');
    document.getElementById('sidebar-overlay')?.classList.toggle('hidden');
}

// ==========================================================
// BARRA UNIFICADA DE PESTAÑAS PARA CONFIGURACIÓN
// ==========================================================
function asegurarBarraConfig() {
    let barra = document.getElementById('panel-config-tabs');
    if (barra) return barra;

    const main = document.querySelector('main');
    if (!main) return null;

    barra = document.createElement('div');
    barra.id = 'panel-config-tabs';
    barra.className = 'hidden max-w-6xl mx-auto mb-5 bg-white border border-slate-200/80 rounded-2xl p-1.5 flex flex-wrap gap-1.5 text-xs font-bold shadow-xs';
    barra.innerHTML = `
        <button type="button" data-cfg-tab="vista-config" onclick="mostrarVista('vista-config')" class="cfg-subtab px-3.5 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5">
            <i class="fa-solid fa-sliders"></i><span>Negocio, Módulos & WhatsApp</span>
        </button>
        <button type="button" data-cfg-tab="vista-branding" onclick="mostrarVista('vista-branding')" class="cfg-subtab px-3.5 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5">
            <i class="fa-solid fa-palette"></i><span>Mi Marca y Portal</span>
        </button>
        <button type="button" data-cfg-tab="vista-equipo" onclick="mostrarVista('vista-equipo')" class="cfg-subtab px-3.5 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5">
            <i class="fa-solid fa-users-gear"></i><span>Equipo y Roles</span>
        </button>
        <button type="button" data-cfg-tab="vista-seguridad" onclick="mostrarVista('vista-seguridad')" class="cfg-subtab px-3.5 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5">
            <i class="fa-solid fa-shield-halved"></i><span>Seguridad</span>
        </button>
    `;
    main.prepend(barra);
    return barra;
}

function actualizarBarraConfig(idVista) {
    const barra = asegurarBarraConfig();
    if (!barra) return;

    const esConfig = VISTAS_CONFIG.includes(idVista);
    barra.classList.toggle('hidden', !esConfig);
    if (!esConfig) return;

    const admin = esUsuarioAdmin();
    barra.querySelectorAll('.cfg-subtab').forEach(btn => {
        const tabVista = btn.dataset.cfgTab;
        const soloAdmin = tabVista !== 'vista-seguridad';
        btn.classList.toggle('hidden', soloAdmin && !admin);

        if (tabVista === idVista) {
            btn.className = 'cfg-subtab btn-brand px-3.5 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5' + (soloAdmin && !admin ? ' hidden' : '');
        } else {
            btn.className = 'cfg-subtab text-slate-600 hover:bg-slate-100 px-3.5 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5' + (soloAdmin && !admin ? ' hidden' : '');
        }
    });
}

function abrirConfiguracion() {
    const destino = esUsuarioAdmin() ? 'vista-config' : 'vista-seguridad';
    mostrarVista(destino);
}

function mostrarVista(idVista, btn) {
    if (VISTAS_CONFIG.includes(idVista) && idVista !== 'vista-seguridad' && !esUsuarioAdmin()) {
        idVista = 'vista-seguridad';
    }

    window.PanelState.vistaActual = idVista;
    document.querySelectorAll('main > section').forEach(s => s.classList.add('hidden'));
    document.getElementById(idVista)?.classList.remove('hidden');

    document.querySelectorAll('.nav-btn').forEach(b => {
        b.classList.remove('nav-active');
        b.classList.add('text-slate-600');
    });

    const botonObjetivo = VISTAS_CONFIG.includes(idVista)
        ? document.getElementById('nav-configuracion')
        : (btn || document.querySelector(`.nav-btn[data-vista="${idVista}"]`));

    if (botonObjetivo) {
        botonObjetivo.classList.add('nav-active');
        botonObjetivo.classList.remove('text-slate-600');
    }

    actualizarBarraConfig(idVista);

    if (idVista === 'vista-agenda' && typeof cargarAgenda === 'function') cargarAgenda();
    if (idVista === 'vista-hospital' && typeof cargarHospital === 'function') cargarHospital();
    if (idVista === 'vista-seguridad' && typeof cargarAuditoria === 'function') cargarAuditoria();
    if (idVista === 'vista-mascotas' && typeof cargarMascotas === 'function') cargarMascotas();
    if (idVista === 'vista-spa' && typeof cargarSpa === 'function') cargarSpa();
    if (idVista === 'vista-pos' && typeof cargarPos === 'function') cargarPos();
    if (idVista === 'vista-catalogo' && typeof sincronizarCatalogoPorModulos === 'function') sincronizarCatalogoPorModulos();

    if (window.innerWidth < 1024) {
        document.getElementById('sidebar')?.classList.add('-translate-x-full');
        document.getElementById('sidebar-overlay')?.classList.add('hidden');
    }
}

function irAVista(idVista) {
    mostrarVista(idVista);
}

async function cerrarSesion() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    window.location.href = '/login';
}

function marcarPortalCompartido() {
    const tid = window.PanelState.currentTenantId;
    if (tid) localStorage.setItem(`mascotia_portal_shared_${tid}`, '1');
    actualizarOnboardingPasos();
}

function copiarEnlacePortal() {
    const slug = window.PanelState.currentTenant?.slug;
    if (!slug) return;
    const url = `${window.location.origin}/c/${slug}`;
    navigator.clipboard.writeText(url)
        .then(() => {
            marcarPortalCompartido();
            toast('Enlace público copiado al portapapeles');
        })
        .catch(() => toast(url));
}

function compartirPortalOnboarding() {
    copiarEnlacePortal();
}

// ==========================================================
// MOTOR PANEL CAMALEÓN (ADAPTA TODO A LOS MÓDULOS ACTIVOS)
// ==========================================================
function aplicarPanelCamaleon() {
    const mod = window.PanelState.currentTenant?.modulos || {};

    document.querySelectorAll('[data-require-mod]').forEach(el => {
        const req = el.dataset.requireMod;
        el.classList.toggle('hidden', !mod[req]);
    });

    document.querySelectorAll('[data-require-any-mod]').forEach(el => {
        const lista = String(el.dataset.requireAnyMod || '').split(',').map(s => s.trim()).filter(Boolean);
        const tieneAlguno = lista.some(k => Boolean(mod[k]));
        el.classList.toggle('hidden', !tieneAlguno);
    });

    const setText = (id, txt) => {
        const el = document.getElementById(id);
        if (el) el.textContent = txt;
    };

    setText('nav-mascotas-lbl', mod.vet ? 'Pacientes & QR' : 'Mascotas & QR');
    setText('btn-rapido-mascota-lbl', mod.vet ? 'Nuevo Paciente' : 'Nueva Mascota');
    setText('nav-catalogo-lbl', mod.shop ? 'Precios y Stock' : 'Mis Servicios');
    setText('btn-rapido-cat-lbl', mod.shop ? 'Precios y Stock' : 'Mis Servicios');
    setText('kpi-cat-titulo', mod.shop ? 'Productos y Servicios' : 'Servicios Activos');

    const lineasNombres = [];
    if (mod.vet) lineasNombres.push('Veterinaria');
    if (mod.spa) lineasNombres.push('Pet Spa');
    if (mod.shop) lineasNombres.push('Pet Shop');
    if (mod.guarderia) lineasNombres.push('Guardería');
    if (mod.domicilios) lineasNombres.push('Domicilios');
    if (lineasNombres.length) {
        setText('subtitulo-resumen', `Operando con: ${lineasNombres.join(' · ')}.`);
    }

    if (window.PanelState.vistaActual === 'vista-spa' && !mod.spa) {
        mostrarVista('vista-resumen');
    }
    if (window.PanelState.vistaActual === 'vista-hospital' && !mod.vet) {
        mostrarVista('vista-resumen');
    }
    if (window.PanelState.vistaActual === 'vista-agenda' && !(mod.vet || mod.spa || mod.guarderia)) {
        mostrarVista('vista-resumen');
    }

    if (typeof sincronizarCatalogoPorModulos === 'function') sincronizarCatalogoPorModulos();
    if (typeof renderizarMascotas === 'function') renderizarMascotas();
    if (typeof sincronizarPosPorModulos === 'function') sincronizarPosPorModulos();
}

function actualizarOnboardingPasos() {
    const card = document.getElementById('card-onboarding-pasos');
    if (!card) return;
    if (!esUsuarioAdmin() || !window.PanelState.currentTenant) {
        card.classList.add('hidden');
        return;
    }

    const t = window.PanelState.currentTenant;
    const tid = window.PanelState.currentTenantId;

    const paso1 = String(t.telefonoWhatsAppPublico || '').replace(/\D/g, '').length >= 8;
    const paso2 = (window.PanelState.catalogItems || []).length > 0;
    const paso3 = localStorage.getItem(`mascotia_portal_shared_${tid}`) === '1';

    const completados = [paso1, paso2, paso3].filter(Boolean).length;
    if (completados === 3) {
        card.classList.add('hidden');
        return;
    }

    card.classList.remove('hidden');
    const prog = document.getElementById('onboarding-progreso');
    if (prog) prog.textContent = `${completados} / 3`;

    const pintarPaso = (icoId, btnId, numero, hecho) => {
        const ico = document.getElementById(icoId);
        const btn = document.getElementById(btnId);
        if (!ico || !btn) return;
        if (hecho) {
            ico.className = 'w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-extrabold shrink-0';
            ico.innerHTML = '<i class="fa-solid fa-check"></i>';
            btn.classList.add('opacity-70');
        } else {
            ico.className = 'w-7 h-7 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-extrabold shrink-0';
            ico.textContent = String(numero);
            btn.classList.remove('opacity-70');
        }
    };

    pintarPaso('step-ico-wapp', 'step-btn-wapp', 1, paso1);
    pintarPaso('step-ico-cat', 'step-btn-cat', 2, paso2);
    pintarPaso('step-ico-share', 'step-btn-share', 3, paso3);
}

function pintarDatosTenant() {
    const t = window.PanelState.currentTenant;
    if (!t) return;
    const b = t.branding || {};
    const esCO = t.pais === 'CO';
    const cobraIva = t.fiscal?.responsableIva !== false;

    document.documentElement.style.setProperty('--brand-primary', b.colorPrimario || '#2563eb');
    document.documentElement.style.setProperty('--brand-secondary', b.colorSecundario || '#0f172a');

    const nomEl = document.getElementById('ui-nombre-negocio');
    if (nomEl) nomEl.textContent = t.nombreNegocio;
    const mobEl = document.getElementById('mobile-brand-name');
    if (mobEl) mobEl.textContent = t.nombreNegocio;

    const sidebarLogo = document.getElementById('sidebar-logo-box');
    if (sidebarLogo) {
        sidebarLogo.innerHTML = b.logoUrl
            ? `<img src="${escapeHtml(b.logoUrl)}" class="w-full h-full object-cover bg-white" alt="Logo">`
            : '<i class="fa-solid fa-paw"></i>';
    }

    const portalPath = `/c/${t.slug}`;
    const btnPortal = document.getElementById('btn-abrir-portal');
    if (btnPortal) btnPortal.href = portalPath;
    const mobPortal = document.getElementById('mobile-portal-link');
    if (mobPortal) mobPortal.href = portalPath;
    const cardUrl = document.getElementById('card-url-portal');
    if (cardUrl) cardUrl.textContent = `${window.location.origin}${portalPath}`;
    const lblSlug = document.getElementById('lbl-slug-actual');
    if (lblSlug) lblSlug.textContent = portalPath;

    if (t.activo === false) {
        document.getElementById('banner-suspendido')?.classList.remove('hidden');
        const estIa = document.getElementById('ui-estado-ia');
        if (estIa) estIa.innerHTML = '<span class="w-2 h-2 bg-red-500 rounded-full mr-1.5"></span> <span class="text-red-600">IA Pausada</span>';
    }

    const ivaLabel = cobraIva ? (esCO ? 'IVA 19%' : 'IVA 15%') : 'Exento 0%';
    const badgeFiscal = document.getElementById('badge-fiscal');
    if (badgeFiscal) {
        badgeFiscal.innerHTML = esCO
            ? `<span>🇨🇴 DIAN Colombia</span><span class="text-brand font-extrabold">COP · ${ivaLabel}</span>`
            : `<span>🇪🇨 SRI Ecuador</span><span class="text-brand font-extrabold">USD · ${ivaLabel}</span>`;
    }

    const usadas = t.iaControl?.conversacionesUsadas || 0;
    const limite = (t.iaControl?.limiteMensual || 400) + (t.iaControl?.recargasExtra || 0);
    const pct = Math.min(100, Math.round((usadas / Math.max(1, limite)) * 100));
    const bar = document.getElementById('ia-meter-bar');
    const meterTxt = document.getElementById('ia-meter-text');
    const meterHint = document.getElementById('ia-meter-hint');
    if (meterTxt) meterTxt.textContent = `${usadas} / ${limite}`;
    if (bar) {
        bar.style.width = `${pct}%`;
        if (pct >= 100) {
            bar.className = 'h-full bg-red-500 rounded-full transition-all';
            if (meterHint) meterHint.textContent = 'Cupo alcanzado · Recarga +500 chats ($2,99 USD).';
        } else if (pct >= 80) {
            bar.className = 'h-full bg-amber-500 rounded-full transition-all';
            if (meterHint) meterHint.textContent = `Vas al ${pct}% de tu cupo mensual. Puedes ampliar +500 chats.`;
        } else {
            bar.className = 'h-full bg-emerald-500 rounded-full transition-all';
            if (meterHint) meterHint.textContent = `${Math.max(0, limite - usadas)} clientes IA disponibles este mes.`;
        }
    }

    const mod = t.modulos || {};
    const chips = [];
    if (mod.vet) chips.push('<span class="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[10px] font-bold">🏥 Vet</span>');
    if (mod.spa) chips.push('<span class="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 text-[10px] font-bold">✂️ Spa</span>');
    if (mod.shop) chips.push('<span class="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 text-[10px] font-bold">🛍️ Shop</span>');
    if (mod.guarderia) chips.push('<span class="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 text-[10px] font-bold">🏡 Hotel</span>');
    if (mod.domicilios) chips.push('<span class="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 text-[10px] font-bold">🚐 Ruta</span>');
    const chipsEl = document.getElementById('chips-modulos-activos');
    if (chipsEl) chipsEl.innerHTML = chips.join('') || '<span class="text-[10px] text-slate-400">Sin módulos</span>';

    if (typeof cargarFormularioBrandingYConfig === 'function') {
        cargarFormularioBrandingYConfig(t);
    }
    aplicarPanelCamaleon();
    actualizarOnboardingPasos();
}

async function cargarResumen() {
    try {
        const res = await fetch(apiUrl('/api/dashboard/summary'), { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success) return;

        const d = json.data;
        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        setTxt('kpi-citas-hoy', d.citasHoy.length);
        setTxt('badge-agenda-count', d.citasHoy.length);
        setTxt('kpi-total-leads', d.totalLeads);
        setTxt('kpi-total-catalogo', d.totalCatalogo);
        setTxt('kpi-stock-critico', d.stockCritico);
        setTxt('badge-leads-count', d.totalLeads);

        const cont = document.getElementById('lista-citas-hoy');
        if (!cont) return;
        if (d.citasHoy.length === 0) {
            cont.innerHTML = `
                <div class="text-center py-8 text-slate-400 space-y-2.5">
                    <i class="fa-regular fa-calendar text-2xl opacity-60"></i>
                    <p class="text-xs font-semibold">No tienes citas programadas para hoy (${escapeHtml(d.fechaLocal)}).</p>
                    <button type="button" onclick="irAVista('vista-agenda')" class="btn-brand px-3.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer">
                        Abrir Agenda Visual →
                    </button>
                </div>
            `;
            return;
        }

        cont.innerHTML = d.citasHoy.map(c => {
            const hora = new Intl.DateTimeFormat('es-EC', {
                timeZone: 'America/Guayaquil', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
            }).format(new Date(c.fechaInicio));
            return `
                <div onclick="irAVista('vista-agenda')" class="p-3.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 flex items-center justify-between gap-3 cursor-pointer transition">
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
    if (!tbody) return;
    const tid = window.PanelState.currentTenantId;
    try {
        const res = await fetch(`/api/dashboard/leads/${encodeURIComponent(tid)}`, { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-400 text-xs">Aún no hay mensajes ni interesados registrados por tu IA.</td></tr>';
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
            document.getElementById('btn-volver-hq')?.classList.remove('hidden');
            if (!window.PanelState.currentTenantId) {
                window.location.href = '/superadmin';
                return;
            }
        } else {
            window.PanelState.currentTenantId = user.tenantId;
        }

        window.CURRENT_TENANT_ID = window.PanelState.currentTenantId;

        const admin = esUsuarioAdmin();
        if (!admin) {
            document.getElementById('btn-editar-lineas-sidebar')?.classList.add('hidden');
            document.getElementById('bloque-bitacora-auditoria')?.classList.add('hidden');
        }

        asegurarBarraConfig();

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
            typeof cargarHospital === 'function' && dataCfg.data.modulos?.vet ? cargarHospital() : Promise.resolve(),
            typeof cargarSpa === 'function' && dataCfg.data.modulos?.spa ? cargarSpa() : Promise.resolve(),
            typeof cargarCatalogo === 'function' ? cargarCatalogo() : Promise.resolve(),
            cargarLeads(),
            admin && typeof cargarEquipo === 'function' ? cargarEquipo() : Promise.resolve(),
            admin && typeof cargarAuditoria === 'function' ? cargarAuditoria() : Promise.resolve()
        ]);

        if (typeof cargarPos === 'function') await cargarPos();
        actualizarOnboardingPasos();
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
