// Producción del día (por semana): Fecha | Leche | Queso | Libras | Lb por lata | Producto | Nota.
// Libras, libras por lata y el total de la semana los calcula el servidor. Los litros que se proponen son la leche
// recibida ese día menos la ya usada en otra producción (como la app, con /leche/dias del servidor).
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { formulario, revisarCambios, confirmar, aviso } from '../dialogos.mjs';
import { tarjeta, borrarConDeshacer } from '../comun.mjs';

export default {
  id: 'produccion',
  titulo: 'Producción',
  usaSemana: true,
  async montar(zona, semana) {
    const resumen = el('div', { class: 'tarjetas' });
    const zonaTabla = el('div');
    vaciar(zona, resumen, zonaTabla);
    let registros = [];
    let productos = [];
    let totales = null;
    const nombreProducto = (id) => (id ? productos.find(p => p._id === id)?.nombre || 'Producto' : 'Sin producto');

    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Fecha', tipo: 'fecha', valor: r => r.fecha, ancho: 110 },
        { titulo: 'Leche (L)', tipo: 'numero', decimales: 1, valor: r => r.litrosUsados, total: true, ancho: 100 },
        { titulo: 'Queso (kg)', tipo: 'numero', valor: r => r.kgProducidos, total: true, ancho: 100 },
        { titulo: 'Libras', tipo: 'numero', valor: r => r.libras, total: true, ancho: 90 },
        { titulo: 'Lb por lata', tipo: 'numero', valor: r => r.rendimiento, total: () => totales?.rendimiento ?? null, ancho: 100 },
        { titulo: 'Producto', valor: r => nombreProducto(r.productoId), ancho: 150 },
        { titulo: 'Nota', valor: r => r.observaciones || '', texto: r => r.observaciones || '', ancho: 180 }
      ],
      alTocar: r => corregir(r),
      nombreExcel: () => `Produccion semana ${semana.semana} ${semana.anio}`,
      hojaExcel: `Produccion semana ${semana.semana}`,
      vacio: 'No hay producción registrada en esta semana. Toca "+ Registrar producción".',
      acciones: [el('button', { class: 'boton principal', onclick: () => nuevo() }, '+ Registrar producción')]
    });

    async function cargar() {
      const q = `desde=${semana.inicio}&hasta=${semana.fin}`;
      [registros, productos, totales] = await Promise.all([
        api('GET', `/produccion?limit=1000&${q}`),
        api('GET', '/productos'),
        api('GET', `/produccion/resumen?${q}`)
      ]);
      registros.sort((a, b) => F.soloFecha(a.fecha).localeCompare(F.soloFecha(b.fecha)));
      vaciar(resumen,
        tarjeta('Queso producido', F.kg(totales.kgProducidos), `${F.numero(totales.libras)} lb · ${totales.registros} ${totales.registros === 1 ? 'registro' : 'registros'}`),
        tarjeta('Leche usada', F.litros(totales.litrosUsados), 'en la semana'),
        tarjeta('Rendimiento', totales.rendimiento ? `${F.numero(totales.rendimiento)} lb` : '—', 'libras de queso por lata (20 L)'));
      tabla.mostrar(registros);
    }

    /** Leche recibida y ya usada el día [fecha] (del servidor); [sinContar] = la producción que se corrige. */
    async function lecheDelDia(fecha, sinContar) {
      const d = (await api('GET', `/leche/dias?desde=${fecha}&hasta=${fecha}`))[0];
      const usada = d.litrosUsados - (sinContar && F.soloFecha(sinContar.fecha) === fecha ? sinContar.litrosUsados : 0);
      return { recibida: d.litros, usada, libre: Math.max(0, Math.round((d.litros - usada) * 100) / 100) };
    }

    function formularioProduccion(r) {
      const infoLeche = el('p', { class: 'nota-aviso' }, 'Buscando la leche de ese día…');
      let dia = null;
      let sugerido = null;
      const ultimo = [...registros].reverse().find(x => x.productoId)?.productoId;
      const productoInicial = r ? (r.productoId || '') : (ultimo || (productos.length === 1 ? productos[0]._id : ''));
      const actualizarLeche = async (valores, entradas) => {
        const fecha = valores.fecha;
        if (!fecha) return;
        try {
          dia = await lecheDelDia(fecha, r);
          infoLeche.textContent = `Leche recibida el ${F.fechaLegible(fecha)}: ${F.litros(dia.recibida)}` +
            (dia.usada > 0 ? ` · ya usada en otra producción: ${F.litros(dia.usada)}` : '') + ` · sin usar: ${F.litros(dia.libre)}`;
          // Producción nueva: se proponen los litros sin usar (si el usuario no escribió otro número)
          if (!r && (entradas.litrosUsados.value === '' || entradas.litrosUsados.value === sugerido)) {
            sugerido = dia.libre > 0 ? F.campo(dia.libre) : '';
            entradas.litrosUsados.value = sugerido;
          }
        } catch (e) {
          infoLeche.textContent = `No se pudo consultar la leche de ese día: ${e.message}`;
        }
      };
      let ultimaFecha = null;
      const f = formulario({
        titulo: r ? 'Corregir producción' : 'Registrar producción',
        subtitulo: r ? `${F.fechaLegible(r.fecha)} · ${F.kg(r.kgProducidos)} de ${F.litros(r.litrosUsados)}` : null,
        campos: [
          { id: 'fecha', etiqueta: 'Fecha', tipo: 'fecha', valor: r ? F.soloFecha(r.fecha) : (semana.esActual ? F.hoyIso() : semana.inicio), max: F.hoyIso() },
          { id: 'litrosUsados', etiqueta: 'Litros de leche usados', tipo: 'numero', valor: r ? F.campo(r.litrosUsados) : '', placeholder: '0 L' },
          { id: 'kgProducidos', etiqueta: 'Kilos de queso producidos', tipo: 'numero', valor: r ? F.campo(r.kgProducidos) : '', placeholder: '0 kg', foco: true },
          { id: 'productoId', etiqueta: 'Producto (suma el queso al inventario)', tipo: 'lista', valor: productoInicial,
            opciones: productos.map(p => ({ valor: p._id, texto: p.nombre })), vacio: '— Sin producto (no suma al inventario) —' },
          { id: 'observaciones', etiqueta: 'Nota (opcional)', tipo: 'nota', valor: r?.observaciones || '' }
        ],
        extra: infoLeche,
        textoGuardar: r ? 'Guardar cambios' : 'Guardar',
        alBorrar: r ? () => borrar(r) : null,
        alCambiar: (v, entradas) => { if (v.fecha !== ultimaFecha) { ultimaFecha = v.fecha; actualizarLeche(v, entradas); } },
        guardar: async (v, { marcarError }) => {
          if (!v.fecha) { marcarError('fecha', 'Elige la fecha'); return false; }
          const l = F.validarPositivo(v.litrosUsados, 'Escribe los litros usados', 'Los litros usados', true);
          if (l.error) { marcarError('litrosUsados', l.error); return false; }
          const k = F.validarPositivo(v.kgProducidos, 'Escribe los kilos producidos', 'Los kilos producidos', true);
          if (k.error) { marcarError('kgProducidos', k.error); return false; }
          const cuerpo = { fecha: v.fecha, litrosUsados: l.valor, kgProducidos: k.valor, productoId: v.productoId || null, observaciones: v.observaciones.trim() };
          // Más litros de los recibidos ese día: se avisa y se pide confirmación (como la app)
          if (dia && cuerpo.litrosUsados > dia.libre + 0.001 && !(await confirmar('Más leche de la recibida',
            `Registras ${F.litros(cuerpo.litrosUsados)}, pero ese día solo quedan ${F.litros(dia.libre)} sin usar ` +
            `(recibida ${F.litros(dia.recibida)}). ¿Guardar igual?`, { si: 'Sí, guardar igual' }))) return false;
          if (r) {
            const ok = await revisarCambios(`Producción del ${F.fechaLegible(r.fecha)}`, [
              { campo: 'Fecha', antes: F.fechaLegible(r.fecha), despues: F.fechaLegible(cuerpo.fecha) },
              { campo: 'Leche', antes: F.litros(r.litrosUsados), despues: F.litros(cuerpo.litrosUsados) },
              { campo: 'Queso', antes: F.kg(r.kgProducidos), despues: F.kg(cuerpo.kgProducidos) },
              { campo: 'Producto', antes: nombreProducto(r.productoId), despues: nombreProducto(cuerpo.productoId) },
              { campo: 'Nota', antes: r.observaciones || '', despues: cuerpo.observaciones }
            ]);
            if (!ok) return false;
            await api('PUT', `/produccion/${r._id}`, cuerpo);
            aviso('Listo: se guardaron los cambios');
          } else {
            if (!cuerpo.productoId) delete cuerpo.productoId;
            await api('POST', '/produccion', cuerpo);
            aviso(`Listo: ${F.kg(cuerpo.kgProducidos)} de queso con ${F.litros(cuerpo.litrosUsados)}`);
          }
          await cargar();
          return true;
        }
      });
      ultimaFecha = f.leer().fecha;
      actualizarLeche(f.leer(), f.entradas);
    }

    const nuevo = () => formularioProduccion(null);
    const corregir = (r) => formularioProduccion(r);

    function borrar(r) {
      return borrarConDeshacer({
        titulo: 'Borrar producción',
        datos: [
          { campo: 'Fecha', valor: F.fechaLegible(r.fecha) },
          { campo: 'Leche', valor: F.litros(r.litrosUsados) },
          { campo: 'Queso', valor: `${F.kg(r.kgProducidos)} (${F.numero(r.libras)} lb)` },
          { campo: 'Producto', valor: nombreProducto(r.productoId) }
        ],
        ruta: `/produccion/${r._id}`,
        mensaje: 'Producción borrada',
        alTerminar: cargar
      });
    }

    await cargar();
  }
};
