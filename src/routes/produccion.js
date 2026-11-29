const router = require('express').Router();
const { Produccion } = require('../models');
const { errorHttp, responderError, registrarMovimiento, revertirReferencia, reemplazarMovimiento } = require('../utils/inventario');
const { borrarConPapelera } = require('../utils/papelera');
const { textoOpcional } = require('../utils/texto');
const { positivo } = require('../utils/validar');
const { idLocalDe, yaGuardado, esRepetido } = require('../utils/idLocal');
const { LIBRAS_POR_KG, librasPorLata } = require('../utils/unidades');
const { DIA_MS } = require('../utils/semana');

/** Filtro por fechas ?desde=&hasta= (yyyy-MM-dd, hasta incluido). Fecha inválida → 400. */
function filtroFechas(usuarioId, { desde, hasta }) {
  const filtro = { usuarioId };
  const dia = (t) => {
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) throw errorHttp(400, 'Fecha inválida');
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  };
  if (desde || hasta) {
    filtro.fecha = {};
    if (desde) filtro.fecha.$gte = dia(desde);
    if (hasta) filtro.fecha.$lt = new Date(dia(hasta).getTime() + DIA_MS);
  }
  return filtro;
}

const r2 = (n) => Math.round(n * 100) / 100;

// GET /api/produccion?limit=30&desde=&hasta= — cada registro trae también `libras` (kg × 2)
router.get('/', async (req, res) => {
  try {
    const { limit = 30 } = req.query;
    const registros = await Produccion.find(filtroFechas(req.usuarioId, req.query))
      .sort({ fecha: -1, createdAt: -1 }).limit(Number(limit));
    res.json({ ok: true, data: registros.map(r => ({ ...r.toJSON(), libras: r2(r.kgProducidos * LIBRAS_POR_KG) })) });
  } catch (e) {
    responderError(res, e);
  }
});

// GET /api/produccion/resumen?desde=&hasta= — totales del periodo: litros, kg, libras y libras por lata
// (el rendimiento del total, no el promedio de los días). Lo usa el panel web.
router.get('/resumen', async (req, res) => {
  try {
    const registros = await Produccion.find(filtroFechas(req.usuarioId, req.query)).select('litrosUsados kgProducidos').lean();
    const litrosUsados = r2(registros.reduce((s, r) => s + r.litrosUsados, 0));
    const kgProducidos = r2(registros.reduce((s, r) => s + r.kgProducidos, 0));
    res.json({
      ok: true,
      data: { registros: registros.length, litrosUsados, kgProducidos, libras: r2(kgProducidos * LIBRAS_POR_KG), rendimiento: librasPorLata(kgProducidos, litrosUsados) }
    });
  } catch (e) {
    responderError(res, e);
  }
});

// POST /api/produccion  { fecha, litrosUsados, kgProducidos, observaciones, productoId }
// Con productoId, el queso producido se suma al inventario de ese producto.
router.post('/', async (req, res) => {
  let idLocal;
  try {
    // Reenvío de un registro hecho sin internet que ya se guardó: se devuelve el mismo (no se duplica)
    idLocal = idLocalDe(req);
    const previo = await yaGuardado(Produccion, req, idLocal);
    if (previo) return res.json({ ok: true, repetido: true, data: previo });
    const { fecha, observaciones, productoId } = req.body;
    // D-17: antes solo se comprobaba que no vinieran vacíos y se aceptaban negativos
    const litrosUsados = positivo(req.body.litrosUsados, 'litrosUsados');
    const kgProducidos = positivo(req.body.kgProducidos, 'kgProducidos');
    const registro = await Produccion.create({
      usuarioId: req.usuarioId,
      fecha: fecha || new Date(),
      litrosUsados, kgProducidos, observaciones,
      productoId: productoId || undefined,
      idLocal
    });
    if (productoId) {
      try {
        await registrarMovimiento(req.usuarioId, {
          productoId, tipo: 'ENTRADA', cantidadKg: Number(kgProducidos),
          motivo: 'Producción', referencia: registro._id, fecha: registro.fecha
        });
      } catch (e) {
        await registro.deleteOne();
        throw e;
      }
    }
    res.status(201).json({ ok: true, data: registro });
  } catch (e) {
    if (esRepetido(e)) {
      const previo = await yaGuardado(Produccion, req, idLocal);
      if (previo) return res.json({ ok: true, repetido: true, data: previo });
    }
    responderError(res, e);
  }
});

// PUT /api/produccion/:id  { fecha, litrosUsados, kgProducidos, observaciones, productoId }
// Corrige una producción: el inventario se ajusta (sale lo anterior y entra lo nuevo) y el
// rendimiento se recalcula. Merma, Reportes y Ganancias se calculan al consultarlos.
router.put('/:id', async (req, res) => {
  try {
    const registro = await Produccion.findOne({ _id: req.params.id, usuarioId: req.usuarioId });
    if (!registro) throw errorHttp(404, 'Producción no encontrada');
    const { fecha, litrosUsados, kgProducidos, observaciones } = req.body;
    if (litrosUsados !== undefined) registro.litrosUsados = positivo(litrosUsados, 'litrosUsados');
    if (kgProducidos !== undefined) registro.kgProducidos = positivo(kgProducidos, 'kgProducidos');
    if (fecha) registro.fecha = new Date(fecha);
    if (observaciones !== undefined) registro.observaciones = textoOpcional(observaciones);
    // productoId: null o "" = ya no se suma al inventario
    if (req.body.productoId !== undefined) registro.productoId = req.body.productoId || undefined;

    await reemplazarMovimiento(req.usuarioId, registro._id, registro.productoId && {
      productoId: registro.productoId, tipo: 'ENTRADA', cantidadKg: registro.kgProducidos,
      motivo: 'Producción', fecha: registro.fecha
    });
    await registro.save(); // recalcula el rendimiento
    res.json({ ok: true, data: registro });
  } catch (e) {
    responderError(res, e);
  }
});

// DELETE /api/produccion/:id  (si sumó al inventario, se descuenta)
router.delete('/:id', async (req, res) => {
  try {
    const registro = await Produccion.findOne({ _id: req.params.id, usuarioId: req.usuarioId });
    if (!registro) return res.json({ ok: true });
    // Queda una copia en la papelera (30 días) para "Deshacer" o restaurarlo
    const papeleraId = await borrarConPapelera(req.usuarioId, 'produccion', registro);
    await revertirReferencia(req.usuarioId, registro._id);
    res.json({ ok: true, papeleraId, data: { papeleraId } });
  } catch (e) {
    responderError(res, e);
  }
});

module.exports = router;
