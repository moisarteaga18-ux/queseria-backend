// Liquidaciones a los ganaderos. Pestaña "Semana": por ganadero, litros, subtotal, descuentos, total y su
// liquidación (del servidor: GET /liquidaciones/semana, que como en la app genera las que falten de una semana ya
// cerrada con precio). Pestaña "Historial": todas. Detalle: litros por día, descuentos, generar, marcar como pagada
// (con Deshacer), deshacer el pago y anular (confirmación + Deshacer + Papelera). El PDF y WhatsApp siguen en la app.
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { formulario, aviso, confirmar, avisoDeshacer } from '../dialogos.mjs';
import { tarjeta } from '../comun.mjs';
import { formularioDescuento, borrarDescuento, TIPOS_DESCUENTO } from './descuentos.mjs';

const FORMAS = { efectivo: 'Efectivo', nequi: 'Nequi', transferencia: 'Transferencia' };
const numero = (n) => `N° ${String(n).padStart(4, '0')}`;
const estadoTexto = (l) => (!l ? 'Sin generar' : l.estado === 'pagado' ? `${numero(l.numero)} · Pagada` : `${numero(l.numero)} · Pendiente`);
const claseEstado = (l) => (!l ? '' : l.estado === 'pagado' ? 'positivo' : 'ambar');

export default {
  id: 'liquidaciones',
  titulo: 'Liquidaciones',
  usaSemana: true,
  async montar(zona, semana) {
    let pestana = 'semana';
    const pestanas = el('div', { class: 'segmento' });
    const contenido = el('div');
    vaciar(zona, pestanas, contenido);
    let ganaderos = [];

    function pintarPestanas() {
      vaciar(pestanas,
        el('button', { class: `opcion-segmento${pestana === 'semana' ? ' activa' : ''}`, onclick: () => { pestana = 'semana'; mostrar(); } }, `Semana ${semana.semana}`),
        el('button', { class: `opcion-segmento${pestana === 'historial' ? ' activa' : ''}`, onclick: () => { pestana = 'historial'; mostrar(); } }, 'Historial'));
    }

    async function mostrar() {
      pintarPestanas();
      vaciar(contenido, el('p', { class: 'cargando' }, 'Cargando…'));
      ganaderos = await api('GET', '/ganaderos');
      if (pestana === 'semana') await mostrarSemana(); else await mostrarHistorial();
    }

    // ---------- Semana ----------
    async function mostrarSemana() {
      const d = await api('GET', `/liquidaciones/semana?semana=${semana.semana}&anio=${semana.anio}&fecha=${F.hoyIso()}`);
      const resumen = el('div', { class: 'tarjetas' });
      const avisos = el('div');
      const zonaTabla = el('div');
      vaciar(contenido, resumen, avisos, zonaTabla);
      vaciar(resumen,
        tarjeta('Precio del litro', d.precioLitro != null ? F.moneda(d.precioLitro) : '—', d.precioLitro != null ? `${F.litros(d.totalLitros)} en la semana` : 'sin definir: ve a Precios', d.precioLitro == null ? 'aviso' : ''),
        tarjeta('Total a pagar', F.moneda(d.totalAPagar), `${d.ganaderos.length} ${d.ganaderos.length === 1 ? 'ganadero' : 'ganaderos'}`),
        tarjeta('Pagado', F.moneda(d.totalPagado), 'liquidaciones pagadas'),
        tarjeta('Falta por pagar', F.moneda(d.totalPendiente), d.cerrada ? 'semana cerrada' : 'la semana sigue abierta', d.totalPendiente > 0 ? 'aviso' : ''));
      const notas = [];
      if (d.precioLitro == null) notas.push(el('p', { class: 'nota-aviso' }, 'Esta semana no tiene precio del litro: defínelo en Precios para poder liquidar.'));
      if (d.litrosSinGanadero > 0) notas.push(el('p', { class: 'nota-aviso' }, `${F.litros(d.litrosSinGanadero)} de leche sin ganadero no entran en ninguna liquidación: asígnalos en Leche.`));
      if (d.sinLiquidar > 0 && d.precioLitro != null) {
        notas.push(el('div', { class: 'fila-acciones' },
          el('span', {}, `${d.sinLiquidar} ${d.sinLiquidar === 1 ? 'ganadero tiene' : 'ganaderos tienen'} leche sin liquidación.`),
          el('button', { class: 'boton principal pequeno', onclick: () => generarSemana(d) }, 'Generar las que faltan')));
      }
      vaciar(avisos, notas);
      crearTabla(zonaTabla, {
        filas: d.ganaderos,
        columnas: [
          { titulo: 'Ganadero', valor: g => g.nombre, ancho: 170 },
          { titulo: 'Litros', tipo: 'numero', decimales: 1, valor: g => g.litros, total: true, ancho: 90 },
          { titulo: 'Subtotal', tipo: 'moneda', valor: g => g.subtotal, total: true, ancho: 120 },
          { titulo: 'Descuentos', tipo: 'moneda', valor: g => g.totalDescuentos, total: true, ancho: 110, clase: g => (g.totalDescuentos > 0 ? 'negativo' : '') },
          { titulo: 'Total', tipo: 'moneda', valor: g => g.total, total: true, ancho: 120 },
          { titulo: 'Liquidación', valor: g => estadoTexto(g.liquidacion), ancho: 160, clase: g => claseEstado(g.liquidacion) },
          { titulo: 'Pagada el', tipo: 'fecha', valor: g => g.liquidacion?.fechaPago, ancho: 110 }
        ],
        alTocar: g => abrirDetalle(g.ganaderoId, d.semana, d.anio),
        nombreExcel: () => `Liquidaciones semana ${d.semana} ${d.anio}`,
        hojaExcel: `Liquidaciones semana ${d.semana}`,
        vacio: 'Ningún ganadero entregó leche en esta semana.'
      });
    }

    async function generarSemana(d) {
      if (!(await confirmar('Generar liquidaciones', `Se crean las liquidaciones de la semana ${d.semana} de los ganaderos que entregaron leche, con el precio de ${F.moneda(d.precioLitro)} el litro.`, { si: 'Generar' }))) return;
      try {
        const r = await api('POST', '/liquidaciones/generar-semana', { semana: d.semana, anio: d.anio });
        aviso(`Listo: ${r.length} ${r.length === 1 ? 'liquidación' : 'liquidaciones'} de la semana ${d.semana}`);
      } catch (e) {
        aviso(e.message, { error: true });
      }
      await mostrar();
    }

    // ---------- Historial ----------
    async function mostrarHistorial() {
      const lista = await api('GET', '/liquidaciones?limit=500');
      const zonaTabla = el('div');
      vaciar(contenido, zonaTabla);
      crearTabla(zonaTabla, {
        filas: lista,
        columnas: [
          { titulo: 'N°', valor: l => numero(l.numero), ancho: 80 },
          { titulo: 'Semana', valor: l => `${l.semana} · ${F.fechaLegible(l.fechaInicio)}`, ancho: 150 },
          { titulo: 'Ganadero', valor: l => l.nombreGanadero, ancho: 160 },
          { titulo: 'Litros', tipo: 'numero', decimales: 1, valor: l => l.litros, total: true, ancho: 90 },
          { titulo: 'Total', tipo: 'moneda', valor: l => l.total, total: true, ancho: 120 },
          { titulo: 'Estado', valor: l => (l.estado === 'pagado' ? 'Pagada' : 'Pendiente'), ancho: 100, clase: l => claseEstado(l) },
          { titulo: 'Pagada el', tipo: 'fecha', valor: l => l.fechaPago, ancho: 110 },
          { titulo: 'Forma', valor: l => FORMAS[l.formaPago] || '', ancho: 110 }
        ],
        alTocar: l => abrirDetalle(l.ganaderoId, l.semana, l.anio),
        nombreExcel: 'Historial de liquidaciones',
        hojaExcel: 'Liquidaciones',
        vacio: 'Todavía no hay liquidaciones.'
      });
    }

    // ---------- Detalle ----------
    async function abrirDetalle(ganaderoId, sem, anio) {
      const caja = el('div', { class: 'caja' }, el('p', { class: 'cargando' }, 'Cargando…'));
      const d = el('dialog', { class: 'dialogo ancho' }, caja);
      document.body.append(d);
      d.addEventListener('close', () => { d.remove(); mostrar(); });
      d.showModal();
      const recargar = async () => {
        try { pintarDetalle(caja, d, await api('GET', `/liquidaciones/previa?ganaderoId=${ganaderoId}&semana=${sem}&anio=${anio}`), recargar); } catch (e) {
          vaciar(caja, el('p', { class: 'error-general' }, e.message), el('div', { class: 'botones' }, el('button', { class: 'boton secundario', onclick: () => d.close() }, 'Cerrar')));
        }
      };
      await recargar();
    }

    function pintarDetalle(caja, ventana, l, recargar) {
      const generada = l.estado !== 'sin_generar';
      const pagada = l.estado === 'pagado';
      const semanaObj = { semana: l.semana, anio: l.anio, texto: `${F.fechaLegible(l.fechaInicio)} – ${F.fechaLegible(l.fechaFin)}` };
      const titulo = generada ? `Liquidación ${numero(l.numero)}` : 'Liquidación sin generar';
      const zonaDias = el('div', { class: 'tabla-corta' });
      const zonaDescuentos = el('div', { class: 'tabla-corta' });
      const botones = [];
      botones.push(el('button', { class: 'boton secundario', onclick: () => ventana.close() }, 'Cerrar'));
      if (!pagada) botones.push(el('button', { class: 'boton secundario', onclick: () => formularioDescuento({ semana: semanaObj, ganaderos, ganaderoId: String(l.ganaderoId), alGuardar: recargar }) }, '+ Adelanto o descuento'));
      if (!generada) {
        botones.push(el('button', { class: 'boton principal', disabled: l.precioDefinido === false, title: l.precioDefinido === false ? 'Primero define el precio del litro en Precios' : null, onclick: () => generar(l, recargar) }, 'Generar liquidación'));
      } else if (pagada) {
        botones.push(el('button', { class: 'boton secundario', onclick: () => deshacerPago(l, recargar) }, 'Deshacer el pago'));
      } else {
        botones.push(el('button', { class: 'boton principal', onclick: () => pagar(l, recargar) }, 'Marcar como pagada'));
      }
      const cambioTrasPago = pagada && l.totalPagado != null && Math.abs(l.totalPagado - l.total) > 0.5;
      vaciar(caja,
        el('h2', {}, titulo),
        el('p', { class: 'ayuda' }, `${l.nombreGanadero} · semana ${l.semana} (${semanaObj.texto})`),
        el('dl', { class: 'datos' },
          el('dt', {}, 'Estado'), el('dd', { class: pagada ? 'texto-positivo' : 'texto-ambar' }, pagada ? `Pagada el ${F.fechaLegible(l.fechaPago)} · ${FORMAS[l.formaPago] || ''}` : generada ? 'Pendiente de pago' : 'Sin generar'),
          el('dt', {}, 'Litros'), el('dd', {}, F.litros(l.litros)),
          el('dt', {}, 'Precio del litro'), el('dd', {}, l.precioDefinido === false ? 'Sin definir (ve a Precios)' : F.moneda(l.precioLitro)),
          el('dt', {}, 'Subtotal'), el('dd', {}, F.moneda(l.subtotal)),
          el('dt', {}, 'Descuentos'), el('dd', {}, l.totalDescuentos > 0 ? `−${F.moneda(l.totalDescuentos)}` : F.moneda(0)),
          el('dt', {}, 'Total'), el('dd', { class: 'texto-grande' }, F.moneda(l.total)),
          ...(pagada ? [el('dt', {}, 'Se pagó'), el('dd', {}, F.moneda(l.totalPagado ?? l.total))] : []),
          ...(l.notas ? [el('dt', {}, 'Notas'), el('dd', {}, l.notas)] : [])),
        cambioTrasPago ? el('p', { class: 'nota-aviso' }, `Después del pago se corrigió la semana: el total ahora es ${F.moneda(l.total)} y se pagaron ${F.moneda(l.totalPagado)}.`) : null,
        el('h3', { class: 'subtitulo' }, 'Leche por día'), zonaDias,
        el('h3', { class: 'subtitulo' }, 'Adelantos y descuentos'), zonaDescuentos,
        el('p', { class: 'ayuda' }, 'El PDF y el envío por WhatsApp se hacen desde la app.'),
        el('div', { class: 'botones' }, botones),
        generada && !pagada ? el('div', { class: 'zona-peligro' },
          el('button', { class: 'boton peligro-borde', onclick: () => anular(l, ventana) }, 'Anular esta liquidación')) : null);
      crearTabla(zonaDias, {
        filas: l.dias || [],
        columnas: [
          { titulo: 'Día', tipo: 'fecha', valor: x => x.fecha, ancho: 110 },
          { titulo: 'Litros', tipo: 'numero', decimales: 1, valor: x => x.litros, total: true, ancho: 90 },
          { titulo: 'Entregas', tipo: 'numero', valor: x => x.entregas, total: true, ancho: 80 }
        ],
        buscador: false,
        nombreExcel: () => `Liquidacion ${generada ? numero(l.numero) : ''} ${l.nombreGanadero} semana ${l.semana}`,
        hojaExcel: 'Leche por día'
      });
      crearTabla(zonaDescuentos, {
        filas: l.descuentos || [],
        columnas: [
          { titulo: 'Fecha', tipo: 'fecha', valor: x => x.fecha, ancho: 110 },
          { titulo: 'Tipo', valor: x => TIPOS_DESCUENTO[x.tipo] || x.tipo, ancho: 130 },
          { titulo: 'Litros', tipo: 'numero', decimales: 1, valor: x => (x.tipo === 'leche_rechazada' ? x.litros : null), ancho: 80 },
          { titulo: 'Valor', tipo: 'moneda', valor: x => x.valor, total: true, ancho: 110, clase: () => 'negativo' },
          { titulo: 'Detalle', valor: x => x.descripcion || '', texto: x => x.descripcion || '', ancho: 180 }
        ],
        buscador: false,
        alTocar: pagada ? null : x => borrarDescuento({
          _id: x.descuentoId, tipo: x.tipo, fecha: x.fecha, litros: x.litros, valorDescuento: x.valor,
          nombreGanadero: l.nombreGanadero, descripcion: x.descripcion, liquidacionPagada: null
        }, recargar),
        nombreExcel: () => `Descuentos ${l.nombreGanadero} semana ${l.semana}`,
        hojaExcel: 'Descuentos',
        vacio: pagada ? 'Sin descuentos.' : 'Sin descuentos. Toca "+ Adelanto o descuento" para agregar uno.'
      });
    }

    async function generar(l, recargar) {
      try {
        const r = await api('POST', '/liquidaciones', { ganaderoId: l.ganaderoId, semana: l.semana, anio: l.anio });
        aviso(`Listo: liquidación ${numero(r.numero)} de ${l.nombreGanadero} por ${F.moneda(r.total)}`);
      } catch (e) {
        aviso(e.message, { error: true });
      }
      await recargar();
    }

    function pagar(l, recargar) {
      formulario({
        titulo: `Pagar ${numero(l.numero)}`,
        subtitulo: `${l.nombreGanadero} · ${F.moneda(l.total)}`,
        campos: [
          { id: 'fechaPago', etiqueta: 'Fecha del pago', tipo: 'fecha', valor: F.hoyIso(), max: F.hoyIso() },
          { id: 'formaPago', etiqueta: 'Forma de pago', tipo: 'lista', valor: 'efectivo', opciones: Object.entries(FORMAS).map(([valor, texto]) => ({ valor, texto })), vacio: 'Elige…' },
          { id: 'notas', etiqueta: 'Notas (opcional)', tipo: 'nota', valor: '' }
        ],
        textoGuardar: 'Marcar como pagada',
        guardar: async (v, { marcarError }) => {
          if (!v.fechaPago) { marcarError('fechaPago', 'Elige la fecha del pago'); return false; }
          if (!v.formaPago) { marcarError('formaPago', 'Elige la forma de pago'); return false; }
          if (!(await confirmar('¿Marcar como pagada?', `${numero(l.numero)} de ${l.nombreGanadero}: ${F.moneda(l.total)} en ${FORMAS[v.formaPago].toLowerCase()} el ${F.fechaLegible(v.fechaPago)}.\nAl pagarla queda congelada como comprobante.`, { si: 'Sí, está pagada' }))) return false;
          await api('PUT', `/liquidaciones/${l._id}/pagar`, { fechaPago: v.fechaPago, formaPago: v.formaPago, notas: v.notas.trim() });
          avisoDeshacer(`Listo: ${numero(l.numero)} pagada`, null, recargar, () => api('PUT', `/liquidaciones/${l._id}/pendiente`, {}));
          await recargar();
          return true;
        }
      });
    }

    async function deshacerPago(l, recargar) {
      if (!(await confirmar('¿Deshacer el pago?', `${numero(l.numero)} de ${l.nombreGanadero} vuelve a quedar pendiente y se recalcula con la leche, el precio y los descuentos de ahora.`, { si: 'Sí, deshacer el pago', peligro: true }))) return;
      const antes = { fechaPago: F.soloFecha(l.fechaPago), formaPago: l.formaPago, notas: l.notas || '' };
      await api('PUT', `/liquidaciones/${l._id}/pendiente`, {});
      avisoDeshacer(`${numero(l.numero)} volvió a pendiente`, null, recargar, () => api('PUT', `/liquidaciones/${l._id}/pagar`, antes));
      await recargar();
    }

    async function anular(l, ventana) {
      if (!(await confirmar('¿Anular la liquidación?', `${numero(l.numero)} de ${l.nombreGanadero} por ${F.moneda(l.total)}.\nSu número no se vuelve a usar y la semana no la genera sola otra vez. Podrás recuperarla con "Deshacer" o desde la Papelera durante 30 días.`, { si: 'Anular', no: 'Cancelar, no anular', peligro: true }))) return;
      try {
        const r = await api('DELETE', `/liquidaciones/${l._id}`);
        ventana.close();
        avisoDeshacer(`${numero(l.numero)} anulada`, r.papeleraId, mostrar);
      } catch (e) {
        aviso(e.message, { error: true });
      }
    }

    await mostrar();
  }
};
