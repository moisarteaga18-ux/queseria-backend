// Reportes por semana (como la app): "Semana N vs. semana N−1", "Semana por semana" (8 semanas hasta la elegida,
// con totales; tocar una la elige) y un gráfico de ventas y leche. Todas las cifras vienen del servidor
// (GET /resumen/semanas?hasta=, las mismas cuentas por lote que Ganancias); aquí solo se restan para la diferencia.
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { tarjeta } from '../comun.mjs';
import { irASemana } from '../semana.mjs';

const SVG = 'http://www.w3.org/2000/svg';
function svg(etiqueta, attrs = {}, ...hijos) {
  const e = document.createElementNS(SVG, etiqueta);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const h of hijos.flat()) if (h != null) e.append(typeof h === 'string' ? document.createTextNode(h) : h);
  return e;
}

const textoMerma = (s) => (s.mermaKg != null ? F.kg(s.mermaKg) : s.mermaPendiente ? 'Por registrar' : '—');

// Conceptos de la comparación. [bueno] = 1 si subir es bueno para el negocio, −1 si subir es malo.
const CONCEPTOS = [
  { nombre: 'Leche recibida', valor: s => s.litrosLeche, texto: n => F.litros(n), bueno: 1 },
  { nombre: 'Valor de la leche', valor: s => s.costoLeche, texto: n => F.moneda(n), bueno: -1 },
  { nombre: 'Queso producido', valor: s => s.kgProducidos, texto: n => F.kg(n), bueno: 1 },
  { nombre: 'Queso vendido', valor: s => s.kgVendidos, texto: n => F.kg(n), bueno: 1 },
  { nombre: 'Ventas', valor: s => s.ingresos, texto: n => F.moneda(n), bueno: 1 },
  { nombre: 'Por cobrar', valor: s => s.porCobrar, texto: n => F.moneda(n), bueno: -1 },
  { nombre: 'Lb por lata', valor: s => s.librasPorLata, texto: n => F.numero(n, 2), bueno: 1 },
  { nombre: 'Merma', valor: s => s.mermaKg, texto: n => F.kg(n), bueno: -1, sinDato: textoMerma },
  { nombre: 'Valor de la merma', valor: s => s.valorMerma, texto: n => F.moneda(n), bueno: -1, sinDato: s => (s.mermaPendiente ? 'Por registrar' : '—') },
  { nombre: 'Ganancia', valor: s => s.ganancia, texto: n => F.moneda(n), bueno: 1, fuerte: true }
];

function diferencia(c, a, b) {
  const x = c.valor(a); const y = c.valor(b);
  if (x == null || y == null) return null;
  return Math.round((x - y) * 1000) / 1000;
}
function textoDiferencia(c, d) {
  if (d == null) return '—';
  if (Math.abs(d) < 0.0005) return '=';
  const t = c.texto(Math.abs(d));
  return `${d > 0 ? '▲' : '▼'} ${t}`;
}

/** Gráfico de barras: ventas (verde) y leche (dorado) por semana, con la línea de ganancia. */
function grafico(semanas, elegida) {
  const ancho = 760; const alto = 260; const izq = 70; const der = 10; const arriba = 16; const abajo = 34;
  // Escala con pasos redondos (1, 2 o 5 × 10^n)
  const alto0 = Math.max(1, ...semanas.flatMap(s => [s.ingresos, s.costoLeche, s.ganancia]));
  const bajo0 = Math.min(0, ...semanas.map(s => s.ganancia));
  const crudo = (alto0 - bajo0) / 4;
  const base = 10 ** Math.floor(Math.log10(crudo));
  const salto = [1, 2, 5, 10].map(m => m * base).find(v => v >= crudo);
  const max = Math.ceil(alto0 / salto) * salto;
  const min = Math.floor(bajo0 / salto) * salto;
  const y = (v) => arriba + (max - v) / (max - min) * (alto - arriba - abajo);
  const paso = (ancho - izq - der) / semanas.length;
  const barra = Math.min(26, paso / 3);
  const partes = [];
  for (let v = min; v <= max + salto / 2; v += salto) {
    partes.push(svg('line', { x1: izq, x2: ancho - der, y1: y(v), y2: y(v), class: 'g-rejilla' }),
      svg('text', { x: izq - 6, y: y(v) + 4, class: 'g-eje', 'text-anchor': 'end' }, F.moneda(v)));
  }
  partes.push(svg('line', { x1: izq, x2: ancho - der, y1: y(0), y2: y(0), class: 'g-cero' }));
  const puntos = [];
  semanas.forEach((s, i) => {
    const cx = izq + paso * i + paso / 2;
    const alta = (v) => Math.max(0, y(0) - y(Math.max(0, v)));
    if (s.semana === elegida.semana && s.anio === elegida.anio) partes.push(svg('rect', { x: izq + paso * i + 2, y: arriba - 8, width: paso - 4, height: alto - arriba - abajo + 12, rx: 8, class: 'g-elegida' }));
    partes.push(
      svg('rect', { x: cx - barra - 1, y: y(Math.max(0, s.ingresos)), width: barra, height: alta(s.ingresos), rx: 3, class: 'g-ventas' }, svg('title', {}, `Semana ${s.semana} · ventas ${F.moneda(s.ingresos)}`)),
      svg('rect', { x: cx + 1, y: y(Math.max(0, s.costoLeche)), width: barra, height: alta(s.costoLeche), rx: 3, class: 'g-leche' }, svg('title', {}, `Semana ${s.semana} · leche ${F.moneda(s.costoLeche)}`)),
      svg('text', { x: cx, y: alto - 12, class: 'g-eje', 'text-anchor': 'middle' }, `S${s.semana}`));
    puntos.push([cx, y(s.ganancia), s]);
  });
  partes.push(svg('polyline', { points: puntos.map(([a, b]) => `${a},${b}`).join(' '), class: 'g-ganancia' }));
  for (const [a, b, s] of puntos) partes.push(svg('circle', { cx: a, cy: b, r: 4, class: s.ganancia < 0 ? 'g-punto-rojo' : 'g-punto' }, svg('title', {}, `Semana ${s.semana} · ganancia ${F.moneda(s.ganancia)}`)));
  return el('div', { class: 'grafico' },
    svg('svg', { viewBox: `0 0 ${ancho} ${alto}`, role: 'img', 'aria-label': 'Ventas, leche y ganancia de las últimas semanas' }, partes),
    el('div', { class: 'leyenda' },
      el('span', { class: 'l-ventas' }, 'Ventas'), el('span', { class: 'l-leche' }, 'Valor de la leche'), el('span', { class: 'l-ganancia' }, 'Ganancia')));
}

export default {
  id: 'reportes',
  titulo: 'Reportes',
  usaSemana: true,
  async montar(zona, semana) {
    const lista = await api('GET', `/resumen/semanas?n=8&hasta=${F.soloFecha(semana.fin)}&fecha=${F.hoyIso()}`);
    // Sin las semanas vacías del principio (antes de empezar a usar la app)
    const primera = lista.findIndex(s => s.litrosLeche || s.ingresos || s.kgProducidos || s.costoLeche);
    const semanas = primera < 0 ? lista.slice(-2) : lista.slice(Math.min(primera, lista.length - 2));
    const actual = lista[lista.length - 1];
    const anterior = lista[lista.length - 2];

    const resumen = el('div', { class: 'tarjetas' },
      tarjeta(`Ganancia semana ${actual.semana}`, F.moneda(actual.ganancia), actual.completa ? 'semana completa' : 'se completa al terminar el viernes siguiente', actual.ganancia < 0 ? 'negativa' : ''),
      tarjeta('Ventas', F.moneda(actual.ingresos), `${F.kg(actual.kgVendidos)} vendidos`),
      tarjeta('Valor de la leche', F.moneda(actual.costoLeche), F.litros(actual.litrosLeche)),
      tarjeta('Merma', textoMerma(actual), actual.mermaPct != null ? `${F.numero(actual.mermaPct, 1)} % de lo que había` : actual.mermaPendiente ? 'regístrala en Merma' : 'semana sin cerrar', actual.mermaPendiente ? 'aviso' : ''));

    const zonaComparar = el('div');
    const zonaSemanas = el('div');
    vaciar(zona, resumen,
      el('h2', { class: 'subtitulo' }, `Semana ${actual.semana} vs. semana ${anterior.semana}`), zonaComparar,
      actual.revisar ? el('p', { class: 'nota-aviso' }, `⚠ ${actual.revisar}`) : null,
      el('h2', { class: 'subtitulo' }, 'Semana por semana'),
      el('p', { class: 'ayuda-seccion' }, 'Toca una semana para verla arriba. Ventas y ganancia cuentan el queso de cada semana (lo vendido el viernes sale primero del de la semana que cerró).'),
      zonaSemanas,
      el('h2', { class: 'subtitulo' }, 'Ventas, leche y ganancia'),
      grafico(semanas, actual));

    crearTabla(zonaComparar, {
      filas: CONCEPTOS,
      columnas: [
        { titulo: 'Concepto', valor: c => c.nombre, ancho: 170, clase: c => (c.fuerte ? 'fuerte' : '') },
        { titulo: `Sem. ${actual.semana}`, tipo: 'numero', valor: c => c.valor(actual), texto: c => (c.valor(actual) == null ? (c.sinDato?.(actual) ?? '—') : c.texto(c.valor(actual))), ancho: 140,
          clase: c => (c.valor(actual) == null && actual.mermaPendiente && c.sinDato ? 'ambar' : c.fuerte ? (actual.ganancia < 0 ? 'negativo' : 'positivo') : '') },
        { titulo: `Sem. ${anterior.semana}`, tipo: 'numero', valor: c => c.valor(anterior), texto: c => (c.valor(anterior) == null ? (c.sinDato?.(anterior) ?? '—') : c.texto(c.valor(anterior))), ancho: 140,
          clase: c => (c.valor(anterior) == null && anterior.mermaPendiente && c.sinDato ? 'ambar' : '') },
        { titulo: 'Diferencia', tipo: 'numero', valor: c => diferencia(c, actual, anterior), texto: c => textoDiferencia(c, diferencia(c, actual, anterior)), ancho: 150,
          clase: c => { const d = diferencia(c, actual, anterior); return !d ? '' : d * c.bueno > 0 ? 'positivo' : 'negativo'; } }
      ],
      conTotales: false,
      buscador: false,
      nombreExcel: () => `Reporte semana ${actual.semana} vs ${anterior.semana} ${actual.anio}`,
      hojaExcel: `Semana ${actual.semana} vs ${anterior.semana}`
    });

    crearTabla(zonaSemanas, {
      filas: [...semanas].reverse(),
      columnas: [
        { titulo: 'Semana', valor: s => `${s.semana} · ${F.fechaCorta(s.fechaInicio)} – ${F.fechaCorta(s.fechaFin)}`, ancho: 170 },
        { titulo: 'Leche (L)', tipo: 'numero', valor: s => s.litrosLeche, total: true, ancho: 95 },
        { titulo: 'Valor leche', tipo: 'moneda', valor: s => s.costoLeche, total: true, ancho: 120 },
        { titulo: 'Queso (kg)', tipo: 'numero', valor: s => s.kgProducidos, total: true, ancho: 95 },
        { titulo: 'Vendido (kg)', tipo: 'numero', valor: s => s.kgVendidos, total: true, ancho: 100 },
        { titulo: 'Ventas', tipo: 'moneda', valor: s => s.ingresos, total: true, ancho: 120 },
        { titulo: 'Por cobrar', tipo: 'moneda', valor: s => s.porCobrar, total: true, ancho: 110, clase: s => (s.porCobrar > 0 ? 'ambar' : '') },
        { titulo: 'Lb por lata', tipo: 'numero', decimales: 2, valor: s => s.librasPorLata, ancho: 90 },
        { titulo: 'Merma', tipo: 'numero', valor: s => s.mermaKg, texto: textoMerma, total: true, ancho: 110,
          clase: s => (s.mermaPendiente ? 'ambar' : ''), excel: { tipo: 'numero', valor: s => s.mermaKg } },
        { titulo: 'Valor merma', tipo: 'moneda', valor: s => s.valorMerma, total: true, ancho: 110 },
        { titulo: 'Ganancia', tipo: 'moneda', valor: s => s.ganancia, total: true, ancho: 130, clase: s => (s.ganancia < 0 ? 'negativo' : 'positivo') }
      ],
      marca: s => (s.semana === actual.semana && s.anio === actual.anio ? 'elegida' : null),
      alTocar: s => irASemana({ semana: s.semana, anio: s.anio }),
      buscador: false,
      nombreExcel: () => `Reporte 8 semanas hasta la ${actual.semana} ${actual.anio}`,
      hojaExcel: 'Semana por semana'
    });
  }
};
