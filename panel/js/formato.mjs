// Formato de números y fechas del panel web, igual que la app (util/Formato.kt): punto de miles, coma
// decimal, "$ 12.500", "−$ 12.500", "12,5 kg", "40 L", "28 abr 2026". Sin cálculos del negocio: solo texto.

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/** 1234.5 → "1.234,5" (máximo [decimales] decimales, sin ceros sobrantes). */
export function numero(valor, decimales = 2) {
  if (valor == null || !isFinite(valor)) return '';
  const negativo = valor < 0;
  const factor = 10 ** decimales;
  const redondeado = Math.round(Math.abs(valor) * factor) / factor;
  const [entero, dec] = redondeado.toFixed(decimales).split('.');
  const miles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimalesTexto = (dec || '').replace(/0+$/, '');
  const texto = decimalesTexto ? `${miles},${decimalesTexto}` : miles;
  return negativo && redondeado !== 0 ? `−${texto}` : texto;
}

/** "$ 12.500"; negativos "−$ 12.500" (como la app). */
export function moneda(valor) {
  if (valor == null || !isFinite(valor)) return '';
  if (valor <= -0.5) return `−$ ${numero(-valor, 0)}`;
  return `$ ${numero(Math.max(valor, 0), 0)}`;
}

export const kg = (v) => (v == null ? '' : `${numero(v)} kg`);
export const litros = (v) => (v == null ? '' : `${numero(v, 1)} L`);

/** "2026-04-28T05:00:00.000Z" o "2026-04-28" → "2026-04-28". */
export const soloFecha = (f) => (f ? String(f).slice(0, 10) : '');

/** "2026-04-28" → "28 abr 2026". */
export function fechaLegible(f) {
  const iso = soloFecha(f);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MESES[Number(m[2]) - 1]} ${m[1]}`;
}

/** "2026-04-28" → "mar 28 abr" (día de la semana, para las tablas por semana). */
export function fechaCorta(f) {
  const iso = soloFecha(f);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${DIAS[d.getUTCDay()]} ${Number(m[3])} ${MESES[Number(m[2]) - 1]}`;
}

/** "yyyy-MM-dd" de hoy en la hora del PC (como la app manda la fecha del teléfono). */
export function hoyIso(ahora = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${ahora.getFullYear()}-${p(ahora.getMonth() + 1)}-${p(ahora.getDate())}`;
}

/**
 * Lee un número escrito por el usuario. Acepta coma o punto decimal como la app ("12,5", "12.5") y también
 * miles con punto ("1.250" = 1250, "1.250,5" = 1250,5). null si no es un número finito.
 */
export function leerNumero(texto) {
  if (texto == null) return null;
  let t = String(texto).trim().replace(/\s|\$/g, '');
  if (!t) return null;
  if (t.includes('.') && t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  else t = t.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return isFinite(n) ? n : null;
}

/** Número para poner en un campo (sin miles): 1250 → "1250", 12.5 → "12,5". */
export function campo(valor) {
  if (valor == null || !isFinite(valor)) return '';
  return String(Math.round(valor * 100) / 100).replace('.', ',');
}

/**
 * Valida un campo que debe ser mayor que 0 (la misma regla de la app y del servidor, utils/validar.js).
 * Devuelve { valor } o { error }.
 */
export function validarPositivo(texto, siFalta, nombre, plural = false) {
  if (texto == null || String(texto).trim() === '') return { error: siFalta };
  const valor = leerNumero(texto);
  if (valor == null) return { error: 'Escribe un número válido' };
  if (valor <= 0) return { error: `${nombre} ${plural ? 'deben ser mayores' : 'debe ser mayor'} que 0` };
  return { valor };
}

/** Texto sin tildes y en minúsculas, para el buscador ("María" encuentra "maria"). */
export function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
