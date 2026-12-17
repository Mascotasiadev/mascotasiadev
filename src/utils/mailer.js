/**
 * Servicio central de correos del sistema vía Resend.
 * Uso exclusivo: credenciales temporales, recuperación con PIN y alertas críticas.
 * Si RESEND_API_KEY no está configurada aún, retorna { sent: false } sin fallar.
 */

function escapeHtml(str = '') {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function estaResendConfigurado() {
    return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim().length > 8);
}

async function enviarCorreoSistema({ to, subject, html }) {
    if (!estaResendConfigurado()) {
        return { sent: false, reason: 'RESEND_NOT_CONFIGURED' };
    }
    if (!to) {
        return { sent: false, reason: 'MISSING_RECIPIENT' };
    }

    const from = (process.env.RESEND_FROM || 'MascotasIA <onboarding@resend.dev>').trim();

    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.RESEND_API_KEY.trim()}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from,
                to: [String(to).trim().toLowerCase()],
                subject: String(subject || 'Notificación MascotasIA').slice(0, 160),
                html
            })
        });

        if (!res.ok) {
            const detail = await res.text().catch(() => '');
            console.warn('⚠️ Resend devolvió error:', res.status, detail.slice(0, 200));
            return { sent: false, reason: `HTTP_${res.status}` };
        }

        const data = await res.json().catch(() => ({}));
        return { sent: true, id: data.id || null };
    } catch (err) {
        console.error('⚠️ Error de red enviando correo Resend:', err.message);
        return { sent: false, reason: 'NETWORK_ERROR' };
    }
}

async function enviarCredencialesTemporales({ to, nombre, nombreNegocio, tempPassword, loginUrl, portalUrl, esRestablecimiento = false }) {
    const titulo = esRestablecimiento
        ? `Tu nueva clave temporal · ${nombreNegocio}`
        : `¡Bienvenido a MascotasIA! · Accesos de ${nombreNegocio}`;

    const html = `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;background:#f8fafc;border-radius:16px;">
            <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:24px;">
                <h2 style="margin:0 0 8px;color:#1e293b;">🐾 ${escapeHtml(titulo)}</h2>
                <p style="font-size:14px;color:#475569;line-height:1.5;">
                    Hola <strong>${escapeHtml(nombre || 'Equipo')}</strong>, aquí tienes tus datos de acceso seguro para gestionar <strong>${escapeHtml(nombreNegocio || 'tu negocio')}</strong>:
                </p>
                <div style="background:#f1f5f9;border-radius:12px;padding:16px;margin:18px 0;font-size:14px;">
                    <p style="margin:4px 0;"><strong>Usuario:</strong> ${escapeHtml(to)}</p>
                    <p style="margin:4px 0;"><strong>Clave temporal (válida 72h):</strong> <code style="background:#ffffff;padding:3px 8px;border-radius:6px;font-weight:bold;color:#1d4ed8;">${escapeHtml(tempPassword)}</code></p>
                    ${portalUrl ? `<p style="margin:8px 0 0;font-size:12px;color:#475569;"><strong>Tu portal público para clientes:</strong> <a href="${escapeHtml(portalUrl)}">${escapeHtml(portalUrl)}</a></p>` : ''}
                </div>
                <p style="font-size:13px;color:#475569;">
                    Por tu seguridad, al ingresar por primera vez el sistema te pedirá crear tu contraseña definitiva.
                </p>
                <a href="${escapeHtml(loginUrl)}" style="display:inline-block;margin-top:12px;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px;font-size:14px;">
                    Ingresar a mi Panel →
                </a>
            </div>
            <p style="font-size:11px;color:#94a3b8;text-align:center;margin-top:16px;">
                Si no solicitaste este acceso, ignora este mensaje.
            </p>
        </div>
    `;

    return enviarCorreoSistema({ to, subject: titulo, html });
}

async function enviarPinRecuperacion({ to, nombre, pin }) {
    const html = `
        <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a;background:#f8fafc;border-radius:16px;">
            <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:24px;text-align:center;">
                <h2 style="margin:0 0 8px;color:#1e293b;">🔐 Código de Recuperación</h2>
                <p style="font-size:14px;color:#475569;">
                    Hola <strong>${escapeHtml(nombre || '')}</strong>, usa este código para crear una nueva contraseña (vence en 15 minutos):
                </p>
                <div style="font-size:32px;letter-spacing:8px;font-weight:800;color:#2563eb;background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:14px;margin:18px 0;font-family:monospace;">
                    ${escapeHtml(pin)}
                </div>
                <p style="font-size:12px;color:#64748b;">
                    Si no pediste restablecer tu clave, puedes ignorar este correo con tranquilidad.
                </p>
            </div>
        </div>
    `;

    return enviarCorreoSistema({
        to,
        subject: `Tu código de verificación: ${pin}`,
        html
    });
}

module.exports = {
    estaResendConfigurado,
    enviarCorreoSistema,
    enviarCredencialesTemporales,
    enviarPinRecuperacion
};
