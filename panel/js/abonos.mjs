// Abonos de una venta fiada (como Abonos.kt de la app): lista con fecha y valor, "Abonar", corregir (cambios a la
// vista) y borrar (confirmación + Deshacer dentro de la ventana). El servidor valida que el abono no pase de lo que
// falta y que no sea de antes de la venta; cuando lo abonado llega al total, la venta queda pagada.
import { el, vaciar } from './dom.mjs';
import { api } from './api.mjs';
import * as F from './formato.mjs';
import { crearTabla } from './tabla.mjs';
import { formulario, revisarCambios, aviso, confirmarBorrado, avisoDeshacer } from './dialogos.mjs';

/**
 * Abre la ventana de abonos. venta: { _id, fecha, cliente, total, abonado, saldo }. [alCambiar] se llama después
 * de cada cambio (para recargar la tabla de atrás).
 */
export function abrirAbonos(venta, alCambiar) {
  const estado = { ...venta };
  const cabecera = el('div');
  const zonaTabla = el('div', { class: 'tabla-corta' });
  const botonAbonar = el('button', { class: 'boton principal', onclick: () => abonar() }, 'Abonar');
  const d = el('dialog', { class: 'dialogo ancho' }, el('div', { class: 'caja' },
    el('h2', {}, `Abonos · ${venta.cliente || 'Cliente'}`),
    cabecera,
    zonaTabla,
    el('div', { class: 'botones' },
      el('button', { class: 'boton secundario', onclick: () => d.close() }, 'Cerrar'),
      botonAbonar)));
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.showModal();

  let abonos = [];
  const tabla = crearTabla(zonaTabla, {
    columnas: [
      { titulo: 'Fecha', tipo: 'fecha', valor: a => a.fecha, ancho: 110 },
      { titulo: 'Valor', tipo: 'moneda', valor: a => a.valor, total: true, ancho: 120 },
      { titulo: 'Nota', valor: a => a.nota || '', texto: a => a.nota || '', ancho: 200 }
    ],
    alTocar: a => corregir(a),
    buscador: false,
    nombreExcel: () => `Abonos ${venta.cliente || ''} ${F.soloFecha(venta.fecha)}`,
    hojaExcel: 'Abonos',
    vacio: 'Todavía no hay abonos. Toca "Abonar" cuando te paguen una parte o todo.'
  });

  function pintarCabecera() {
    const pagada = estado.saldo <= 0;
    vaciar(cabecera, el('dl', { class: 'datos' },
      el('dt', {}, 'Venta'), el('dd', {}, `${F.fechaLegible(venta.fecha)}${venta.detalle ? ` · ${venta.detalle}` : ''}`),
      el('dt', {}, 'Total'), el('dd', {}, F.moneda(estado.total)),
      el('dt', {}, 'Abonado'), el('dd', {}, F.moneda(estado.abonado)),
      el('dt', {}, 'Falta'), el('dd', { class: pagada ? 'texto-positivo' : 'texto-ambar' }, pagada ? 'Nada: ya está pagada' : F.moneda(estado.saldo))));
    botonAbonar.disabled = pagada;
  }

  /** Abonos y estado de la venta (total, abonado, falta) tal como los calcula el servidor. */
  async function cargar() {
    const r = await api('GET', `/abonos/venta/${venta._id}`);
    abonos = r.abonos;
    Object.assign(estado, { total: r.venta.total, abonado: r.venta.abonado, saldo: r.venta.saldo });
    tabla.mostrar(abonos);
    pintarCabecera();
  }

  async function actualizar() {
    await cargar();
    alCambiar?.();
  }

  function formularioAbono(a) {
    const maximo = a ? estado.saldo + a.valor : estado.saldo;
    const botonTodo = el('button', { type: 'button', class: 'boton secundario pequeno', onclick: () => {
      f.entradas.valor.value = F.campo(maximo);
      f.entradas.valor.dispatchEvent(new Event('input'));
    } }, `Poner todo lo que falta (${F.moneda(maximo)})`);
    const f = formulario({
      titulo: a ? 'Corregir abono' : 'Abonar',
      subtitulo: `${venta.cliente || 'Cliente'} · falta ${F.moneda(estado.saldo)}`,
      campos: [
        { id: 'fecha', etiqueta: 'Fecha del abono', tipo: 'fecha', valor: a ? F.soloFecha(a.fecha) : F.hoyIso(), max: F.hoyIso() },
        { id: 'valor', etiqueta: 'Valor', tipo: 'numero', valor: a ? F.campo(a.valor) : '', placeholder: '$ 0', foco: true },
        { id: 'nota', etiqueta: 'Nota (opcional)', tipo: 'nota', valor: a?.nota || '' }
      ],
      extra: botonTodo,
      textoGuardar: a ? 'Guardar cambios' : 'Abonar',
      alBorrar: a ? () => borrar(a) : null,
      guardar: async (v, { marcarError }) => {
        if (!v.fecha) { marcarError('fecha', 'Elige la fecha'); return false; }
        const val = F.validarPositivo(v.valor, 'Escribe el valor del abono', 'El valor');
        if (val.error) { marcarError('valor', val.error); return false; }
        if (val.valor > maximo + 0.005) { marcarError('valor', `Solo falta ${F.moneda(maximo)}: el abono no puede ser mayor`); return false; }
        const cuerpo = { fecha: v.fecha, valor: val.valor, nota: v.nota.trim() };
        let r;
        if (a) {
          const ok = await revisarCambios(`Abono del ${F.fechaLegible(a.fecha)}`, [
            { campo: 'Fecha', antes: F.fechaLegible(a.fecha), despues: F.fechaLegible(cuerpo.fecha) },
            { campo: 'Valor', antes: F.moneda(a.valor), despues: F.moneda(cuerpo.valor) },
            { campo: 'Nota', antes: a.nota || '', despues: cuerpo.nota }
          ]);
          if (!ok) return false;
          r = await api('PUT', `/abonos/${a._id}`, cuerpo);
          aviso('Listo: abono corregido');
        } else {
          r = await api('POST', '/abonos', { ventaId: venta._id, ...cuerpo });
          aviso(r.venta.pagada ? `Listo: abono de ${F.moneda(cuerpo.valor)}. La venta quedó pagada` : `Listo: abono de ${F.moneda(cuerpo.valor)}. Falta ${F.moneda(r.venta.saldo)}`);
        }
        await actualizar();
        return true;
      }
    });
  }

  const abonar = () => formularioAbono(null);
  const corregir = (a) => formularioAbono(a);

  async function borrar(a) {
    if (!(await confirmarBorrado('Borrar abono', [
      { campo: 'Cliente', valor: venta.cliente || 'Cliente' },
      { campo: 'Fecha', valor: F.fechaLegible(a.fecha) },
      { campo: 'Valor', valor: F.moneda(a.valor) }
    ]))) return false;
    const r = await api('DELETE', `/abonos/${a._id}`);
    avisoDeshacer('Abono borrado', r.papeleraId, actualizar);
    await actualizar();
    return true;
  }

  cargar().catch(e => aviso(`No se pudieron cargar los abonos: ${e.message}`, { error: true }));
}
