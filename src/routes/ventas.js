const router = require('express').Router();
const { borrarConPapelera } = require('../utils/papelera');
const { Venta, Precio, Cliente } = require('../models');
const { errorHttp, responderError, registrarMovimiento, revertirReferencia, reemplazarMovimiento } = require('../utils/inventario');
const { textoOpcional } = require('../utils/texto');
const { positivo } = require('../utils/validar');
const { idLocalDe, yaGuardado, esRepetido } = require('../utils/idLocal');
const { conEstado, abonadoPorVenta, cuentasPorCobrar, pesos } = require('../utils/cobros');
const { Abono } = require('../models');

/** `fiada` del cuerpo: true, false o undefined (no vino). Otro valor → 400. */
function leerFiada(b) {
  if (b.fiada === undefined || b.fiada === null) return undefined;
  if (typeof b.fiada !== 'boolean') throw errorHttp(400, 'Indica si la venta está pagada o pendiente por pagar');
  return b.fiada;
}

const { aKg, precioPorLibra } = require('../utils/unidades');
const { Types } = require('mongoose');
const { Producto } = require('../models');
const { semanaDeFecha } = require('../utils/semana');
const { precioQuesoDe } = require('../utils/precios');

router.get('/', async (req, res) => {
  try {
    const { limit = 50, desde, hasta, clienteId } = req.query;
    const filter = { usuarioId: req.usuarioId };
    if (desde || hasta) {
      filter.fecha = {};
      if (desde) filter.fecha.$gte = new Date(desde);
      if (hasta) filter.fecha.$lte = new Date(hasta);
    }
    if (clienteId) filter.clienteId = clienteId;
    const ventas = await Venta.find(filter).sort({ fecha: -1, createdAt: -1 }).limit(Number(limit));
    // Cada venta con su estado de cobro: abonado, saldo (lo que falta) y pagada; y sus kg (libras ÷ 2)
    res.json({ ok: true, data: (await conEstado(req.usuarioId, ventas)).map(v => ({ ...v, kg: Math.round(aKg(v.cantidad, v.unidad) * 1000) / 1000 })) });
  } catch (e) {
    responderError(res, e);
  }
});

// GET /api/ventas/por-cobrar?fecha=yyyy-MM-dd — cuentas por cobrar: ventas fiadas con saldo (la más antigua
// primero, con sus abonos y los días que llevan), lo que debe cada cliente y el total.
router.get('/por-cobrar', async (req, res) => {
  try {
    const hoy = req.query.fecha ? new Date(req.query.fecha) : new Date();
    res.json({ ok: true, data: await cuentasPorCobrar(req.usuarioId, Number.isNaN(hoy.getTime()) ? new Date() : hoy) });
  } catch (e) {
    responderError(res, e);
  }
});

// GET /api/ventas/precio-sugerido?fecha=yyyy-MM-dd&tipoVenta=mayorista|libras&unidad=kg|libras&productoId=
// El precio que la app pone sola en una venta: el minorista o el mayorista de la semana de la venta, en la unidad
// elegida (por libra = por kg ÷ 2, redondeado); sin precio de la semana, el del producto (solo minorista).
// Responde { precio (o null), origen: 'semana'|'producto'|null, semana }. Lo usa el panel web.
router.get('/precio-sugerido', async (req, res) => {
  try {
    const { fecha, tipoVenta, unidad, productoId } = req.query;
    const dia = fecha ? new Date(fecha) : new Date();
    if (Number.isNaN(dia.getTime())) throw errorHttp(400, 'Fecha inválida');
    const { semana, anio } = semanaDeFecha(dia);
    const mayorista = tipoVenta === 'mayorista';
    const queso = await precioQuesoDe(req.usuarioId, semana, anio);
    const deLaSemana = mayorista ? queso?.precioMayoristaPorKg : queso?.precioPorKg;
    let delProducto = null;
    if (!mayorista && productoId && Types.ObjectId.isValid(productoId)) {
      const p = await Producto.findOne({ _id: productoId, usuarioId: req.usuarioId }).select('precioPorKg').lean();
      if (p?.precioPorKg > 0) delProducto = p.precioPorKg;
    }
    const porKg = deLaSemana ?? delProducto;
    const precio = porKg == null ? null : (unidad === 'libras' ? precioPorLibra(porKg) : Math.round(porKg));
    res.json({ ok: true, data: { precio, origen: deLaSemana != null ? 'semana' : (delProducto != null ? 'producto' : null), semana, anio } });
  } catch (e) {
    responderError(res, e);
  }
});

// POST /api/ventas
// { fecha, tipoVenta: mayorista|libras, cliente, clienteId, productoId, cantidad, unidad: kg|libras, precioUnitario }
// Con productoId, la cantidad se descuenta del inventario (falla si no hay stock suficiente).
router.post('/', async (req, res) => {
  let idLocal;
  try {
    // Reenvío de una venta hecha sin internet que ya se guardó: se devuelve la misma (no se duplica)
    idLocal = idLocalDe(req);
    const previa = await yaGuardado(Venta, req, idLocal);
    if (previa) return res.json({ ok: true, repetido: true, data: (await conEstado(req.usuarioId, [previa]))[0] });
    const { fecha, tipoVenta, clienteId, productoId, unidad } = req.body;
    const fiada = leerFiada(req.body) === true;
    if (fiada && !clienteId) throw errorHttp(400, 'Para una venta pendiente por pagar, elige el cliente');
    if (!tipoVenta) throw errorHttp(400, 'Elige el tipo de venta (mayorista o minorista)');
    const cantidad = positivo(req.body.cantidad, 'cantidad');
    const precioUnitario = positivo(req.body.precioUnitario, 'precioUnitario');

    let cliente = textoOpcional(req.body.cliente);
    if (clienteId) {
      const c = await Cliente.findOne({ _id: clienteId, usuarioId: req.usuarioId });
      if (!c) throw errorHttp(404, 'Cliente no encontrado');
      cliente = c.nombre;
    }

    const hoy = new Date(fecha || Date.now());
    const precioActivo = await Precio.findOne({
      usuarioId: req.usuarioId,
      fechaInicio: { $lte: hoy },
      fechaFin: { $gte: hoy },
      activo: true
    });

    const totalVenta = parseFloat((cantidad * precioUnitario).toFixed(2));
    const venta = await Venta.create({
      usuarioId: req.usuarioId,
      fecha: fecha || new Date(),
      tipoVenta, cliente, cantidad, unidad, precioUnitario, totalVenta,
      clienteId: clienteId || undefined,
      productoId: productoId || undefined,
      precioRef: precioActivo?._id,
      idLocal,
      // Solo se guarda si es fiada (las pagadas quedan como siempre, sin el campo)
      fiada: fiada || undefined
    });

    if (productoId) {
      const kg = aKg(cantidad, unidad);
      try {
        await registrarMovimiento(req.usuarioId, {
          productoId, tipo: 'SALIDA', cantidadKg: -kg,
          motivo: 'Venta' + (cliente ? ` a ${cliente}` : ''),
          referencia: venta._id, fecha: venta.fecha
        });
      } catch (e) {
        // Sin stock suficiente: la venta no queda registrada
        await venta.deleteOne();
        throw e;
      }
    }
    res.status(201).json({ ok: true, data: (await conEstado(req.usuarioId, [venta]))[0] });
  } catch (e) {
    if (esRepetido(e)) {
      const previa = await yaGuardado(Venta, req, idLocal);
      if (previa) return res.json({ ok: true, repetido: true, data: (await conEstado(req.usuarioId, [previa]))[0] });
    }
    responderError(res, e);
  }
});

// PUT /api/ventas/:id  (mismos datos que POST) — corrige una venta. El inventario se ajusta:
// vuelve el queso de la venta anterior y sale el de la corregida (si no alcanza el stock, no cambia nada).
router.put('/:id', async (req, res) => {
  try {
    const venta = await Venta.findOne({ _id: req.params.id, usuarioId: req.usuarioId });
    if (!venta) throw errorHttp(404, 'Venta no encontrada');
    const b = req.body;
    if (b.tipoVenta !== undefined) venta.tipoVenta = b.tipoVenta;
    if (b.unidad !== undefined) venta.unidad = b.unidad;
    if (b.fecha) venta.fecha = new Date(b.fecha);
    if (b.cantidad !== undefined) venta.cantidad = positivo(b.cantidad, 'cantidad');
    if (b.precioUnitario !== undefined) venta.precioUnitario = positivo(b.precioUnitario, 'precioUnitario');
    if (b.clienteId !== undefined || b.cliente !== undefined) {
      let cliente = textoOpcional(b.cliente);
      venta.clienteId = undefined;
      if (b.clienteId) {
        const c = await Cliente.findOne({ _id: b.clienteId, usuarioId: req.usuarioId });
        if (!c) throw errorHttp(404, 'Cliente no encontrado');
        cliente = c.nombre;
        venta.clienteId = c._id;
      }
      venta.cliente = cliente;
    }
    if (b.productoId !== undefined) venta.productoId = b.productoId || undefined;
    venta.totalVenta = parseFloat((venta.cantidad * venta.precioUnitario).toFixed(2));

    // Pagada / pendiente por pagar, sin romper los abonos que ya tiene
    const fiada = leerFiada(b);
    const abonado = (await abonadoPorVenta(req.usuarioId, [venta._id])).get(String(venta._id)) || 0;
    if (fiada === false && abonado > 0) {
      throw errorHttp(400, `Esta venta ya tiene abonos por ${pesos(abonado)}: para dejarla pagada, registra un abono por lo que falta`);
    }
    if (fiada !== undefined) venta.fiada = fiada ? true : undefined;
    if (venta.fiada && !venta.clienteId) throw errorHttp(400, 'Para una venta pendiente por pagar, elige el cliente');
    if (venta.fiada && venta.totalVenta < abonado - 0.005) {
      throw errorHttp(400, `Ya te abonaron ${pesos(abonado)}: el total de la venta no puede quedar en menos`);
    }
    await venta.validate();

    await reemplazarMovimiento(req.usuarioId, venta._id, venta.productoId && {
      productoId: venta.productoId, tipo: 'SALIDA',
      cantidadKg: -aKg(venta.cantidad, venta.unidad),
      motivo: 'Venta' + (venta.cliente ? ` a ${venta.cliente}` : ''), fecha: venta.fecha
    });
    await venta.save();
    res.json({ ok: true, data: (await conEstado(req.usuarioId, [venta]))[0] });
  } catch (e) {
    responderError(res, e);
  }
});

// DELETE /api/ventas/:id  (si descontó inventario, el queso vuelve al stock)
router.delete('/:id', async (req, res) => {
  try {
    const venta = await Venta.findOne({ _id: req.params.id, usuarioId: req.usuarioId });
    if (!venta) return res.json({ ok: true });
    // Queda una copia en la papelera (30 días) para "Deshacer" o restaurarla; sus abonos van con ella
    const abonos = await Abono.find({ usuarioId: req.usuarioId, ventaId: venta._id }).lean();
    const papeleraId = await borrarConPapelera(req.usuarioId, 'venta', venta, abonos.length ? { abonos } : undefined);
    if (abonos.length) await Abono.deleteMany({ usuarioId: req.usuarioId, ventaId: venta._id });
    await revertirReferencia(req.usuarioId, venta._id);
    res.json({ ok: true, papeleraId, data: { papeleraId } });
  } catch (e) {
    responderError(res, e);
  }
});

module.exports = router;
