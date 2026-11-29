// Selector de semana (viernes a jueves) del panel. Las fechas de cada semana las da el servidor
// (GET /api/resumen/semana), con la misma regla que usan la app y los cálculos: aquí no se calculan.
import { el, vaciar } from './dom.mjs';
import { api } from './api.mjs';
import { hoyIso } from './formato.mjs';

const CLAVE = 'quesodata_panel_semana';
let actual = null;

/** Carga una semana ({ semana, anio } o null = la de hoy). */
export async function cargarSemana(s) {
  const q = s ? `semana=${s.semana}&anio=${s.anio}` : `fecha=${hoyIso()}`;
  actual = await api('GET', `/resumen/semana?${q}&hoy=${hoyIso()}`);
  try { sessionStorage.setItem(CLAVE, JSON.stringify({ semana: actual.semana, anio: actual.anio })); } catch { /* nada */ }
  return actual;
}

/** La semana elegida antes en esta pestaña (o la de hoy). */
export async function semanaInicial() {
  let guardada = null;
  try { guardada = JSON.parse(sessionStorage.getItem(CLAVE) || 'null'); } catch { /* nada */ }
  return cargarSemana(guardada);
}

export const semanaActual = () => actual;

/** Dibuja ◀ Semana 48 · 20 – 26 nov 2026 ▶ [Esta semana]; [alCambiar](semana) al moverse. */
let irA = null;

/** Elegir otra semana desde una sección (p. ej. tocar una fila en Reportes): mueve el selector y recarga. */
export const irASemana = (destino) => irA?.(destino);

export function selectorSemana(contenedor, alCambiar) {
  irA = async (destino) => {
    try { await cargarSemana(destino); pintar(); alCambiar(actual); } catch { /* el aviso lo da la API */ }
  };
  const pintar = () => {
    const s = actual;
    const ir = async (destino) => {
      try { await cargarSemana(destino); pintar(); alCambiar(actual); } catch { /* el aviso lo da la API */ }
    };
    vaciar(contenedor, el('div', { class: 'selector-semana' },
      el('button', { class: 'flecha-semana', title: 'Semana anterior', 'aria-label': 'Semana anterior', onclick: () => ir(s.anterior) }, '◀'),
      el('div', { class: 'texto-semana' },
        el('strong', {}, `Semana ${s.semana}`),
        el('span', {}, `vie a jue · ${s.texto}`)),
      el('button', {
        class: 'flecha-semana', title: 'Semana siguiente', 'aria-label': 'Semana siguiente',
        disabled: s.esActual, onclick: () => ir(s.siguiente)
      }, '▶'),
      s.esActual ? el('span', { class: 'etiqueta-actual' }, 'Esta semana')
        : el('button', { class: 'boton secundario pequeno', onclick: () => ir(null) }, 'Ir a esta semana')));
  };
  pintar();
}
