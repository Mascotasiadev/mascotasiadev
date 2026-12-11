const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();
const Sale = require('../models/Sale');
const CashShift = require('../models/CashShift');
const CatalogItem = require('../models/CatalogItem');
const Tenant = require('../models/Tenant');
const User = require('../models/User');
const { requireAuth, requireRole, resolveTenantScope } = require('../middleware/auth');
const { registrarAuditoria } = require('../utils/audit');

function redondear(num, esCO = false) {
    if (esCO) return Math.round(Number(num || 0));
    return Math.round(Number(num || 0) * 100) / 100;
}

function generarNumeroRecibo() {
    const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' })
        .format(new Date())
        .replace(/-/g, '');
    const sufijo = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `V-${fecha}-${sufijo}`;
}

async function calcularResumenTurnoEnVivo(shift) {
    const esCO = shift.moneda === 'COP';
    const ventas = await Sale.find({
        tenantId: shift.tenantId,
        shiftId: shift._id,
        estado: 'completada'
    }).select('total metodoPago').lean();

    let ventasEfectivo = 0;
    let ventasTransferencia = 0;
    let ventasTarjeta = 0;
    let ventasOtros = 0;

    for (const v of ventas) {
        if (v.metodoPago === 'efectivo') ventasEfectivo += v.total;
        else if (v.metodoPago === 'transferencia') ventasTransferencia += v.total;
        else if (v.metodoPago === 'tarjeta') ventasTarjeta += v.total;
        else ventasOtros += v.total;
    }

    let totalIngresosExtra = 0;
    let totalEgresos = 0;
    for (const m of shift.movimientos || []) {
        if (m.tipo === 'ingreso_extra') totalIngresosExtra += m.monto;
        if (m.tipo === 'egreso') totalEgresos += m.monto;
    }

    const totalVentas = ventasEfectivo + ventasTransferencia + ventasTarjeta + ventasOtros;
    const efectivoEsperado = (shift.montoInicial || 0) + ventasEfectivo + totalIngresosExtra - totalEgresos;

    return {
        cantidadVentas: ventas.length,
        ventasEfectivo: redondear(ventasEfectivo, esCO),
        ventasTransferencia: redondear(ventasTransferencia, esCO),
        ventasTarjeta: redondear(ventasTarjeta, esCO),
        ventasOtros: redondear(ventasOtros, esCO),
        totalVentas: redondear(totalVentas, esCO),
        totalIngresosExtra: redondear(totalIngresosExtra, esCO),
        totalEgresos: redondear(totalEgresos, esCO),
        efectivoEsperado: redondear(efectivoEsperado, esCO)
    };
}

// =========================================================================
// 1. ESTADO ACTUAL DE CAJA + EQUIPO PARA COMISIONES
// =========================================================================
router.get('/bootstrap', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const [turnoAbierto, equipo, ultimasVentas] = await Promise.all([
            CashShift.findOne({ tenantId: req.tenantId, estado: 'abierta' }).sort({ fechaApertura: -1 }).lean(),
            User.find({ tenantId: req.tenantId, activo: true })
                .select('_id nombre rol comisionPorcentaje')
                .sort({ nombre: 1 })
                .lean(),
            Sale.find({ tenantId: req.tenantId })
                .sort({ createdAt: -1 })
                .limit(40)
                .lean()
        ]);

        let resumenEnVivo = null;
        if (turnoAbierto) {
            resumenEnVivo = await calcularResumenTurnoEnVivo(turnoAbierto);
        }

        res.status(200).json({
            success: true,
            data: {
                turnoAbierto,
                resumenEnVivo,
                equipo,
                ultimasVentas
            }
        });
    } catch (error) {
        console.error('❌ Error cargando POS bootstrap:', error.message);
        res.status(500).json({ success: false, message: 'Error cargando estado de Caja POS.' });
    }
});

// =========================================================================
// 2. ABRIR TURNO DE CAJA
// =========================================================================
router.post('/shifts/open', requireAuth, requireRole('superadmin', 'admin_tienda', 'recepcion_caja'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const yaAbierta = await CashShift.findOne({ tenantId: req.tenantId, estado: 'abierta' });
        if (yaAbierta) {
            return res.status(400).json({ success: false, message: 'Ya existe una caja abierta en este negocio. Ciérrala antes de abrir otra.' });
        }

        const tenant = await Tenant.findOne({ tenantId: req.tenantId }).select('pais').lean();
        const esCO = tenant?.pais === 'CO';
        const montoInicial = Math.max(0, redondear(Number(req.body.montoInicial) || 0, esCO));

        const turno = await CashShift.create({
            tenantId: req.tenantId,
            estado: 'abierta',
            moneda: esCO ? 'COP' : 'USD',
            abiertaPorId: req.user._id,
            abiertaPorNombre: req.user.nombre,
            fechaApertura: new Date(),
            montoInicial
        });

        await registrarAuditoria(req, {
            accion: 'CASH_SHIFT_OPENED',
            detalles: { shiftId: turno._id, montoInicial, moneda: turno.moneda }
        });

        const resumenEnVivo = await calcularResumenTurnoEnVivo(turno);
        res.status(201).json({ success: true, message: 'Caja abierta correctamente.', data: { turno, resumenEnVivo } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error abriendo caja.' });
    }
});

// =========================================================================
// 3. REGISTRAR MOVIMIENTO DE CAJA CHICA (INGRESO EXTRA O EGRESO)
// =========================================================================
router.post('/shifts/movement', requireAuth, requireRole('superadmin', 'admin_tienda', 'recepcion_caja'), resolveTenantScope, async (req, res) => {
    try {
        const turno = await CashShift.findOne({ tenantId: req.tenantId, estado: 'abierta' });
        if (!turno) {
            return res.status(400).json({ success: false, message: 'Debes abrir la caja antes de registrar movimientos.' });
        }

        const tipo = req.body.tipo;
        const esCO = turno.moneda === 'COP';
        const monto = redondear(Number(req.body.monto) || 0, esCO);
        const motivo = String(req.body.motivo || '').trim().slice(0, 180);

        if (!['ingreso_extra', 'egreso'].includes(tipo) || monto <= 0 || !motivo) {
            return res.status(400).json({ success: false, message: 'Indica tipo, monto mayor a 0 y motivo del movimiento.' });
        }

        turno.movimientos.push({
            tipo,
            monto,
            motivo,
            registradoPor: req.user.nombre,
            fecha: new Date()
        });
        await turno.save();

        await registrarAuditoria(req, {
            accion: 'CASH_MOVEMENT_ADDED',
            detalles: { tipo, monto, motivo }
        });

        const resumenEnVivo = await calcularResumenTurnoEnVivo(turno);
        res.status(201).json({ success: true, message: 'Movimiento registrado en caja.', data: { turno, resumenEnVivo } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error registrando movimiento de caja.' });
    }
});

// =========================================================================
// 4. CIERRE DE CAJA (ARQUEO Y DIFERENCIA AUTOMÁTICA)
// =========================================================================
router.post('/shifts/close', requireAuth, requireRole('superadmin', 'admin_tienda', 'recepcion_caja'), resolveTenantScope, async (req, res) => {
    try {
        const turno = await CashShift.findOne({ tenantId: req.tenantId, estado: 'abierta' });
        if (!turno) {
            return res.status(400).json({ success: false, message: 'No hay ninguna caja abierta para cerrar.' });
        }

        const esCO = turno.moneda === 'COP';
        const efectivoContado = Math.max(0, redondear(Number(req.body.efectivoContado) || 0, esCO));
        const notasCierre = String(req.body.notasCierre || '').trim().slice(0, 300);

        const resumen = await calcularResumenTurnoEnVivo(turno);
        const diferencia = redondear(efectivoContado - resumen.efectivoEsperado, esCO);

        turno.estado = 'cerrada';
        turno.cerradaPorId = req.user._id;
        turno.cerradaPorNombre = req.user.nombre;
        turno.fechaCierre = new Date();
        turno.notasCierre = notasCierre;
        turno.resumenCierre = {
            ...resumen,
            efectivoContado,
            diferencia
        };

        await turno.save();

        await registrarAuditoria(req, {
            accion: 'CASH_SHIFT_CLOSED',
            detalles: {
                shiftId: turno._id,
                totalVentas: resumen.totalVentas,
                efectivoEsperado: resumen.efectivoEsperado,
                efectivoContado,
                diferencia
            }
        });

        res.status(200).json({ success: true, message: 'Cierre de caja completado.', data: turno });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error cerrando caja.' });
    }
});

// =========================================================================
// 5. HISTORIAL DE CIERRES DE CAJA
// =========================================================================
router.get('/shifts/history', requireAuth, requireRole('superadmin', 'admin_tienda', 'recepcion_caja'), resolveTenantScope, async (req, res) => {
    try {
        const historial = await CashShift.find({ tenantId: req.tenantId, estado: 'cerrada' })
            .sort({ fechaCierre: -1 })
            .limit(30)
            .lean();
        res.status(200).json({ success: true, data: historial });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error cargando historial de cierres.' });
    }
});

// =========================================================================
// 6. ABRIR 1 BULTO MANUALMENTE PARA VENTA A GRANEL (POR GRAMOS)
// =========================================================================
router.post('/inventory/:itemId/open-bag', requireAuth, requireRole('superadmin', 'admin_tienda', 'recepcion_caja'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.itemId)) {
            return res.status(400).json({ success: false, message: 'ID de producto inválido.' });
        }

        const item = await CatalogItem.findOne({ _id: req.params.itemId, tenantId: req.tenantId, activo: true });
        if (!item || item.tipo !== 'producto' || !item.inventario?.esFraccionado) {
            return res.status(400).json({ success: false, message: 'Este producto no está configurado para venta fraccionada por gramos.' });
        }
        if ((item.inventario.stockActual || 0) < 1) {
            return res.status(400).json({ success: false, message: 'No hay bultos cerrados disponibles en stock.' });
        }
        const pesoBulto = Number(item.inventario.pesoPorBultoGramos || 0);
        if (pesoBulto <= 0) {
            return res.status(400).json({ success: false, message: 'Configura primero el peso del bulto en gramos desde Catálogo 360°.' });
        }

        item.inventario.stockActual -= 1;
        item.inventario.gramosDisponibles = Number(item.inventario.gramosDisponibles || 0) + pesoBulto;
        await item.save();

        await registrarAuditoria(req, {
            accion: 'INVENTORY_BAG_OPENED',
            detalles: { producto: item.nombre, gramosSumados: pesoBulto, bultosRestantes: item.inventario.stockActual }
        });

        res.status(200).json({
            success: true,
            message: `Bulto abierto: +${pesoBulto}g agregados a granel (${item.inventario.gramosDisponibles}g disponibles).`,
            data: item
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error abriendo bulto.' });
    }
});

// =========================================================================
// 7. REGISTRAR VENTA POS (PRECIOS E IVA 100% CALCULADOS EN SERVIDOR)
// =========================================================================
router.post('/sales', requireAuth, requireRole('superadmin', 'admin_tienda', 'recepcion_caja'), resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const turnoAbierto = await CashShift.findOne({ tenantId: req.tenantId, estado: 'abierta' });
        if (!turnoAbierto) {
            return res.status(400).json({ success: false, message: 'Debes abrir la caja antes de cobrar una venta.' });
        }

        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        if (rawItems.length === 0 || rawItems.length > 40) {
            return res.status(400).json({ success: false, message: 'Agrega al menos 1 ítem válido al carrito (máximo 40).' });
        }

        const tenant = await Tenant.findOne({ tenantId: req.tenantId }).select('pais').lean();
        const esCO = tenant?.pais === 'CO';
        const tasaIvaPais = esCO ? 19 : 15;
        const moneda = esCO ? 'COP' : 'USD';

        // Tope de descuento según rol (recepcion hasta 50%, admin hasta 100%)
        const maxDesc = ['superadmin', 'admin_tienda'].includes(req.user.rol) ? 100 : 50;
        const descuentoPorcentaje = Math.max(0, Math.min(maxDesc, Number(req.body.descuentoPorcentaje) || 0));

        // Cargar todos los CatalogItems y Users involucrados de una sola vez
        const itemIds = [...new Set(rawItems.map(i => String(i.catalogItemId || '')).filter(id => mongoose.Types.ObjectId.isValid(id)))];
        const profIds = [...new Set(rawItems.map(i => String(i.profesionalId || '')).filter(id => mongoose.Types.ObjectId.isValid(id)))];

        const [docsCatalogo, docsProfesionales] = await Promise.all([
            CatalogItem.find({ _id: { $in: itemIds }, tenantId: req.tenantId, activo: true }),
            profIds.length
                ? User.find({ _id: { $in: profIds }, tenantId: req.tenantId }).select('_id nombre comisionPorcentaje').lean()
                : Promise.resolve([])
        ]);

        const mapCatalogo = new Map(docsCatalogo.map(d => [d._id.toString(), d]));
        const mapProf = new Map(docsProfesionales.map(u => [u._id.toString(), u]));

        const itemsProcesados = [];
        const docsModificados = new Set();

        // Validar y descontar en memoria primero (evita descuentos parciales si una línea falla)
        for (const reqItem of rawItems) {
            const cat = mapCatalogo.get(String(reqItem.catalogItemId || ''));
            if (!cat) {
                return res.status(400).json({ success: false, message: 'Uno de los productos/servicios ya no existe en el catálogo.' });
            }

            const modoVenta = reqItem.modoVenta === 'gramos' ? 'gramos' : 'unidad';
            let cantidad = 1;
            let gramosVendidos = 0;
            let precioUnitarioBase = Number(cat.precio || 0);
            let subtotalLinea = 0;

            if (modoVenta === 'gramos') {
                if (cat.tipo !== 'producto' || !cat.inventario?.esFraccionado) {
                    return res.status(400).json({ success: false, message: `"${cat.nombre}" no está habilitado para venta por gramos.` });
                }
                gramosVendidos = Math.round(Number(reqItem.gramos || 0));
                if (!Number.isFinite(gramosVendidos) || gramosVendidos < 10 || gramosVendidos > 100000) {
                    return res.status(400).json({ success: false, message: `Cantidad en gramos inválida para "${cat.nombre}" (mínimo 10 g).` });
                }

                const precioPorKilo = Number(cat.inventario.precioPorKilo || 0);
                if (precioPorKilo <= 0) {
                    return res.status(400).json({ success: false, message: `Configura el "Precio x Kilo" de "${cat.nombre}" en Catálogo 360°.` });
                }

                // Auto-apertura de bultos cerrados si no alcanzan los gramos abiertos
                let gramosDisp = Number(cat.inventario.gramosDisponibles || 0);
                let bultosCerrados = Number(cat.inventario.stockActual || 0);
                const pesoBulto = Number(cat.inventario.pesoPorBultoGramos || 0);

                while (gramosDisp < gramosVendidos && bultosCerrados > 0 && pesoBulto > 0) {
                    bultosCerrados -= 1;
                    gramosDisp += pesoBulto;
                }

                if (gramosDisp < gramosVendidos) {
                    return res.status(400).json({
                        success: false,
                        message: `Stock insuficiente en gramos para "${cat.nombre}". Disponibles: ${gramosDisp} g.`
                    });
                }

                cat.inventario.stockActual = bultosCerrados;
                cat.inventario.gramosDisponibles = gramosDisp - gramosVendidos;
                docsModificados.add(cat);

                cantidad = 1;
                precioUnitarioBase = precioPorKilo;
                subtotalLinea = redondear((gramosVendidos / 1000) * precioPorKilo, esCO);
            } else {
                cantidad = Math.round(Number(reqItem.cantidad || 1));
                if (!Number.isFinite(cantidad) || cantidad < 1 || cantidad > 999) {
                    return res.status(400).json({ success: false, message: `Cantidad inválida para "${cat.nombre}".` });
                }

                if (cat.tipo === 'producto' && cat.inventario?.controlarStock) {
                    const disp = Number(cat.inventario.stockActual || 0);
                    if (disp < cantidad) {
                        return res.status(400).json({
                            success: false,
                            message: `Stock insuficiente para "${cat.nombre}". Disponibles: ${disp} unidades.`
                        });
                    }
                    cat.inventario.stockActual = disp - cantidad;
                    docsModificados.add(cat);
                }

                subtotalLinea = redondear(precioUnitarioBase * cantidad, esCO);
            }

            // Aplicar descuento proporcional a la línea para IVA y comisiones exactas
            const factorDesc = 1 - (descuentoPorcentaje / 100);
            const baseNetaLinea = redondear(subtotalLinea * factorDesc, esCO);
            const tasaAplicada = cat.impuestoAplicable ? tasaIvaPais : 0;
            const ivaLinea = cat.impuestoAplicable ? redondear(baseNetaLinea * (tasaAplicada / 100), esCO) : 0;
            const totalLinea = redondear(baseNetaLinea + ivaLinea, esCO);

            // Comisión de groomer / veterinario (sobre base neta sin IVA)
            const prof = reqItem.profesionalId ? mapProf.get(String(reqItem.profesionalId)) : null;
            const comPct = prof ? Number(prof.comisionPorcentaje || 0) : 0;
            const comMonto = (prof && comPct > 0) ? redondear(baseNetaLinea * (comPct / 100), esCO) : 0;

            itemsProcesados.push({
                catalogItemId: cat._id,
                nombre: cat.nombre,
                tipo: cat.tipo || 'servicio',
                modulo: cat.modulo || 'shop',
                modoVenta,
                cantidad,
                gramosVendidos,
                precioUnitarioBase,
                impuestoAplicable: Boolean(cat.impuestoAplicable),
                tasaIva: tasaAplicada,
                subtotalLinea,
                ivaLinea,
                totalLinea,
                profesionalId: prof ? prof._id : null,
                profesionalNombre: prof ? prof.nombre : '',
                comisionPorcentaje: comPct,
                comisionMonto: comMonto
            });
        }

        const subtotal = redondear(itemsProcesados.reduce((acc, it) => acc + it.subtotalLinea, 0), esCO);
        const descuentoMonto = redondear(subtotal * (descuentoPorcentaje / 100), esCO);
        const ivaTotal = redondear(itemsProcesados.reduce((acc, it) => acc + it.ivaLinea, 0), esCO);
        const total = redondear(itemsProcesados.reduce((acc, it) => acc + it.totalLinea, 0), esCO);

        const metodoPago = ['efectivo', 'transferencia', 'tarjeta', 'otros'].includes(req.body.metodoPago)
            ? req.body.metodoPago
            : 'efectivo';
        const montoRecibido = metodoPago === 'efectivo'
            ? Math.max(total, redondear(Number(req.body.montoRecibido) || total, esCO))
            : total;
        const vuelto = metodoPago === 'efectivo' ? redondear(Math.max(0, montoRecibido - total), esCO) : 0;

        // Guardar inventario actualizado primero
        for (const doc of docsModificados) {
            await doc.save();
        }

        const venta = await Sale.create({
            tenantId: req.tenantId,
            shiftId: turnoAbierto._id,
            numeroRecibo: generarNumeroRecibo(),
            petId: mongoose.Types.ObjectId.isValid(req.body.petId) ? req.body.petId : null,
            clienteNombre: String(req.body.clienteNombre || 'Consumidor Final').trim().slice(0, 100) || 'Consumidor Final',
            clienteTelefono: String(req.body.clienteTelefono || '').replace(/[^\d+]/g, '').slice(0, 30),
            nombreMascota: String(req.body.nombreMascota || '').trim().slice(0, 60),
            items: itemsProcesados,
            moneda,
            subtotal,
            descuentoPorcentaje,
            descuentoMonto,
            ivaTotal,
            total,
            metodoPago,
            montoRecibido,
            vuelto,
            referenciaPago: String(req.body.referenciaPago || '').trim().slice(0, 80),
            notas: String(req.body.notas || '').trim().slice(0, 240),
            cajeroId: req.user._id,
            cajeroNombre: req.user.nombre,
            estado: 'completada'
        });

        const resumenEnVivo = await calcularResumenTurnoEnVivo(turnoAbierto);
        res.status(201).json({
            success: true,
            message: `Venta ${venta.numeroRecibo} registrada con éxito.`,
            data: { venta, resumenEnVivo }
        });
    } catch (error) {
        console.error('❌ Error registrando venta POS:', error.message);
        res.status(500).json({ success: false, message: 'Error procesando cobro.' });
    }
});

// =========================================================================
// 8. ANULAR VENTA (SOLO ADMIN/SUPERADMIN · DEVUELVE STOCK Y AUDITA)
// =========================================================================
router.post('/sales/:id/void', requireAuth, requireRole('superadmin', 'admin_tienda'), resolveTenantScope, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: 'ID de venta inválido.' });
        }

        const venta = await Sale.findOne({ _id: req.params.id, tenantId: req.tenantId });
        if (!venta) return res.status(404).json({ success: false, message: 'Venta no encontrada.' });
        if (venta.estado === 'anulada') {
            return res.status(400).json({ success: false, message: 'Esta venta ya fue anulada.' });
        }

        const motivo = String(req.body.motivo || 'Anulación administrativa').trim().slice(0, 200);

        // Restaurar inventario (unidades o gramos)
        for (const it of venta.items || []) {
            if (it.tipo !== 'producto') continue;
            const cat = await CatalogItem.findOne({ _id: it.catalogItemId, tenantId: req.tenantId });
            if (!cat || !cat.inventario) continue;

            if (it.modoVenta === 'gramos' && it.gramosVendidos > 0) {
                cat.inventario.gramosDisponibles = Number(cat.inventario.gramosDisponibles || 0) + it.gramosVendidos;
                await cat.save();
            } else if (cat.inventario.controlarStock) {
                cat.inventario.stockActual = Number(cat.inventario.stockActual || 0) + it.cantidad;
                await cat.save();
            }
        }

        venta.estado = 'anulada';
        venta.anuladaPor = req.user.nombre;
        venta.motivoAnulacion = motivo;
        venta.anuladaEn = new Date();
        await venta.save();

        await registrarAuditoria(req, {
            accion: 'SALE_VOIDED',
            detalles: { numeroRecibo: venta.numeroRecibo, total: venta.total, motivo }
        });

        res.status(200).json({ success: true, message: `Venta ${venta.numeroRecibo} anulada e inventario restaurado.`, data: venta });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error anulando venta.' });
    }
});

// =========================================================================
// 9. REPORTE DE COMISIONES DE GROOMERS Y VETERINARIOS POR RANGO DE FECHAS
// =========================================================================
router.get('/commissions', requireAuth, resolveTenantScope, async (req, res) => {
    try {
        if (!req.tenantId) return res.status(400).json({ success: false, message: 'Falta tenantId.' });

        const hoy = new Date();
        const inicioMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
        const desde = req.query.desde && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.desde))
            ? new Date(`${req.query.desde}T00:00:00-05:00`)
            : inicioMes;
        const hasta = req.query.hasta && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.hasta))
            ? new Date(`${req.query.hasta}T23:59:59-05:00`)
            : new Date();

        const ventas = await Sale.find({
            tenantId: req.tenantId,
            estado: 'completada',
            createdAt: { $gte: desde, $lte: hasta },
            'items.profesionalId': { $ne: null }
        }).select('numeroRecibo createdAt moneda items').lean();

        const esAdmin = ['superadmin', 'admin_tienda', 'recepcion_caja'].includes(req.user.rol);
        const miId = req.user._id.toString();

        const mapa = new Map();
        for (const v of ventas) {
            const esCO = v.moneda === 'COP';
            for (const it of v.items || []) {
                if (!it.profesionalId) continue;
                const pid = it.profesionalId.toString();
                if (!esAdmin && pid !== miId) continue;

                if (!mapa.has(pid)) {
                    mapa.set(pid, {
                        profesionalId: pid,
                        profesionalNombre: it.profesionalNombre || 'Miembro',
                        serviciosRealizados: 0,
                        baseGenerada: 0,
                        totalComision: 0,
                        detalle: []
                    });
                }
                const reg = mapa.get(pid);
                reg.serviciosRealizados += 1;
                reg.baseGenerada = redondear(reg.baseGenerada + it.subtotalLinea, esCO);
                reg.totalComision = redondear(reg.totalComision + (it.comisionMonto || 0), esCO);
                reg.detalle.push({
                    fecha: v.createdAt,
                    numeroRecibo: v.numeroRecibo,
                    servicio: it.nombre,
                    base: it.subtotalLinea,
                    porcentaje: it.comisionPorcentaje,
                    comision: it.comisionMonto
                });
            }
        }

        const resumen = Array.from(mapa.values()).sort((a, b) => b.totalComision - a.totalComision);
        res.status(200).json({ success: true, data: resumen });
    } catch (error) {
        console.error('❌ Error calculando comisiones:', error.message);
        res.status(500).json({ success: false, message: 'Error consultando comisiones.' });
    }
});

module.exports = router;