/**
 * Estudio de Marca Blanca + Autogestión de Módulos + Configuración Híbrida de WhatsApp
 */
const CATALOGO_MODULOS_UI = [
    {
        key: 'vet',
        icono: '🏥',
        nombre: 'Veterinaria / Clínica',
        resumen: 'Consultas, vacunas, recetas con IA y firma táctil.',
        alActivar: 'Se habilitarán las pestañas de Vacunas, Consultas, Recetas IA y Consentimientos en cada mascota, además de servicios médicos en tu portal y asistente IA.',
        alDesactivar: 'Ocultaremos las herramientas clínicas del menú y de tu portal público. Ninguna historia clínica, vacuna ni receta se borrará: volverán si lo reactivas.'
    },
    {
        key: 'spa',
        icono: '✂️',
        nombre: 'Pet Spa / Peluquería',
        resumen: 'Monitor de turnos en vivo y avisos de mascota lista.',
        alActivar: 'Aparecerá el Monitor Pet Spa en tu menú, avisos en vivo en el Carnet del dueño y servicios de baño/corte en tu portal y asistente IA.',
        alDesactivar: 'Ocultaremos Peluquería del menú, portal e IA. Tus tickets anteriores y precios de Spa se conservarán intactos por si lo vuelves a activar.'
    },
    {
        key: 'shop',
        icono: '🛍️',
        nombre: 'Pet Shop / Tienda',
        resumen: 'Productos, control de stock y venta a granel por gramos.',
        alActivar: 'Se habilitarán productos físicos, alertas de stock bajo, apertura de bultos y venta por gramos en Caja POS, además de la pestaña Tienda en tu portal.',
        alDesactivar: 'Ocultaremos alertas de stock y opciones de productos físicos en tu menú y portal. Tu inventario y precios quedan guardados de forma segura.'
    },
    {
        key: 'guarderia',
        icono: '🏡',
        nombre: 'Guardería / Hotel',
        resumen: 'Servicios de hospedaje y estadía en catálogo y agenda.',
        alActivar: 'Podrás ofrecer y cotizar servicios de guardería u hotel desde tu catálogo, portal público y Recepcionista IA.',
        alDesactivar: 'Ocultaremos Guardería de tu menú y portal público sin borrar tus servicios registrados.'
    },
    {
        key: 'domicilios',
        icono: '🚐',
        nombre: 'Domicilios / Ruta',
        resumen: 'Recogida, entrega y atención a domicilio.',
        alActivar: 'Tu Recepcionista IA y tu portal indicarán que ofreces servicio de recogida o entrega a domicilio.',
        alDesactivar: 'Se desactivará la opción de domicilios en tu perfil y asistente IA sin borrar tu historial.'
    }
];

let cambioModuloPendiente = null;

function cargarFormularioBrandingYConfig(t) {
    const b = t.branding || {};
    window.PanelState.logoBase64Temporal = b.logoUrl || '';

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
    };

    setVal('b-color-primario', b.colorPrimario || '#2563eb');
    setVal('b-color-secundario', b.colorSecundario || '#0f172a');
    setVal('b-tema-fondo', b.temaFondo || 'claro');
    setVal('b-fuente', b.fuente || 'moderna');
    setVal('b-eslogan', b.eslogan || '');
    setVal('b-bienvenida', b.mensajeBienvenida || '');
    const radioDist = document.querySelector(`input[name="distribucion"][value="${b.distribucion || 'boutique_tarjetas'}"]`);
    if (radioDist) radioDist.checked = true;

    setVal('cfg-nombre', t.nombreNegocio || '');
    setVal('cfg-wapp', t.telefonoWhatsAppPublico || '');
    setVal('cfg-ciudad', t.ciudad || '');
    setVal('cfg-direccion', t.direccion || '');
    setVal('cfg-apertura', t.horario?.apertura ?? 9);
    setVal('cfg-cierre', t.horario?.cierre ?? 18);
    setVal('cfg-bancos', t.bancos || '');

    const chkIva = document.getElementById('cfg-responsable-iva');
    if (chkIva) chkIva.checked = t.fiscal?.responsableIva !== false;

    const usaApi = Boolean(t.whatsappApi?.usaApiPropia) || t.mensajeria?.modo === 'cloud_api';
    const chkApi = document.getElementById('cfg-usa-api');
    if (chkApi) chkApi.checked = usaApi;
    setVal('cfg-meta-phone-id', t.whatsappApi?.phoneNumberId || '');

    const badgeTok = document.getElementById('badge-meta-token-status');
    if (badgeTok) {
        if (t.whatsappApi?.hasToken) {
            badgeTok.textContent = '✓ Token guardado y cifrado';
            badgeTok.className = 'px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold';
        } else {
            badgeTok.textContent = 'Sin token guardado';
            badgeTok.className = 'px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold';
        }
    }

    const whEl = document.getElementById('cfg-webhook-url');
    if (whEl) whEl.textContent = t.webhookUrl || `${window.location.origin}/api/whatsapp/webhook`;

    const portalUrl = `${window.location.origin}/c/${t.slug || ''}`;
    const txtBienv = document.getElementById('txt-bienvenida-wapp-business');
    if (txtBienv) {
        txtBienv.value = `¡Hola! 🐾 Bienvenido a ${t.nombreNegocio || 'nuestro local'}. Para ver precios, consultar con nuestro asistente 24/7 o agendar tu cita al instante, entra aquí: ${portalUrl}`;
    }

    const tpl = t.mensajeria?.plantillas || {};
    const clavesTpl = ['bienvenida_carnet', 'recordatorio_cita', 'recordatorio_vacuna', 'spa_listo', 'cliente_inactivo', 'promocion'];
    clavesTpl.forEach(k => setVal(`tpl-${k}`, tpl[k] || ''));

    seleccionarModoWhatsApp(usaApi ? 'cloud_api' : 'express');
    renderizarModulosAutogestion(t.modulos || {});
    pintarPreviewLogo();
    actualizarVistaPrevia();
}

// ==========================================================
// AUTOGESTIÓN DE MÓDULOS CON ALERTAS SEGURAS
// ==========================================================
function renderizarModulosAutogestion(modulos = {}) {
    const grid = document.getElementById('grid-modulos-autogestion');
    if (!grid) return;

    grid.innerHTML = CATALOGO_MODULOS_UI.map(m => {
        const activo = Boolean(modulos[m.key]);
        return `
            <div class="rounded-2xl border-2 p-3.5 flex flex-col justify-between gap-3 transition ${activo ? 'border-emerald-400 bg-emerald-50/40' : 'border-slate-200 bg-slate-50/50 opacity-85'}">
                <div class="flex items-start justify-between gap-2">
                    <div class="flex items-center gap-2">
                        <span class="text-lg">${m.icono}</span>
                        <div>
                            <p class="font-extrabold text-slate-900 leading-tight">${escapeHtml(m.nombre)}</p>
                            <span class="text-[10px] font-bold ${activo ? 'text-emerald-700' : 'text-slate-400'}">${activo ? '● Activo' : '○ Desactivado'}</span>
                        </div>
                    </div>
                </div>
                <p class="text-[11px] text-slate-600 leading-snug">${escapeHtml(m.resumen)}</p>
                <button type="button" onclick="solicitarCambioModulo('${m.key}')"
                    class="w-full py-1.5 px-3 rounded-xl font-bold text-[11px] transition cursor-pointer ${activo ? 'bg-white border border-slate-300 text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200' : 'btn-brand'}">
                    ${activo ? 'Desactivar línea' : '+ Activar esta línea'}
                </button>
            </div>
        `;
    }).join('');
}

function solicitarCambioModulo(modKey) {
    const t = window.PanelState.currentTenant;
    if (!t) return;
    const def = CATALOGO_MODULOS_UI.find(m => m.key === modKey);
    if (!def) return;

    const modActuales = t.modulos || {};
    const estaActivo = Boolean(modActuales[modKey]);
    const activosCount = CATALOGO_MODULOS_UI.filter(m => Boolean(modActuales[m.key])).length;

    if (estaActivo && activosCount <= 1) {
        toast('Debes mantener al menos 1 línea de negocio activa.', 'error');
        return;
    }

    cambioModuloPendiente = { key: modKey, activar: !estaActivo };

    const ico = document.getElementById('mod-confirm-icono');
    const tit = document.getElementById('mod-confirm-titulo');
    const desc = document.getElementById('mod-confirm-desc');
    const det = document.getElementById('mod-confirm-detalle');
    const btn = document.getElementById('btn-confirmar-modulo');

    ico.textContent = def.icono;
    if (!estaActivo) {
        ico.className = 'w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center text-xl shrink-0';
        tit.textContent = `¿Activar ${def.nombre}?`;
        desc.textContent = 'Tu panel, tu portal público y tu Recepcionista IA se adaptarán al instante.';
        det.innerHTML = `<strong>Qué sucederá:</strong> ${escapeHtml(def.alActivar)}`;
        btn.className = 'btn-brand px-5 py-2 rounded-xl font-bold shadow-sm cursor-pointer';
        btn.textContent = `Sí, activar ${def.nombre}`;
    } else {
        ico.className = 'w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center text-xl shrink-0';
        tit.textContent = `¿Ocultar ${def.nombre}?`;
        desc.textContent = 'Tranquilo: tus datos anteriores no se eliminan.';
        det.innerHTML = `<strong>Aviso de seguridad:</strong> ${escapeHtml(def.alDesactivar)}`;
        btn.className = 'bg-amber-600 hover:bg-amber-700 text-white px-5 py-2 rounded-xl font-bold shadow-sm cursor-pointer';
        btn.textContent = `Sí, desactivar`;
    }

    document.getElementById('modal-confirm-modulo')?.classList.remove('hidden');
}

function cerrarModalModulo() {
    cambioModuloPendiente = null;
    document.getElementById('modal-confirm-modulo')?.classList.add('hidden');
}

async function confirmarCambioModulo() {
    if (!cambioModuloPendiente) return;
    const { key, activar } = cambioModuloPendiente;
    const btn = document.getElementById('btn-confirmar-modulo');
    btn.disabled = true;

    try {
        const res = await fetch(apiUrl('/api/tenants/me/config'), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ modulos: { [key]: activar } })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            window.PanelState.currentTenant = json.data;
            cerrarModalModulo();
            pintarDatosTenant();
            toast(activar ? '✅ Línea activada en tu negocio' : '✅ Línea ocultada (tus datos siguen seguros)');
        } else {
            toast(json.message || 'No se pudo actualizar la línea', 'error');
        }
    } catch (_) {
        toast('Error de conexión actualizando módulos', 'error');
    } finally {
        btn.disabled = false;
    }
}

// ==========================================================
// WHATSAPP HÍBRIDO (EXPRESS $0 vs API OFICIAL META)
// ==========================================================
function seleccionarModoWhatsApp(modo) {
    const esApi = modo === 'cloud_api';
    const chk = document.getElementById('cfg-usa-api');
    if (chk) chk.checked = esApi;

    const cardExp = document.getElementById('card-modo-express');
    const cardApi = document.getElementById('card-modo-api');
    const panExp = document.getElementById('panel-wapp-express');
    const panApi = document.getElementById('panel-wapp-api');

    if (cardExp && cardApi) {
        cardExp.className = !esApi
            ? 'text-left p-4 rounded-2xl border-2 border-emerald-500 bg-emerald-50/50 transition cursor-pointer space-y-1.5'
            : 'text-left p-4 rounded-2xl border-2 border-slate-200 bg-white hover:border-slate-300 transition cursor-pointer space-y-1.5';
        cardApi.className = esApi
            ? 'text-left p-4 rounded-2xl border-2 border-indigo-500 bg-indigo-50/40 transition cursor-pointer space-y-1.5'
            : 'text-left p-4 rounded-2xl border-2 border-slate-200 bg-white hover:border-slate-300 transition cursor-pointer space-y-1.5';
    }
    panExp?.classList.toggle('hidden', esApi);
    panApi?.classList.toggle('hidden', !esApi);
}

function copiarMensajeBienvenidaWapp() {
    const val = document.getElementById('txt-bienvenida-wapp-business')?.value || '';
    if (!val) return;
    navigator.clipboard.writeText(val)
        .then(() => toast('📋 Mensaje listo para pegar en WhatsApp Business'))
        .catch(() => toast('Selecciona y copia el texto manualmente'));
}

function copiarWebhookMeta() {
    const val = document.getElementById('cfg-webhook-url')?.textContent || '';
    if (!val) return;
    navigator.clipboard.writeText(val)
        .then(() => toast('📋 URL de Webhook copiada'))
        .catch(() => toast(val));
}

async function probarCredencialesMeta() {
    const btn = document.getElementById('btn-probar-meta');
    const out = document.getElementById('meta-test-result');
    btn.disabled = true;
    out.textContent = 'Verificando con Meta...';
    out.className = 'text-[11px] font-semibold text-slate-500';

    try {
        const res = await fetch(apiUrl('/api/whatsapp/test-credentials'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
                phoneNumberId: document.getElementById('cfg-meta-phone-id')?.value.trim() || '',
                tokenPlano: document.getElementById('cfg-meta-token')?.value.trim() || ''
            })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            out.textContent = `✅ ${json.message}`;
            out.className = 'text-[11px] font-bold text-emerald-700';
            toast('Conexión con Meta verificada');
        } else {
            out.textContent = `❌ ${json.message || 'Error verificando llaves'}`;
            out.className = 'text-[11px] font-bold text-red-600';
        }
    } catch (_) {
        out.textContent = '❌ Error de red al consultar Meta';
        out.className = 'text-[11px] font-bold text-red-600';
    } finally {
        btn.disabled = false;
    }
}

// ==========================================================
// ESTUDIO DE MARCA BLANCA
// ==========================================================
function procesarLogoWebP(input) {
    const file = input.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        toast('Solo se permiten imágenes PNG, JPG o WebP (SVG bloqueado)', 'error');
        input.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
            const maxDim = 240;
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

            let dataUrl = canvas.toDataURL('image/webp', 0.78);
            if (dataUrl.length > 48000) dataUrl = canvas.toDataURL('image/webp', 0.55);

            window.PanelState.logoBase64Temporal = dataUrl;
            const kb = Math.round((dataUrl.length * 3) / 4 / 1024);
            document.getElementById('logo-size-info').textContent = `✅ Comprimido a WebP (${w}×${h}px · ~${kb} KB). Haz clic en "Guardar Cambios".`;
            pintarPreviewLogo();
            actualizarVistaPrevia();
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
}

function quitarLogo() {
    window.PanelState.logoBase64Temporal = '';
    document.getElementById('input-logo-file').value = '';
    document.getElementById('logo-size-info').textContent = 'Logo retirado. Haz clic en "Guardar Cambios" para confirmar.';
    pintarPreviewLogo();
    actualizarVistaPrevia();
}

function pintarPreviewLogo() {
    const url = window.PanelState.logoBase64Temporal;
    const html = url
        ? `<img src="${escapeHtml(url)}" class="w-full h-full object-cover bg-white" alt="Logo">`
        : '<i class="fa-solid fa-paw"></i>';
    const bPrev = document.getElementById('branding-logo-preview');
    const pLogo = document.getElementById('prev-logo');
    if (bPrev) bPrev.innerHTML = html;
    if (pLogo) pLogo.innerHTML = html;
}

function aplicarPaleta(primario, secundario) {
    document.getElementById('b-color-primario').value = primario;
    document.getElementById('b-color-secundario').value = secundario;
    actualizarVistaPrevia();
}

function actualizarVistaPrevia() {
    const cpEl = document.getElementById('b-color-primario');
    if (!cpEl) return;

    const primario = cpEl.value;
    const secundario = document.getElementById('b-color-secundario').value;
    const tema = document.getElementById('b-tema-fondo').value;
    const fuente = document.getElementById('b-fuente').value;
    const dist = document.querySelector('input[name="distribucion"]:checked')?.value || 'boutique_tarjetas';
    const eslogan = document.getElementById('b-eslogan').value || 'Tu eslogan aquí';
    const bienvenida = document.getElementById('b-bienvenida').value || '¡Hola! 🐾 ¿En qué te ayudamos?';
    const nombre = document.getElementById('cfg-nombre')?.value || window.PanelState.currentTenant?.nombreNegocio || 'Tu Tienda';

    document.getElementById('hex-primario').textContent = primario;
    document.getElementById('hex-secundario').textContent = secundario;

    const screen = document.getElementById('phone-screen');
    const header = document.getElementById('prev-header');
    const chatCard = document.getElementById('prev-chat-card');
    const srvCard = document.getElementById('prev-service-card');

    if (tema === 'oscuro') {
        screen.className = 'rounded-[28px] overflow-hidden h-[540px] flex flex-col bg-slate-950 text-slate-100';
        header.className = 'px-4 py-3 border-b border-slate-800 flex items-center gap-2.5 bg-slate-900';
        chatCard.className = 'rounded-2xl border border-slate-800 overflow-hidden bg-slate-900';
        srvCard.className = 'rounded-2xl border border-slate-800 p-3 bg-slate-900 flex items-center justify-between';
    } else if (tema === 'calido') {
        screen.className = 'rounded-[28px] overflow-hidden h-[540px] flex flex-col bg-[#faf6f0] text-stone-800';
        header.className = 'px-4 py-3 border-b border-stone-200 flex items-center gap-2.5 bg-[#fffdf9]';
        chatCard.className = 'rounded-2xl border border-stone-200 overflow-hidden bg-[#fffdf9]';
        srvCard.className = 'rounded-2xl border border-stone-200 p-3 bg-[#fffdf9] flex items-center justify-between';
    } else {
        screen.className = 'rounded-[28px] overflow-hidden h-[540px] flex flex-col bg-slate-50 text-slate-800';
        header.className = 'px-4 py-3 border-b border-slate-200 flex items-center gap-2.5 bg-white';
        chatCard.className = 'rounded-2xl border border-slate-200 overflow-hidden bg-white';
        srvCard.className = 'rounded-2xl border border-slate-200 p-3 bg-white flex items-center justify-between';
    }

    const fonts = {
        moderna: "'Plus Jakarta Sans', sans-serif",
        amigable: "'Nunito', sans-serif",
        clasica: "'Merriweather', serif"
    };
    screen.style.fontFamily = fonts[fuente] || fonts.moderna;

    document.getElementById('prev-logo').style.backgroundColor = primario;
    document.getElementById('prev-hero').style.background = `linear-gradient(135deg, ${primario}, ${secundario})`;
    document.getElementById('prev-chat-top').style.backgroundColor = primario;
    document.getElementById('prev-user-msg').style.backgroundColor = primario;
    document.getElementById('prev-cta').style.backgroundColor = primario;

    const tagsDist = {
        boutique_tarjetas: '✨ Boutique Hero',
        chat_directo: '💬 Chat Directo',
        tienda_hibrida: '🛍️ Tienda Híbrida'
    };
    document.getElementById('prev-hero').classList.toggle('hidden', dist === 'chat_directo');
    document.getElementById('prev-layout-tag').textContent = tagsDist[dist];
    document.getElementById('prev-nombre').textContent = nombre;
    document.getElementById('prev-hero-title').textContent = nombre;
    document.getElementById('prev-eslogan').textContent = eslogan;
    document.getElementById('prev-welcome-msg').textContent = bienvenida;
}

function construirPayloadConfig(confirmPassword = '') {
    const usaApi = Boolean(document.getElementById('cfg-usa-api')?.checked);
    const plantillas = {};
    ['bienvenida_carnet', 'recordatorio_cita', 'recordatorio_vacuna', 'spa_listo', 'cliente_inactivo', 'promocion'].forEach(k => {
        const el = document.getElementById(`tpl-${k}`);
        if (el) plantillas[k] = el.value.trim();
    });

    const payload = {
        nombreNegocio: document.getElementById('cfg-nombre').value.trim(),
        ciudad: document.getElementById('cfg-ciudad').value.trim(),
        direccion: document.getElementById('cfg-direccion').value.trim(),
        telefonoWhatsAppPublico: document.getElementById('cfg-wapp').value.trim(),
        bancos: document.getElementById('cfg-bancos').value.trim(),
        fiscal: {
            responsableIva: document.getElementById('cfg-responsable-iva')?.checked !== false
        },
        horario: {
            apertura: parseInt(document.getElementById('cfg-apertura').value, 10) || 9,
            cierre: parseInt(document.getElementById('cfg-cierre').value, 10) || 18
        },
        branding: {
            logoUrl: window.PanelState.logoBase64Temporal,
            colorPrimario: document.getElementById('b-color-primario').value,
            colorSecundario: document.getElementById('b-color-secundario').value,
            temaFondo: document.getElementById('b-tema-fondo').value,
            fuente: document.getElementById('b-fuente').value,
            distribucion: document.querySelector('input[name="distribucion"]:checked')?.value || 'boutique_tarjetas',
            eslogan: document.getElementById('b-eslogan').value.trim(),
            mensajeBienvenida: document.getElementById('b-bienvenida').value.trim()
        },
        mensajeria: {
            modo: usaApi ? 'cloud_api' : 'express',
            plantillas
        },
        whatsappApi: {
            usaApiPropia: usaApi,
            phoneNumberId: document.getElementById('cfg-meta-phone-id').value.trim(),
            tokenPlano: document.getElementById('cfg-meta-token').value.trim()
        }
    };
    if (confirmPassword) payload.confirmPassword = confirmPassword;
    return payload;
}

async function guardarConfiguracionTienda(confirmPassword = '') {
    const payload = construirPayloadConfig(confirmPassword);

    const res = await fetch(apiUrl('/api/tenants/me/config'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
    });
    const json = await res.json();

    if (res.status === 403 && json.requirePasswordConfirm) {
        document.getElementById('input-confirm-pass').value = '';
        document.getElementById('modal-confirm-pass').classList.remove('hidden');
        document.getElementById('input-confirm-pass').focus();
        return;
    }

    if (res.ok && json.success) {
        window.PanelState.currentTenant = json.data;
        const tokInput = document.getElementById('cfg-meta-token');
        if (tokInput) tokInput.value = '';
        cerrarModalConfirmPass();
        pintarDatosTenant();
        toast('¡Cambios guardados en vivo!');
    } else {
        toast(json.message || 'Error guardando configuración', 'error');
    }
}

function cerrarModalConfirmPass() {
    document.getElementById('modal-confirm-pass')?.classList.add('hidden');
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('form-confirm-pass')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pass = document.getElementById('input-confirm-pass').value;
        if (!pass) return;
        await guardarConfiguracionTienda(pass);
    });
});
