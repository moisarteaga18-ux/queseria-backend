const router = require('express').Router();
const { Descuento, Ganadero, Liquidacion, PrecioLeche } = require('../models');
const { errorHttp, responderError } = require('../utils/inventario');
const { rangoSemana, semanaDeFecha, DIA_MS } = require('../utils/semana');
const { textoOpcional } = require('../utils/texto');
const { borrarConPapelera, validarSemanaAbierta } = require('../utils/papelera');

const TIPOS = ['adelanto', 'prestamo', 'leche_rechazada', 'otro'];
const redondear = (n) => Math.round(n * 100) / 100;

/**
 * Fecha de un descuento elegido por semana (la regla de la app): hoy si cae en esa semana; si la semana es
 * futura, su viernes; si ya pasó, su jueves. [hoy] = el día del usuario (yyyy-MM-dd).
 */
function fechaParaSemana(semana, anio, hoyTexto) {
  const { inicio, fin } = rangoSemana(semana, anio);
  const h = hoyTexto ? new Date(hoyTexto) : new Date();
  if (Number.isNaN(h.getTime())) throw errorHttp(400, 'Fecha inválida');
  const hoy = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), h.getUTCDate()));
  if (hoy < inicio) return inicio;
  if (hoy > fin) return new Date(fin.getTime() + 1 - DIA_MS);
  return hoy;
}

/**
 * Para mostrar: nombre del ganadero, el valor que descuenta (la leche rechazada al precio del litro de su semana,
 * como la liquidación; sin precio = null) y si su semana ya está pagada a ese ganadero (no se puede borrar).
 */
async function paraMostrar(usuarioId, lista) {
  if (!lista.length) return [];
  const semanas = lista.map(d => ({ d, ...semanaDeFecha(new Date(d.fecha)) }));
  const claves = [...new Map(semanas.map(x => [`${x.anio}-${x.semana}`, { semana: x.semana, anio: x.anio }])).values()];
  const [ganaderos, precios, pagadas] = await Promise.all([
    Ganadero.find({ usuarioId, _id: { $in: [...new Set(lista.map(d => String(d.ganaderoId)))] } }).select('nombre').lean(),
    PrecioLeche.find({ usuarioId, $or: claves }).select('semana anio precioLitro').lean(),
    Liquidacion.find({ usuarioId, estado: 'pagado', $or: claves }).select('semana anio ganaderoId numero').lean()
  ]);
  const nombre = Object.fromEntries(ganaderos.map(g => [String(g._id), g.nombre]));
  const precio = Object.fromEntries(precios.map(p => [`${p.anio}-${p.semana}`, p.precioLitro]));
  const pagada = Object.fromEntries(pagadas.map(l => [`${l.anio}-${l.semana}-${l.ganaderoId}`, l.numero]));
  return semanas.map(({ d, semana, anio }) => {
    const json = d.toJSON ? d.toJSON() : d;
    const p = precio[`${anio}-${semana}`];
    const rechazada = d.tipo === 'leche_rechazada';
    return {
      ...json, semana, anio,
      nombreGanadero: nombre[String(d.ganaderoId)] ?? null,
      precioLitro: rechazada ? (p ?? null) : null,
      valorDescuento: rechazada ? (p != null && d.litros ? redondear(d.litros * p) : null) : Number(d.valor || 0),
      liquidacionPagada: pagada[`${anio}-${semana}-${d.ganaderoId}`] ?? null
    };
  });
}

// GET /api/descuentos?ganaderoId=&semana=&anio=
router.get('/', async (req, res) => {
  try {
    const filtro = { usuarioId: req.usuarioId };
    if (req.query.ganaderoId) filtro.ganaderoId = req.query.ganaderoId;
    if (req.query.semana && req.query.anio) {
      const { inicio, fin } = rangoSemana(Number(req.query.semana), Number(req.query.anio));
      filtro.fecha = { $gte: inicio, $lte: fin };
    }
    const lista = await Descuento.find(filtro).sort({ fecha: -1, createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 200, 2000));
    // ?detalle=true (panel web): con nombre, valor que descuenta y si la semana ya está pagada
    res.json({ ok: true, data: req.query.detalle === 'true' ? await paraMostrar(req.usuarioId, lista) : lista });
  } catch (e) {
    responderError(res, e);
  }
});

// POST /api/descuentos  { ganaderoId, fecha, tipo, valor, litros, descripcion }
// En vez de fecha se puede enviar { semana, anio, hoy }: la semana en que se descuenta (ver fechaParaSemana).
// leche_rechazada se registra en litros (se valoriza al precio del litro de la semana).
router.post('/', async (req, res) => {
  try {
    const { ganaderoId, tipo } = req.body;
    if (!TIPOS.includes(tipo)) throw errorHttp(400, 'Tipo de descuento inválido');
    const ganadero = await Ganadero.findOne({ _id: ganaderoId, usuarioId: req.usuarioId });
    if (!ganadero) throw errorHttp(404, 'Ganadero no encontrado');

    const porSemana = !req.body.fecha && req.body.semana != null && req.body.anio != null;
    if (porSemana && !(Number(req.body.semana) >= 1 && Number(req.body.semana) <= 53 && Number(req.body.anio) > 2000)) throw errorHttp(400, 'Semana inválida');
    const fecha = porSemana ? fechaParaSemana(Number(req.body.semana), Number(req.body.anio), req.body.hoy)
      : (req.body.fecha ? new Date(req.body.fecha) : new Date());
    if (Number.isNaN(fecha.getTime())) throw errorHttp(400, 'Fecha inválida');
    const valor = Number(req.body.valor || 0);
    const litros = Number(req.body.litros || 0);
    if (tipo === 'leche_rechazada' ? !(litros > 0) : !(valor > 0)) {
      throw errorHttp(400, tipo === 'leche_rechazada' ? 'Ingresa los litros rechazados' : 'Ingresa el valor');
    }
    await validarSemanaAbierta(req.usuarioId, ganadero._id, fecha);

    const descuento = await Descuento.create({
      usuarioId: req.usuarioId,
      ganaderoId: ganadero._id,
      fecha, tipo,
      valor: tipo === 'leche_rechazada' ? 0 : valor,
      litros: tipo === 'leche_rechazada' ? litros : undefined,
      descripcion: textoOpcional(req.body.descripcion)
    });
    res.status(201).json({ ok: true, data: descuento });
  } catch (e) {
    responderError(res, e);
  }
});

// DELETE /api/descuentos/:id
router.delete('/:id', async (req, res) => {
  try {
    const descuento = await Descuento.findOne({ _id: req.params.id, usuarioId: req.usuarioId });
    if (!descuento) return res.json({ ok: true });
    await validarSemanaAbierta(req.usuarioId, descuento.ganaderoId, descuento.fecha);
    // Queda una copia en la papelera (30 días) para "Deshacer" o restaurarlo
    const papeleraId = await borrarConPapelera(req.usuarioId, 'descuento', descuento);
    res.json({ ok: true, papeleraId, data: { papeleraId } });
  } catch (e) {
    responderError(res, e);
  }
});

module.exports = router;
