const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();
const Pet = require('../models/Pet');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');
const { registrarAuditoria } = require('../utils/audit');
const {
    estaCloudinaryConfigurado,
    subirArchivoCloudinary,
    eliminarArchivoCloudinary
} = require('../utils/cloudinary');

const CATEGORIAS_VALIDAS = ['hemograma', 'quimica', 'uroanalisis', 'coprologico', 'radiografia', 'ecografia', 'citologia', 'otro'];
const ESTADOS_VALIDOS = ['pendiente', 'normal', 'alterado', 'critico'];
const MAX_LOCAL_WEBP_CHARS = 135000; // ~100 KB en base64 si aún no hay Cloudinary

// =========================================================================
// 1. CONSULTAR MODO DE ALMACENAMIENTO (CLOUDINARY vs WEBP LOCAL)
// =========================================================================
router.get('/status', requireAuth, (req, res) => {
    res.status(200).json({
        success: true,
        cloudinaryEnabled: estaCloudinaryConfigurado()
    });
});

// =========================================================================
// 2. REGISTRAR EXAMEN DE LABORATORIO O IMAGEN DIAGNÓSTICA
// =========================================================================
router.post('/:petId', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.petId)) {
            return res.status(400).json({ success: false, message: 'ID de mascota inválido.' });
        }

        const pet = await Pet.findOne({ _id: req.params.petId, tenantId: req.tenantId, activo: true });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada en esta clínica.' });

        if ((pet.laboratorio || []).length >= 80) {
            return res.status(400).json({ success: false, message: 'Límite máximo de 80 exámenes por paciente alcanzado.' });
        }

        const {
            fecha,
            categoria,
            titulo,
            laboratorioExterno,
            estado,
            resultadoResumen,
            interpretacion,
            visibleEnCarnet,
            archivoDataUri,
            archivoNombre
        } = req.body;

        if (!titulo || !String(titulo).trim()) {
            return res.status(400).json({ success: false, message: 'Indica el título del examen o estudio.' });
        }

        let archivoUrl = '';
        let archivoPublicId = '';
        let archivoResourceType = '';
        let archivoTipo = 'ninguno';

        const rawData = String(archivoDataUri || '').trim();
        if (rawData) {
            const esImg = rawData.startsWith('data:image/webp;base64,')
                || rawData.startsWith('data:image/jpeg;base64,')
                || rawData.startsWith('data:image/png;base64,');
            const esPdf = rawData.startsWith('data:application/pdf;base64,');

            if (!esImg && !esPdf) {
                return res.status(400).json({
                    success: false,
                    message: 'Formato no permitido. Solo se aceptan imágenes JPG, PNG, WebP o documentos PDF.'
                });
            }

            if (estaCloudinaryConfigurado()) {
                const subida = await subirArchivoCloudinary({
                    dataUri: rawData,
                    folder: `mascotasiadev/${req.tenantId}/labs`
                });
                if (!subida.uploaded) {
                    return res.status(502).json({
                        success: false,
                        message: 'No se pudo subir el archivo a Cloudinary. Verifica las llaves o intenta nuevamente.'
                    });
                }
                archivoUrl = subida.url;
                archivoPublicId = subida.publicId;
                archivoResourceType = subida.resourceType === 'raw' ? 'raw' : 'image';
                archivoTipo = esPdf ? 'pdf' : 'imagen';
            } else {
                if (esPdf) {
                    return res.status(400).json({
                        success: false,
                        message: 'Los adjuntos PDF requieren activar Cloudinary. Por ahora puedes adjuntar una foto/captura del resultado (JPG/PNG/WebP) o pegar los valores en texto.'
                    });
                }
                if (rawData.length > MAX_LOCAL_WEBP_CHARS) {
                    return res.status(400).json({
                        success: false,
                        message: 'La imagen supera el tamaño máximo en modo local (~100 KB). Reduce el tamaño o vuelve a seleccionarla.'
                    });
                }
                archivoUrl = rawData;
                archivoTipo = 'imagen';
            }
        }

        let fechaExam = new Date();
        if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) {
            const parsed = new Date(`${fecha}T12:00:00-05:00`);
            if (!isNaN(parsed.getTime())) fechaExam = parsed;
        }

        pet.laboratorio.unshift({
            fecha: fechaExam,
            categoria: CATEGORIAS_VALIDAS.includes(categoria) ? categoria : 'otro',
            titulo: String(titulo).trim().slice(0, 140),
            laboratorioExterno: String(laboratorioExterno || '').trim().slice(0, 100),
            estado: ESTADOS_VALIDOS.includes(estado) ? estado : 'normal',
            resultadoResumen: String(resultadoResumen || '').trim().slice(0, 1500),
            interpretacion: String(interpretacion || '').trim().slice(0, 800),
            archivoUrl,
            archivoPublicId,
            archivoResourceType,
            archivoTipo,
            archivoNombre: String(archivoNombre || '').trim().slice(0, 120),
            visibleEnCarnet: visibleEnCarnet !== false,
            veterinarioNombre: req.user.nombre
        });

        await pet.save();

        await registrarAuditoria(req, {
            accion: 'LAB_EXAM_CREATED',
            detalles: { mascota: pet.nombre, titulo: String(titulo).trim(), archivoTipo, visibleEnCarnet: visibleEnCarnet !== false }
        });

        res.status(201).json({
            success: true,
            message: 'Examen guardado en la ficha del paciente.',
            data: pet
        });
    } catch (error) {
        console.error('❌ Error registrando examen:', error.message);
        res.status(500).json({ success: false, message: 'Error guardando examen de laboratorio.' });
    }
});

// =========================================================================
// 3. ACTUALIZAR VISIBILIDAD EN CARNET O ESTADO DEL EXAMEN
// =========================================================================
router.patch('/:petId/:examId', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.petId) || !mongoose.Types.ObjectId.isValid(req.params.examId)) {
            return res.status(400).json({ success: false, message: 'IDs inválidos.' });
        }

        const pet = await Pet.findOne({ _id: req.params.petId, tenantId: req.tenantId, activo: true });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        const exam = pet.laboratorio.id(req.params.examId);
        if (!exam) return res.status(404).json({ success: false, message: 'Examen no encontrado.' });

        if (req.body.visibleEnCarnet !== undefined) exam.visibleEnCarnet = Boolean(req.body.visibleEnCarnet);
        if (req.body.estado && ESTADOS_VALIDOS.includes(req.body.estado)) exam.estado = req.body.estado;
        if (req.body.resultadoResumen !== undefined) exam.resultadoResumen = String(req.body.resultadoResumen).trim().slice(0, 1500);
        if (req.body.interpretacion !== undefined) exam.interpretacion = String(req.body.interpretacion).trim().slice(0, 800);

        await pet.save();

        await registrarAuditoria(req, {
            accion: 'LAB_EXAM_UPDATED',
            detalles: { mascota: pet.nombre, titulo: exam.titulo, visibleEnCarnet: exam.visibleEnCarnet }
        });

        res.status(200).json({
            success: true,
            message: exam.visibleEnCarnet ? 'Examen visible en el Carnet Digital.' : 'Examen oculto del Carnet Digital.',
            data: pet
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error actualizando examen.' });
    }
});

// =========================================================================
// 4. ELIMINAR EXAMEN (LIMPIA CLOUDINARY SI APLICA)
// =========================================================================
router.delete('/:petId/:examId', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.petId) || !mongoose.Types.ObjectId.isValid(req.params.examId)) {
            return res.status(400).json({ success: false, message: 'IDs inválidos.' });
        }

        const pet = await Pet.findOne({ _id: req.params.petId, tenantId: req.tenantId, activo: true });
        if (!pet) return res.status(404).json({ success: false, message: 'Mascota no encontrada.' });

        const exam = pet.laboratorio.id(req.params.examId);
        if (!exam) return res.status(404).json({ success: false, message: 'Examen no encontrado.' });

        const tituloBorrado = exam.titulo;
        const publicId = exam.archivoPublicId;
        const resourceType = exam.archivoResourceType || 'image';

        exam.deleteOne();
        await pet.save();

        if (publicId) {
            await eliminarArchivoCloudinary(publicId, resourceType).catch(() => {});
        }

        await registrarAuditoria(req, {
            accion: 'LAB_EXAM_DELETED',
            detalles: { mascota: pet.nombre, titulo: tituloBorrado }
        });

        res.status(200).json({ success: true, message: 'Examen eliminado.', data: pet });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error eliminando examen.' });
    }
});

router.use((req, res) => {
    res.status(404).json({ success: false, message: 'Ruta de laboratorio no encontrada.' });
});

module.exports = router;
