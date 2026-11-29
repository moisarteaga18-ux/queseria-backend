// Ventas de la semana: Fecha | Cliente | Tipo | Cantidad | Kg | Precio | Total | Pago.
// Pagada o "Debe $ X" (fiada), kg y el estado de cobro vienen del servidor. El precio que se propone en una venta
// nueva también (GET /ventas/precio-sugerido: el de la semana según el tipo y la unidad, como la app).
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { formulario, revisarCambios, aviso } from '../dialogos.mjs';
import { tarjeta, borrarConDeshacer, finDelDia } from '../comun.mjs';
import { abrirAbonos } from '../abonos.mjs';

const TIPO = { mayorista: 'Mayorista', libras: 'Minorista' };
const TIPO_CORTO = { mayorista: 'Mayor', libras: 'Detal' };
const UNIDAD = { kg: 'kg', libras: 'lb' };
const cantidadTexto = (v) => `${F.numero(v.cantidad)} ${UNIDAD[v.unidad] || v.unidad}`;
export const textoPago = (v) => (v.fiada ? (v.saldo > 0 ? `Debe ${F.moneda(v.saldo)}` : 'Pagada (abonos)') : 'Pagada');

export default {
  id: 'ventas',
  titulo: 'Ventas',
  usaSemana: true,
  async montar(zona, semana) {
    const resumen = el('div', { class: 'tarjetas' });
    const zonaTabla = el('div');
    vaciar(zona, resumen, zonaTabla);
    let ventas = [];
    let clientes = [];
    let productos = [];

    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Fecha', tipo: 'fecha', valor: v => v.fecha, ancho: 110 },
        { titulo: 'Cliente', valor: v => v.cliente || 'Cliente ocasional', ancho: 170 },
        { titulo: 'Tipo', valor: v => TIPO_CORTO[v.tipoVenta] || v.tipoVenta, ancho: 70 },
        { titulo: 'Cantidad', tipo: 'numero', valor: v => v.cantidad, texto: cantidadTexto, ancho: 90,
          excel: { tipo: 'texto', valor: cantidadTexto } },
        { titulo: 'Kg', tipo: 'numero', valor: v => v.kg, total: true, ancho: 80 },
        { titulo: 'Precio', tipo: 'moneda', valor: v => v.precioUnitario, ancho: 100 },
        { titulo: 'Total', tipo: 'moneda', valor: v => v.totalVenta, total: true, ancho: 110 },
        { titulo: 'Pago', valor: textoPago, ancho: 140, clase: v => (v.fiada && v.saldo > 0 ? 'ambar' : '') },
        { titulo: 'Falta', tipo: 'moneda', valor: v => (v.fiada ? v.saldo : 0), total: true, ancho: 100,
          clase: v => (v.fiada && v.saldo > 0 ? 'ambar' : '') }
      ],
      alTocar: v => formularioVenta(v),
      nombreExcel: () => `Ventas semana ${semana.semana} ${semana.anio}`,
      hojaExcel: `Ventas semana ${semana.semana}`,
      vacio: 'No hay ventas en esta semana. Toca "+ Nueva venta".',
      acciones: [el('button', { class: 'boton principal', onclick: () => formularioVenta(null) }, '+ Nueva venta')]
    });

    async function cargar() {
      [ventas, clientes, productos] = await Promise.all([
        api('GET', `/ventas?limit=3000&desde=${semana.inicio}&hasta=${finDelDia(semana.fin)}`),
        api('GET', '/clientes'),
        api('GET', '/productos')
      ]);
      ventas.sort((a, b) => F.soloFecha(a.fecha).localeCompare(F.soloFecha(b.fecha)));
      const suma = (lista, f) => lista.reduce((s, v) => s + (f(v) || 0), 0);
      const may = ventas.filter(v => v.tipoVenta === 'mayorista');
      const min = ventas.filter(v => v.tipoVenta !== 'mayorista');
      const falta = suma(ventas, v => (v.fiada ? v.saldo : 0));
      vaciar(resumen,
        tarjeta('Vendido en la semana', F.moneda(suma(ventas, v => v.totalVenta)), `${F.kg(suma(ventas, v => v.kg))} · ${ventas.length} ${ventas.length === 1 ? 'venta' : 'ventas'}`),
        tarjeta('Minorista', F.moneda(suma(min, v => v.totalVenta)), `${F.kg(suma(min, v => v.kg))} · ${min.length} ${min.length === 1 ? 'venta' : 'ventas'}`),
        tarjeta('Mayorista', F.moneda(suma(may, v => v.totalVenta)), `${F.kg(suma(may, v => v.kg))} · ${may.length} ${may.length === 1 ? 'venta' : 'ventas'}`),
        tarjeta('Falta por cobrar', F.moneda(falta), 'de las ventas fiadas de esta semana', falta > 0 ? 'aviso' : ''));
      tabla.mostrar(ventas);
    }

    const ultimaVenta = () => [...ventas].reverse()[0];

    function formularioVenta(v) {
      const origenPrecio = el('p', { class: 'ayuda' });
      const totalTexto = el('p', { class: 'total-formulario' });
      const botonAbonos = v?.fiada ? el('button', { type: 'button', class: 'boton secundario', onclick: () => {
        f.ventana.close();
        abrirAbonos({ _id: v._id, fecha: v.fecha, cliente: v.cliente, detalle: cantidadTexto(v), total: v.totalVenta, abonado: v.abonado, saldo: v.saldo }, cargar);
      } }, `Ver abonos (${textoPago(v)})`) : null;
      let ultimaSugerencia = null;
      let pedido = 0;
      const ultimo = ultimaVenta();
      const productoInicial = v ? (v.productoId || '') : (ultimo?.productoId || (productos.length === 1 ? productos[0]._id : ''));
      const nombreCliente = (id) => clientes.find(c => c._id === id)?.nombre;
      const nombreProducto = (id) => (id ? productos.find(p => p._id === id)?.nombre || 'Producto' : 'Sin producto');

      /** Precio de la semana según tipo y unidad (del servidor). [forzar] = cambió el tipo, la unidad o la fecha. */
      async function sugerir(valores, entradas, forzar) {
        if (!valores.fecha) return;
        const n = ++pedido;
        try {
          const s = await api('GET', `/ventas/precio-sugerido?fecha=${valores.fecha}&tipoVenta=${valores.tipoVenta}&unidad=${valores.unidad}` +
            (valores.productoId ? `&productoId=${valores.productoId}` : ''));
          if (n !== pedido) return;
          const tipo = valores.tipoVenta === 'mayorista' ? 'mayorista' : 'minorista';
          origenPrecio.textContent = s.origen === 'semana' ? `Precio ${tipo} de la semana ${s.semana}`
            : s.origen === 'producto' ? `Precio del producto: la semana ${s.semana} no tiene precio ${tipo} (defínelo en Precios)`
              : `La semana ${s.semana} no tiene precio ${tipo}: escríbelo o defínelo en Precios`;
          const actual = entradas.precioUnitario.value;
          const sugerido = s.precio != null ? String(s.precio) : null;
          if (sugerido != null && (forzar || actual === '' || actual === ultimaSugerencia)) {
            entradas.precioUnitario.value = sugerido;
            ultimaSugerencia = sugerido;
          } else if (sugerido == null && forzar && actual === ultimaSugerencia) {
            entradas.precioUnitario.value = '';
            ultimaSugerencia = null;
          }
          mostrarTotal(entradas);
        } catch (e) {
          origenPrecio.textContent = `No se pudo consultar el precio: ${e.message}`;
        }
      }

      function mostrarTotal(entradas) {
        const c = F.leerNumero(entradas.cantidad.value) || 0;
        const p = F.leerNumero(entradas.precioUnitario.value) || 0;
        totalTexto.textContent = `Total: ${F.moneda(c * p)}`;
      }

      let anterior = null;
      const f = formulario({
        titulo: v ? 'Corregir venta' : 'Nueva venta',
        subtitulo: v ? `${F.fechaLegible(v.fecha)} · ${v.cliente || 'Cliente ocasional'} · ${F.moneda(v.totalVenta)}` : null,
        campos: [
          { id: 'fecha', etiqueta: 'Fecha', tipo: 'fecha', valor: v ? F.soloFecha(v.fecha) : (semana.esActual ? F.hoyIso() : semana.inicio), max: F.hoyIso() },
          { id: 'clienteId', etiqueta: 'Cliente', tipo: 'lista', valor: v?.clienteId || '', opciones: clientes.map(c => ({ valor: c._id, texto: c.nombre })),
            vacio: 'Elige el cliente…', ayuda: 'Los clientes se agregan en la app (Clientes).' },
          { id: 'tipoVenta', etiqueta: 'Tipo de venta', tipo: 'lista', valor: v?.tipoVenta || 'libras',
            opciones: [{ valor: 'libras', texto: 'Minorista' }, { valor: 'mayorista', texto: 'Mayorista' }], vacio: 'Elige…' },
          { id: 'unidad', etiqueta: 'Unidad', tipo: 'lista', valor: v?.unidad || 'libras',
            opciones: [{ valor: 'libras', texto: 'Libras (lb)' }, { valor: 'kg', texto: 'Kilos (kg)' }], vacio: 'Elige…' },
          { id: 'productoId', etiqueta: 'Producto (descuenta del inventario)', tipo: 'lista', valor: productoInicial,
            opciones: productos.map(p => ({ valor: p._id, texto: `${p.nombre} · hay ${F.kg(p.stockKg)}` })), vacio: '— Sin producto (no descuenta) —' },
          { id: 'cantidad', etiqueta: 'Cantidad', tipo: 'numero', valor: v ? F.campo(v.cantidad) : '', foco: true },
          { id: 'precioUnitario', etiqueta: 'Precio por unidad', tipo: 'numero', valor: v ? F.campo(v.precioUnitario) : '' },
          { id: 'pago', etiqueta: 'Pago', tipo: 'lista', valor: v?.fiada ? 'fiada' : 'pagada',
            opciones: [{ valor: 'pagada', texto: 'Pagada' }, { valor: 'fiada', texto: 'Por pagar (fiada)' }], vacio: 'Elige…' }
        ],
        extra: el('div', {}, origenPrecio, totalTexto, botonAbonos),
        textoGuardar: v ? 'Guardar cambios' : 'Guardar',
        alBorrar: v ? () => borrar(v) : null,
        alCambiar: (val, entradas) => {
          // Al elegir el cliente, la venta toma su tipo; minorista → libras, mayorista → kilos (se puede cambiar)
          if (anterior && val.clienteId !== anterior.clienteId && val.clienteId) {
            const c = clientes.find(x => x._id === val.clienteId);
            const tipo = c?.tipo === 'Mayorista' ? 'mayorista' : 'libras';
            if (entradas.tipoVenta.value !== tipo) { entradas.tipoVenta.value = tipo; val.tipoVenta = tipo; }
          }
          if (anterior && val.tipoVenta !== anterior.tipoVenta) {
            entradas.unidad.value = val.tipoVenta === 'mayorista' ? 'kg' : 'libras';
            val.unidad = entradas.unidad.value;
          }
          const forzar = anterior && (val.tipoVenta !== anterior.tipoVenta || val.unidad !== anterior.unidad || val.fecha !== anterior.fecha || val.productoId !== anterior.productoId);
          if (forzar) sugerir(val, entradas, true);
          entradas.precioUnitario.previousElementSibling.textContent = val.unidad === 'kg' ? 'Precio por kg' : 'Precio por libra';
          mostrarTotal(entradas);
          anterior = { ...val };
        },
        guardar: async (val, { marcarError }) => {
          if (!val.fecha) { marcarError('fecha', 'Elige la fecha'); return false; }
          if (!val.clienteId) { marcarError('clienteId', 'Elige el cliente'); return false; }
          const c = F.validarPositivo(val.cantidad, 'Escribe la cantidad', 'La cantidad');
          if (c.error) { marcarError('cantidad', c.error); return false; }
          const p = F.validarPositivo(val.precioUnitario, 'Escribe el precio', 'El precio');
          if (p.error) { marcarError('precioUnitario', p.error); return false; }
          const cuerpo = {
            fecha: val.fecha, clienteId: val.clienteId, cliente: nombreCliente(val.clienteId), tipoVenta: val.tipoVenta, unidad: val.unidad,
            productoId: val.productoId || null, cantidad: c.valor, precioUnitario: p.valor, fiada: val.pago === 'fiada'
          };
          if (v) {
            const ok = await revisarCambios(`Venta del ${F.fechaLegible(v.fecha)}`, [
              { campo: 'Fecha', antes: F.fechaLegible(v.fecha), despues: F.fechaLegible(cuerpo.fecha) },
              { campo: 'Cliente', antes: v.cliente || 'Cliente ocasional', despues: cuerpo.cliente },
              { campo: 'Tipo', antes: TIPO[v.tipoVenta], despues: TIPO[cuerpo.tipoVenta] },
              { campo: 'Cantidad', antes: cantidadTexto(v), despues: cantidadTexto(cuerpo) },
              { campo: 'Precio', antes: F.moneda(v.precioUnitario), despues: F.moneda(cuerpo.precioUnitario) },
              { campo: 'Producto', antes: nombreProducto(v.productoId), despues: nombreProducto(cuerpo.productoId) },
              { campo: 'Pago', antes: v.fiada ? 'Por pagar' : 'Pagada', despues: cuerpo.fiada ? 'Por pagar' : 'Pagada' }
            ]);
            if (!ok) return false;
            await api('PUT', `/ventas/${v._id}`, cuerpo);
            aviso('Listo: se guardaron los cambios');
          } else {
            if (!cuerpo.productoId) delete cuerpo.productoId;
            const r = await api('POST', '/ventas', cuerpo);
            aviso(`Listo: venta de ${F.moneda(r.totalVenta)}${cuerpo.fiada ? ' (pendiente por pagar)' : ''}`);
          }
          await cargar();
          return true;
        }
      });
      anterior = f.leer();
      f.entradas.precioUnitario.previousElementSibling.textContent = anterior.unidad === 'kg' ? 'Precio por kg' : 'Precio por libra';
      mostrarTotal(f.entradas);
      // Venta nueva: el precio de la semana; al corregir se respeta el suyo (solo se muestra de dónde saldría)
      sugerir(anterior, f.entradas, !v);
    }

    function borrar(v) {
      return borrarConDeshacer({
        titulo: 'Borrar venta',
        datos: [
          { campo: 'Fecha', valor: F.fechaLegible(v.fecha) },
          { campo: 'Cliente', valor: v.cliente || 'Cliente ocasional' },
          { campo: 'Cantidad', valor: `${cantidadTexto(v)} · ${TIPO[v.tipoVenta]}` },
          { campo: 'Total', valor: F.moneda(v.totalVenta) },
          { campo: 'Pago', valor: textoPago(v) + (v.fiada && v.abonado > 0 ? ` (sus abonos de ${F.moneda(v.abonado)} se van con ella)` : '') }
        ],
        ruta: `/ventas/${v._id}`,
        mensaje: 'Venta borrada',
        alTerminar: cargar
      });
    }

    await cargar();
  }
};
