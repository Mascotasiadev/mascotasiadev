/**
 * Módulo de Equipo, Roles, Defensa Anti-Phishing y Bitácora Anti-Fraude
 */
async function cargarEquipo() {
    const tbody = document.getElementById('tabla-equipo-body');
    if (!tbody) return;
    try {
        const res = await fetch(apiUrl('/api/auth/users'), { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-400 text-xs">Aún no has creado miembros de tu equipo.</td></tr>';
            return;
        }

        tbody.innerHTML = json.data.map(u => `
            <tr class="hover:bg-slate-50 ${!u.activo ? 'opacity-50' : ''}">
                <td class="p-4">
                    <p class="font-bold text-slate-800 text-xs">${escapeHtml(u.nombre)}</p>
                    <p class="text-[11px] text-slate-400">${escapeHtml(u.email)}</p>
                </td>
                <td class="p-4"><span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold uppercase">${escapeHtml(u.rol.replace('_', ' '))}</span></td>
                <td class="p-4 text-xs text-slate-600">
                    ${u.registroProfesional ? `<span>Reg: ${escapeHtml(u.registroProfesional)}</span>` : ''}
                    ${u.comisionPorcentaje ? `<span class="ml-2 text-purple-700 font-bold">${u.comisionPorcentaje}% com.</span>` : (!u.registroProfesional ? '—' : '')}
                </td>
                <td class="p-4">
                    <span class="px-2.5 py-1 rounded-full text-[10px] font-bold ${u.activo ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">
                        ${u.activo ? 'Activo' : 'Inactivo'}
                    </span>
                </td>
                <td class="p-4 text-right">
                    <button onclick="toggleActivoUsuario('${u._id}', ${!u.activo})" class="text-xs font-bold px-3 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 cursor-pointer">
                        ${u.activo ? 'Desactivar' : 'Reactivar'}
                    </button>
                </td>
            </tr>
        `).join('');
    } catch (_) {}
}

function abrirModalUsuario() {
    document.getElementById('form-usuario').reset();
    document.getElementById('modal-usuario').classList.remove('hidden');
}

function cerrarModalUsuario() {
    document.getElementById('modal-usuario').classList.add('hidden');
}

async function toggleActivoUsuario(userId, nuevoEstado) {
    const res = await fetch(apiUrl(`/api/auth/users/${userId}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ activo: nuevoEstado })
    });
    if (res.ok) {
        toast(nuevoEstado ? 'Usuario reactivado' : 'Acceso desactivado y sesiones revocadas');
        cargarEquipo();
        cargarAuditoria();
    }
}

async function cerrarTodasLasSesiones() {
    const res = await fetch('/api/auth/logout-all', { method: 'POST', credentials: 'include' });
    if (res.ok) {
        toast('Todas las sesiones fueron revocadas. Redirigiendo...');
        setTimeout(() => { window.location.href = '/login'; }, 1000);
    } else {
        toast('No se pudieron revocar las sesiones', 'error');
    }
}

async function cargarAuditoria() {
    const tbody = document.getElementById('tabla-auditoria-body');
    if (!tbody) return;
    const user = window.PanelState.currentUser;
    if (!user || !['superadmin', 'admin_tienda'].includes(user.rol)) return;

    try {
        const res = await fetch(apiUrl('/api/tenants/me/audit'), { credentials: 'include' });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data.length) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-slate-400">Sin eventos de seguridad registrados aún.</td></tr>';
            return;
        }

        const etiquetas = {
            LOGIN_OK: { txt: 'Inicio de sesión', cls: 'bg-emerald-50 text-emerald-700' },
            LOGIN_FAIL: { txt: 'Intento fallido', cls: 'bg-amber-50 text-amber-700' },
            LOGIN_LOCKED: { txt: 'Bloqueo fuerza bruta', cls: 'bg-red-100 text-red-700' },
            PASSWORD_CHANGED: { txt: 'Cambio de clave', cls: 'bg-indigo-50 text-indigo-700' },
            LOGOUT_ALL_DEVICES: { txt: 'Revocación total', cls: 'bg-indigo-50 text-indigo-700' },
            BANCOS_UPDATED: { txt: 'Cambio de bancos', cls: 'bg-purple-100 text-purple-800' },
            WHATSAPP_API_UPDATED: { txt: 'Cambio API Meta', cls: 'bg-purple-100 text-purple-800' },
            SENSITIVE_CHANGE_DENIED: { txt: 'Clave rechazada', cls: 'bg-red-100 text-red-700' },
            USER_CREATED: { txt: 'Usuario creado', cls: 'bg-blue-50 text-blue-700' },
            USER_UPDATED: { txt: 'Usuario modificado', cls: 'bg-blue-50 text-blue-700' },
            AI_CIRCUIT_BREAKER_TRIPPED: { txt: 'Freno IA Global', cls: 'bg-red-100 text-red-700' }
        };

        tbody.innerHTML = json.data.map(ev => {
            const fecha = new Date(ev.createdAt).toLocaleString('es-EC', {
                timeZone: 'America/Guayaquil', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
            });
            const meta = etiquetas[ev.accion] || { txt: ev.accion, cls: 'bg-slate-100 text-slate-700' };
            const detalleStr = ev.detalles && Object.keys(ev.detalles).length
                ? Object.entries(ev.detalles).map(([k, v]) => `${k}: ${v}`).join(' · ')
                : '—';

            return `
                <tr class="hover:bg-slate-50">
                    <td class="p-3.5 text-slate-500 whitespace-nowrap font-mono text-[11px]">${escapeHtml(fecha)}</td>
                    <td class="p-3.5">
                        <p class="font-bold text-slate-800">${escapeHtml(ev.userEmail || 'Sistema / Anónimo')}</p>
                        ${ev.userRol ? `<p class="text-[10px] text-slate-400 uppercase">${escapeHtml(ev.userRol)}</p>` : ''}
                    </td>
                    <td class="p-3.5"><span class="px-2.5 py-1 rounded-full text-[10px] font-bold ${meta.cls}">${escapeHtml(meta.txt)}</span></td>
                    <td class="p-3.5 text-slate-600 max-w-xs truncate">${escapeHtml(detalleStr)}</td>
                    <td class="p-3.5 font-mono text-[11px] text-slate-400">${escapeHtml(ev.ip || '—')}</td>
                </tr>
            `;
        }).join('');
    } catch (_) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-red-500">Error cargando bitácora.</td></tr>';
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('form-usuario')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const res = await fetch(apiUrl('/api/auth/users'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
                nombre: document.getElementById('u-nombre').value.trim(),
                email: document.getElementById('u-email').value.trim(),
                password: document.getElementById('u-password').value,
                rol: document.getElementById('u-rol').value,
                comisionPorcentaje: Number(document.getElementById('u-comision').value) || 0,
                registroProfesional: document.getElementById('u-registro').value.trim()
            })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            toast('Usuario del equipo creado con éxito');
            cerrarModalUsuario();
            cargarEquipo();
            cargarAuditoria();
        } else {
            toast(json.message || 'Error creando usuario', 'error');
        }
    });

    document.getElementById('form-change-pass')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const currentPassword = document.getElementById('sec-pass-actual').value;
        const newPassword = document.getElementById('sec-pass-nueva').value;

        const res = await fetch('/api/auth/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ currentPassword, newPassword })
        });
        const json = await res.json();
        if (res.ok && json.success) {
            e.target.reset();
            toast(json.message);
            cargarAuditoria();
        } else {
            toast(json.message || 'No se pudo cambiar la contraseña', 'error');
        }
    });
});