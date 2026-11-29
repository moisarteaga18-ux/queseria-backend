// Merma (manual, como la app): por semana, lo producido, lo vendido, lo que sobró, lo pasado a la siguiente y la
// merma que registró el usuario (o "Por registrar"). Todo lo calcula el servidor (GET /merma). Registrar o corregir
// (sugiere lo que sobró menos lo pasado; merma + pasado ≤ sobró, lo valida el servidor), quitar (Deshacer = volver a
// registrarla) y pasar queso a la semana siguiente.
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { formulario, revisarCambios, aviso, confirmar, avisoDeshacer } from '../dialogos.mjs';
import { tarjeta } from '../comun.mjs';

const textoMerma = (s) => (s.mermaKg != null ? F.kg(s.mermaKg) : s.mermaPendiente ? 'Por registrar' : '—');

export default {
  id: 'merma',
  titulo: 'Merma',
  usaSemana: true,
  async montar(zona, semana) {
    const resumen = el('div', { class: 'tarjetas' });
    const acciones = el('div', { class: 'fila-acciones' });
    const zonaTabla = el('div');
    vaciar(zona, resumen, acciones, zonaTabla);
    let datos = null;
    const esLaElegida = (s) => s.semana === semana.semana && s.anio === semana.anio;

    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Semana', valor: s => `${s.semana} · ${s.texto}`, ancho: 170 },
        { titulo: 'Venía', tipo: 'numero', valor: s => s.stockInicialKg, ancho: 80 },
        { titulo: 'Producido', tipo: 'numero', valor: s => s.kgProducidos, total: true, ancho: 95 },
        { titulo: 'Vendido', tipo: 'numero', valor: s => s.kgVendidos, total: true, ancho: 90 },
        { titulo: 'Sobró', tipo: 'numero', valor: s => s.sobranteKg, ancho: 80 },
        { titulo: 'Pasado', tipo: 'numero', valor: s => s.kgPasados, ancho: 80 },
        { titulo: 'Merma', tipo: 'numero', valor: s => s.mermaKg, texto: textoMerma, total: true, ancho: 110,
          clase: s => (s.mermaPendiente ? 'ambar' : ''), excel: { tipo: 'numero', valor: s => s.mermaKg } },
        { titulo: '%', tipo: 'numero', decimales: 1, valor: s => s.mermaPct, ancho: 60 },
        { titulo: 'Valor merma', tipo: 'moneda', valor: s => s.valorMerma, total: true, ancho: 110, clase: s => (s.valorMerma > 0 ? 'negativo' : '') },
        { titulo: 'Revisar', valor: s => s.revisar || '', texto: s => (s.revisar ? `⚠ ${s.revisar}` : ''), ancho: 260, clase: s => (s.revisar ? 'ambar' : '') }
      ],
      marca: s => (esLaElegida(s) ? 'elegida' : null),
      alTocar: s => abrir(s),
      nombreExcel: () => `Merma ${F.hoyIso()}`,
      hojaExcel: 'Merma',
      vacio: 'Todavía no hay semanas con queso.'
    });

    async function cargar() {
      datos = await api('GET', `/merma?fecha=${F.hoyIso()}`);
      const elegida = datos.semanas.find(esLaElegida);
      const pendientes = datos.semanas.filter(s => s.mermaPendiente).length;
      vaciar(resumen,
        tarjeta('Merma promedio', `${F.numero(datos.promedioPct, 1)} %`, 'de las semanas con merma registrada'),
        tarjeta('Por registrar', String(pendientes), pendientes === 1 ? 'semana cerrada sin merma' : 'semanas cerradas sin merma', pendientes ? 'aviso' : ''),
        tarjeta('Queso por vender hoy', F.kg(datos.porVenderKg), 'de la semana en curso'),
        elegida ? tarjeta(`Semana ${elegida.semana}`, textoMerma(elegida),
          elegida.cerrada ? `sobró ${F.kg(elegida.sobranteKg)}${elegida.kgPasados ? ` · pasaste ${F.kg(elegida.kgPasados)}` : ''}` : 'la merma se registra desde el viernes siguiente',
          elegida.mermaPendiente ? 'aviso' : '') : null);
      vaciar(acciones, elegida?.cerrada && elegida.stockInicialKg + elegida.kgProducidos > 0
        ? el('button', { class: 'boton principal', onclick: () => abrir(elegida) }, elegida.mermaKg != null ? `Corregir la merma de la semana ${elegida.semana}` : `Registrar la merma de la semana ${elegida.semana}`)
        : el('span', { class: 'ayuda' }, 'Toca una semana cerrada para registrar su merma o pasar queso a la siguiente.'));
      tabla.mostrar(datos.semanas);
    }

    function abrir(s) {
      if (!s.cerrada) { aviso(`La merma de la semana ${s.semana} se registra desde el viernes siguiente`); return; }
      if (s.stockInicialKg + s.kgProducidos <= 0) { aviso(`La semana ${s.semana} no tuvo queso: no hay merma que registrar`); return; }
      registrar(s);
    }

    function registrar(s) {
      const precio = s.precioPromedioKg ?? s.precioRegistradoKg;
      const valor = el('p', { class: 'total-formulario' });
      const mostrarValor = (kg) => {
        valor.textContent = kg == null ? '' : precio ? `Valor: ${F.moneda(Math.round(kg * precio))} (${F.kg(kg)} × ${F.moneda(precio)}/kg, ${s.precioPromedioKg != null ? 'precio promedio de venta' : 'precio registrado'})` : 'Sin valor: no hubo ventas ni precio del queso';
      };
      const usar = el('button', { type: 'button', class: 'boton secundario pequeno', onclick: () => {
        f.entradas.kg.value = F.campo(s.mermaSugeridaKg);
        f.entradas.kg.dispatchEvent(new Event('input'));
      } }, `Usar lo que sobró (${F.kg(s.mermaSugeridaKg)})`);
      const pasar = el('button', { type: 'button', class: 'boton secundario pequeno', onclick: () => { f.ventana.close(); pasarQueso(s); } }, 'Pasar queso a la semana siguiente');
      const datosSemana = el('dl', { class: 'datos' },
        ...(s.stockInicialKg > 0 ? [el('dt', {}, 'Venía de la anterior'), el('dd', {}, F.kg(s.stockInicialKg))] : []),
        el('dt', {}, 'Producido'), el('dd', {}, F.kg(s.kgProducidos)),
        el('dt', {}, 'Vendido'), el('dd', {}, F.kg(s.kgVendidos) + (s.kgVendidosViernesSiguiente > 0 ? ` (${F.kg(s.kgVendidosViernesSiguiente)} el viernes siguiente)` : '')),
        el('dt', {}, 'Sobró'), el('dd', {}, F.kg(s.sobranteKg)),
        el('dt', {}, 'Pasado a la siguiente'), el('dd', {}, F.kg(s.kgPasados)),
        el('dt', {}, 'Merma registrada'), el('dd', { class: s.mermaPendiente ? 'texto-ambar' : '' }, s.mermaKg != null ? `${F.kg(s.mermaKg)} · ${F.numero(s.mermaPct, 1)} %` : 'Pendiente por registrar'));
      const f = formulario({
        titulo: `${s.mermaKg != null ? 'Corregir' : 'Registrar'} merma · semana ${s.semana}`,
        subtitulo: s.texto,
        campos: [
          { id: 'kg', etiqueta: 'Kg de queso que se perdió', tipo: 'numero', valor: s.mermaKg != null ? F.campo(s.mermaKg) : F.campo(s.mermaSugeridaKg), foco: true,
            ayuda: `Se sugiere lo que sobró menos lo que pasaste: ${F.kg(s.mermaSugeridaKg)}. Puedes cambiarlo (0 si no hubo merma).` }
        ],
        extra: el('div', {}, datosSemana, el('div', { class: 'fila-acciones' }, usar, pasar), valor, s.revisar ? el('p', { class: 'nota-aviso' }, `⚠ ${s.revisar}`) : null),
        textoGuardar: s.mermaKg != null ? 'Guardar cambios' : 'Registrar merma',
        alBorrar: s.mermaKg != null ? () => quitar(s) : null,
        textoBorrar: 'Quitar la merma registrada',
        alCambiar: (v) => mostrarValor(F.leerNumero(v.kg)),
        guardar: async (v, { marcarError }) => {
          if (v.kg == null || v.kg.trim() === '') { marcarError('kg', 'Escribe los kg de merma (0 si no hubo)'); return false; }
          const kg = F.leerNumero(v.kg);
          if (kg == null) { marcarError('kg', 'Escribe un número válido'); return false; }
          if (kg < 0) { marcarError('kg', 'Los kg no pueden ser negativos'); return false; }
          if (s.mermaKg != null) {
            const ok = await revisarCambios(`Merma de la semana ${s.semana}`, [{ campo: 'Merma', antes: F.kg(s.mermaKg), despues: F.kg(kg) }]);
            if (!ok) return false;
          }
          try {
            await api('PUT', `/merma/${s.anio}/${s.semana}/merma`, { kg, fecha: F.hoyIso() });
          } catch (e) {
            marcarError('kg', e.message);
            return false;
          }
          aviso(`Listo: merma de la semana ${s.semana}: ${F.kg(kg)}`);
          await cargar();
          return true;
        }
      });
      mostrarValor(F.leerNumero(f.leer().kg));
    }

    async function quitar(s) {
      if (!(await confirmar('¿Quitar la merma registrada?', `Semana ${s.semana}: ${F.kg(s.mermaKg)}. La semana vuelve a quedar "pendiente por registrar".`, { si: 'Quitar', no: 'Cancelar, no quitar', peligro: true }))) return false;
      const r = await api('DELETE', `/merma/${s.anio}/${s.semana}/merma?fecha=${F.hoyIso()}`);
      avisoDeshacer(`Merma de la semana ${s.semana} quitada`, null, cargar,
        () => api('PUT', `/merma/${s.anio}/${s.semana}/merma`, { kg: r.anterior, fecha: F.hoyIso() }));
      await cargar();
      return true;
    }

    function pasarQueso(s) {
      formulario({
        titulo: `Pasar queso · semana ${s.semana}`,
        subtitulo: `Sobró ${F.kg(s.sobranteKg)}${s.mermaKg != null ? ` y registraste ${F.kg(s.mermaKg)} de merma` : ''}. Esos kg se venden como queso de la semana siguiente.`,
        campos: [
          { id: 'kgFinal', etiqueta: 'Kg que pasas a la semana siguiente', tipo: 'numero', valor: s.kgPasados > 0 ? F.campo(s.kgPasados) : '', foco: true,
            ayuda: 'Escribe 0 para no pasar nada (o para deshacerlo).' }
        ],
        textoGuardar: 'Guardar',
        guardar: async (v, { marcarError }) => {
          const kg = v.kgFinal.trim() === '' ? 0 : F.leerNumero(v.kgFinal);
          if (kg == null) { marcarError('kgFinal', 'Escribe un número válido'); return false; }
          if (kg < 0) { marcarError('kgFinal', 'Los kg no pueden ser negativos'); return false; }
          const ok = await revisarCambios(`Queso pasado de la semana ${s.semana}`, [{ campo: 'Pasado a la siguiente', antes: F.kg(s.kgPasados), despues: F.kg(kg) }]);
          if (!ok) return false;
          try {
            await api('PUT', `/merma/${s.anio}/${s.semana}`, { kgFinal: kg, fecha: F.hoyIso() });
          } catch (e) {
            marcarError('kgFinal', e.message);
            return false;
          }
          aviso(kg > 0 ? `Listo: ${F.kg(kg)} de la semana ${s.semana} pasan a la siguiente` : `Listo: la semana ${s.semana} no pasa queso a la siguiente`);
          await cargar();
          return true;
        }
      });
    }

    await cargar();
  }
};
