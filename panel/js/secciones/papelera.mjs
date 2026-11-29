// Papelera: lo borrado en los últimos 30 días (la misma de la app). Tocar una fila → "Recuperar".
import { el, vaciar } from '../dom.mjs';
import { api } from '../api.mjs';
import * as F from '../formato.mjs';
import { crearTabla } from '../tabla.mjs';
import { confirmar, conConfirmacion, aviso } from '../dialogos.mjs';

const TIPOS = { leche: 'Leche', produccion: 'Producción', venta: 'Venta', descuento: 'Adelanto o descuento', liquidacion: 'Liquidación', abono: 'Abono' };
const DIA_MS = 24 * 60 * 60 * 1000;

export default {
  id: 'papelera',
  titulo: 'Papelera',
  usaSemana: false,
  async montar(zona) {
    const zonaTabla = el('div');
    vaciar(zona, el('p', { class: 'ayuda-seccion' }, 'Lo borrado se guarda aquí 30 días. Toca un registro para recuperarlo.'), zonaTabla);
    const tabla = crearTabla(zonaTabla, {
      columnas: [
        { titulo: 'Borrado', tipo: 'fecha', valor: e => e.borradoEn, ancho: 110 },
        { titulo: 'Qué era', valor: e => TIPOS[e.tipo] || e.tipo, ancho: 150 },
        { titulo: 'Fecha', tipo: 'fecha', valor: e => e.resumen?.fecha, ancho: 110 },
        { titulo: 'Nombre', valor: e => e.resumen?.nombre || '', ancho: 170 },
        { titulo: 'Detalle', valor: e => e.resumen?.cantidad || '', ancho: 220 },
        { titulo: 'Valor', tipo: 'moneda', valor: e => e.resumen?.valor ?? null, ancho: 110 },
        { titulo: 'Quedan', valor: e => quedan(e), ancho: 80 }
      ],
      conTotales: false,
      alTocar: e => recuperar(e),
      nombreExcel: 'Papelera QuesoData',
      hojaExcel: 'Papelera',
      vacio: 'La papelera está vacía.'
    });

    function quedan(e) {
      const dias = Math.max(0, Math.ceil((new Date(e.expiraEn) - Date.now()) / DIA_MS));
      return `${dias} ${dias === 1 ? 'día' : 'días'}`;
    }

    async function cargar() { tabla.mostrar(await api('GET', '/papelera')); }

    async function recuperar(e) {
      const texto = [TIPOS[e.tipo], e.resumen?.fecha && F.fechaLegible(e.resumen.fecha), e.resumen?.nombre, e.resumen?.cantidad,
        e.resumen?.valor != null && F.moneda(e.resumen.valor)].filter(Boolean).join(' · ');
      if (!(await confirmar('Recuperar el registro', texto, { si: 'Recuperar' }))) return;
      try {
        const r = await conConfirmacion((c) => api('POST', `/papelera/${e._id}/restaurar`, c ? { confirmar: true } : {}), 'Recuperar el registro');
        if (r) aviso('Listo: se recuperó');
      } catch (err) {
        aviso(`No se pudo recuperar: ${err.message}`, { error: true, ms: 7000 });
      }
      await cargar();
    }

    await cargar();
  }
};
