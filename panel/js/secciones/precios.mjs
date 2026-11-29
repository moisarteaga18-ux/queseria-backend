// Precios por semana (como la app): queso minorista y mayorista por kg (el servidor da su equivalente por libra)
// y el litro de leche. Arriba los de la semana elegida; abajo todas las semanas. Cambiar el litro de una semana ya
// pagada a un ganadero pide confirmación (lo decide el servidor). Los precios no se borran.
import { el, vaciar } from '../dom.mjs';
import { api, ErrorApi } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { formulario, revisarCambios, conConfirmacion, aviso } from '../dialogos.mjs';
import { tarjeta, conConfirmar } from '../comun.mjs';

export default {
  id: 'precios',
  titulo: 'Precios',
  usaSemana: true,
  async montar(zona, semana) {
    const resumen = el('div', { class: 'tarjetas' });
    const zonaTabla = el('div');
    vaciar(zona, resumen, el('h2', { class: 'subtitulo' }, 'Todas las semanas'), zonaTabla);
    let lista = [];
    let actual = null;
    const esLaElegida = (p) => p.semana === semana.semana && p.anio === semana.anio;

    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Semana', tipo: 'numero', valor: p => p.semana, texto: p => `Semana ${p.semana}`, ancho: 100, excel: { tipo: 'numero', valor: p => p.semana } },
        { titulo: 'Desde', tipo: 'fecha', valor: p => p.fechaInicio, ancho: 110 },
        { titulo: 'Hasta', tipo: 'fecha', valor: p => p.fechaFin, ancho: 110 },
        { titulo: 'Minorista kg', tipo: 'moneda', valor: p => p.precioPorKg, ancho: 110 },
        { titulo: 'Minorista lb', tipo: 'moneda', valor: p => p.precioPorLibra, ancho: 110 },
        { titulo: 'Mayorista kg', tipo: 'moneda', valor: p => p.precioMayoristaPorKg, ancho: 110 },
        { titulo: 'Mayorista lb', tipo: 'moneda', valor: p => p.precioMayoristaPorLibra, ancho: 110 },
        { titulo: 'Litro leche', tipo: 'moneda', valor: p => p.precioLitro, ancho: 100 }
      ],
      conTotales: false,
      marca: p => (esLaElegida(p) ? 'elegida' : (p.precioPorKg == null || p.precioLitro == null ? 'aviso' : null)),
      alTocar: p => editar(p),
      nombreExcel: 'Precios por semana',
      hojaExcel: 'Precios',
      vacio: 'Todavía no hay precios.',
      acciones: [el('button', { class: 'boton principal', onclick: () => editar(actual || { semana: semana.semana, anio: semana.anio }) }, `Precios de la semana ${semana.semana}`)]
    });

    async function cargar() {
      [lista, actual] = await Promise.all([
        api('GET', '/precios'),
        api('GET', `/precios/actual?semana=${semana.semana}&anio=${semana.anio}`).catch(e => {
          if (e instanceof ErrorApi && e.status === 404) return null; // la semana no tiene precios: no es un error
          throw e;
        })
      ]);
      const p = actual;
      const lb = (kg, porLibra) => (kg != null ? `${F.moneda(porLibra)} la libra` : 'sin definir');
      vaciar(resumen,
        tarjeta('Queso minorista (kg)', p?.precioPorKg != null ? F.moneda(p.precioPorKg) : '—', lb(p?.precioPorKg, p?.precioPorLibra), p?.precioPorKg == null ? 'aviso' : ''),
        tarjeta('Queso mayorista (kg)', p?.precioMayoristaPorKg != null ? F.moneda(p.precioMayoristaPorKg) : '—', lb(p?.precioMayoristaPorKg, p?.precioMayoristaPorLibra), p?.precioMayoristaPorKg == null ? 'aviso' : ''),
        tarjeta('Litro de leche', p?.precioLitro != null ? F.moneda(p.precioLitro) : '—', p?.precioLitro != null ? 'lo que se paga a los ganaderos' : 'sin definir: las liquidaciones lo necesitan', p?.precioLitro == null ? 'aviso' : ''));
      tabla.mostrar(lista);
    }

    function editar(p) {
      formulario({
        titulo: `Precios de la semana ${p.semana}`,
        subtitulo: 'Deja vacío lo que no quieras cambiar. Por libra = por kg ÷ 2 (lo calcula el servidor).',
        campos: [
          { id: 'precioPorKg', etiqueta: 'Queso minorista, por kg', tipo: 'numero', valor: p.precioPorKg != null ? F.campo(p.precioPorKg) : '', foco: true },
          { id: 'precioMayoristaPorKg', etiqueta: 'Queso mayorista, por kg', tipo: 'numero', valor: p.precioMayoristaPorKg != null ? F.campo(p.precioMayoristaPorKg) : '' },
          { id: 'precioLitro', etiqueta: 'Litro de leche', tipo: 'numero', valor: p.precioLitro != null ? F.campo(p.precioLitro) : '' }
        ],
        textoGuardar: 'Guardar precios',
        guardar: async (v, { marcarError }) => {
          const leer = (id, nombre) => {
            if (!v[id].trim()) return { valor: null };
            return F.validarPositivo(v[id], '', nombre);
          };
          const min = leer('precioPorKg', 'El precio minorista');
          if (min.error) { marcarError('precioPorKg', min.error); return false; }
          const may = leer('precioMayoristaPorKg', 'El precio mayorista');
          if (may.error) { marcarError('precioMayoristaPorKg', may.error); return false; }
          const lit = leer('precioLitro', 'El precio del litro');
          if (lit.error) { marcarError('precioLitro', lit.error); return false; }
          if (min.valor == null && may.valor == null && lit.valor == null) { marcarError('precioPorKg', 'Escribe al menos un precio'); return false; }
          const texto = (n) => (n == null ? '' : F.moneda(n));
          const cambiaLitro = lit.valor != null && lit.valor !== p.precioLitro;
          const ok = await revisarCambios(`Precios de la semana ${p.semana}`, [
            { campo: 'Minorista kg', antes: texto(p.precioPorKg), despues: texto(min.valor ?? p.precioPorKg) },
            { campo: 'Mayorista kg', antes: texto(p.precioMayoristaPorKg), despues: texto(may.valor ?? p.precioMayoristaPorKg) },
            { campo: 'Litro leche', antes: texto(p.precioLitro), despues: texto(lit.valor ?? p.precioLitro) }
          ], cambiaLitro ? 'Cambia lo que se paga a los ganaderos de esa semana (las liquidaciones pendientes se recalculan).' : null);
          if (!ok) return false;
          const cuerpo = { semana: p.semana, anio: p.anio, precioPorKg: min.valor, precioMayoristaPorKg: may.valor, precioLitro: lit.valor };
          const r = await conConfirmacion((c) => api('PUT', '/precios/semana', conConfirmar(cuerpo, c)), 'Semana ya pagada');
          if (!r) return false;
          aviso(`Listo: precios de la semana ${p.semana} guardados`);
          await cargar();
          return true;
        }
      });
    }

    await cargar();
  }
};
