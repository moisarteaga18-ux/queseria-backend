// Tabla tipo Excel del panel (como ui/common/Tabla.kt de la app): títulos fijos al bajar, primera columna fija
// al mover a los lados, filas alternadas, números a la derecha con punto de miles, fila de totales, buscador y
// "Descargar Excel". Los totales son solo la suma de las filas que se ven; los valores vienen del servidor.
import { el, vaciar } from './dom.mjs';
import * as F from './formato.mjs';
import { crearXlsx, nombreArchivo } from './excel.mjs';

const TEXTO_TIPO = {
  texto: (v) => (v == null || v === '' ? '—' : String(v)),
  numero: (v, c) => (v == null ? '—' : F.numero(v, c.decimales ?? 2)),
  moneda: (v) => (v == null ? '—' : F.moneda(v)),
  fecha: (v) => (v ? F.fechaCorta(v) : '—')
};

/** Filas que contienen todas las palabras buscadas (sin tildes ni mayúsculas) en alguna columna. */
export function filtrar(filas, columnas, busqueda) {
  const palabras = F.normalizar(busqueda).split(/\s+/).filter(Boolean);
  if (!palabras.length) return filas;
  return filas.filter(f => {
    const texto = F.normalizar(columnas.map(c => textoCelda(c, f)).join(' '));
    return palabras.every(p => texto.includes(p));
  });
}

export function textoCelda(c, fila) {
  if (c.texto) return c.texto(fila) ?? '—';
  return TEXTO_TIPO[c.tipo || 'texto'](c.valor(fila), c);
}

/** Suma de una columna numérica (null = la columna no lleva total). */
export function totalColumna(c, filas) {
  if (!c.total) return null;
  if (typeof c.total === 'function') return c.total(filas);
  const valores = filas.map(f => c.valor(f)).filter(v => typeof v === 'number' && isFinite(v));
  if (!valores.length) return null;
  return Math.round(valores.reduce((s, v) => s + v, 0) * 100) / 100;
}

/**
 * Tabla dentro de [contenedor]. columnas: [{ titulo, tipo, valor(fila), texto?(fila), total?: true|fn, ancho?,
 * clase?(fila), decimales? }]. Opciones: filas, alTocar(fila), marca(fila) → 'pendiente'|'aviso'|'error'|null,
 * nombreExcel, hojaExcel, vacio (texto si no hay filas), acciones (botones extra a la derecha del buscador).
 */
export function crearTabla(contenedor, { columnas, filas = [], alTocar, marca, nombreExcel, hojaExcel, vacio = 'No hay registros.', acciones = [], conTotales = true, buscador = true }) {
  let todas = filas;
  let busqueda = '';
  const caja = el('div', { class: 'tabla-caja' });
  const contador = el('span', { class: 'contador' });
  const entradaBuscar = buscador ? el('input', { type: 'search', class: 'buscador', placeholder: 'Buscar…', 'aria-label': 'Buscar en la tabla' }) : null;
  entradaBuscar?.addEventListener('input', () => { busqueda = entradaBuscar.value; pintar(); });
  const botonExcel = nombreExcel ? el('button', { class: 'boton secundario pequeno', onclick: descargar, title: 'Descargar esta tabla en Excel' }, '⬇ Descargar Excel') : null;

  vaciar(contenedor,
    el('div', { class: 'barra-tabla' }, entradaBuscar, contador, el('span', { class: 'espacio' }), ...acciones, botonExcel),
    caja);

  function visibles() { return filtrar(todas, columnas, busqueda); }

  function pintar() {
    const lista = visibles();
    contador.textContent = busqueda ? `${lista.length} de ${todas.length}` : `${todas.length} ${todas.length === 1 ? 'registro' : 'registros'}`;
    if (!todas.length) { vaciar(caja, el('p', { class: 'vacio' }, vacio)); return; }
    if (!lista.length) { vaciar(caja, el('p', { class: 'vacio' }, `Nada coincide con "${busqueda}".`)); return; }
    const numerica = (c) => c.tipo === 'numero' || c.tipo === 'moneda';
    const thead = el('thead', {}, el('tr', {}, columnas.map((c, i) =>
      el('th', { class: `${numerica(c) ? 'num' : ''}${i === 0 ? ' fija' : ''}`, style: c.ancho ? `min-width:${c.ancho}px` : null }, c.titulo))));
    const tbody = el('tbody', {}, lista.map(f => {
      const m = marca?.(f);
      return el('tr', {
        class: `${m ? `marca-${m}` : ''}${alTocar ? ' tocable' : ''}`,
        tabindex: alTocar ? 0 : null,
        onclick: alTocar ? () => alTocar(f) : null,
        onkeydown: alTocar ? (ev) => { if (ev.key === 'Enter') alTocar(f); } : null
      }, columnas.map((c, i) => el('td', {
        class: `${numerica(c) ? 'num' : ''}${i === 0 ? ' fija' : ''} ${c.clase?.(f) || ''}`.trim()
      }, textoCelda(c, f))));
    }));
    const hayTotales = conTotales && columnas.some(c => c.total);
    const tfoot = hayTotales ? el('tfoot', {}, el('tr', {}, columnas.map((c, i) => {
      const t = i === 0 ? (c.textoTotal || 'Total') : totalColumna(c, lista);
      const texto = i === 0 ? t : (t == null ? '' : (c.tipo === 'moneda' ? F.moneda(t) : F.numero(t, c.decimales ?? 2)));
      return el('td', { class: `${numerica(c) ? 'num' : ''}${i === 0 ? ' fija' : ''}` }, texto);
    }))) : null;
    vaciar(caja, el('table', { class: 'tabla' }, thead, tbody, tfoot));
  }

  function descargar() {
    const lista = visibles();
    const cols = columnas.map(c => ({ titulo: c.titulo, tipo: c.excel?.tipo || c.tipo || 'texto', ancho: Math.max(12, Math.round((c.ancho || 110) / 7)) }));
    const crudo = (c, f) => {
      if (c.excel?.valor) return c.excel.valor(f);
      const v = c.valor(f);
      if (c.tipo === 'numero' || c.tipo === 'moneda') return typeof v === 'number' ? v : null;
      if (c.tipo === 'fecha') return F.soloFecha(v);
      return c.texto ? c.texto(f) : v;
    };
    const totales = conTotales && columnas.some(c => c.total)
      ? columnas.map((c, i) => (i === 0 ? 'Total' : totalColumna(c, lista)))
      : null;
    const bytes = crearXlsx({ hoja: hojaExcel || 'Datos', columnas: cols, filas: lista.map(f => columnas.map(c => crudo(c, f))), totales });
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = el('a', { href: url, download: nombreArchivo(typeof nombreExcel === 'function' ? nombreExcel() : nombreExcel) });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  pintar();
  return {
    mostrar(nuevas) { todas = nuevas; pintar(); },
    descargar
  };
}
