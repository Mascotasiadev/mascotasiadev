const CACHE_NAME = 'mascotasia-pwa-v1';

self.addEventListener('install', (event) => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    const path = url.pathname;
    const esCarnetHtml = path.startsWith('/mi-mascota/') && !path.endsWith('/manifest.json');
    const esCarnetApi = path.startsWith('/api/pets/public/carnet/');
    const esPortalPublico = path.startsWith('/c/') && !path.endsWith('/manifest.json');

    // Nunca cachear APIs privadas ni rutas de autenticación
    if (!esCarnetHtml && !esCarnetApi && !esPortalPublico) return;

    event.respondWith(
        fetch(req)
            .then(res => {
                if (res.ok) {
                    const clone = res.clone();
                    caches.open(CACHE_NAME).then(cache => cache.put(req, clone)).catch(() => {});
                } else if (esCarnetApi && (res.status === 404 || res.status === 401)) {
                    // Si la clínica revocó el enlace privado, elimina inmediatamente la copia offline
                    caches.open(CACHE_NAME).then(cache => cache.delete(req)).catch(() => {});
                }
                return res;
            })
            .catch(() => caches.match(req))
    );
});
