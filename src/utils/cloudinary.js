const crypto = require('crypto');

/**
 * Conector Híbrido de Cloudinary (sin dependencias externas).
 * - Si existen CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY y CLOUDINARY_API_SECRET,
 *   sube imágenes de alta resolución y PDFs firmados con SHA-1.
 * - Si aún no están configuradas, responde { uploaded: false } para usar modo WebP local.
 */

function estaCloudinaryConfigurado() {
    return Boolean(
        process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET &&
        process.env.CLOUDINARY_CLOUD_NAME.trim().length > 1 &&
        process.env.CLOUDINARY_API_KEY.trim().length > 4 &&
        process.env.CLOUDINARY_API_SECRET.trim().length > 6
    );
}

function firmarParametros(params, apiSecret) {
    const ordenado = Object.keys(params)
        .filter(k => params[k] !== undefined && params[k] !== null && params[k] !== '')
        .sort()
        .map(k => `${k}=${params[k]}`)
        .join('&');
    return crypto.createHash('sha1').update(`${ordenado}${apiSecret}`).digest('hex');
}

async function subirArchivoCloudinary({ dataUri, folder = 'mascotasiadev/labs' }) {
    if (!estaCloudinaryConfigurado()) {
        return { uploaded: false, reason: 'CLOUDINARY_NOT_CONFIGURED' };
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET.trim();
    const timestamp = Math.floor(Date.now() / 1000);

    const esPdf = String(dataUri || '').startsWith('data:application/pdf;base64,');
    const endpointType = esPdf ? 'raw' : 'image';

    const paramsFirma = { folder, timestamp };
    const signature = firmarParametros(paramsFirma, apiSecret);

    const body = new URLSearchParams();
    body.append('file', dataUri);
    body.append('api_key', apiKey);
    body.append('timestamp', String(timestamp));
    body.append('folder', folder);
    body.append('signature', signature);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
        const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${endpointType}/upload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
            signal: controller.signal
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.secure_url) {
            console.warn('⚠️ Cloudinary devolvió error:', res.status, data.error?.message || '');
            return { uploaded: false, reason: data.error?.message || `HTTP_${res.status}` };
        }

        return {
            uploaded: true,
            url: data.secure_url,
            publicId: data.public_id || '',
            resourceType: data.resource_type || endpointType
        };
    } catch (err) {
        console.error('⚠️ Error de red subiendo a Cloudinary:', err.message);
        return { uploaded: false, reason: 'NETWORK_ERROR' };
    } finally {
        clearTimeout(timeout);
    }
}

async function eliminarArchivoCloudinary(publicId, resourceType = 'image') {
    if (!estaCloudinaryConfigurado() || !publicId) return { deleted: false };

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET.trim();
    const timestamp = Math.floor(Date.now() / 1000);
    const tipo = resourceType === 'raw' ? 'raw' : 'image';

    const signature = firmarParametros({ public_id: publicId, timestamp }, apiSecret);

    const body = new URLSearchParams();
    body.append('public_id', publicId);
    body.append('api_key', apiKey);
    body.append('timestamp', String(timestamp));
    body.append('signature', signature);

    try {
        const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${tipo}/destroy`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString()
        });
        return { deleted: res.ok };
    } catch (_) {
        return { deleted: false };
    }
}

module.exports = {
    estaCloudinaryConfigurado,
    subirArchivoCloudinary,
    eliminarArchivoCloudinary
};
