// Llamadas a la API del mismo servidor (/api), con la sesión del panel.
// La sesión se guarda en sessionStorage: es solo de esta pestaña y se borra al cerrarla.
// El servidor da sesiones de 30 minutos al panel; mientras se usa, se renueva (sesion.mjs).

const CLAVE = 'quesodata_panel';
let alVencer = () => {};

export function sesion() {
  try { return JSON.parse(sessionStorage.getItem(CLAVE) || 'null'); } catch { return null; }
}

export function guardarSesion(datos) {
  try { sessionStorage.setItem(CLAVE, JSON.stringify({ ...datos, recibido: Date.now() })); } catch { /* sin almacenamiento: dura lo que dure la página */ }
  memoria = { ...datos, recibido: Date.now() };
}

// Copia en memoria por si el navegador no deja usar sessionStorage
let memoria = null;
const actual = () => sesion() || memoria;

export function borrarSesion() {
  try { sessionStorage.removeItem(CLAVE); } catch { /* nada */ }
  memoria = null;
}

/** Qué hacer cuando el servidor dice que la sesión ya no vale (401). */
export function siVence(fn) { alVencer = fn; }

/** Error de la API con su código y si pide confirmación (409 requiereConfirmacion). */
export class ErrorApi extends Error {
  constructor(status, mensaje, requiereConfirmacion = false) {
    super(mensaje);
    this.status = status;
    this.requiereConfirmacion = requiereConfirmacion;
  }
}

/** Llama a /api[ruta] y devuelve `data` (o la respuesta entera si [completa]). */
export async function api(metodo, ruta, cuerpo, { completa = false, sinSesion = false } = {}) {
  const s = actual();
  let r;
  try {
    r = await fetch(`/api${ruta}`, {
      method: metodo,
      headers: {
        ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(!sinSesion && s?.token ? { Authorization: `Bearer ${s.token}` } : {})
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      cache: 'no-store'
    });
  } catch {
    throw new ErrorApi(0, 'No hay conexión con el servidor. Revisa el internet e intenta de nuevo.');
  }
  const json = await r.json().catch(() => ({}));
  if (r.status === 401 && !sinSesion) {
    alVencer('Tu sesión terminó. Vuelve a entrar.');
    throw new ErrorApi(401, json.error || 'Tu sesión terminó');
  }
  if (!r.ok || json.ok === false) {
    throw new ErrorApi(r.status, json.error || `El servidor respondió ${r.status}`, json.requiereConfirmacion === true);
  }
  return completa ? json : json.data;
}

/** Entrar con el mismo usuario y contraseña de la app (sesión corta de panel). */
export async function entrar(username, password) {
  const data = await api('POST', '/auth/login', { username, password, panel: true }, { sinSesion: true });
  guardarSesion({ token: data.token, usuario: data.usuario });
  return data.usuario;
}

/** Pide una sesión nueva de 30 minutos (solo si la actual sigue valiendo). */
export async function renovar() {
  const data = await api('POST', '/auth/renovar', {});
  guardarSesion({ token: data.token, usuario: data.usuario });
}

export const usuario = () => actual()?.usuario || null;
export const recibido = () => actual()?.recibido || 0;
export const haySesion = () => !!actual()?.token;
