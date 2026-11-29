// Leche recibida (por semana): tabla Fecha | Ganadero | Litros | Precio del litro | Valor | Nota.
// El precio y el valor vienen del servidor (litros × precio del litro de la semana, la misma cuenta de la
// liquidación). Agregar, corregir (con los cambios a la vista) y borrar (confirmación + Deshacer + Papelera).
// Si la semana ya está pagada al ganadero, el servidor pide confirmación y se muestra su aviso.
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { formulario, revisarCambios, confirmarBorrado, conConfirmacion, avisoDeshacer, aviso } from '../dialogos.mjs';

export default {
  id: 'leche',
  titulo: 'Leche recibida',
  usaSemana: true,
  async montar(zona, semana) {
    const resumen = el('div', { class: 'tarjetas' });
    const zonaTabla = el('div');
    vaciar(zona, resumen, zonaTabla);
    let ganaderos = [];
    let registros = [];

    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Fecha', tipo: 'fecha', valor: r => r.fecha, ancho: 110 },
        { titulo: 'Ganadero', valor: r => r.nombreGanadero || 'Sin ganadero', ancho: 170 },
        { titulo: 'Litros', tipo: 'numero', decimales: 1, valor: r => r.litros, total: true, ancho: 90 },
        { titulo: 'Precio litro', tipo: 'moneda', valor: r => r.precioLitro, ancho: 100 },
        { titulo: 'Valor', tipo: 'moneda', valor: r => r.valor, total: true, ancho: 110 },
        { titulo: 'Nota', valor: r => r.observaciones || '', texto: r => r.observaciones || '', ancho: 180 }
      ],
      marca: r => (r.ganaderoId ? null : 'aviso'),
      alTocar: r => corregir(r),
      nombreExcel: () => `Leche semana ${semana.semana} ${semana.anio}`,
      hojaExcel: `Leche semana ${semana.semana}`,
      vacio: 'No hay leche registrada en esta semana. Toca "+ Registrar leche".',
      acciones: [el('button', { class: 'boton principal', onclick: () => nuevo() }, '+ Registrar leche')]
    });

    async function cargar() {
      [registros, ganaderos] = await Promise.all([
        api('GET', `/leche?limit=2000&desde=${semana.inicio}&hasta=${semana.fin}`),
        api('GET', '/ganaderos')
      ]);
      registros.sort((a, b) => F.soloFecha(a.fecha).localeCompare(F.soloFecha(b.fecha)));
      const litros = registros.reduce((s, r) => s + r.litros, 0);
      const conValor = registros.filter(r => r.valor != null);
      const sinGanadero = registros.filter(r => !r.ganaderoId).length;
      vaciar(resumen,
        tarjeta('Litros de la semana', F.litros(litros), `${registros.length} ${registros.length === 1 ? 'entrega' : 'entregas'}`),
        tarjeta('Valor de la leche', conValor.length ? F.moneda(conValor.reduce((s, r) => s + r.valor, 0)) : '—',
          registros[0]?.precioLitro != null ? `a ${F.moneda(registros[0].precioLitro)} el litro` : 'sin precio del litro esta semana'),
        sinGanadero ? tarjeta('Sin ganadero', String(sinGanadero), 'tócalos en la tabla para asignarlo', 'aviso') : null);
      tabla.mostrar(registros);
    }

    const opcionesGanadero = (actualId) => {
      const lista = ganaderos.map(g => ({ valor: g._id, texto: g.nombre }));
      if (actualId && !lista.some(o => o.valor === actualId)) lista.push({ valor: actualId, texto: 'Ganadero archivado' });
      return lista;
    };

    function camposLeche(r) {
      return [
        { id: 'fecha', etiqueta: 'Fecha', tipo: 'fecha', valor: r ? F.soloFecha(r.fecha) : (semana.esActual ? F.hoyIso() : semana.inicio), max: F.hoyIso() },
        { id: 'ganaderoId', etiqueta: '¿De qué ganadero?', tipo: 'lista', valor: r?.ganaderoId || '', opciones: opcionesGanadero(r?.ganaderoId), vacio: 'Elige el ganadero…' },
        { id: 'litros', etiqueta: 'Litros', tipo: 'numero', valor: r ? F.campo(r.litros) : '', placeholder: '0 L', foco: !r },
        { id: 'observaciones', etiqueta: 'Nota (opcional)', tipo: 'nota', valor: r?.observaciones || '' }
      ];
    }

    /** Valida como la app; devuelve el cuerpo para el servidor o null. */
    function validar(v, marcarError) {
      if (!v.fecha) { marcarError('fecha', 'Elige la fecha'); return null; }
      if (!v.ganaderoId) { marcarError('ganaderoId', 'Elige de qué ganadero viene la leche'); return null; }
      const l = F.validarPositivo(v.litros, 'Escribe los litros', 'Los litros', true);
      if (l.error) { marcarError('litros', l.error); return null; }
      return { fecha: v.fecha, ganaderoId: v.ganaderoId, litros: l.valor, observaciones: v.observaciones.trim() };
    }

    const nombreDe = (id) => ganaderos.find(g => g._id === id)?.nombre || 'Sin ganadero';

    function nuevo() {
      if (!ganaderos.length) { aviso('Primero registra un ganadero en la app (Configuración → Ganaderos).', { error: true }); return; }
      formulario({
        titulo: 'Registrar leche',
        campos: camposLeche(null),
        guardar: async (v, { marcarError }) => {
          const cuerpo = validar(v, marcarError);
          if (!cuerpo) return false;
          const r = await conConfirmacion((confirmar) => api('POST', '/leche', { ...cuerpo, ...(confirmar ? { confirmar: true } : {}) }), 'Semana ya pagada');
          if (!r) return false;
          aviso(`Listo: ${F.litros(cuerpo.litros)} de ${nombreDe(cuerpo.ganaderoId)} el ${F.fechaLegible(cuerpo.fecha)}`);
          await cargar();
          return true;
        }
      });
    }

    function corregir(r) {
      formulario({
        titulo: 'Corregir leche',
        subtitulo: `${F.fechaLegible(r.fecha)} · ${r.nombreGanadero || 'Sin ganadero'} · ${F.litros(r.litros)}`,
        campos: camposLeche(r),
        textoGuardar: 'Guardar cambios',
        alBorrar: () => borrar(r),
        guardar: async (v, { marcarError }) => {
          const cuerpo = validar(v, marcarError);
          if (!cuerpo) return false;
          const ok = await revisarCambios(`Leche del ${F.fechaLegible(r.fecha)}`, [
            { campo: 'Fecha', antes: F.fechaLegible(r.fecha), despues: F.fechaLegible(cuerpo.fecha) },
            { campo: 'Ganadero', antes: r.nombreGanadero || 'Sin ganadero', despues: nombreDe(cuerpo.ganaderoId) },
            { campo: 'Litros', antes: F.litros(r.litros), despues: F.litros(cuerpo.litros) },
            { campo: 'Nota', antes: r.observaciones || '', despues: cuerpo.observaciones }
          ]);
          if (!ok) return false;
          const res = await conConfirmacion((confirmar) => api('PUT', `/leche/${r._id}`, { ...cuerpo, ...(confirmar ? { confirmar: true } : {}) }), 'Semana ya pagada');
          if (!res) return false;
          aviso('Listo: se guardaron los cambios');
          await cargar();
          return true;
        }
      });
    }

    async function borrar(r) {
      const si = await confirmarBorrado('Borrar registro de leche', [
        { campo: 'Fecha', valor: F.fechaLegible(r.fecha) },
        { campo: 'Ganadero', valor: r.nombreGanadero || 'Sin ganadero' },
        { campo: 'Litros', valor: F.litros(r.litros) },
        { campo: 'Valor', valor: r.valor != null ? F.moneda(r.valor) : '—' }
      ]);
      if (!si) return false;
      const res = await conConfirmacion((confirmar) => api('DELETE', `/leche/${r._id}${confirmar ? '?confirmar=true' : ''}`), 'Semana ya pagada');
      if (!res) return false;
      avisoDeshacer('Registro de leche borrado', res.papeleraId, cargar);
      await cargar();
      return true;
    }

    await cargar();
  }
};

export function tarjeta(titulo, valor, detalle, clase = '') {
  return el('div', { class: `tarjeta ${clase}` },
    el('span', { class: 'tarjeta-titulo' }, titulo),
    el('strong', { class: 'tarjeta-valor' }, valor),
    detalle ? el('span', { class: 'tarjeta-detalle' }, detalle) : null);
}
