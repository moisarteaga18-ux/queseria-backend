// Adelantos y descuentos de la semana (se restan en la liquidación de esa semana). El valor de la leche rechazada
// (litros × precio del litro de la semana) y si la semana ya está pagada los da el servidor. Como en la app, un
// descuento no se corrige: se borra (confirmación + Deshacer + Papelera) y se registra de nuevo.
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { formulario, aviso, confirmar } from '../dialogos.mjs';
import { tarjeta, borrarConDeshacer } from '../comun.mjs';

export const TIPOS_DESCUENTO = { adelanto: 'Adelanto', prestamo: 'Préstamo', leche_rechazada: 'Leche rechazada', otro: 'Otro descuento' };

/** Formulario "Adelanto o descuento" para la [semana] ({ semana, anio, texto }); [ganaderoId] ya elegido (opcional). */
export function formularioDescuento({ semana, ganaderos, ganaderoId = '', alGuardar }) {
  formulario({
    titulo: 'Adelanto o descuento',
    subtitulo: `Se descuenta en la liquidación de la semana ${semana.semana} (${semana.texto}).`,
    campos: [
      { id: 'ganaderoId', etiqueta: 'Ganadero', tipo: 'lista', valor: ganaderoId, opciones: ganaderos.map(g => ({ valor: g._id, texto: g.nombre })), vacio: 'Elige el ganadero…' },
      { id: 'tipo', etiqueta: 'Tipo', tipo: 'lista', valor: 'adelanto', opciones: Object.entries(TIPOS_DESCUENTO).map(([valor, texto]) => ({ valor, texto })), vacio: 'Elige…' },
      { id: 'cantidad', etiqueta: 'Valor en pesos', tipo: 'numero', valor: '', placeholder: '$ 0', foco: true },
      { id: 'descripcion', etiqueta: 'Detalle (opcional)', tipo: 'nota', valor: '' }
    ],
    textoGuardar: 'Guardar',
    alCambiar: (v, entradas) => {
      // Leche rechazada se registra en litros (se valoriza al precio del litro de la semana en la liquidación)
      entradas.cantidad.previousElementSibling.textContent = v.tipo === 'leche_rechazada' ? 'Litros rechazados' : 'Valor en pesos';
      entradas.cantidad.placeholder = v.tipo === 'leche_rechazada' ? '0 L' : '$ 0';
    },
    guardar: async (v, { marcarError }) => {
      if (!v.ganaderoId) { marcarError('ganaderoId', 'Elige el ganadero'); return false; }
      if (!v.tipo) { marcarError('tipo', 'Elige el tipo'); return false; }
      const rechazada = v.tipo === 'leche_rechazada';
      const c = F.validarPositivo(v.cantidad, rechazada ? 'Escribe los litros rechazados' : 'Escribe el valor', rechazada ? 'Los litros' : 'El valor', rechazada);
      if (c.error) { marcarError('cantidad', c.error); return false; }
      const nombre = ganaderos.find(g => g._id === v.ganaderoId)?.nombre || 'el ganadero';
      const texto = rechazada ? F.litros(c.valor) : F.moneda(c.valor);
      if (!(await confirmar('¿Guardar el descuento?', `${TIPOS_DESCUENTO[v.tipo]} de ${texto} a ${nombre}, en la liquidación de la semana ${semana.semana}.`, { si: 'Sí, guardar' }))) return false;
      await api('POST', '/descuentos', {
        ganaderoId: v.ganaderoId, tipo: v.tipo, semana: semana.semana, anio: semana.anio, hoy: F.hoyIso(),
        ...(rechazada ? { litros: c.valor } : { valor: c.valor }), descripcion: v.descripcion.trim()
      });
      aviso(`Listo: ${TIPOS_DESCUENTO[v.tipo].toLowerCase()} de ${texto} a ${nombre}`);
      await alGuardar?.();
      return true;
    }
  });
}

/** Borrar un descuento (con los datos del servidor: valor y si la semana ya está pagada). */
export function borrarDescuento(d, alTerminar) {
  if (d.liquidacionPagada != null) {
    aviso(`No se puede borrar: la liquidación N° ${String(d.liquidacionPagada).padStart(4, '0')} de esa semana ya está pagada.`, { error: true, ms: 6000 });
    return Promise.resolve(false);
  }
  return borrarConDeshacer({
    titulo: `Borrar ${TIPOS_DESCUENTO[d.tipo].toLowerCase()}`,
    datos: [
      { campo: 'Ganadero', valor: d.nombreGanadero || 'Ganadero' },
      { campo: 'Fecha', valor: F.fechaLegible(d.fecha) },
      { campo: 'Tipo', valor: TIPOS_DESCUENTO[d.tipo] },
      ...(d.tipo === 'leche_rechazada' ? [{ campo: 'Litros', valor: F.litros(d.litros) }] : []),
      { campo: 'Valor', valor: d.valorDescuento != null ? F.moneda(d.valorDescuento) : 'sin precio del litro' },
      ...(d.descripcion ? [{ campo: 'Detalle', valor: d.descripcion }] : [])
    ],
    ruta: `/descuentos/${d._id}`,
    mensaje: `${TIPOS_DESCUENTO[d.tipo]} borrado`,
    alTerminar
  });
}

export default {
  id: 'descuentos',
  titulo: 'Adelantos y descuentos',
  usaSemana: true,
  async montar(zona, semana) {
    const resumen = el('div', { class: 'tarjetas' });
    const zonaTabla = el('div');
    vaciar(zona, resumen, zonaTabla);
    let lista = [];
    let ganaderos = [];

    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Fecha', tipo: 'fecha', valor: d => d.fecha, ancho: 110 },
        { titulo: 'Ganadero', valor: d => d.nombreGanadero || 'Ganadero', ancho: 160 },
        { titulo: 'Tipo', valor: d => TIPOS_DESCUENTO[d.tipo] || d.tipo, ancho: 130 },
        { titulo: 'Litros', tipo: 'numero', decimales: 1, valor: d => (d.tipo === 'leche_rechazada' ? d.litros : null), total: true, ancho: 80 },
        { titulo: 'Valor', tipo: 'moneda', valor: d => d.valorDescuento, total: true, ancho: 110, clase: () => 'negativo' },
        { titulo: 'Liquidación', valor: d => (d.liquidacionPagada != null ? `Pagada N° ${String(d.liquidacionPagada).padStart(4, '0')}` : 'Por pagar'), ancho: 140,
          clase: d => (d.liquidacionPagada != null ? 'positivo' : 'ambar') },
        { titulo: 'Detalle', valor: d => d.descripcion || '', texto: d => d.descripcion || '', ancho: 200 }
      ],
      alTocar: d => borrarDescuento(d, cargar),
      nombreExcel: () => `Adelantos y descuentos semana ${semana.semana} ${semana.anio}`,
      hojaExcel: `Descuentos semana ${semana.semana}`,
      vacio: 'No hay adelantos ni descuentos en esta semana.',
      acciones: [el('button', { class: 'boton principal', onclick: () => formularioDescuento({ semana, ganaderos, alGuardar: cargar }) }, '+ Adelanto o descuento')]
    });

    async function cargar() {
      [lista, ganaderos] = await Promise.all([
        api('GET', `/descuentos?semana=${semana.semana}&anio=${semana.anio}&detalle=true&limit=2000`),
        api('GET', '/ganaderos')
      ]);
      lista.sort((a, b) => F.soloFecha(a.fecha).localeCompare(F.soloFecha(b.fecha)));
      const total = lista.reduce((s, d) => s + (d.valorDescuento || 0), 0);
      const porGanadero = new Set(lista.map(d => d.ganaderoId)).size;
      vaciar(resumen,
        tarjeta('Se descuenta en la semana', F.moneda(total), `${lista.length} ${lista.length === 1 ? 'registro' : 'registros'} · ${porGanadero} ${porGanadero === 1 ? 'ganadero' : 'ganaderos'}`),
        el('p', { class: 'ayuda-seccion' }, 'Toca un registro para borrarlo. Un descuento no se corrige: se borra y se registra de nuevo. Los de una semana ya pagada no se pueden borrar.'));
      tabla.mostrar(lista);
    }

    await cargar();
  }
};
