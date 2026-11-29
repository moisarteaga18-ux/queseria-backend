// Panel web de QuesoData: entrada, menú de secciones y cierre de sesión por inactividad.
import { el, vaciar } from './dom.mjs';
import * as Api from './api.mjs';
import { vigilar, detener, sigoAqui } from './sesion.mjs';
import { semanaInicial, semanaActual, selectorSemana } from './semana.mjs';
import { aviso } from './dialogos.mjs';
import leche from './secciones/leche.mjs';
import papelera from './secciones/papelera.mjs';
import produccion from './secciones/produccion.mjs';
import ventas from './secciones/ventas.mjs';
import porCobrar from './secciones/porCobrar.mjs';
import precios from './secciones/precios.mjs';
import descuentos from './secciones/descuentos.mjs';
import liquidaciones from './secciones/liquidaciones.mjs';
import merma from './secciones/merma.mjs';

// Orden del menú (igual que la app). Las que todavía no están en el panel dicen cuándo llegan.
const pronto = (id, titulo) => ({ id, titulo, usaSemana: false, pendiente: true });
const SECCIONES = [
  leche,
  produccion,
  ventas,
  porCobrar,
  precios,
  descuentos,
  liquidaciones,
  merma,
  pronto('reportes', 'Reportes'),
  papelera
];

const raiz = document.getElementById('app');

// ---------- Entrada ----------

function pantallaEntrada(mensaje = '') {
  detener();
  document.body.classList.remove('con-sesion');
  const usuario = el('input', { id: 'usuario', class: 'entrada', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, required: true });
  const clave = el('input', { id: 'clave', class: 'entrada', type: 'password', autocomplete: 'current-password', required: true });
  const error = el('div', { class: 'error-general', role: 'alert' }, mensaje);
  const boton = el('button', { type: 'submit', class: 'boton principal grande' }, 'Entrar');
  const form = el('form', { class: 'entrada-caja', novalidate: true },
    el('img', { src: 'img/vaca.webp', alt: '', class: 'logo' }),
    el('h1', {}, 'Queso', el('span', { class: 'oro' }, 'Data')),
    el('p', { class: 'lema' }, 'Tu negocio, en orden'),
    el('label', { class: 'campo', for: 'usuario' }, el('span', { class: 'etiqueta' }, 'Usuario'), usuario),
    el('label', { class: 'campo', for: 'clave' }, el('span', { class: 'etiqueta' }, 'Contraseña'), clave),
    error, boton,
    el('p', { class: 'ayuda' }, 'Es el mismo usuario y contraseña de la app. La sesión se cierra sola tras 20 minutos sin usarla.'));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!usuario.value.trim() || !clave.value) { error.textContent = 'Escribe tu usuario y tu contraseña'; return; }
    boton.disabled = true;
    boton.textContent = 'Entrando…';
    error.textContent = '';
    try {
      await Api.entrar(usuario.value.trim(), clave.value);
      clave.value = '';
      await iniciarPanel();
    } catch (e) {
      error.textContent = e.message;
      boton.disabled = false;
      boton.textContent = 'Entrar';
    }
  });
  vaciar(raiz, el('main', { class: 'pantalla-entrada' }, form));
  usuario.focus();
}

function salir(mensaje = '') {
  Api.borrarSesion();
  document.querySelectorAll('dialog').forEach(d => d.close());
  pantallaEntrada(mensaje);
}

Api.siVence((mensaje) => salir(mensaje));

// ---------- Panel ----------

let seccion = null;
const zonaSemana = el('div', { class: 'zona-semana' });
const zonaContenido = el('section', { class: 'contenido', 'aria-live': 'polite' });
const tituloSeccion = el('h1', { class: 'titulo-seccion' });
const menu = el('nav', { class: 'menu', 'aria-label': 'Secciones' });
let avisoInactividad = null;

async function iniciarPanel() {
  document.body.classList.add('con-sesion');
  const u = Api.usuario();
  vaciar(raiz,
    el('header', { class: 'cabecera' },
      el('div', { class: 'marca' }, el('img', { src: 'img/vaca.webp', alt: '', class: 'logo-mini' }),
        el('span', {}, 'Queso', el('span', { class: 'oro' }, 'Data'))),
      el('span', { class: 'negocio' }, u?.nombreNegocio || u?.username || ''),
      el('button', { class: 'boton secundario pequeno', onclick: () => salir('Cerraste la sesión.') }, 'Cerrar sesión')),
    el('div', { class: 'cuerpo' },
      menu,
      el('main', { class: 'area-principal' }, el('div', { class: 'encabezado-seccion' }, tituloSeccion, zonaSemana), zonaContenido)));
  vigilar({
    alAvisar: (segundos) => mostrarAvisoInactividad(segundos),
    alSeguir: () => { avisoInactividad?.close(); avisoInactividad = null; },
    alCerrar: () => salir('Se cerró la sesión porque pasaron 20 minutos sin usarla.')
  });
  try {
    await semanaInicial();
  } catch (e) {
    vaciar(zonaContenido, el('p', { class: 'error-general' }, `No se pudo cargar: ${e.message}`));
    return;
  }
  pintarMenu();
  abrirSeccion(desdeDireccion());
}

function mostrarAvisoInactividad(segundos) {
  if (!avisoInactividad) {
    avisoInactividad = el('dialog', { class: 'dialogo' }, el('div', { class: 'caja' },
      el('h2', {}, '¿Sigues ahí?'),
      el('p', { class: 'texto-dialogo', id: 'cuenta-atras' }),
      el('div', { class: 'botones' },
        el('button', { class: 'boton secundario', onclick: () => salir('Cerraste la sesión.') }, 'Cerrar sesión'),
        el('button', { class: 'boton principal', autofocus: true, onclick: () => sigoAqui() }, 'Sigo aquí'))));
    avisoInactividad.addEventListener('cancel', (ev) => { ev.preventDefault(); sigoAqui(); });
    document.body.append(avisoInactividad);
    avisoInactividad.addEventListener('close', () => avisoInactividad?.remove());
    avisoInactividad.showModal();
  }
  const t = avisoInactividad.querySelector('#cuenta-atras');
  if (t) t.textContent = `Por seguridad, la sesión se cierra en ${segundos} ${segundos === 1 ? 'segundo' : 'segundos'}.`;
}

const desdeDireccion = () => SECCIONES.find(s => `#${s.id}` === location.hash)?.id || SECCIONES[0].id;

function pintarMenu() {
  vaciar(menu, SECCIONES.map(s => el('a', {
    href: `#${s.id}`, class: `opcion-menu${seccion?.id === s.id ? ' activa' : ''}${s.pendiente ? ' pendiente' : ''}`,
    'aria-current': seccion?.id === s.id ? 'page' : null
  }, s.titulo)));
}

async function abrirSeccion(id) {
  seccion = SECCIONES.find(s => s.id === id) || SECCIONES[0];
  pintarMenu();
  tituloSeccion.textContent = seccion.titulo;
  document.title = `${seccion.titulo} · QuesoData`;
  if (seccion.usaSemana) selectorSemana(zonaSemana, () => mostrarSeccion());
  else vaciar(zonaSemana);
  await mostrarSeccion();
}

async function mostrarSeccion() {
  const s = seccion;
  if (s.pendiente) {
    vaciar(zonaContenido, el('p', { class: 'vacio' }, `${s.titulo} llega al panel en la siguiente parte. Mientras tanto, úsalo desde la app.`));
    return;
  }
  vaciar(zonaContenido, el('p', { class: 'cargando' }, 'Cargando…'));
  try {
    const zona = el('div');
    await s.montar(zona, semanaActual());
    if (seccion === s) vaciar(zonaContenido, zona);
  } catch (e) {
    if (e.status === 401) return;
    vaciar(zonaContenido, el('p', { class: 'error-general' }, `No se pudo cargar ${s.titulo.toLowerCase()}: ${e.message}`),
      el('button', { class: 'boton secundario', onclick: () => mostrarSeccion() }, 'Intentar de nuevo'));
  }
}

window.addEventListener('hashchange', () => { if (Api.haySesion()) abrirSeccion(desdeDireccion()); });
window.addEventListener('unhandledrejection', (ev) => {
  if (ev.reason?.status === 401) return;
  aviso(ev.reason?.message || 'Algo salió mal', { error: true });
});

if (Api.haySesion()) iniciarPanel(); else pantallaEntrada();
