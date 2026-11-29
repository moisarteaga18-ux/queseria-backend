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
