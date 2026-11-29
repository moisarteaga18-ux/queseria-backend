// Cierre de la sesión por inactividad: tras 19 minutos sin usar la página aparece "¿Sigues ahí?" y al
// minuto 20 se cierra sola. Mientras se usa, la sesión del servidor (30 min) se renueva cada 10 minutos.
// Se mide con la hora real (Date.now), así también se cierra si el PC estuvo suspendido.
import { renovar, recibido } from './api.mjs';

export const INACTIVIDAD_MS = 20 * 60 * 1000;
export const AVISO_MS = 60 * 1000;
const RENOVAR_CADA_MS = 10 * 60 * 1000;

/**
 * Estado de la inactividad (pura, para las pruebas): 'activa', 'aviso' (falta menos de un minuto) o 'cerrar'.
 */
export function estadoInactividad(ultimaActividad, ahora, limite = INACTIVIDAD_MS, aviso = AVISO_MS) {
  const quieto = ahora - ultimaActividad;
  if (quieto >= limite) return 'cerrar';
  if (quieto >= limite - aviso) return 'aviso';
  return 'activa';
}

let ultima = Date.now();
let reloj = null;
let renovando = false;

/** Empieza a vigilar. [alAvisar](segundosQueFaltan) / [alSeguir]() / [alCerrar](). */
export function vigilar({ alAvisar, alSeguir, alCerrar }) {
  detener();
  ultima = Date.now();
  let avisando = false;
  const actividad = () => {
    if (avisando) return; // durante el aviso solo cuenta el botón "Sigo aquí"
    ultima = Date.now();
  };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']) {
    window.addEventListener(ev, actividad, { passive: true, capture: true });
  }
  const revisar = async () => {
    const ahora = Date.now();
    const estado = estadoInactividad(ultima, ahora);
    if (estado === 'cerrar') { detener(); alCerrar(); return; }
    if (estado === 'aviso') {
      avisando = true;
      alAvisar(Math.max(0, Math.ceil((INACTIVIDAD_MS - (ahora - ultima)) / 1000)));
      return;
    }
    if (avisando) { avisando = false; alSeguir(); }
    // En uso: renovar la sesión del servidor antes de que venza
    if (!renovando && ahora - recibido() > RENOVAR_CADA_MS && ahora - ultima < RENOVAR_CADA_MS) {
      renovando = true;
      try { await renovar(); } catch { /* si ya no vale, la próxima llamada lleva al ingreso */ } finally { renovando = false; }
    }
  };
  reloj = setInterval(revisar, 1000);
  vigilar.sigo = () => { avisando = false; ultima = Date.now(); alSeguir(); };
}

export function detener() {
  if (reloj) clearInterval(reloj);
  reloj = null;
}

/** El usuario tocó "Sigo aquí" en el aviso. */
export function sigoAqui() { vigilar.sigo?.(); }
