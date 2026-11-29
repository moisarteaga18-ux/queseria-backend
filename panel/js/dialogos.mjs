// Ventanas del panel, con la misma seguridad de la app (ui/common/Seguridad.kt):
// - formulario: Cancelar / Guardar abajo; "Borrar este registro" rojo arriba, lejos de Guardar.
// - revisarCambios: "Litros: 40 L → 45 L" antes de guardar (sin cambios no se guarda).
// - confirmarBorrado: muestra el registro y "¿Seguro que quieres borrarlo?"; el botón resaltado es no borrar.
// - avisoDeshacer: "Deshacer" unos segundos; lo borrado queda en la Papelera.
import { el, vaciar } from './dom.mjs';
import { api, ErrorApi } from './api.mjs';

/** Abre un <dialog> modal y lo quita al cerrarse. */
function abrir(contenido, { ancho = '' } = {}) {
  const d = el('dialog', { class: `dialogo ${ancho}` }, contenido);
  document.body.append(d);
  d.addEventListener('close', () => {
    // Los avisos que quedaron dentro de la ventana (p. ej. "Deshacer") pasan a la página antes de quitarla
    const propios = d.querySelector(':scope > .avisos');
    if (propios) zonaAvisos(d).append(...propios.children);
    d.remove();
  });
  d.showModal();
  return d;
}

/**
 * Dónde van los avisos: dentro de la ventana abierta más reciente (si no, quedarían detrás de ella) o abajo de
 * la página.
 */
function zonaAvisos(excepto = null) {
  const abiertas = [...document.querySelectorAll('dialog[open]')].filter(d => d !== excepto);
  const ultima = abiertas[abiertas.length - 1];
  if (!ultima) return document.getElementById('avisos');
  let z = ultima.querySelector(':scope > .avisos');
  if (!z) { z = el('div', { class: 'avisos', 'aria-live': 'polite' }); ultima.append(z); }
  return z;
}

/** Mensaje corto abajo (se va solo). */
export function aviso(mensaje, { error = false, ms = 4000 } = {}) {
  const zona = zonaAvisos();
  const t = el('div', { class: `aviso-flotante${error ? ' error' : ''}`, role: error ? 'alert' : 'status' }, mensaje);
  zona.append(t);
  setTimeout(() => t.remove(), ms);
}

/** Pregunta Sí/No. [peligro] = el botón de sí va en rojo. */
export function confirmar(titulo, mensaje, { si = 'Sí, continuar', no = 'Cancelar', peligro = false } = {}) {
  return new Promise((ok) => {
    let respuesta = false;
    const d = abrir(el('form', { method: 'dialog', class: 'caja' },
      el('h2', {}, titulo),
      el('p', { class: 'texto-dialogo' }, mensaje),
      el('div', { class: 'botones' },
        el('button', { value: 'no', class: 'boton secundario', autofocus: true }, no),
        el('button', { value: 'si', class: `boton ${peligro ? 'peligro' : 'principal'}`, onclick: () => { respuesta = true; } }, si))
    ));
    d.addEventListener('close', () => ok(respuesta));
  });
}

/** Tabla "dato: valor" de un registro. */
function listaDatos(datos) {
  return el('dl', { class: 'datos' }, datos.flatMap(({ campo, valor }) => [el('dt', {}, campo), el('dd', {}, valor ?? '—')]));
}

/** Confirmar un borrado mostrando el registro. Resaltado: "Cancelar, no borrar". */
export function confirmarBorrado(titulo, datos) {
  return new Promise((ok) => {
    let borrar = false;
    const d = abrir(el('form', { method: 'dialog', class: 'caja' },
      el('h2', {}, titulo),
      listaDatos(datos),
      el('p', { class: 'texto-dialogo fuerte' }, '¿Seguro que quieres borrarlo?'),
      el('p', { class: 'ayuda' }, 'Podrás recuperarlo con "Deshacer" o desde la Papelera durante 30 días.'),
      el('div', { class: 'botones' },
        el('button', { value: 'no', class: 'boton principal', autofocus: true }, 'Cancelar, no borrar'),
        el('button', { value: 'si', class: 'boton peligro-borde', onclick: () => { borrar = true; } }, 'Borrar'))
    ));
    d.addEventListener('close', () => ok(borrar));
  });
}

/**
 * Cambios a la vista antes de guardar. cambios: [{ campo, antes, despues }] (solo se muestran los que cambian).
 * Devuelve true si el usuario confirma; si no hay cambios avisa "No cambiaste nada" y devuelve false.
 */
export function revisarCambios(titulo, cambios, avisoExtra = null) {
  const reales = cambios.filter(c => String(c.antes ?? '') !== String(c.despues ?? ''));
  if (!reales.length) {
    aviso('No cambiaste nada');
    return Promise.resolve(false);
  }
  return new Promise((ok) => {
    let guardar = false;
    const d = abrir(el('form', { method: 'dialog', class: 'caja' },
      el('h2', {}, 'Revisa los cambios'),
      el('p', { class: 'ayuda' }, titulo),
      el('table', { class: 'cambios' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Dato'), el('th', {}, 'Antes'), el('th', {}, ''), el('th', {}, 'Después'))),
        el('tbody', {}, reales.map(c => el('tr', {},
          el('td', {}, c.campo), el('td', { class: 'antes' }, c.antes || '—'), el('td', { class: 'flecha' }, '→'),
          el('td', { class: 'despues' }, c.despues || '—'))))),
      avisoExtra ? el('p', { class: 'nota-aviso' }, avisoExtra) : null,
      el('div', { class: 'botones' },
        el('button', { value: 'no', class: 'boton secundario' }, 'Volver'),
        el('button', { value: 'si', class: 'boton principal', autofocus: true, onclick: () => { guardar = true; } }, 'Guardar los cambios'))
    ));
    d.addEventListener('close', () => ok(guardar));
  });
}

/**
 * Hace [llamada](confirmar) y, si el servidor pide confirmación (409, p. ej. una semana ya pagada), muestra su
 * mensaje y la repite con confirmar = true. Devuelve la respuesta, o null si el usuario no confirmó.
 */
export async function conConfirmacion(llamada, titulo = 'Confirma el cambio') {
  try {
    return await llamada(false);
  } catch (e) {
    if (!(e instanceof ErrorApi) || !e.requiereConfirmacion) throw e;
    if (!(await confirmar(titulo, e.message, { si: 'Sí, guardar igual' }))) return null;
    return llamada(true);
  }
}

/**
 * Aviso con "Deshacer" (8 s). Deshacer = restaurar desde la Papelera ([papeleraId]); [alDeshacer] recarga.
 * [deshacer] (opcional) reemplaza la restauración (p. ej. volver a registrar una merma quitada).
 */
export function avisoDeshacer(mensaje, papeleraId, alDeshacer, deshacer = null) {
  const zona = zonaAvisos();
  let hecho = false;
  const boton = el('button', { class: 'boton-deshacer', onclick: async () => {
    if (hecho) return;
    hecho = true;
    t.remove();
    try {
      if (deshacer) await deshacer();
      else await conConfirmacion((confirmar) => api('POST', `/papelera/${papeleraId}/restaurar`, confirmar ? { confirmar: true } : {}), 'Recuperar el registro');
      aviso('Listo: se deshizo');
      alDeshacer?.();
    } catch (e) {
      aviso(`No se pudo deshacer: ${e.message}. Búscalo en la Papelera.`, { error: true, ms: 7000 });
    }
  } }, 'Deshacer');
  const t = el('div', { class: 'aviso-flotante con-boton', role: 'status' },
    el('span', {}, mensaje + (papeleraId ? ' (queda en la Papelera)' : '')), boton);
  zona.append(t);
  setTimeout(() => { hecho = true; t.remove(); }, 8000);
}

/**
 * Formulario. campos: [{ id, etiqueta, tipo: 'texto'|'numero'|'fecha'|'lista'|'nota', valor, opciones: [{valor, texto}],
 * ayuda, min, max, obligatorio }]. [guardar](valores, ventana) devuelve true para cerrar (false = sigue abierto).
 * [alBorrar]: botón rojo "Borrar este registro" arriba. [extra]: elemento adicional bajo los campos.
 */
export function formulario({ titulo, subtitulo, campos, textoGuardar = 'Guardar', guardar, alBorrar, textoBorrar = 'Borrar este registro', extra, alCambiar }) {
  const entradas = {};
  const errores = {};
  const filas = campos.map(c => {
    let entrada;
    if (c.tipo === 'lista') {
      entrada = el('select', { id: `campo-${c.id}`, class: 'entrada' },
        el('option', { value: '' }, c.vacio || 'Elige…'),
        c.opciones.map(o => el('option', { value: o.valor, selected: String(o.valor) === String(c.valor ?? '') }, o.texto)));
    } else if (c.tipo === 'nota') {
      entrada = el('textarea', { id: `campo-${c.id}`, class: 'entrada', rows: 2, maxlength: 300 });
      entrada.value = c.valor ?? '';
    } else {
      entrada = el('input', {
        id: `campo-${c.id}`, class: 'entrada',
        type: c.tipo === 'fecha' ? 'date' : 'text',
        inputmode: c.tipo === 'numero' ? 'decimal' : null,
        autocomplete: 'off', min: c.min, max: c.max, placeholder: c.placeholder
      });
      entrada.value = c.valor ?? '';
    }
    entradas[c.id] = entrada;
    errores[c.id] = el('div', { class: 'error-campo', 'aria-live': 'polite' });
    entrada.addEventListener('input', () => { errores[c.id].textContent = ''; alCambiar?.(leer(), entradas); });
    entrada.addEventListener('change', () => alCambiar?.(leer(), entradas));
    return el('label', { class: 'campo', for: `campo-${c.id}` },
      el('span', { class: 'etiqueta' }, c.etiqueta),
      entrada, c.ayuda ? el('span', { class: 'ayuda' }, c.ayuda) : null, errores[c.id]);
  });
  const leer = () => Object.fromEntries(Object.entries(entradas).map(([k, e]) => [k, e.value]));
  const errorGeneral = el('div', { class: 'error-general', role: 'alert' });
  const botonGuardar = el('button', { type: 'submit', class: 'boton principal' }, textoGuardar);

  const form = el('form', { class: 'caja', novalidate: true },
    el('div', { class: 'titulo-dialogo' }, el('h2', {}, titulo), subtitulo ? el('p', { class: 'ayuda' }, subtitulo) : null),
    alBorrar ? el('button', { type: 'button', class: 'boton peligro-borde borrar-arriba', onclick: async () => {
      if (await alBorrar(d)) d.close();
    } }, textoBorrar) : null,
    filas, extra || null, errorGeneral,
    el('div', { class: 'botones' },
      el('button', { type: 'button', class: 'boton secundario', onclick: () => d.close() }, 'Cancelar'),
      botonGuardar));
  const d = abrir(form);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorGeneral.textContent = '';
    Object.values(errores).forEach(e => { e.textContent = ''; });
    botonGuardar.disabled = true;
    try {
      const marcarError = (id, msg) => { if (errores[id]) errores[id].textContent = msg; else errorGeneral.textContent = msg; entradas[id]?.focus(); };
      if (await guardar(leer(), { marcarError, ventana: d })) d.close();
    } catch (e) {
      errorGeneral.textContent = e.message || 'No se pudo guardar';
    } finally {
      botonGuardar.disabled = false;
    }
  });
  const primero = campos.find(c => c.foco) || campos[0];
  if (primero) setTimeout(() => entradas[primero.id]?.focus(), 30);
  return { ventana: d, entradas, leer, errorGeneral, vaciarError: () => vaciar(errorGeneral) };
}
