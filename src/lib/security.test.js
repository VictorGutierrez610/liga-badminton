import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import gateway from '../../api/index.js';
import { APPS_SCRIPT_CODE } from './appsScriptBackendCode.js';
import { BadmintonEngine } from './gsEngine.js';

const secret = 's'.repeat(32);
const token = 'a'.repeat(43);
const scriptUrl = 'https://script.google.com/macros/s/test/exec';

test('el backend de despliegue coincide con la fuente mantenida', () => {
  const deployed = readFileSync(new URL('../../Molaye/gs_liga_viernes.gs', import.meta.url), 'utf8');
  const sourceId = APPS_SCRIPT_CODE.match(/const SHEET_ID = '([^']+)'/)?.[1];
  const deploymentId = deployed.match(/const SHEET_ID = '([^']+)'/)?.[1];
  assert.ok(sourceId && deploymentId);
  assert.equal(deployed.replace(/\r\n/g, '\n'), APPS_SCRIPT_CODE.replaceAll(sourceId, deploymentId).replace(/\r\n/g, '\n'));
});

function createBackend() {
  const values = new Map([['SERVICE_SECRET', secret], ['ADMIN_PIN', '12345678']]);
  const properties = {
    getProperty: key => values.get(key) || null,
    setProperty: (key, value) => values.set(key, value),
    setProperties: entries => Object.entries(entries).forEach(([key, value]) => values.set(key, value)),
    getProperties: () => Object.fromEntries(values),
    deleteProperty: key => values.delete(key)
  };
  const context = {
    PropertiesService: { getScriptProperties: () => properties },
    LockService: { getScriptLock: () => ({ waitLock() {}, hasLock: () => true, releaseLock() {} }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_, value) => createHash('sha256').update(value).digest(),
      base64EncodeWebSafe: value => Buffer.from(value).toString('base64url')
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: content => ({ content, setMimeType() { return this; } })
    },
    console: { log() {}, warn() {}, error() {} }
  };
  runInNewContext(`${APPS_SCRIPT_CODE}\nthis.doPost = doPost;`, context);
  const originals = { getSheetsRevision: context.getSheetsRevision, getJornadas: context.getJornadas };
  context.getSheetsRevision = () => 'revision-test';
  context.getJornadas = () => [{ id: 'J1' }];
  const send = request => JSON.parse(context.doPost({
    postData: { contents: JSON.stringify(request) }
  }).content);
  return { context, values, send, originals };
}

function createSpreadsheet() {
  const sheets = new Map();
  function makeSheet(name) {
    const rows = [];
    return {
      name,
      getLastRow: () => {
        let last = rows.length;
        while (last && !rows[last - 1].some(value => value !== '')) last--;
        return last;
      },
      getLastColumn: () => Math.max(0, ...rows.map(row => row.length)),
      appendRow: row => rows.push([...row]),
      deleteRow: row => rows.splice(row - 1, 1),
      getRange: (row, column, height = 1, width = 1) => ({
        getValues: () => Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => rows[row - 1 + y]?.[column - 1 + x] ?? '')),
        getFormulas: () => Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => {
            const value = rows[row - 1 + y]?.[column - 1 + x];
            return typeof value === 'string' && value.startsWith('=') ? value : '';
          })),
        getValue: () => rows[row - 1]?.[column - 1] ?? '',
        setFontWeight() { return this; },
        setValue(value) { this.setValues([[value]]); return this; },
        setValues(values) {
          assert.equal(values.length, height);
          assert.ok(values.every(value => value.length === width));
          values.forEach((value, y) => {
            while (rows.length < row + y) rows.push([]);
            for (let x = 0; x < width; x++) rows[row - 1 + y][column - 1 + x] = value[x];
          });
          return this;
        },
        clearContent() {
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) rows[row - 1 + y][column - 1 + x] = '';
          }
          return this;
        }
      }),
      getDataRange() {
        return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
      }
    };
  }
  return {
    getSheetByName: name => sheets.get(name) || null,
    insertSheet: name => {
      const sheet = makeSheet(name);
      sheets.set(name, sheet);
      return sheet;
    }
  };
}

test('el backend exige secreto incluso para leer y sesión para escribir', () => {
  const { send, values } = createBackend();
  assert.match(send({ action: 'getJornadas' }).error, /no autorizado/);
  values.delete('SERVICE_SECRET');
  assert.match(send({ action: 'getJornadas', serviceSecret: secret }).error, /no autorizado/);
  values.set('SERVICE_SECRET', secret);
  assert.deepEqual(send({ action: 'getJornadas', serviceSecret: secret }).result, [{ id: 'J1' }]);
  assert.match(send({ action: 'crearJornada', serviceSecret: secret }).error, /sesión/);
  assert.match(send({ action: 'getSocios', serviceSecret: secret }).error, /sesión/);
});

test('las sesiones se crean tras verificar el PIN, caducan y se revocan', () => {
  const { send, values } = createBackend();
  const request = { serviceSecret: secret, sessionToken: token };
  assert.match(send({ ...request, action: 'login', pin: 'incorrecto' }).error, /incorrecto/);
  assert.equal(send({ ...request, action: 'session' }).result, false);
  assert.equal(send({ ...request, action: 'login', pin: '12345678' }).success, true);
  assert.equal(send({ ...request, action: 'session' }).result, true);
  assert.equal(send({ ...request, action: 'logout' }).success, true);
  assert.equal(send({ ...request, action: 'session' }).result, false);
  send({ ...request, action: 'login', pin: '12345678' });
  const session = [...values.keys()].find(key => key.startsWith('SESSION_'));
  values.set(session, String(Date.now() - 1));
  assert.equal(send({ ...request, action: 'session' }).result, false);
});

test('admite un PIN de seis caracteres y rechaza uno más corto', () => {
  const { send, values } = createBackend();
  const request = { action: 'login', serviceSecret: secret, sessionToken: token };
  values.set('ADMIN_PIN', '12345');
  assert.match(send({ ...request, pin: '12345' }).error, /al menos 6 caracteres/);
  values.set('ADMIN_PIN', '123456');
  assert.equal(send({ ...request, pin: '123456' }).success, true);
});

test('limita intentos fallidos y no permite PIN sin configurar', () => {
  const { send, values } = createBackend();
  const request = { serviceSecret: secret, sessionToken: token, action: 'login' };
  values.delete('ADMIN_PIN');
  assert.match(send({ ...request, pin: '12345678' }).error, /Configura/);
  values.set('ADMIN_PIN', '12345678');
  for (let i = 0; i < 5; i++) send({ ...request, pin: 'incorrecto' });
  assert.match(send({ ...request, pin: '12345678' }).error, /Demasiados intentos/);
});

test('la lectura pública excluye socios sin participación y datos innecesarios', () => {
  const { send, context } = createBackend();
  context.getAllData = () => ({
    socios: [
      { id: '1', nombre: 'Ana', apellidos: 'A', sexo: 'F', categoria: 'A' },
      { id: '2', nombre: 'B', apellidos: 'B', sexo: 'M', categoria: 'B' }
    ],
    jornadas: [], inscritos: { J1_IF: [{ ids: ['1'] }] },
    competiciones: {}, partidos: [], revision: 'revision-test'
  });
  const publicResult = send({ action: 'getAllData', serviceSecret: secret });
  assert.deepEqual(publicResult.result.socios, [{ id: '1', nombre: 'Ana', apellidos: 'A', sexo: 'F' }]);
  send({ action: 'login', serviceSecret: secret, sessionToken: token, pin: '12345678' });
  const adminResult = send({ action: 'getAllData', serviceSecret: secret, sessionToken: token });
  assert.equal(adminResult.result.socios.length, 2);
  assert.equal(adminResult.result.socios[0].categoria, 'A');
});

test('el backend valida datos antes de modificar hojas', () => {
  const { send, context } = createBackend();
  let writes = 0;
  context.crearJornada = () => { writes++; };
  send({ action: 'login', serviceSecret: secret, sessionToken: token, pin: '12345678' });
  const common = { serviceSecret: secret, sessionToken: token, expectedRevision: 'revision-test' };
  assert.match(send({ ...common, action: 'crearJornada', jornada: { id: 'J1' } }).error, /configuración/);
  assert.match(send({
    ...common, action: 'crearJornada',
    jornada: { id: '  =1+1', fecha: '2026-01-01', modalidad: 'Individual', formato: 'UNO', puntosSet: 15 }
  }).error, /fórmulas/);
  assert.match(send({
    ...common, action: 'crearJornada',
    jornada: { id: 'J2', fecha: '2026-02-31', modalidad: 'Individual', formato: 'UNO', puntosSet: 15 }
  }).error, /configuración/);
  assert.equal(writes, 0);
});

test('el backend impide borrar jornadas definitivas y falsificar nombres o resultados', () => {
  const { send, context } = createBackend();
  let writes = 0;
  const data = {
    socios: [{ id: '1', nombre: 'Ana', apellidos: 'A' }],
    jornadas: [{ id: 'J1', definitiva: true }],
    inscritos: { J1_IF: [{ id: '1', ids: ['1'], nombres: ['Ana A'] }] },
    competiciones: { J1_IF: { sistema: 'LIGA' } }, partidos: []
  };
  context.getAllData = () => data;
  context.getJornadas = () => data.jornadas;
  context.borrarJornada = context.anadirInscrito = context.guardarResultado = () => { writes++; };
  send({ action: 'login', serviceSecret: secret, sessionToken: token, pin: '12345678' });
  const common = { serviceSecret: secret, sessionToken: token, expectedRevision: 'revision-test' };
  assert.match(send({ ...common, action: 'borrarJornada', idJornada: 'J1' }).error, /definitiva/);
  assert.match(send({
    ...common, action: 'anadirInscrito', idJornada: 'J1', categoria: 'IM',
    ids: ['1'], nombres: ['Nombre falso']
  }).error, /nombre del inscrito/);
  assert.match(send({
    ...common, action: 'guardarResultado', idPartido: 'P1',
    partido: { id: 'P1', jornada: 'J1', categoria: 'IF', idsA: ['1'], idsB: ['2'] },
    sets: [[15, 10]], ganador: 'A'
  }).error, /no inscritos/);
  assert.equal(writes, 0);
});

test('el backend rechaza partidos que no pertenecen a los inscritos', () => {
  const { send, context } = createBackend();
  let writes = 0;
  context.getAllData = () => ({
    socios: [], jornadas: [{ id: 'J1', formato: 'UNO', puntosSet: 15 }],
    inscritos: { J1_IM: [{ id: '1', ids: ['1'], nombres: ['Ana'] }] },
    competiciones: { J1_IM: { sistema: 'LIGA' } }, partidos: []
  });
  context.guardarPartidos = () => { writes++; };
  send({ action: 'login', serviceSecret: secret, sessionToken: token, pin: '12345678' });
  const result = send({
    action: 'guardarPartidos', serviceSecret: secret, sessionToken: token, expectedRevision: 'revision-test',
    partidos: [{
      id: 'P1', jornada: 'J1', categoria: 'IM', ronda: 'Fase de grupos', estado: 'Pendiente',
      idsA: ['1'], idsB: ['2'], nomA: ['Ana'], nomB: ['Otro'], sets: [], ganador: ''
    }]
  });
  assert.match(result.error, /no inscritos/);
  assert.equal(writes, 0);
});

test('la sincronización conserva partidos históricos sin competición ni inscripciones', () => {
  const { send, context } = createBackend();
  let writes = 0;
  context.syncAll = () => { writes++; return true; };
  send({ action: 'login', serviceSecret: secret, sessionToken: token, pin: '12345678' });
  const data = {
    socios: [], jornadas: [{ id: 'J1', formato: 'UNO', puntosSet: 15 }],
    inscritos: {}, competiciones: {},
    partidos: [{
      id: 'P1', jornada: 'J1', categoria: 'IM', ronda: 'Final', estado: 'Pendiente',
      idsA: ['1'], idsB: ['2'], nomA: ['Ana'], nomB: ['B'], sets: [], ganador: ''
    }]
  };
  const request = { action: 'syncAll', serviceSecret: secret, sessionToken: token, expectedRevision: 'revision-test', data };
  assert.equal(send(request).success, true);
  data.inscritos.J1_IM = [{ id: '1', ids: ['1'], nombres: ['Ana'] }];
  assert.match(send(request).error, /no inscritos/);
  assert.equal(writes, 1);
});

test('borrar jornada usa la columna ID aunque los encabezados estén reordenados', () => {
  const { context } = createBackend();
  const spreadsheet = createSpreadsheet();
  context.SpreadsheetApp = { openById: () => spreadsheet };
  const jornadas = spreadsheet.insertSheet('Jornadas');
  jornadas.appendRow(['Fecha', 'ID', 'Modalidad', 'Formato', 'Desde', 'PuntosSet', 'GanarPor2', 'Estado', 'ParejasRotativas']);
  jornadas.appendRow(['2026-01-01', 'J1', 'Individual', 'UNO', '', 15, false, 'En Curso', false]);
  jornadas.appendRow(['2026-01-02', 'J2', 'Individual', 'UNO', '', 15, false, 'En Curso', false]);
  const inscritos = spreadsheet.insertSheet('Inscritos');
  inscritos.appendRow(['JornadaID', 'Categoria', 'ParticipanteID', 'IDs', 'Nombres']);
  inscritos.appendRow(['J1', 'IF', '1', '1', 'Ana']);
  inscritos.appendRow(['J2', 'IF', '2', '2', 'Bea']);
  context.guardarJornadaDefinitiva('J1');
  assert.equal(jornadas.getDataRange().getValues()[1][7], 'Definitiva');
  context.reabrirJornada('J1');
  assert.equal(jornadas.getDataRange().getValues()[1][7], 'En Curso');
  context.borrarJornada('J1');
  assert.equal(jornadas.getDataRange().getValues()[1][1], 'J2');
  assert.equal(inscritos.getDataRange().getValues()[1][0], 'J2');
});

test('reemplazar un cuadro restaura los partidos si falla la escritura y conserva columnas adicionales', () => {
  const { context } = createBackend();
  const spreadsheet = createSpreadsheet();
  context.SpreadsheetApp = { openById: () => spreadsheet };
  const sheet = spreadsheet.insertSheet('Partidos');
  sheet.appendRow([...context._hP(), 'Nota']);
  const group = ['G1', 'J1', '2026-01-01', 'IF', 'Fase de grupos', 'A', 1, 'Jugado', '1', 'Ana', '2', 'Bea', '[[15,10]]', 'A', '', '', '=1+1'];
  const final = ['F1', 'J1', '2026-01-01', 'IF', 'Final', '', 1, 'Pendiente', '1', 'Ana', '2', 'Bea', '[]', '', '', '', 'final antigua'];
  sheet.appendRow(group);
  sheet.appendRow(final);
  const getRange = sheet.getRange;
  let fail = true;
  sheet.getRange = (...args) => {
    const range = getRange(...args);
    if (args[0] === 2) {
      const setValues = range.setValues;
      range.setValues = function (values) {
        if (fail) { fail = false; throw new Error('fallo simulado'); }
        return setValues.call(this, values);
      };
    }
    return range;
  };
  const replacement = [{
    id: 'F2', jornada: 'J1', fecha: '2026-01-01', categoria: 'IF', ronda: 'Final',
    grupo: '', orden: 1, estado: 'Pendiente', idsA: ['1'], nomA: ['Ana'], idsB: ['2'], nomB: ['Bea'], sets: [], ganador: ''
  }];
  assert.throws(() => context.reemplazarCuadro('J1', 'IF', replacement), /se restauraron/);
  assert.deepEqual(sheet.getDataRange().getValues().slice(1), [group, final]);
  context.reemplazarCuadro('J1', 'IF', replacement);
  const rows = sheet.getDataRange().getValues().slice(1);
  assert.equal(rows[0][16], '=1+1');
  assert.equal(rows[1][0], 'F2');
});

test('el backend acepta formato mixto en rondas eliminatorias grandes', () => {
  const { context } = createBackend();
  const jornada = { id: 'J1', formato: 'MIXTO', desde: 'Eliminatoria', puntosSet: 15 };
  const match = { jornada: 'J1', ronda: 'Ronda de 64', idsA: ['1'], idsB: ['2'] };
  assert.equal(context.validarResultado(match, [[15, 10], [15, 11]], jornada), 'A');
  assert.throws(() => context.validarResultado(match, [[15, 10]], jornada), /dos sets/);
});

test('la pasarela rechaza otros orígenes y destinos, y protege la cookie', async () => {
  const previousFetch = globalThis.fetch;
  const previousUrls = process.env.APPS_SCRIPT_URLS;
  const previousSecret = process.env.APPS_SCRIPT_SERVICE_SECRET;
  const forwarded = [];
  process.env.APPS_SCRIPT_URLS = scriptUrl;
  process.env.APPS_SCRIPT_SERVICE_SECRET = secret;
  globalThis.fetch = async (url, options) => {
    forwarded.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ success: true, result: true }));
  };
  const request = (body, origin = 'https://liga.example') => new Request('https://liga.example/api', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  try {
    assert.equal((await gateway.fetch(request({ action: 'login', url: scriptUrl, pin: '12345678' }, 'https://evil.example'))).status, 403);
    assert.equal((await gateway.fetch(request({ action: 'login', url: 'https://evil.example', pin: '12345678' }))).status, 400);
    assert.equal((await gateway.fetch(request({ action: 'crearJornada', url: scriptUrl }))).status, 401);
    const response = await gateway.fetch(request({ action: 'login', url: scriptUrl, pin: '12345678', serviceSecret: 'fake' }));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
    assert.equal(forwarded.length, 1);
    assert.equal(forwarded[0].body.serviceSecret, secret);
    assert.match(forwarded[0].body.sessionToken, /^[A-Za-z0-9_-]{43}$/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrls === undefined) delete process.env.APPS_SCRIPT_URLS;
    else process.env.APPS_SCRIPT_URLS = previousUrls;
    if (previousSecret === undefined) delete process.env.APPS_SCRIPT_SERVICE_SECRET;
    else process.env.APPS_SCRIPT_SERVICE_SECRET = previousSecret;
  }
});

test('el navegador inicia sesión, consulta y guarda mediante la pasarela', async () => {
  const { context, send } = createBackend();
  const data = {
    socios: [{ id: '1', nombre: 'Ana', apellidos: 'A', categoria: 'A', sexo: 'F' }],
    jornadas: [], inscritos: {}, competiciones: {}, partidos: [], revision: 'revision-test'
  };
  context.getAllData = () => data;
  context.crearJornada = jornada => { data.jornadas.push(jornada); return jornada; };
  const previousFetch = globalThis.fetch;
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const previousUrls = process.env.APPS_SCRIPT_URLS;
  const previousSecret = process.env.APPS_SCRIPT_SERVICE_SECRET;
  const storage = new Map([['liga_badminton_admin_pin', 'old-pin']]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    }
  });
  process.env.APPS_SCRIPT_URLS = scriptUrl;
  process.env.APPS_SCRIPT_SERVICE_SECRET = secret;
  let cookie = '';
  globalThis.fetch = async (url, options) => {
    if (url === '/api') {
      const request = new Request('https://liga.example/api', {
        ...options,
        headers: { ...options.headers, origin: 'https://liga.example', cookie }
      });
      const response = await gateway.fetch(request);
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return response;
    }
    assert.equal(url, scriptUrl);
    return new Response(JSON.stringify(send(JSON.parse(options.body))));
  };
  try {
    const engine = new BadmintonEngine();
    engine.setWebAppUrl(scriptUrl);
    assert.equal(storage.has('liga_badminton_admin_pin'), false);
    await assert.rejects(engine.verifyAndLoginAdmin('incorrecto'), /incorrecto/);
    assert.equal(engine.isAdminSession(), false);
    await engine.verifyAndLoginAdmin('12345678');
    await engine.fetchAllFromSheets();
    assert.equal(engine.getSocios().length, 1);
    await engine.crearJornada({
      fecha: '2026-01-01', modalidad: 'Individual', formato: 'UNO', puntosSet: 15
    });
    assert.equal(data.jornadas.length, 1);
    assert.equal(engine.lastSyncStatus, 'synced');
    await engine.logoutAdmin();
    assert.equal(engine.isAdminSession(), false);
    await engine.fetchAllFromSheets();
    assert.equal(engine.getSocios().length, 0);
    await assert.rejects(engine.callRemote('borrarJornada', { idJornada: 'J20260101' }, { strict: true }), /sesión/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
    if (previousUrls === undefined) delete process.env.APPS_SCRIPT_URLS;
    else process.env.APPS_SCRIPT_URLS = previousUrls;
    if (previousSecret === undefined) delete process.env.APPS_SCRIPT_SERVICE_SECRET;
    else process.env.APPS_SCRIPT_SERVICE_SECRET = previousSecret;
  }
});

test('jornada, inscripciones, competición, resultado y sincronización funcionan con el backend protegido', async () => {
  const { context, send, originals } = createBackend();
  const spreadsheet = createSpreadsheet();
  context.SpreadsheetApp = { openById: () => spreadsheet };
  const socios = spreadsheet.insertSheet('Socios');
  socios.appendRow(['ID', 'Nombre', 'Apellidos', 'Categoria', 'Sexo']);
  socios.appendRow(['1', 'Ana', 'A', 'A', 'F']);
  socios.appendRow(['2', 'Bea', 'B', 'A', 'F']);
  socios.appendRow(['3', 'Celia', 'C', 'A', 'F']);
  socios.appendRow(['4', 'Diana', 'D', 'A', 'F']);
  Object.assign(context, originals);

  const previousFetch = globalThis.fetch;
  const previousUrls = process.env.APPS_SCRIPT_URLS;
  const previousSecret = process.env.APPS_SCRIPT_SERVICE_SECRET;
  process.env.APPS_SCRIPT_URLS = scriptUrl;
  process.env.APPS_SCRIPT_SERVICE_SECRET = secret;
  let cookie = '';
  globalThis.fetch = async (url, options) => {
    if (url === '/api') {
      const response = await gateway.fetch(new Request('https://liga.example/api', {
        ...options, headers: { ...options.headers, origin: 'https://liga.example', cookie }
      }));
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return response;
    }
    assert.equal(url, scriptUrl);
    return new Response(JSON.stringify(send(JSON.parse(options.body))));
  };
  try {
    const engine = new BadmintonEngine();
    engine.getWebAppUrl = () => scriptUrl;
    engine.saveState = () => {};
    await engine.verifyAndLoginAdmin('12345678');
    await engine.fetchAllFromSheets();
    const jornada = await engine.crearJornada({
      fecha: '2026-01-01', modalidad: 'Individual', formato: 'UNO', puntosSet: 15
    });
    for (const id of ['1', '2', '3']) await engine.anadirInscrito(jornada.id, 'IF', [id]);
    await engine.crearCompeticion(jornada.id, 'IF', { sistema: 'LIGA' });
    assert.equal(engine.partidos.length, 3);
    await engine.guardarResultado(engine.partidos[0].id, [[15, 10]]);
    await engine.guardarJornadaDefinitiva(jornada.id);
    assert.equal((await engine.callRemote('getAllData', {}, { strict: true })).jornadas[0].definitiva, true);
    await engine.reabrirJornada(jornada.id);
    assert.equal((await engine.callRemote('getAllData', {}, { strict: true })).jornadas[0].definitiva, false);
    assert.equal(engine.getRanking().temporadas[0].categorias.IF.jugadores.length, 3);
    await engine.syncAllToSheets();
    const remote = await engine.callRemote('getAllData', {}, { strict: true });
    assert.equal(remote.partidos.length, 3);
    assert.equal(remote.partidos.filter(match => match.estado === 'Jugado').length, 1);
    assert.equal(remote.socios.length, 4);
    assert.equal(engine.matchesSyncedState(engine.getStateSnapshot(), remote), true);
    const backup = JSON.parse(JSON.stringify(remote));
    await engine.guardarResultado(engine.partidos[1].id, [[15, 11]]);
    await engine.restoreBackupToSheets(backup);
    assert.equal(engine.partidos.filter(match => match.estado === 'Jugado').length, 1);

    const groupDay = await engine.crearJornada({
      fecha: '2026-01-02', modalidad: 'Individual', formato: 'UNO', puntosSet: 15
    });
    for (const id of ['1', '2', '3', '4']) await engine.anadirInscrito(groupDay.id, 'IF', [id]);
    await engine.crearCompeticion(groupDay.id, 'IF', {
      sistema: 'GRUPOS', grupos: [['1', '2'], ['3', '4']], clasifican: 1, metodoAsignacion: 'MANUAL'
    });
    for (const match of engine.partidos.filter(item => item.jornada === groupDay.id)) {
      await engine.guardarResultado(match.id, [[15, 10]]);
    }
    await engine.generarCuadroEliminatorio(groupDay.id, 'IF');
    const final = engine.partidos.find(match => match.jornada === groupDay.id && match.ronda === 'Final');
    assert.ok(final);
    await engine.guardarResultado(final.id, [[15, 12]]);
    assert.equal(final.estado, 'Jugado');
    await engine.generarCuadroEliminatorio(groupDay.id, 'IF');
    const regenerated = await engine.callRemote('getAllData', {}, { strict: true });
    const remoteBracket = regenerated.partidos.filter(match =>
      match.jornada === groupDay.id && match.categoria === 'IF' && match.ronda !== 'Fase de grupos'
    );
    assert.equal(remoteBracket.length, 1);
    assert.notEqual(remoteBracket[0].id, final.id);
    assert.equal(remoteBracket[0].estado, 'Pendiente');

    const rotatingDay = await engine.crearJornada({
      fecha: '2026-01-03', modalidad: 'Dobles', formato: 'UNO', puntosSet: 15, parejasRotativas: true
    });
    for (const id of ['1', '2', '3', '4']) await engine.anadirInscrito(rotatingDay.id, 'DF', [id]);
    await engine.crearCompeticion(rotatingDay.id, 'DF', { sistema: 'ROTATIVOS', rondas: 2, partidosPorRonda: 1 });
    for (const match of engine.partidos.filter(item => item.jornada === rotatingDay.id)) {
      await engine.guardarResultado(match.id, [[15, 10]]);
    }
    const rotatingFinal = await engine.generarFinalParejasRotativas(rotatingDay.id, 'DF');
    await engine.guardarResultado(rotatingFinal.id, [[15, 12]]);
    const qualifier = engine.partidos.find(item => item.jornada === rotatingDay.id && item.ronda === 'Fase de grupos');
    await engine.guardarResultado(qualifier.id, qualifier.sets);
    assert.ok(engine.partidos.some(item => item.id === rotatingFinal.id));
    await engine.guardarResultado(qualifier.id, [[15, 11]]);
    assert.ok(!engine.partidos.some(item => item.id === rotatingFinal.id));
    assert.ok(!(await engine.callRemote('getAllData', {}, { strict: true })).partidos.some(item => item.id === rotatingFinal.id));
    const newFinal = await engine.generarFinalParejasRotativas(rotatingDay.id, 'DF');
    await engine.borrarResultado(qualifier.id);
    assert.ok(!engine.partidos.some(item => item.id === newFinal.id));
    assert.ok(!(await engine.callRemote('getAllData', {}, { strict: true })).partidos.some(item => item.id === newFinal.id));
    await engine.syncAllToSheets();
    assert.equal(engine.matchesSyncedState(engine.getStateSnapshot(),
      await engine.callRemote('getAllData', {}, { strict: true })), true);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrls === undefined) delete process.env.APPS_SCRIPT_URLS;
    else process.env.APPS_SCRIPT_URLS = previousUrls;
    if (previousSecret === undefined) delete process.env.APPS_SCRIPT_SERVICE_SECRET;
    else process.env.APPS_SCRIPT_SERVICE_SECRET = previousSecret;
  }
});

test('el subtítulo escapa datos externos y conserva su distintivo', () => {
  const src = readFileSync(new URL('../pages/index.astro', import.meta.url), 'utf8');
  const load = src.slice(src.indexOf('  function loadCategoriesVisualizer()'), src.indexOf('  function renderCategoryVisuals()'));
  const escape = src.slice(src.indexOf('  function escapeHtml(str)'), src.indexOf('\n</script>'));
  const subtitle = { innerHTML: '' };
  const jornada = { id: 'J1', modalidad: '<img src=x>', formato: 'MIXTO', desde: '<b>Final</b>' };
  const context = {
    engine: { getJornadas: () => [jornada], getCategoriasJornada: () => [] },
    selectedJornadaId: 'J1',
    document: { getElementById: id => id === 'jornadaInfoSubtitle' ? subtitle : null },
    formatShortDate: () => '01/01/2026'
  };
  runInNewContext(`${escape}\n${load}\nloadCategoriesVisualizer();`, context);
  assert.match(subtitle.innerHTML, /&lt;img src=x&gt;/);
  assert.match(subtitle.innerHTML, /&lt;b&gt;Final&lt;\/b&gt;/);
  assert.match(subtitle.innerHTML, /<span class="badge badge-borrador">EN CURSO<\/span>/);
});

test('la lista de partidos escapa rondas, estados y marcadores externos', () => {
  const src = readFileSync(new URL('../pages/index.astro', import.meta.url), 'utf8');
  const render = src.slice(src.indexOf('  function renderMatchList(detailPassed)'), src.indexOf('  // --- Score Entry Modal ---'));
  const escape = src.slice(src.indexOf('  function escapeHtml(str)'), src.indexOf('\n</script>'));
  const container = { innerHTML: '' };
  const match = {
    ronda: '<img src=x>', grupo: '', estado: '<img src=x>', ganador: '',
    nomA: ['Ana'], nomB: ['Bea'], sets: [['<img src=x>', 10]]
  };
  const context = {
    document: { getElementById: id => id === 'matchListTableContainer' ? container : null },
    matchFilterState: 'all'
  };
  context.detail = { partidos: [match] };
  runInNewContext(`${escape}\n${render}\nrenderMatchList(detail);`, context);
  assert.doesNotMatch(container.innerHTML, /<img src=x>/);
  assert.match(container.innerHTML, /&lt;img src=x&gt;/);
});
