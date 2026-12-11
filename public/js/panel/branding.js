/**
 * Estudio de Marca Blanca + Configuración de Tienda (con confirmación anti-fraude)
 */
function cargarFormularioBrandingYConfig(t) {
    const b = t.branding || {};
    window.PanelState.logoBase64Temporal = b.logoUrl || '';

    document.getElementById('b-color-primario').value = b.colorPrimario || '#2563eb';
    document.getElementById('b-color-secundario').value = b.colorSecundario || '#0f172a';
    document.getElementById('b-tema-fondo').value = b.temaFondo || 'claro';
    document.getElementById('b-fuente').value = b.fuente || 'moderna';
    document.getElementById('b-eslogan').value = b.eslogan || '';
    document.getElementById('b-bienvenida').value = b.mensajeBienvenida || '';
    const radioDist = document.querySelector(`input[name="distribucion"][value="${b.distribucion || 'boutique_tarjetas'}"]`);
    if (radioDist) radioDist.checked = true;

    document.getElementById('cfg-nombre').value = t.nombreNegocio || '';
    document.getElementById('cfg-wapp').value = t.telefonoWhatsAppPublico || '';
    document.getElementById('cfg-ciudad').value = t.ciudad || '';
    document.getElementById('cfg-direccion').value = t.direccion || '';
    document.getElementById('cfg-apertura').value = t.horario?.apertura ?? 9;
    document.getElementById('cfg-cierre').value = t.horario?.cierre ?? 18;
    document.getElementById('cfg-bancos').value = t.bancos || '';
    document.getElementById('cfg-usa-api').checked = Boolean(t.whatsappApi?.usaApiPropia);
    document.getElementById('cfg-meta-phone-id').value = t.whatsappApi?.phoneNumberId || '';

    pintarPreviewLogo();
    actualizarVistaPrevia();
}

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
    document.getElementById('branding-logo-preview').innerHTML = html;
    document.getElementById('prev-logo').innerHTML = html;
}

function aplicarPaleta(primario, secundario) {
    document.getElementById('b-color-primario').value = primario;
    document.getElementById('b-color-secundario').value = secundario;
    actualizarVistaPrevia();
}

function actualizarVistaPrevia() {
    const primario = document.getElementById('b-color-primario').value;
    const secundario = document.getElementById('b-color-secundario').value;
    const tema = document.getElementById('b-tema-fondo').value;
    const fuente = document.getElementById('b-fuente').value;
    const dist = document.querySelector('input[name="distribucion"]:checked')?.value || 'boutique_tarjetas';
    const eslogan = document.getElementById('b-eslogan').value || 'Tu eslogan aquí';
    const bienvenida = document.getElementById('b-bienvenida').value || '¡Hola! 🐾 ¿En qué te ayudamos?';
    const nombre = document.getElementById('cfg-nombre').value || window.PanelState.currentTenant?.nombreNegocio || 'Tu Tienda';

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
    const payload = {
        nombreNegocio: document.getElementById('cfg-nombre').value.trim(),
        ciudad: document.getElementById('cfg-ciudad').value.trim(),
        direccion: document.getElementById('cfg-direccion').value.trim(),
        telefonoWhatsAppPublico: document.getElementById('cfg-wapp').value.trim(),
        bancos: document.getElementById('cfg-bancos').value.trim(),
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
        whatsappApi: {
            usaApiPropia: document.getElementById('cfg-usa-api').checked,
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

    // Si tocó cuentas bancarias o API de Meta, abrir modal de confirmación de clave
    if (res.status === 403 && json.requirePasswordConfirm) {
        document.getElementById('input-confirm-pass').value = '';
        document.getElementById('modal-confirm-pass').classList.remove('hidden');
        document.getElementById('input-confirm-pass').focus();
        return;
    }

    if (res.ok && json.success) {
        window.PanelState.currentTenant = json.data;
        document.getElementById('cfg-meta-token').value = '';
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