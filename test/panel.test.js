// Panel web (/panel): páginas servidas por el mismo servidor, sesión corta que se renueva, cada usuario ve solo
// sus datos, valor de la leche calculado en el servidor y las funciones de la página (formato, Excel, inactividad).
// Base temporal en memoria (nunca la real).
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');
const jwt = require('jsonwebtoken');
const { iniciar, diaIso } = require('./ayuda');
const { semanaDeFecha, semanaAnterior, rangoSemana } = require('../src/utils/semana');

const modulo = (nombre) => import(pathToFileURL(path.join(__dirname, '..', 'panel', 'js', nombre)).href);
const hoy = semanaDeFecha(new Date());
const S = semanaAnterior(hoy.semana, hoy.anio);
const VIERNES = rangoSemana(S.semana, S.anio).inicio;
const LUNES = diaIso(VIERNES, 3);
const JUEVES = diaIso(VIERNES, 6);

describe('Panel web: páginas y sesión', () => {
  let entorno, tokenApp, ganaderoId;
  const llamar = (m, r, c, t) => entorno.api(m, r, c, t);

  before(async () => {
    entorno = await iniciar();
    tokenApp = await entorno.crearUsuario('prueba_panel', 'clave123');
    ganaderoId = (await llamar('POST', '/ganaderos', { nombre: 'Ganadero Panel' }, tokenApp)).body.data._id;
  });
  after(async () => { await entorno.cerrar(); });

  test('/panel abre la página con cabeceras de seguridad', async () => {
    const r1 = await fetch(`${entorno.raiz}/panel`, { redirect: 'manual' });
    assert.equal(r1.status, 301);
    assert.match(r1.headers.get('location'), /\/panel\/$/);
    const r = await fetch(`${entorno.raiz}/panel/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(await r.text(), /js\/principal\.mjs/);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  });

  test('los archivos de la página se sirven con su tipo; nada fuera de panel/', async () => {
    const js = await fetch(`${entorno.raiz}/panel/js/principal.mjs`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    const css = await fetch(`${entorno.raiz}/panel/estilos.css`);
    assert.match(css.headers.get('content-type'), /text\/css/);
    for (const ruta of ['/panel/../src/config.js', '/panel/%2e%2e/src/config.js', '/panel/..%2fsrc%2fconfig.js', '/panel/.env']) {
      const r = await fetch(`${entorno.raiz}${ruta}`);
      assert.notEqual(r.status, 200, ruta);
      assert.doesNotMatch(await r.text(), /JWT_SECRET/, ruta);
    }
  });

  test('entrar con panel: true da una sesión de 30 minutos; la app sigue con sesiones largas', async () => {
    const panel = await llamar('POST', '/auth/login', { username: 'prueba_panel', password: 'clave123', panel: true });
    assert.equal(panel.status, 200);
    const p = jwt.decode(panel.body.data.token);
    assert.equal(p.panel, true);
    assert.equal(p.exp - p.iat, 30 * 60);
    const app = await llamar('POST', '/auth/login', { username: 'prueba_panel', password: 'clave123' });
    const a = jwt.decode(app.body.data.token);
    assert.equal(a.panel, undefined);
    assert.equal(a.exp - a.iat, 180 * 24 * 60 * 60);
    // panel: "true" (texto) no cuenta: solo el valor true
    const texto = await llamar('POST', '/auth/login', { username: 'prueba_panel', password: 'clave123', panel: 'true' });
    assert.equal(jwt.decode(texto.body.data.token).panel, undefined);
  });

  test('contraseña mal → 401 con el mismo mensaje de la app', async () => {
    const r = await llamar('POST', '/auth/login', { username: 'prueba_panel', password: 'mala', panel: true });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'Usuario o contraseña incorrectos');
  });

  test('renovar: solo sesiones del panel que sigan valiendo', async () => {
    const panel = (await llamar('POST', '/auth/login', { username: 'prueba_panel', password: 'clave123', panel: true })).body.data.token;
    const r = await llamar('POST', '/auth/renovar', {}, panel);
    assert.equal(r.status, 200);
    assert.equal(jwt.decode(r.body.data.token).panel, true);
    assert.equal(r.body.data.usuario.username, 'prueba_panel');
    // Sesión de la app: no se "renueva" (ya es larga)
    assert.equal((await llamar('POST', '/auth/renovar', {}, tokenApp)).status, 400);
    // Vencida o sin sesión: 401
    const id = jwt.decode(panel).id;
    const vencida = jwt.sign({ id, username: 'prueba_panel', panel: true, iat: Math.floor(Date.now() / 1000) - 3600, exp: Math.floor(Date.now() / 1000) - 60 },
      process.env.JWT_SECRET, { algorithm: 'HS256' });
    assert.equal((await llamar('POST', '/auth/renovar', {}, vencida)).status, 401);
    assert.equal((await llamar('GET', '/leche', undefined, vencida)).status, 401);
    assert.equal((await llamar('POST', '/auth/renovar', {})).status, 401);
  });

  test('con la sesión del panel cada usuario ve y cambia solo sus datos', async () => {
    const panelA = (await llamar('POST', '/auth/login', { username: 'prueba_panel', password: 'clave123', panel: true })).body.data.token;
    await entorno.crearUsuario('prueba_panel_otro', 'clave456');
    const panelB = (await llamar('POST', '/auth/login', { username: 'prueba_panel_otro', password: 'clave456', panel: true })).body.data.token;
    const creada = (await llamar('POST', '/leche', { fecha: LUNES, litros: 30, ganaderoId }, panelA)).body.data;
    const deB = (await llamar('GET', `/leche?desde=${diaIso(VIERNES)}&hasta=${JUEVES}`, undefined, panelB)).body.data;
    assert.equal(deB.length, 0);
    assert.equal((await llamar('PUT', `/leche/${creada._id}`, { litros: 99 }, panelB)).status, 404);
    await llamar('DELETE', `/leche/${creada._id}`, undefined, panelB);
    const deA = (await llamar('GET', `/leche?desde=${diaIso(VIERNES)}&hasta=${JUEVES}`, undefined, panelA)).body.data;
    assert.equal(deA.find(l => l._id === creada._id).litros, 30);
    await llamar('DELETE', `/leche/${creada._id}`, undefined, panelA);
  });
});

describe('Panel web: datos que calcula el servidor', () => {
  let entorno, token, ganaderoId;
  const llamar = (m, r, c, t = token) => entorno.api(m, r, c, t);

  before(async () => {
    entorno = await iniciar();
    token = await entorno.crearUsuario('prueba_panel_datos');
    ganaderoId = (await llamar('POST', '/ganaderos', { nombre: 'Ganadero Valor' })).body.data._id;
  });
  after(async () => { await entorno.cerrar(); });

  test('GET /leche trae el precio del litro de su semana y valor = litros × precio (sin precio: null)', async () => {
    await llamar('POST', '/leche', { fecha: LUNES, litros: 40.5, ganaderoId });
    let lista = (await llamar('GET', `/leche?desde=${diaIso(VIERNES)}&hasta=${JUEVES}`)).body.data;
    assert.equal(lista[0].precioLitro, null);
    assert.equal(lista[0].valor, null);

    await llamar('PUT', '/precios/semana', { semana: S.semana, anio: S.anio, precioLitro: 1850 });
    lista = (await llamar('GET', `/leche?desde=${diaIso(VIERNES)}&hasta=${JUEVES}`)).body.data;
    assert.equal(lista[0].precioLitro, 1850);
    assert.equal(lista[0].valor, 74925); // 40,5 L × $ 1.850

    // Leche de la semana siguiente (sin precio) no toma el precio de otra semana
    await llamar('POST', '/leche', { fecha: diaIso(VIERNES, 7), litros: 10, ganaderoId });
    lista = (await llamar('GET', `/leche?desde=${diaIso(VIERNES, 7)}&hasta=${diaIso(VIERNES, 7)}`)).body.data;
    assert.equal(lista[0].valor, null);
  });

  test('el valor de la leche es el mismo que cobra la liquidación', async () => {
    const liq = (await llamar('GET', `/liquidaciones/previa?ganaderoId=${ganaderoId}&semana=${S.semana}&anio=${S.anio}`)).body.data;
    const lista = (await llamar('GET', `/leche?desde=${diaIso(VIERNES)}&hasta=${JUEVES}`)).body.data;
    assert.equal(liq.subtotal, 74925);
    assert.equal(lista.reduce((s, l) => s + l.valor, 0), liq.subtotal);
  });

  test('GET /resumen/semana: viernes a jueves y las semanas vecinas (misma regla del servidor)', async () => {
    const r = (await llamar('GET', `/resumen/semana?semana=${S.semana}&anio=${S.anio}`)).body.data;
    assert.equal(r.inicio, diaIso(VIERNES));
    assert.equal(r.fin, JUEVES);
    assert.equal(new Date(r.inicio).getUTCDay(), 5);
    assert.equal(new Date(r.fin).getUTCDay(), 4);
    assert.equal(r.esActual, false);
    assert.deepEqual(r.siguiente, hoy);
    const ant = semanaAnterior(S.semana, S.anio);
    assert.deepEqual(r.anterior, ant);
    const deHoy = (await llamar('GET', `/resumen/semana?fecha=${JUEVES}&hoy=${JUEVES}`)).body.data;
    assert.equal(deHoy.semana, S.semana);
    assert.equal(deHoy.esActual, true);
    // Un jueves es de su semana; el viernes siguiente ya es de la nueva
    assert.equal((await llamar('GET', `/resumen/semana?fecha=${diaIso(VIERNES, 7)}`)).body.data.semana, hoy.semana);
    assert.equal((await llamar('GET', '/resumen/semana')).status, 200);
    assert.equal((await llamar('GET', '/resumen/semana', undefined, null)).status, 401);
  });
});

describe('Panel web: funciones de la página', () => {
  test('números como la app: punto de miles, coma decimal, pesos', async () => {
    const F = await modulo('formato.mjs');
    assert.equal(F.numero(1234567.891), '1.234.567,89');
    assert.equal(F.numero(40), '40');
    assert.equal(F.numero(12.5), '12,5');
    assert.equal(F.numero(-1500), '−1.500');
    assert.equal(F.moneda(74925), '$ 74.925');
    assert.equal(F.moneda(-12500), '−$ 12.500');
    assert.equal(F.moneda(0), '$ 0');
    assert.equal(F.litros(40.55), '40,6 L');
    assert.equal(F.kg(1250.25), '1.250,25 kg');
    assert.equal(F.fechaLegible('2026-11-27T00:00:00.000Z'), '27 nov 2026');
    assert.equal(F.fechaCorta('2026-11-27'), 'vie 27 nov');
  });

  test('leer números escritos: coma o punto decimal y miles con punto', async () => {
    const F = await modulo('formato.mjs');
    assert.equal(F.leerNumero('12,5'), 12.5);
    assert.equal(F.leerNumero('12.5'), 12.5);
    assert.equal(F.leerNumero('1.250'), 1250);
    assert.equal(F.leerNumero('1.250,5'), 1250.5);
    assert.equal(F.leerNumero('$ 18.000'), 18000);
    assert.equal(F.leerNumero('abc'), null);
    assert.equal(F.leerNumero('Infinity'), null);
    assert.equal(F.leerNumero(''), null);
    assert.deepEqual(F.validarPositivo('', 'Escribe los litros', 'Los litros', true), { error: 'Escribe los litros' });
    assert.deepEqual(F.validarPositivo('0', 'x', 'Los litros', true), { error: 'Los litros deben ser mayores que 0' });
    assert.deepEqual(F.validarPositivo('-3', 'x', 'El precio'), { error: 'El precio debe ser mayor que 0' });
    assert.deepEqual(F.validarPositivo('40,5', 'x', 'Los litros', true), { valor: 40.5 });
    assert.equal(F.normalizar('María JOSÉ'), 'maria jose');
  });

  test('Excel: un .xlsx válido (ZIP con CRC correcto) con números, fechas y totales', async () => {
    const X = await modulo('excel.mjs');
    assert.equal(X.crc32(new TextEncoder().encode('QuesoData')), zlib.crc32(Buffer.from('QuesoData')));
    assert.equal(X.letraColumna(0), 'A');
    assert.equal(X.letraColumna(25), 'Z');
    assert.equal(X.letraColumna(26), 'AA');
    assert.equal(X.serieExcel('2026-11-27'), 46353);
    const bytes = X.crearXlsx({
      hoja: 'Leche semana 48',
      columnas: [{ titulo: 'Fecha', tipo: 'fecha' }, { titulo: 'Ganadero', tipo: 'texto' }, { titulo: 'Litros', tipo: 'numero' }, { titulo: 'Valor', tipo: 'moneda' }],
      filas: [['2026-11-27', 'Juan <& Pérez>', 40.5, 74925], ['2026-11-28', 'Ana', 20, null]],
      totales: ['Total', null, 60.5, 74925]
    });
    // Leer el ZIP: cada archivo local con su CRC
    const buf = Buffer.from(bytes);
    const archivos = {};
    let i = 0;
    while (buf.readUInt32LE(i) === 0x04034b50) {
      const crc = buf.readUInt32LE(i + 14);
      const tam = buf.readUInt32LE(i + 18);
      const largoNombre = buf.readUInt16LE(i + 26);
      const nombre = buf.subarray(i + 30, i + 30 + largoNombre).toString('utf8');
      const datos = buf.subarray(i + 30 + largoNombre, i + 30 + largoNombre + tam);
      assert.equal(zlib.crc32(datos), crc, nombre);
      archivos[nombre] = datos.toString('utf8');
      i += 30 + largoNombre + tam;
    }
    assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
    assert.deepEqual(Object.keys(archivos).sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    const hoja = archivos['xl/worksheets/sheet1.xml'];
    assert.match(hoja, /<c r="A2" s="4"><v>46353<\/v><\/c>/);          // fecha como fecha
    assert.match(hoja, /Juan &lt;&amp; Pérez&gt;/);                     // texto escapado
    assert.match(hoja, /<c r="C2" s="2"><v>40.5<\/v><\/c>/);            // número como número
    assert.match(hoja, /<c r="D2" s="3"><v>74925<\/v><\/c>/);           // pesos con punto de miles
    assert.doesNotMatch(hoja, /r="D3"/);                                 // sin valor: celda vacía
    assert.match(hoja, /<c r="C4" s="6"><v>60.5<\/v><\/c>/);            // fila de totales
    assert.match(hoja, /state="frozen"/);                                // título fijo
    assert.match(hoja, /<autoFilter ref="A1:D3"\/>/);
    assert.match(archivos['xl/workbook.xml'], /name="Leche semana 48"/);
    assert.match(archivos['xl/styles.xml'], /formatCode="#,##0.00"/);
    assert.equal(X.nombreArchivo('Leche semana 48/2026'), 'Leche semana 48 2026.xlsx');
  });

  test('tabla: buscador sin tildes y totales de las filas que se ven', async () => {
    const T = await modulo('tabla.mjs');
    const columnas = [{ titulo: 'Ganadero', valor: f => f.n }, { titulo: 'Litros', tipo: 'numero', valor: f => f.l, total: true }];
    const filas = [{ n: 'José Pérez', l: 40.1 }, { n: 'Ana', l: 20.2 }, { n: 'José Ruiz', l: null }];
    assert.equal(T.filtrar(filas, columnas, 'jose').length, 2);
    assert.equal(T.filtrar(filas, columnas, 'JOSÉ pérez').length, 1);
    assert.equal(T.filtrar(filas, columnas, '').length, 3);
    assert.equal(T.filtrar(filas, columnas, '20,2').length, 1);
    assert.equal(T.totalColumna(columnas[1], filas), 60.3);
    assert.equal(T.totalColumna(columnas[0], filas), null);
  });

  test('inactividad: aviso al minuto 19 y cierre al minuto 20', async () => {
    const S2 = await modulo('sesion.mjs');
    const min = 60 * 1000;
    assert.equal(S2.INACTIVIDAD_MS, 20 * min);
    assert.equal(S2.estadoInactividad(0, 18 * min), 'activa');
    assert.equal(S2.estadoInactividad(0, 19 * min + 1), 'aviso');
    assert.equal(S2.estadoInactividad(0, 20 * min), 'cerrar');
    assert.equal(S2.estadoInactividad(0, 5 * 60 * min), 'cerrar'); // PC suspendido horas
  });
});

describe('Panel web (Parte 28): producción, ventas, abonos y precio sugerido', () => {
  let entorno, token, otro, productoId, clienteId;
  const llamar = (m, r, c, t = token) => entorno.api(m, r, c, t);
  const MARTES = diaIso(VIERNES, 4);

  before(async () => {
    entorno = await iniciar();
    token = await entorno.crearUsuario('prueba_panel_ventas');
    otro = await entorno.crearUsuario('prueba_panel_ventas_2');
    productoId = (await llamar('POST', '/productos', { nombre: 'Queso Panel', stockInicialKg: 100, precioPorKg: 17000 })).body.data._id;
    clienteId = (await llamar('POST', '/clientes', { nombre: 'Cliente Panel' })).body.data._id;
  });
  after(async () => { await entorno.cerrar(); });

  test('GET /produccion filtra por fechas y trae libras; /produccion/resumen da los totales y lb por lata', async () => {
    await llamar('POST', '/produccion', { fecha: LUNES, litrosUsados: 400, kgProducidos: 44 });
    await llamar('POST', '/produccion', { fecha: MARTES, litrosUsados: 200, kgProducidos: 21.5 });
    await llamar('POST', '/produccion', { fecha: diaIso(VIERNES, 7), litrosUsados: 100, kgProducidos: 10 }); // otra semana
    const lista = (await llamar('GET', `/produccion?limit=100&desde=${diaIso(VIERNES)}&hasta=${JUEVES}`)).body.data;
    assert.equal(lista.length, 2);
    assert.equal(lista.find(p => p.kgProducidos === 44).libras, 88);
    assert.equal(lista.find(p => p.kgProducidos === 44).rendimiento, 4.4); // 88 lb ÷ 20 latas
    const r = (await llamar('GET', `/produccion/resumen?desde=${diaIso(VIERNES)}&hasta=${JUEVES}`)).body.data;
    assert.deepEqual(r, { registros: 2, litrosUsados: 600, kgProducidos: 65.5, libras: 131, rendimiento: 4.37 }); // 131 ÷ 30
    // Sin fechas: como antes (la app no cambia)
    assert.equal((await llamar('GET', '/produccion')).body.data.length, 3);
    assert.equal((await llamar('GET', '/produccion?desde=no-es-fecha')).status, 400);
    assert.equal((await llamar('GET', `/produccion/resumen?desde=${diaIso(VIERNES)}&hasta=${JUEVES}`, undefined, otro)).body.data.registros, 0);
  });

  test('precio sugerido: el de la semana según tipo y unidad; sin precio de la semana, el del producto (solo minorista)', async () => {
    const q = (tipo, unidad, extra = '') => llamar('GET', `/ventas/precio-sugerido?fecha=${LUNES}&tipoVenta=${tipo}&unidad=${unidad}${extra}`);
    let r = (await q('libras', 'libras', `&productoId=${productoId}`)).body.data;
    assert.deepEqual([r.precio, r.origen], [8500, 'producto']);                // 17.000 ÷ 2
    assert.deepEqual([(await q('mayorista', 'kg', `&productoId=${productoId}`)).body.data.precio, (await q('mayorista', 'kg')).body.data.origen], [null, null]);
    await llamar('PUT', '/precios/semana', { semana: S.semana, anio: S.anio, precioPorKg: 18001, precioMayoristaPorKg: 16000 });
    r = (await q('libras', 'libras')).body.data;
    assert.deepEqual([r.precio, r.origen, r.semana], [9001, 'semana', S.semana]); // 18.001 ÷ 2 = 9.000,5 → 9.001
    assert.equal((await q('libras', 'kg')).body.data.precio, 18001);
    assert.equal((await q('mayorista', 'kg')).body.data.precio, 16000);
    assert.equal((await q('mayorista', 'libras')).body.data.precio, 8000);
    // El producto de otro usuario no se usa
    assert.equal((await llamar('GET', `/ventas/precio-sugerido?fecha=${LUNES}&tipoVenta=libras&unidad=kg&productoId=${productoId}`, undefined, otro)).body.data.precio, null);
  });

  test('GET /ventas trae kg de cada venta (libras ÷ 2) y su estado de cobro', async () => {
    await llamar('POST', '/ventas', { fecha: LUNES, tipoVenta: 'libras', clienteId, cantidad: 15, unidad: 'libras', precioUnitario: 9000, productoId });
    await llamar('POST', '/ventas', { fecha: LUNES, tipoVenta: 'mayorista', clienteId, cantidad: 10, unidad: 'kg', precioUnitario: 16000, productoId, fiada: true });
    const ventas = (await llamar('GET', `/ventas?desde=${diaIso(VIERNES)}&hasta=${JUEVES}T23:59:59.999Z`)).body.data;
    assert.equal(ventas.find(v => v.unidad === 'libras').kg, 7.5);
    const fiada = ventas.find(v => v.fiada);
    assert.deepEqual([fiada.kg, fiada.saldo, fiada.pagada], [10, 160000, false]);
  });

  test('GET /abonos/venta/:id: la venta con lo abonado y lo que falta (del servidor) y sus abonos', async () => {
    const fiada = (await llamar('GET', '/ventas')).body.data.find(v => v.fiada);
    await llamar('POST', '/abonos', { ventaId: fiada._id, fecha: MARTES, valor: 60000, nota: 'efectivo' });
    let r = (await llamar('GET', `/abonos/venta/${fiada._id}`)).body.data;
    assert.deepEqual([r.venta.total, r.venta.abonado, r.venta.saldo, r.venta.pagada, r.venta.cliente], [160000, 60000, 100000, false, 'Cliente Panel']);
    assert.equal(r.abonos.length, 1);
    await llamar('POST', '/abonos', { ventaId: fiada._id, fecha: MARTES, valor: 100000 });
    r = (await llamar('GET', `/abonos/venta/${fiada._id}`)).body.data;
    assert.deepEqual([r.venta.saldo, r.venta.pagada], [0, true]);
    // Otro usuario no la ve; una venta pagada (no fiada) no tiene abonos
    assert.equal((await llamar('GET', `/abonos/venta/${fiada._id}`, undefined, otro)).status, 404);
    const pagada = (await llamar('GET', '/ventas')).body.data.find(v => !v.fiada);
    assert.equal((await llamar('GET', `/abonos/venta/${pagada._id}`)).status, 400);
    assert.equal((await llamar('GET', '/abonos/venta/no-es-id')).status, 404);
  });
});

describe('Panel web (Parte 29): adelantos y descuentos por semana', () => {
  let entorno, token, otro, ganaderoId;
  const llamar = (m, r, c, t = token) => entorno.api(m, r, c, t);
  const MIERCOLES = diaIso(VIERNES, 5);

  before(async () => {
    entorno = await iniciar();
    token = await entorno.crearUsuario('prueba_panel_desc');
    otro = await entorno.crearUsuario('prueba_panel_desc_2');
    ganaderoId = (await llamar('POST', '/ganaderos', { nombre: 'Ganadero Descuento' })).body.data._id;
  });
  after(async () => { await entorno.cerrar(); });

  test('por semana: hoy si cae en ella; semana futura → su viernes; semana pasada → su jueves (la regla de la app)', async () => {
    const dentro = (await llamar('POST', '/descuentos', { ganaderoId, tipo: 'adelanto', valor: 50000, semana: S.semana, anio: S.anio, hoy: MIERCOLES })).body.data;
    assert.equal(F(dentro.fecha), MIERCOLES);
    const futura = (await llamar('POST', '/descuentos', { ganaderoId, tipo: 'prestamo', valor: 20000, semana: hoy.semana, anio: hoy.anio, hoy: MIERCOLES })).body.data;
    assert.equal(F(futura.fecha), diaIso(VIERNES, 7));
    const pasada = (await llamar('POST', '/descuentos', { ganaderoId, tipo: 'otro', valor: 1000, semana: S.semana, anio: S.anio, hoy: diaIso(VIERNES, 9) })).body.data;
    assert.equal(F(pasada.fecha), JUEVES);
    assert.equal((await llamar('POST', '/descuentos', { ganaderoId, tipo: 'otro', valor: 1, semana: 60, anio: 2026 })).status, 400);
    // Con fecha, como siempre (la app no cambia)
    assert.equal(F((await llamar('POST', '/descuentos', { ganaderoId, tipo: 'otro', valor: 1, fecha: LUNES })).body.data.fecha), LUNES);
  });

  test('?detalle=true: nombre, valor que descuenta (leche rechazada al precio de su semana) y si la semana está pagada', async () => {
    await llamar('POST', '/descuentos', { ganaderoId, tipo: 'leche_rechazada', litros: 12, semana: S.semana, anio: S.anio, hoy: MIERCOLES });
    let lista = (await llamar('GET', `/descuentos?semana=${S.semana}&anio=${S.anio}&detalle=true`)).body.data;
    const rechazada = () => lista.find(d => d.tipo === 'leche_rechazada');
    assert.equal(rechazada().valorDescuento, null); // sin precio del litro
    assert.equal(lista.find(d => d.tipo === 'adelanto').valorDescuento, 50000);
    assert.equal(lista[0].nombreGanadero, 'Ganadero Descuento');
    await llamar('PUT', '/precios/semana', { semana: S.semana, anio: S.anio, precioLitro: 1700 });
    lista = (await llamar('GET', `/descuentos?semana=${S.semana}&anio=${S.anio}&detalle=true`)).body.data;
    assert.equal(rechazada().valorDescuento, 20400); // 12 L × $ 1.700
    assert.equal(rechazada().liquidacionPagada, null);
    // El mismo valor que resta la liquidación
    await llamar('POST', '/leche', { fecha: LUNES, litros: 100, ganaderoId });
    const liq = (await llamar('POST', '/liquidaciones', { ganaderoId, semana: S.semana, anio: S.anio })).body.data;
    assert.equal(liq.descuentos.find(d => d.tipo === 'leche_rechazada').valor, 20400);
    await llamar('PUT', `/liquidaciones/${liq._id}/pagar`, { formaPago: 'efectivo' });
    lista = (await llamar('GET', `/descuentos?semana=${S.semana}&anio=${S.anio}&detalle=true`)).body.data;
    assert.equal(rechazada().liquidacionPagada, liq.numero);
    // Sin ?detalle la respuesta es la de siempre; otro usuario no ve nada
    assert.equal((await llamar('GET', `/descuentos?semana=${S.semana}&anio=${S.anio}`)).body.data[0].valorDescuento, undefined);
    assert.equal((await llamar('GET', `/descuentos?semana=${S.semana}&anio=${S.anio}&detalle=true`, undefined, otro)).body.data.length, 0);
  });
});

const F = (f) => String(f).slice(0, 10);
