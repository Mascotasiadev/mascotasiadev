const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';

function getEncryptionKey() {
    const secret = process.env.ENCRYPTION_KEY || process.env.JWT_SECRET || 'dev_fallback_key_change_in_production_32b';
    return crypto.createHash('sha256').update(secret).digest(); // Siempre 32 bytes exactos
}

/**
 * Cifra texto sensible (ej. token de WhatsApp API de una tienda) usando AES-256-GCM
 */
function encryptText(plainText) {
    if (!plainText) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGORITHM, getEncryptionKey(), iv);
    let encrypted = cipher.update(String(plainText), 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Descifra texto cifrado con encryptText
 */
function decryptText(payload) {
    if (!payload || !payload.includes(':')) return '';
    try {
        const [ivHex, authTagHex, encryptedHex] = payload.split(':');
        const decipher = crypto.createDecipheriv(
            ALGORITHM,
            getEncryptionKey(),
            Buffer.from(ivHex, 'hex')
        );
        decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
        let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
    } catch (err) {
        console.error('❌ Error descifrando credencial:', err.message);
        return '';
    }
}

/**
 * Genera códigos criptográficos aleatorios seguros (ideal para placas QR /p/:codigo)
 */
function generateSecureCode(bytes = 9) {
    return crypto.randomBytes(bytes).toString('base64url');
}

/**
 * Convierte un nombre de tienda en un slug limpio para URL (/c/veterinaria-huellitas)
 */
function slugify(texto = '') {
    return String(texto)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50) || `tienda-${generateSecureCode(4).toLowerCase()}`;
}

/**
 * Escapa caracteres peligrosos antes de usar $regex en MongoDB (previene ReDoS)
 */
function escapeRegex(texto = '') {
    return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
    encryptText,
    decryptText,
    generateSecureCode,
    slugify,
    escapeRegex
};