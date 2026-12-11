/**
 * Simulador Interno de Chat IA (Blindado contra XSS + Sesión Multi-Tenant)
 */
document.addEventListener('DOMContentLoaded', () => {
    const simuladorHTML = `
        <button id="btn-abrir-simulador" onclick="toggleChatSimulador()" title="Probar mi Asistente IA"
            class="fixed bottom-5 right-5 z-40 w-14 h-14 rounded-full text-white shadow-xl flex items-center justify-center transition-transform hover:scale-105 cursor-pointer border-0"
            style="background-color: var(--brand-primary, #2563eb);">
            <i class="fa-solid fa-robot text-xl"></i>
        </button>

        <div id="chat-simulator"
            class="fixed bottom-24 right-5 w-[340px] sm:w-[370px] bg-white rounded-3xl shadow-2xl border border-slate-200 flex-col hidden z-50 flex text-sm overflow-hidden"
            style="height: 500px; max-height: 75vh;">
            <div class="text-white px-5 py-4 flex justify-between items-center"
                style="background-color: var(--brand-primary, #2563eb);">
                <div class="flex items-center gap-2.5">
                    <span class="w-2.5 h-2.5 rounded-full bg-emerald-300 animate-pulse"></span>
                    <div>
                        <h3 class="font-bold text-sm leading-tight m-0">Simulador Interno IA</h3>
                        <p class="text-[11px] text-white/80 m-0">Prueba tu catálogo sin gastar cupo mensual</p>
                    </div>
                </div>
                <button onclick="toggleChatSimulador()" class="text-white/80 hover:text-white bg-transparent border-0 cursor-pointer p-1">
                    <i class="fa-solid fa-xmark text-base"></i>
                </button>
            </div>

            <div id="chat-messages" class="flex-1 p-4 overflow-y-auto bg-slate-50 flex flex-col gap-2.5">
                <div class="bg-white border border-slate-200 text-slate-700 p-3 rounded-2xl rounded-tl-sm self-start max-w-[88%] shadow-sm text-xs leading-relaxed">
                    ¡Hola! Prueba aquí cómo responderá tu recepcionista IA con tus servicios, precios e impuestos reales de MongoDB.
                </div>
            </div>

            <div class="p-3 border-t border-slate-200 bg-white flex gap-2">
                <input type="text" id="chat-input" maxlength="400" placeholder="Ej: ¿Cuánto cuesta un baño mañana?"
                    class="flex-1 border border-slate-300 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-blue-600"
                    onkeypress="if(event.key === 'Enter') enviarMensajeSimulado()">
                <button id="sim-send-btn" onclick="enviarMensajeSimulado()"
                    class="text-white px-4 py-2 rounded-xl font-bold text-xs border-0 cursor-pointer transition"
                    style="background-color: var(--brand-primary, #2563eb);">
                    <i class="fa-solid fa-paper-plane"></i>
                </button>
            </div>
        </div>
    `;
    document.body.insertAdjacentHTML('beforeend', simuladorHTML);
});

window.toggleChatSimulador = function () {
    const panel = document.getElementById('chat-simulator');
    if (!panel) return;
    panel.classList.toggle('hidden');
    if (!panel.classList.contains('hidden')) {
        document.getElementById('chat-input')?.focus();
    }
};

window.enviarMensajeSimulado = async function () {
    const input = document.getElementById('chat-input');
    const btn = document.getElementById('sim-send-btn');
    const text = input.value.trim();
    if (!text) return;

    const chatMessages = document.getElementById('chat-messages');

    // Burbuja del usuario (segura contra XSS con textContent)
    const userBubble = document.createElement('div');
    userBubble.className = 'text-white p-3 rounded-2xl rounded-tr-sm self-end max-w-[85%] break-words shadow-sm text-xs whitespace-pre-wrap';
    userBubble.style.backgroundColor = 'var(--brand-primary, #2563eb)';
    userBubble.textContent = text;
    chatMessages.appendChild(userBubble);

    input.value = '';
    btn.disabled = true;

    const loadingEl = document.createElement('div');
    loadingEl.className = 'text-slate-400 text-[11px] self-start italic px-2';
    loadingEl.textContent = 'Consultando catálogo y agenda...';
    chatMessages.appendChild(loadingEl);
    chatMessages.scrollTop = chatMessages.scrollHeight;

    const tenantId = window.CURRENT_TENANT_ID || new URLSearchParams(window.location.search).get('tenantId') || '';
    const url = tenantId ? `/api/whatsapp/simulate?tenantId=${encodeURIComponent(tenantId)}` : '/api/whatsapp/simulate';

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
                tenantId: tenantId || undefined,
                fromPhone: 'simulador-panel',
                text
            })
        });

        const data = await response.json();
        loadingEl.remove();

        const botBubble = document.createElement('div');
        botBubble.className = 'bg-white border border-slate-200 text-slate-800 p-3 rounded-2xl rounded-tl-sm self-start max-w-[88%] whitespace-pre-wrap break-words shadow-sm text-xs leading-relaxed';
        botBubble.textContent = (response.ok && data.success)
            ? data.reply
            : (data.message || 'No se pudo obtener respuesta de la IA.');
        chatMessages.appendChild(botBubble);

        if (response.ok && data.success && data.latencyMs) {
            const meta = document.createElement('div');
            meta.className = 'text-[10px] text-slate-400 self-start ml-1 font-mono';
            meta.textContent = `⚡ ${data.latencyMs}${data.leadCapturado ? ' · 🎯 Lead capturado' : ''}`;
            chatMessages.appendChild(meta);
        }
    } catch (error) {
        loadingEl.remove();
        const errEl = document.createElement('div');
        errEl.className = 'text-red-500 text-xs self-start px-2';
        errEl.textContent = '❌ Error de conexión con el servidor.';
        chatMessages.appendChild(errEl);
    } finally {
        btn.disabled = false;
        chatMessages.scrollTop = chatMessages.scrollHeight;
        input.focus();
    }
};