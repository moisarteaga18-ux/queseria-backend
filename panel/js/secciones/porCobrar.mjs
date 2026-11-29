// Cuentas por cobrar: ventas fiadas que faltan por pagar (del servidor: GET /ventas/por-cobrar, con días y abonos)
// y cuánto debe cada cliente. Se puede ver todo o solo las ventas de la semana elegida. Tocar = abonos de la venta.
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { tarjeta } from '../comun.mjs';
import { abrirAbonos } from '../abonos.mjs';

const UNIDAD = { kg: 'kg', libras: 'lb' };

export default {
  id: 'por-cobrar',
  titulo: 'Cuentas por cobrar',
  usaSemana: true,
  async montar(zona, semana) {
    let soloSemana = false;
    const resumen = el('div', { class: 'tarjetas' });
    const filtro = el('div', { class: 'segmento' });
    const zonaTabla = el('div');
    const tituloClientes = el('h2', { class: 'subtitulo' }, 'Lo que debe cada cliente');
    const zonaClientes = el('div');
    vaciar(zona, resumen, filtro, zonaTabla, tituloClientes, zonaClientes);
    let datos = { total: 0, cuentas: [], clientes: [] };

    const enSemana = (c) => { const f = F.soloFecha(c.fecha); return f >= semana.inicio && f <= semana.fin; };

    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Cliente', valor: c => c.cliente, ancho: 170 },
        { titulo: 'Debe', tipo: 'moneda', valor: c => c.saldo, total: true, ancho: 110, clase: () => 'ambar' },
        { titulo: 'Venta del', tipo: 'fecha', valor: c => c.fecha, ancho: 110 },
        { titulo: 'Días', tipo: 'numero', valor: c => c.dias, ancho: 60, clase: c => (c.dias > 30 ? 'negativo' : '') },
        { titulo: 'Cantidad', valor: c => `${F.numero(c.cantidad)} ${UNIDAD[c.unidad] || c.unidad}`, ancho: 90 },
        { titulo: 'Total', tipo: 'moneda', valor: c => c.total, total: true, ancho: 110 },
        { titulo: 'Abonado', tipo: 'moneda', valor: c => c.abonado, total: true, ancho: 110 },
        { titulo: 'Abonos', tipo: 'numero', valor: c => c.abonos.length, ancho: 70 }
      ],
      alTocar: c => abrirAbonos({
        _id: c.ventaId, fecha: c.fecha, cliente: c.cliente, detalle: `${F.numero(c.cantidad)} ${UNIDAD[c.unidad] || c.unidad}`,
        total: c.total, abonado: c.abonado, saldo: c.saldo
      }, cargar),
      nombreExcel: () => (soloSemana ? `Por cobrar semana ${semana.semana} ${semana.anio}` : `Cuentas por cobrar ${F.hoyIso()}`),
      hojaExcel: 'Por cobrar',
      vacio: 'Nadie te debe: no hay ventas fiadas por cobrar.'
    });

    const tablaClientes = crearTabla(zonaClientes, {
      columnas: [
        { titulo: 'Cliente', valor: c => c.cliente, ancho: 170 },
        { titulo: 'Debe', tipo: 'moneda', valor: c => c.debe, total: true, ancho: 120, clase: () => 'ambar' },
        { titulo: 'Ventas', tipo: 'numero', valor: c => c.ventas, total: true, ancho: 70 },
        { titulo: 'Desde', tipo: 'fecha', valor: c => c.desde, ancho: 110 },
        { titulo: 'Días', tipo: 'numero', valor: c => c.dias, ancho: 60, clase: c => (c.dias > 30 ? 'negativo' : '') }
      ],
      buscador: false,
      nombreExcel: () => `Deuda por cliente ${F.hoyIso()}`,
      hojaExcel: 'Por cliente',
      vacio: 'Nadie te debe.'
    });

    function pintar() {
      vaciar(filtro,
        el('button', { class: `opcion-segmento${soloSemana ? '' : ' activa'}`, onclick: () => { soloSemana = false; pintar(); } }, 'Todas las pendientes'),
        el('button', { class: `opcion-segmento${soloSemana ? ' activa' : ''}`, onclick: () => { soloSemana = true; pintar(); } }, `Solo ventas de la semana ${semana.semana}`));
      const cuentas = soloSemana ? datos.cuentas.filter(enSemana) : datos.cuentas;
      const deSemana = datos.cuentas.filter(enSemana).reduce((s, c) => s + c.saldo, 0);
      vaciar(resumen,
        tarjeta('Te deben en total', F.moneda(datos.total), `${datos.cuentas.length} ${datos.cuentas.length === 1 ? 'venta' : 'ventas'} · ${datos.clientes.length} ${datos.clientes.length === 1 ? 'cliente' : 'clientes'}`, datos.total > 0 ? 'aviso' : ''),
        tarjeta(`De la semana ${semana.semana}`, F.moneda(deSemana), 'ventas fiadas de esa semana que faltan'),
        datos.cuentas[0] ? tarjeta('La más antigua', `${datos.cuentas[0].dias} días`, `${datos.cuentas[0].cliente} · ${F.fechaLegible(datos.cuentas[0].fecha)}`, datos.cuentas[0].dias > 30 ? 'negativa' : '') : null);
      tabla.mostrar(cuentas);
      tituloClientes.hidden = soloSemana;
      zonaClientes.hidden = soloSemana;
      tablaClientes.mostrar(datos.clientes);
    }

    async function cargar() {
      datos = await api('GET', `/ventas/por-cobrar?fecha=${F.hoyIso()}`);
      pintar();
    }

    await cargar();
  }
};
