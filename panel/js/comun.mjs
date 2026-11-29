// Piezas que usan varias secciones del panel.
import { el } from './dom.mjs';
import { api } from './api.mjs';
import { confirmarBorrado, conConfirmacion, avisoDeshacer } from './dialogos.mjs';

/** Tarjeta de resumen (título, valor grande y detalle). */
export function tarjeta(titulo, valor, detalle, clase = '') {
  return el('div', { class: `tarjeta ${clase}` },
    el('span', { class: 'tarjeta-titulo' }, titulo),
    el('strong', { class: 'tarjeta-valor' }, valor),
    detalle ? el('span', { class: 'tarjeta-detalle' }, detalle) : null);
}

/**
 * Borrar con la seguridad de la app: muestra el registro y pregunta; si el servidor pide confirmación (semana
 * pagada) la pide; después "Deshacer" 8 s (queda en la Papelera). Devuelve true si se borró.
 */
export async function borrarConDeshacer({ titulo, datos, ruta, mensaje, alTerminar }) {
  if (!(await confirmarBorrado(titulo, datos))) return false;
  const r = await conConfirmacion((confirmar) => api('DELETE', `${ruta}${confirmar ? '?confirmar=true' : ''}`), 'Semana ya pagada');
  if (!r) return false;
  avisoDeshacer(mensaje, r.papeleraId, alTerminar);
  await alTerminar?.();
  return true;
}

/** { ...cuerpo, confirmar: true } solo cuando hace falta. */
export const conConfirmar = (cuerpo, confirmar) => (confirmar ? { ...cuerpo, confirmar: true } : cuerpo);

/** "2026-11-27" → "2026-11-27T23:59:59.999Z" (fin del día, para las rutas que comparan con ≤). */
export const finDelDia = (iso) => `${iso}T23:59:59.999Z`;
