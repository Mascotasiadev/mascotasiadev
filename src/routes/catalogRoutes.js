const express = require('express');
const router = express.Router();
const CatalogItem = require('../models/CatalogItem');
const Tenant = require('../models/Tenant');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');

function parsearSinonimos(raw) {
    if (Array.isArray(raw)) {
        return raw.map(s => String(s).trim()).filter(Boolean).slice(0, 15);
    }
    if (typeof raw === 'string') {
        return raw.split(',').map(s => s.trim()).filter(Boolean).slice(0, 15);
    }
    return [];
}

// 1. LISTAR CATÁLOGO DEL NEGOCIO
router.get('/', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) {
            return res.status(400).json({ success: false, message: 'Falta tenantId.' });
        }

        const filtro = { tenantId: req.tenantId };
        if (req.query.modulo) filtro.modulo = String(req.query.modulo);
        if (req.query.tipo) filtro.tipo = String(req.query.tipo);
        if (req.query.soloActivos === 'true') filtro.activo = true;

        const items = await CatalogItem.find(filtro).sort({ modulo: 1, nombre: 1 }).lean();
        res.status(200).json({ success: true, count: items.length, data: items });
    } catch (error) {
        console.error('❌ Error listando catálogo:', error.message);
        res.status(500).json({ success: false, message: 'Error consultando catálogo.' });
    }
});

// 2. CREAR SERVICIO O PRODUCTO EN MONGODB
router.post('/', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) {
            return res.status(400).json({ success: false, message: 'Falta tenantId.' });
        }

        const {
            tipo,
            modulo,
            sku,
            nombre,
            sinonimos,
            descripcionCorta,
            requisitosPrevios,
            precio,
            costoCompra,
            impuestoAplicable,
            requiereCita,
            duracionMinutos,
            comisionPorcentaje,
            inventario,
            notasInternas
        } = req.body;

        const modulosValidos = ['veterinaria', 'spa', 'shop', 'guarderia'];
        if (!nombre || !modulosValidos.includes(modulo) || precio === undefined || Number(precio) < 0) {
            return res.status(400).json({ success: false, message: 'Completa nombre, módulo válido y precio.' });
        }

        const esProducto = tipo === 'producto' || modulo === 'shop';
        const inv = inventario || {};

        const nuevoItem = await CatalogItem.create({
            tenantId: req.tenantId,
            tipo: esProducto ? 'producto' : 'servicio',
            modulo,
            sku: String(sku || '').trim(),
            nombre: String(nombre).trim(),
            sinonimos: parsearSinonimos(sinonimos),
            descripcionCorta: String(descripcionCorta || '').trim(),
            requisitosPrevios: String(requisitosPrevios || '').trim(),
            precio: Number(precio),
            costoCompra: Number(costoCompra) || 0,
            impuestoAplicable: impuestoAplicable !== undefined ? Boolean(impuestoAplicable) : modulo !== 'veterinaria',
            requiereCita: requiereCita !== undefined ? Boolean(requiereCita) : !esProducto,
            duracionMinutos: Math.max(5, Math.min(480, parseInt(duracionMinutos, 10) || 30)),
            comisionPorcentaje: Math.max(0, Math.min(100, Number(comisionPorcentaje) || 0)),
            inventario: {
                controlarStock: Boolean(inv.controlarStock || esProducto),
                stockActual: Number(inv.stockActual) || 0,
                stockMinimo: Number(inv.stockMinimo) || 3,
                esFraccionado: Boolean(inv.esFraccionado),
                pesoPorBultoGramos: Number(inv.pesoPorBultoGramos) || 0,
                gramosDisponibles: Number(inv.gramosDisponibles) || 0,
                precioPorKilo: Number(inv.precioPorKilo) || 0,
                fechaVencimientoLote: inv.fechaVencimientoLote ? new Date(inv.fechaVencimientoLote) : null,
                proveedorNombre: String(inv.proveedorNombre || '').trim()
            },
            notasInternas: String(notasInternas || '').trim(),
            activo: true
        });

        res.status(201).json({ success: true, message: 'Ítem guardado en MongoDB.', data: nuevoItem });
    } catch (error) {
        console.error('❌ Error creando CatalogItem:', error.message);
        res.status(500).json({ success: false, message: 'Error guardando en el catálogo.' });
    }
});

// 3. EDITAR SERVICIO O PRODUCTO
router.put('/:id', requireAuth, requireRole('superadmin', 'admin_tienda', 'veterinario'), resolveTenantScope, async (req, res) => {
    try {
        const item = await CatalogItem.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!item) {
            return res.status(404).json({ success: false, message: 'Ítem no encontrado en este negocio.' });
        }

        const camposSimples = [
            'tipo', 'modulo', 'sku', 'nombre', 'descripcionCorta',
            'requisitosPrevios', 'notasInternas'
        ];
        camposSimples.forEach(campo => {
            if (req.body[campo] !== undefined) item[campo] = String(req.body[campo]).trim();
        });

        if (req.body.sinonimos !== undefined) item.sinonimos = parsearSinonimos(req.body.sinonimos);
        if (req.body.precio !== undefined) item.precio = Math.max(0, Number(req.body.precio));
        if (req.body.costoCompra !== undefined) item.costoCompra = Math.max(0, Number(req.body.costoCompra));
        if (req.body.impuestoAplicable !== undefined) item.impuestoAplicable = Boolean(req.body.impuestoAplicable);
        if (req.body.requiereCita !== undefined) item.requiereCita = Boolean(req.body.requiereCita);
        if (req.body.duracionMinutos !== undefined) item.duracionMinutos = Math.max(5, Math.min(480, parseInt(req.body.duracionMinutos, 10) || 30));
        if (req.body.comisionPorcentaje !== undefined) item.comisionPorcentaje = Math.max(0, Math.min(100, Number(req.body.comisionPorcentaje) || 0));
        if (req.body.activo !== undefined) item.activo = Boolean(req.body.activo);

        if (req.body.inventario && typeof req.body.inventario === 'object') {
            item.inventario = { ...item.inventario.toObject(), ...req.body.inventario };
        }

        await item.save();
        res.status(200).json({ success: true, message: 'Ítem actualizado.', data: item });
    } catch (error) {
        console.error('❌ Error editando CatalogItem:', error.message);
        res.status(500).json({ success: false, message: 'Error actualizando catálogo.' });
    }
});

// 4. ELIMINAR SERVICIO O PRODUCTO
router.delete('/:id', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        const eliminado = await CatalogItem.findOneAndDelete({ _id: req.params.id, tenantId: req.tenantId });
        if (!eliminado) {
            return res.status(404).json({ success: false, message: 'Ítem no encontrado.' });
        }
        res.status(200).json({ success: true, message: 'Ítem eliminado correctamente.' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error eliminando ítem.' });
    }
});

// 5. PLANTILLAS RÁPIDAS DE ARRANQUE (1 CLIC SEGÚN PAÍS Y MÓDULOS ACTIVOS)
router.post('/seed-defaults', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        const tenant = await Tenant.findOne({ tenantId: req.tenantId }).lean();
        if (!tenant) return res.status(404).json({ success: false, message: 'Negocio no encontrado.' });

        const esCO = tenant.pais === 'CO';
        const m = tenant.modulos || { vet: true, spa: true, shop: true };
        const sugeridos = [];

        if (m.vet) {
            sugeridos.push(
                {
                    tipo: 'servicio', modulo: 'veterinaria', nombre: 'Consulta Veterinaria General',
                    sinonimos: ['consulta', 'chequeo', 'revisión', 'médico'],
                    descripcionCorta: 'Valoración clínica completa, toma de temperatura, peso y plan de cuidados.',
                    precio: esCO ? 55000 : 18, impuestoAplicable: false, requiereCita: true, duracionMinutos: 30
                },
                {
                    tipo: 'servicio', modulo: 'veterinaria', nombre: 'Vacunación Anual / Refuerzo',
                    sinonimos: ['vacuna', 'múltiple', 'antirrábica', 'triple felina'],
                    descripcionCorta: 'Aplicación de vacuna con revisión clínica previa y registro en carnet digital.',
                    requisitosPrevios: 'La mascota debe estar sana y desparasitada recientemente.',
                    precio: esCO ? 65000 : 16, impuestoAplicable: false, requiereCita: true, duracionMinutos: 20
                },
                {
                    tipo: 'servicio', modulo: 'veterinaria', nombre: 'Desparasitación Interna',
                    sinonimos: ['desparasitante', 'purga', 'parásitos'],
                    descripcionCorta: 'Control antiparasitario dosificado según peso actual.',
                    precio: esCO ? 30000 : 8, impuestoAplicable: false, requiereCita: true, duracionMinutos: 15
                }
            );
        }

        if (m.spa) {
            sugeridos.push(
                {
                    tipo: 'servicio', modulo: 'spa', nombre: 'Baño y Secado Raza Pequeña (hasta 10kg)',
                    sinonimos: ['baño pequeño', 'baño mini', 'baño yorkie', 'baño poodle'],
                    descripcionCorta: 'Baño con champú hipoalergénico, secado, corte de uñas y limpieza de oídos.',
                    precio: esCO ? 45000 : 14, impuestoAplicable: true, requiereCita: true, duracionMinutos: 60, comisionPorcentaje: 40
                },
                {
                    tipo: 'servicio', modulo: 'spa', nombre: 'Baño y Corte Completo Raza Mediana (11-25kg)',
                    sinonimos: ['baño mediano', 'peluquería mediana', 'corte de pelo'],
                    descripcionCorta: 'Baño, cepillado profundo, corte estético según raza, uñas y perfume suave.',
                    requisitosPrevios: 'Avisar si presenta nudos severos o sensibilidad en piel.',
                    precio: esCO ? 70000 : 22, impuestoAplicable: true, requiereCita: true, duracionMinutos: 90, comisionPorcentaje: 40
                },
                {
                    tipo: 'servicio', modulo: 'spa', nombre: 'Baño y Deslanado Raza Grande (+25kg)',
                    sinonimos: ['baño grande', 'deslanado', 'husky', 'golden', 'pastor'],
                    descripcionCorta: 'Baño profundo con eliminación de pelo muerto, secado industrial y perfilado.',
                    precio: esCO ? 95000 : 30, impuestoAplicable: true, requiereCita: true, duracionMinutos: 120, comisionPorcentaje: 40
                }
            );
        }

        if (m.shop) {
            sugeridos.push(
                {
                    tipo: 'producto', modulo: 'shop', sku: 'ALI-BULTO-20K', nombre: 'Alimento Balanceado Adulto (Bulto 20kg / Al Peso)',
                    sinonimos: ['concentrado', 'croquetas', 'comida perro', 'kilo'],
                    descripcionCorta: 'Disponible por bulto sellado o fraccionado por kilos/libras.',
                    precio: esCO ? 240000 : 62, costoCompra: esCO ? 185000 : 48, impuestoAplicable: false, requiereCita: false,
                    inventario: { controlarStock: true, stockActual: 5, stockMinimo: 2, esFraccionado: true, pesoPorBultoGramos: 20000, gramosDisponibles: 20000, precioPorKilo: esCO ? 14000 : 3.8 }
                },
                {
                    tipo: 'producto', modulo: 'shop', sku: 'ANT-PUL-01', nombre: 'Tableta Antipulgas y Garrapatas',
                    sinonimos: ['antipulgas', 'nexgard', 'simparica', 'bravecto', 'garrapatas'],
                    descripcionCorta: 'Protección masticable contra pulgas y garrapatas según peso.',
                    precio: esCO ? 68000 : 18, costoCompra: esCO ? 50000 : 13, impuestoAplicable: false, requiereCita: false,
                    inventario: { controlarStock: true, stockActual: 10, stockMinimo: 3 }
                }
            );
        }

        let creados = 0;
        for (const item of sugeridos) {
            const yaExiste = await CatalogItem.findOne({ tenantId: req.tenantId, nombre: item.nombre });
            if (!yaExiste) {
                await CatalogItem.create({ tenantId: req.tenantId, ...item });
                creados++;
            }
        }

        res.status(201).json({
            success: true,
            message: creados > 0
                ? `Se cargaron ${creados} servicios/productos base listos para editar.`
                : 'Ya tenías cargados los servicios base sugeridos.',
            creados
        });
    } catch (error) {
        console.error('❌ Error cargando plantillas:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando servicios sugeridos.' });
    }
});

module.exports = router;