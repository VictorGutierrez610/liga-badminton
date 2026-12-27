export const APPS_SCRIPT_CODE = `// =====================================================================
//  LIGA DE BADMINTON DE LOS VIERNES - BACKEND COMPLETO (Codigo.gs)
//  Hoja de Calculo ID: 1RObAcHR-AiaMx_b7wSvXRaDop_x4htuKIHiLdZr3m8Y
//
//  PESTANAS NECESARIAS EN LA HOJA DE CALCULO:
//    - Socios       -> ID | Nombre | Apellidos | Categoria | Sexo
//    - Jornadas     -> ID | Fecha | Modalidad | Formato | Desde | PuntosSet | GanarPor2 | Estado | ParejasRotativas
//    - Inscritos    -> JornadaID | Categoria | ParticipanteID | IDs | Nombres
//    - Competiciones-> JornadaID | Categoria | Sistema | Grupos | Clasifican | PuntosPrecalculados | Rondas | PartidosPorRonda
//    - Partidos     -> ID | JornadaID | Fecha | Categoria | Ronda | Grupo | Orden |
//                     Estado | IdsA | NomA | IdsB | NomB | Sets | Ganador
// =====================================================================

const SHEET_ID = '1RObAcHR-AiaMx_b7wSvXRaDop_x4htuKIHiLdZr3m8Y';

function secureEqual(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function sessionKey(token) {
  return 'SESSION_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8
  ));
}

function hasSession(properties, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const key = sessionKey(token);
  const expires = Number(properties.getProperty(key));
  if (!expires || expires <= Date.now()) {
    if (expires) properties.deleteProperty(key);
    return false;
  }
  return true;
}

function login(properties, pin, token) {
  const configuredPin = properties.getProperty('ADMIN_PIN');
  if (!configuredPin || configuredPin.length < 6) {
    throw new Error('Configura un PIN de administración de al menos 6 caracteres en Apps Script.');
  }
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new Error('Sesión de administración no válida.');
  }
  const now = Date.now();
  const blockedUntil = Number(properties.getProperty('LOGIN_BLOCKED_UNTIL')) || 0;
  if (blockedUntil > now) throw new Error('Demasiados intentos. Espera 15 minutos antes de volver a intentarlo.');
  const windowStart = Number(properties.getProperty('LOGIN_WINDOW_START')) || 0;
  let attempts = now - windowStart < 15 * 60 * 1000
    ? Number(properties.getProperty('LOGIN_ATTEMPTS')) || 0
    : 0;
  if (!secureEqual(pin, configuredPin)) {
    attempts++;
    properties.setProperties({
      LOGIN_WINDOW_START: String(attempts === 1 ? now : windowStart),
      LOGIN_ATTEMPTS: String(attempts),
      LOGIN_BLOCKED_UNTIL: String(attempts >= 5 ? now + 15 * 60 * 1000 : 0)
    });
    console.warn('Acceso administrativo rechazado.');
    throw new Error(attempts >= 5
      ? 'Demasiados intentos. Espera 15 minutos antes de volver a intentarlo.'
      : 'PIN de administración incorrecto.');
  }
  properties.deleteProperty('LOGIN_WINDOW_START');
  properties.deleteProperty('LOGIN_ATTEMPTS');
  properties.deleteProperty('LOGIN_BLOCKED_UNTIL');
  Object.entries(properties.getProperties()).forEach(([key, expires]) => {
    if (key.indexOf('SESSION_') === 0 && Number(expires) <= now) properties.deleteProperty(key);
  });
  properties.setProperty(sessionKey(token), String(now + 8 * 60 * 60 * 1000));
  console.log('Sesión administrativa iniciada.');
}

function publicData(data) {
  const participantIds = new Set();
  Object.values(data.inscritos).forEach(list => list.forEach(participant =>
    (participant.ids || []).forEach(id => participantIds.add(String(id)))
  ));
  data.partidos.forEach(match =>
    [...(match.idsA || []), ...(match.idsB || [])].forEach(id => participantIds.add(String(id)))
  );
  return {
    ...data,
    socios: data.socios.filter(socio => participantIds.has(String(socio.id))).map(socio => ({
      id: socio.id, nombre: socio.nombre, apellidos: socio.apellidos, sexo: socio.sexo
    })),
    competiciones: Object.fromEntries(Object.entries(data.competiciones).map(([key, competition]) => [
      key, { ...competition, puntosPrecalculados: {} }
    ]))
  };
}

function validateSafeValues(value) {
  if (typeof value === 'string' && /^\\s*=/.test(value)) {
    throw new Error('Los datos no pueden contener fórmulas de hoja de cálculo.');
  }
  if (Array.isArray(value)) value.forEach(validateSafeValues);
  else if (value && typeof value === 'object') Object.values(value).forEach(validateSafeValues);
}

function requireId(value, label) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) {
    throw new Error('Falta un identificador válido para ' + label + '.');
  }
}

function validateMatch(match, jornada) {
  if (!match || typeof match !== 'object' || Array.isArray(match)) throw new Error('El partido no es válido.');
  requireId(match.id, 'el partido');
  requireId(match.jornada, 'la jornada del partido');
  requireId(match.categoria, 'la categoría del partido');
  requireId(match.ronda, 'la ronda del partido');
  if (!['Pendiente', 'Jugado', 'Bye'].includes(match.estado)) throw new Error('El estado del partido no es válido.');
  if (!Array.isArray(match.idsA) || !Array.isArray(match.idsB) ||
      !Array.isArray(match.nomA) || !Array.isArray(match.nomB) || !Array.isArray(match.sets)) {
    throw new Error('Los participantes o los sets del partido no son válidos.');
  }
  const ids = [...match.idsA, ...match.idsB].map(String);
  if (ids.some(id => !id.trim()) || new Set(ids).size !== ids.length) {
    throw new Error('Un participante aparece más de una vez en el partido.');
  }
  if (match.sets.length > 3 || match.sets.some(set =>
    !Array.isArray(set) || set.length !== 2 ||
    set.some(score => !Number.isInteger(score) || score < 0 || score > 50)
  )) throw new Error('Los sets del partido no son válidos.');
  if (!['', 'A', 'B'].includes(match.ganador || '')) throw new Error('El ganador del partido no es válido.');
  if (match.estado === 'Jugado' && (!match.idsA.length || !match.idsB.length || !match.sets.length ||
      !['A', 'B'].includes(match.ganador))) {
    throw new Error('Un partido jugado debe tener participantes, sets y ganador.');
  }
  if (match.estado === 'Jugado') {
    if (!jornada || String(jornada.id) !== String(match.jornada)) throw new Error('No se encuentra la jornada del partido.');
    if (validarResultado(match, match.sets, jornada) !== match.ganador) {
      throw new Error('El ganador no coincide con el marcador del partido.');
    }
  }
}

function validateMatchParticipants(match, inscritos, allowMissing) {
  const key = String(match.jornada) + '_' + match.categoria;
  const participants = inscritos[key];
  if (!participants && allowMissing) return;
  if (!Array.isArray(participants)) throw new Error('No hay inscritos para el partido ' + match.id + '.');
  const allowed = new Set(participants.flatMap(participant => (participant.ids || []).map(String)));
  if ([...match.idsA, ...match.idsB].some(id => !allowed.has(String(id)))) {
    throw new Error('El partido ' + match.id + ' contiene participantes no inscritos.');
  }
}

function validateMutation(action, request) {
  const { serviceSecret, sessionToken, pin, ...payload } = request;
  validateSafeValues(payload);
  if (['guardarJornadaDefinitiva', 'reabrirJornada', 'borrarJornada', 'anadirInscrito', 'quitarInscrito',
       'crearCompeticion', 'actualizarCompeticionRotativos', 'reemplazarCuadro', 'borrarCompeticion'].includes(action)) {
    requireId(request.idJornada, 'la jornada');
  }
  if (['anadirInscrito', 'quitarInscrito', 'crearCompeticion',
       'actualizarCompeticionRotativos', 'reemplazarCuadro', 'borrarCompeticion'].includes(action)) {
    requireId(request.categoria, 'la categoría');
  }
  if (['guardarResultado', 'borrarResultado'].includes(action)) requireId(request.idPartido, 'el partido');
  if (action === 'crearJornada') {
    const jornada = request.jornada;
    if (!jornada || typeof jornada !== 'object') throw new Error('La jornada no es válida.');
    requireId(jornada.id, 'la jornada');
    const date = new Date(String(jornada.fecha) + 'T12:00:00Z');
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(String(jornada.fecha)) ||
        Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== String(jornada.fecha) ||
        !['Individual', 'Dobles', 'Dobles mixtos'].includes(jornada.modalidad) ||
        !['UNO', 'TRES', 'MIXTO'].includes(jornada.formato) ||
        !Number.isInteger(Number(jornada.puntosSet)) ||
        Number(jornada.puntosSet) < 1 || Number(jornada.puntosSet) > 50) {
      throw new Error('La configuración de la jornada no es válida.');
    }
  }
  if (action === 'anadirInscrito') {
    if (!Array.isArray(request.ids) || !request.ids.length || request.ids.length > 2 ||
        !Array.isArray(request.nombres) || request.nombres.length !== request.ids.length) {
      throw new Error('Los datos del inscrito no son válidos.');
    }
    request.ids.forEach(id => requireId(id, 'el inscrito'));
    if (new Set(request.ids.map(String)).size !== request.ids.length) throw new Error('El inscrito está duplicado.');
    const data = getAllData();
    const key = String(request.idJornada) + '_' + request.categoria;
    if (!data.jornadas.some(jornada => String(jornada.id) === String(request.idJornada))) {
      throw new Error('No se encuentra la jornada de la inscripción.');
    }
    if (data.competiciones[key]) throw new Error('No se pueden añadir inscritos a una competición creada.');
    const knownSocios = new Set(data.socios.map(socio => String(socio.id)));
    if (request.ids.some(id => !knownSocios.has(String(id)))) throw new Error('Hay jugadores que no constan como socios.');
    request.ids.forEach((id, index) => {
      const socio = data.socios.find(item => String(item.id) === String(id));
      const nombre = (String(socio.nombre || '') + ' ' + String(socio.apellidos || '')).trim();
      if (request.nombres[index] !== nombre) throw new Error('El nombre del inscrito no coincide con el directorio de socios.');
    });
    const existing = new Set((data.inscritos[key] || []).flatMap(participant => (participant.ids || []).map(String)));
    if (request.ids.some(id => existing.has(String(id)))) throw new Error('Un jugador ya está inscrito en esta categoría.');
  }
  if (action === 'quitarInscrito') requireId(request.idPart, 'el inscrito');
  if (action === 'borrarJornada') {
    const jornada = getJornadas().find(item => String(item.id) === String(request.idJornada));
    if (!jornada) throw new Error('No se encuentra la jornada.');
    if (jornada.definitiva) throw new Error('No se puede borrar una jornada definitiva.');
  }
  if (action === 'guardarResultado') {
    const data = getAllData();
    const storedMatch = data.partidos.find(item => String(item.id) === String(request.idPartido));
    const match = storedMatch || request.partido;
    if (!match || String(match.id) !== String(request.idPartido)) throw new Error('No se encuentra el partido.');
    validateMatchParticipants(match, data.inscritos, !!storedMatch);
    if (!storedMatch && !data.competiciones[String(match.jornada) + '_' + match.categoria]) {
      throw new Error('El partido no corresponde a una competición existente.');
    }
  }
  if (['crearCompeticion', 'actualizarCompeticionRotativos', 'guardarPartidos', 'reemplazarCuadro'].includes(action)) {
    if (!Array.isArray(request.partidos) || !request.partidos.length) throw new Error('No se recibieron partidos válidos.');
    const ids = new Set();
    const data = getAllData();
    request.partidos.forEach(match => {
      validateMatch(match, data.jornadas.find(jornada => String(jornada.id) === String(match && match.jornada)));
      const storedMatch = action === 'guardarPartidos' && data.partidos.find(item =>
        String(item.id) === String(match.id) && String(item.jornada) === String(match.jornada) &&
        item.categoria === match.categoria
      );
      validateMatchParticipants(match, data.inscritos, !!storedMatch);
      if (action === 'guardarPartidos' && !storedMatch &&
          !data.competiciones[String(match.jornada) + '_' + match.categoria]) {
        throw new Error('El partido no corresponde a una competición existente.');
      }
      if (ids.has(String(match.id))) throw new Error('Hay partidos con identificadores duplicados.');
      ids.add(String(match.id));
      if (action !== 'guardarPartidos' &&
          (String(match.jornada) !== String(request.idJornada) || match.categoria !== request.categoria)) {
        throw new Error('Los partidos no corresponden a la jornada y categoría indicadas.');
      }
      if (action === 'reemplazarCuadro' && match.ronda === 'Fase de grupos') {
        throw new Error('El cuadro no puede reemplazar partidos de la fase de grupos.');
      }
    });
    if (action === 'reemplazarCuadro' &&
        data.competiciones[String(request.idJornada) + '_' + request.categoria]?.sistema !== 'GRUPOS') {
      throw new Error('No existe una competición de grupos para reemplazar su cuadro.');
    }
    if (action !== 'guardarPartidos' && action !== 'reemplazarCuadro' && (!request.cfg || typeof request.cfg !== 'object' ||
        !['LIGA', 'GRUPOS', 'ELIM', 'ROTATIVOS'].includes(request.cfg.sistema))) {
      throw new Error('La configuración de la competición no es válida.');
    }
  }
  if (action === 'syncAll') validateSnapshot(request.data);
}

function validateSnapshot(data) {
  if (!data || !Array.isArray(data.socios) || !Array.isArray(data.jornadas) ||
      !Array.isArray(data.partidos) || !data.inscritos || Array.isArray(data.inscritos) ||
      typeof data.inscritos !== 'object' || !data.competiciones ||
      Array.isArray(data.competiciones) || typeof data.competiciones !== 'object') {
    throw new Error('El conjunto de datos para sincronizar no tiene un formato válido.');
  }
  const uniqueIds = (records, label) => {
    const ids = new Set();
    records.forEach(record => {
      if (!record || typeof record !== 'object') throw new Error('Registro no válido: ' + label + '.');
      requireId(record.id, label);
      const id = String(record.id);
      if (ids.has(id)) throw new Error('Identificador duplicado en ' + label + ': ' + id);
      ids.add(id);
    });
    return ids;
  };
  uniqueIds(data.socios, 'socios');
  const jornadaIds = uniqueIds(data.jornadas, 'jornadas');
  uniqueIds(data.partidos, 'partidos');
  Object.entries(data.inscritos).forEach(([key, participants]) => {
    const separator = key.indexOf('_');
    if (separator < 1 || !jornadaIds.has(key.slice(0, separator)) || !key.slice(separator + 1) ||
        !Array.isArray(participants)) throw new Error('Lista de inscritos no válida: ' + key);
    uniqueIds(participants, 'inscritos de ' + key);
    participants.forEach(participant => {
      if (!Array.isArray(participant.ids) || !participant.ids.length ||
          !Array.isArray(participant.nombres) || participant.nombres.length !== participant.ids.length) {
        throw new Error('Inscripción no válida en ' + key);
      }
      participant.ids.forEach(id => requireId(id, 'el inscrito'));
    });
  });
  Object.entries(data.competiciones).forEach(([key, competition]) => {
    const separator = key.indexOf('_');
    if (separator < 1 || !jornadaIds.has(key.slice(0, separator)) || !key.slice(separator + 1) ||
        !competition || !['LIGA', 'GRUPOS', 'ELIM', 'ROTATIVOS'].includes(competition.sistema)) {
      throw new Error('Competición no válida: ' + key);
    }
  });
  data.partidos.forEach(match => {
    validateMatch(match, data.jornadas.find(jornada => String(jornada.id) === String(match && match.jornada)));
    if (!jornadaIds.has(String(match.jornada))) throw new Error('El partido ' + match.id + ' no tiene jornada válida.');
    validateMatchParticipants(match, data.inscritos, true);
  });
}

function doPost(e) {
  let lock = null;
  let action = '';
  let previousRevision = '';
  try {
    const request = JSON.parse(e.postData.contents);
    action = request.action;
    const properties = PropertiesService.getScriptProperties();
    const serviceSecret = properties.getProperty('SERVICE_SECRET');
    if (!serviceSecret || serviceSecret.length < 32 || !secureEqual(request.serviceSecret, serviceSecret)) {
      throw new Error('Acceso al servidor no autorizado.');
    }

    lock = LockService.getScriptLock();
    lock.waitLock(30000);

    if (action === 'login') {
      login(properties, request.pin, request.sessionToken);
      return responseJSON({ success: true, result: true });
    }
    if (action === 'logout') {
      if (hasSession(properties, request.sessionToken)) properties.deleteProperty(sessionKey(request.sessionToken));
      console.log('Sesión administrativa cerrada.');
      return responseJSON({ success: true, result: true });
    }
    if (action === 'session') {
      return responseJSON({ success: true, result: hasSession(properties, request.sessionToken) });
    }
    const readActions = ['getJornadas', 'getAllData'];
    const authenticated = hasSession(properties, request.sessionToken);
    if (readActions.indexOf(action) === -1 && !authenticated) {
      throw new Error('La sesión de administración no es válida o ha caducado.');
    }

    if (readActions.indexOf(action) === -1) {
      if (action !== 'getSocios') {
        previousRevision = getSheetsRevision();
        if (!request.expectedRevision || String(request.expectedRevision) !== previousRevision) {
          throw new Error('Los datos de Google Sheets cambiaron desde la última carga. Vuelve a cargar los datos y revisa los cambios antes de sincronizar.');
        }
        validateMutation(action, request);
      }
    }

    let result = null;

    if      (action === 'getSocios')               result = getSocios();
    else if (action === 'getJornadas')             result = getJornadas();
    else if (action === 'getAllData')              result = authenticated ? getAllData() : publicData(getAllData());
    else if (action === 'crearJornada')            result = crearJornada(request.jornada);
    else if (action === 'guardarJornadaDefinitiva')result = guardarJornadaDefinitiva(request.idJornada);
    else if (action === 'reabrirJornada')          result = reabrirJornada(request.idJornada);
    else if (action === 'borrarJornada')           result = borrarJornada(request.idJornada);
    else if (action === 'anadirInscrito')          result = anadirInscrito(request.idJornada, request.categoria, request.ids, request.nombres);
    else if (action === 'quitarInscrito')          result = quitarInscrito(request.idJornada, request.categoria, request.idPart);
    else if (action === 'crearCompeticion')        result = crearCompeticion(request.idJornada, request.categoria, request.cfg, request.partidos);
    else if (action === 'actualizarCompeticionRotativos') result = actualizarCompeticionRotativos(request.idJornada, request.categoria, request.cfg, request.partidos);
    else if (action === 'guardarPartidos')         result = guardarPartidos(request.partidos);
    else if (action === 'reemplazarCuadro')        result = reemplazarCuadro(request.idJornada, request.categoria, request.partidos);
    else if (action === 'borrarCompeticion')       result = borrarCompeticion(request.idJornada, request.categoria);
    else if (action === 'guardarResultado')        result = guardarResultado(request.idPartido, request.sets, request.ganador, request.partido);
    else if (action === 'borrarResultado')         result = borrarResultado(request.idPartido);
    else if (action === 'syncAll')                 result = syncAll(request.data, request.expectedRevision);
    else return responseJSON({ error: 'Accion no valida: ' + action });

    const revision = getSheetsRevision();
    if (readActions.indexOf(action) === -1 && action !== 'getSocios') {
      console.log(JSON.stringify({ event: 'admin_mutation', action, before: previousRevision, after: revision }));
    }
    return responseJSON({ success: true, result, revision, authenticated });
  } catch (err) {
    console.error(JSON.stringify({ event: 'request_rejected', action: String(action).slice(0, 100) }));
    return responseJSON({ error: err.message || String(err) });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

function doGet(e) {
  return HtmlService.createHtmlOutput('<h1>Servidor Liga Badminton activo</h1>');
}

function responseJSON(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ─── UTILIDADES DE HOJA ─────────────────────────────────────────────

function getOrCreateSheet(name, headers) {
  const doc = SpreadsheetApp.openById(SHEET_ID);
  let sheet = doc.getSheetByName(name);
  if (!sheet) {
    sheet = doc.insertSheet(name);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  return sheet;
}

function sheetRows(sheet) {
  return sheet.getDataRange().getValues().slice(1);
}

function normalizeJornadaHeader(value) {
  return String(value || '').trim().toLocaleUpperCase('es')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]/g, '');
}

function getJornadasSheet() {
  const headers = ['ID','Fecha','Modalidad','Formato','Desde','PuntosSet','GanarPor2','Estado','ParejasRotativas'];
  const sheet = getOrCreateSheet('Jornadas', headers);
  let headerValues = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), headers.length)).getValues()[0];
  let rotatingColumn = headerValues.findIndex(value => normalizeJornadaHeader(value) === 'PAREJASROTATIVAS');
  if (rotatingColumn < 0) {
    let lastHeaderColumn = headerValues.reduce(
      (last, value, index) => value ? index + 1 : last,
      0
    );
    rotatingColumn = lastHeaderColumn;
    sheet.getRange(1, rotatingColumn + 1).setValue(headers[8]).setFontWeight('bold');
    headerValues[rotatingColumn] = headers[8];
  }
  getJornadasColumns(sheet);
  return sheet;
}

function getJornadasColumns(sheet) {
  const headerValues = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 9)).getValues()[0];
  const findColumn = aliases => {
    const aliasSet = new Set(aliases.map(normalizeJornadaHeader));
    return headerValues.findIndex(value => aliasSet.has(normalizeJornadaHeader(value)));
  };
  const columns = {
    id: findColumn(['ID', 'ID_Jornada']),
    fecha: findColumn(['Fecha']),
    modalidad: findColumn(['Modalidad']),
    formato: findColumn(['Formato']),
    desde: findColumn(['Desde', 'BO3_Desde']),
    puntosSet: findColumn(['PuntosSet']),
    ganarPor2: findColumn(['GanarPor2']),
    rotating: findColumn(['ParejasRotativas'])
  };

  const estadoColumn = findColumn(['Estado']);
  const legacyStateColumn = findColumn(['Creada']);
  const rows = sheetRows(sheet);
  const stateValues = new Set(['ENCURSO', 'DEFINITIVA', 'FINALIZADA']);
  columns.estado = estadoColumn >= 0 ? estadoColumn : legacyStateColumn;
  if (estadoColumn >= 0 && legacyStateColumn >= 0) {
    rows.forEach((row, index) => {
      const legacyStatus = normalizeJornadaHeader(row[legacyStateColumn]);
      if (
        !normalizeJornadaHeader(row[estadoColumn]) &&
        stateValues.has(legacyStatus)
      ) {
        sheet.getRange(index + 2, estadoColumn + 1).setValue(row[legacyStateColumn]);
      }
    });
  }
  columns.width = Math.max(
    headerValues.length,
    Math.max(...Object.values(columns).filter(value => Number.isInteger(value))) + 1
  );
  if (Object.entries(columns).some(([key, value]) => key !== 'width' && value < 0)) {
    throw new Error('La hoja Jornadas no contiene los encabezados necesarios. Revisa ID_Jornada, Fecha, Modalidad, Formato, BO3_Desde, PuntosSet, GanarPor2 y Estado.');
  }
  return columns;
}

function jornadaRow(jornada, columns, existingRow) {
  const row = Array.from({ length: columns.width }, (_, index) =>
    existingRow && index < existingRow.length ? existingRow[index] : ''
  );
  row[columns.id] = jornada.id;
  row[columns.fecha] = jornada.fecha;
  row[columns.modalidad] = jornada.modalidad;
  row[columns.formato] = jornada.formato;
  row[columns.desde] = jornada.desde || '';
  row[columns.puntosSet] = jornada.puntosSet || 15;
  row[columns.ganarPor2] = jornada.ganarPor2 || false;
  row[columns.estado] = jornada.definitiva ? 'Definitiva' : 'En Curso';
  row[columns.rotating] = jornada.parejasRotativas || false;
  return row;
}

function getSheetsRevision() {
  const tables = [
    ['Socios', ['ID','Nombre','Apellidos','Categoria','Sexo']],
    ['Jornadas', ['ID','Fecha','Modalidad','Formato','Desde','PuntosSet','GanarPor2','Estado','ParejasRotativas']],
    ['Inscritos', ['JornadaID','Categoria','ParticipanteID','IDs','Nombres']],
    ['Competiciones', _hC()],
    ['Partidos', _hP()]
  ];
  const snapshot = tables.map(([name, headers]) =>
    (name === 'Jornadas'
      ? getJornadasSheet()
      : name === 'Competiciones'
        ? getCompeticionesSheet()
        : name === 'Partidos'
        ? getPartidosSheet()
        : getOrCreateSheet(name, headers)).getDataRange().getValues()
  );
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(snapshot),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64EncodeWebSafe(digest);
}

// ─── SOCIOS (lectura) ────────────────────────────────────────────────

function getSocios() {
  const sheet = getOrCreateSheet('Socios', ['ID','Nombre','Apellidos','Categoria','Sexo']);
  return sheetRows(sheet).filter(r => r[0])
    .map(r => ({ id: String(r[0]), nombre: r[1], apellidos: r[2], categoria: r[3], sexo: r[4] }));
}

// ─── JORNADAS ────────────────────────────────────────────────────────

function getJornadas() {
  const sheet = getJornadasSheet();
  const columns = getJornadasColumns(sheet);
  return sheetRows(sheet).filter(r => r[columns.id]).map(r => ({
    id: String(r[columns.id]),
    fecha: formatSheetDate(r[columns.fecha]),
    modalidad: r[columns.modalidad],
    formato: r[columns.formato],
    desde: r[columns.desde],
    puntosSet: Number(r[columns.puntosSet]) || 15,
    ganarPor2: r[columns.ganarPor2] === true || String(r[columns.ganarPor2]).toUpperCase() === 'VERDADERO' || String(r[columns.ganarPor2]).toUpperCase() === 'TRUE',
    definitiva: normalizeJornadaHeader(r[columns.estado]) === 'DEFINITIVA',
    parejasRotativas: r[columns.rotating] === true ||
      String(r[columns.rotating]).toUpperCase() === 'VERDADERO' || String(r[columns.rotating]).toUpperCase() === 'TRUE',
    partidos: 0
  }));
}

function getAllData() {
  const inscritos = {};
  sheetRows(getOrCreateSheet('Inscritos', ['JornadaID','Categoria','ParticipanteID','IDs','Nombres']))
    .filter(r => r[0] && r[1]).forEach(r => {
      const key = String(r[0]) + '_' + String(r[1]);
      const ids = String(r[3] || '').split('|').filter(Boolean);
      if (!ids.length) ids.push(...String(r[2] || '').split('+').filter(Boolean));
      const participantId = String(r[2] || ids.join('+'));
      if (!inscritos[key]) inscritos[key] = [];
      inscritos[key].push({
        id: participantId,
        ids,
        nombres: String(r[4] || '').split(' / ').filter(Boolean)
      });
    });

  const competiciones = {};
  sheetRows(getCompeticionesSheet())
    .filter(r => r[0] && r[1]).forEach(r => {
      let puntosPrecalculados = {};
      try {
        puntosPrecalculados = JSON.parse(r[5] || '{}');
      } catch (err) {
        throw new Error('Los puntos precalculados de la competición ' + String(r[0]) + '_' + String(r[1]) + ' no tienen un formato JSON válido.');
      }
      if (!puntosPrecalculados || typeof puntosPrecalculados !== 'object' || Array.isArray(puntosPrecalculados)) {
        throw new Error('Los puntos precalculados de la competición ' + String(r[0]) + '_' + String(r[1]) + ' no tienen un formato válido.');
      }
      competiciones[String(r[0]) + '_' + String(r[1])] = {
        sistema: r[2], grupos: Number(r[3]) || 0, clasifican: Number(r[4]) || 0,
        puntosPrecalculados,
        rondas: Number(r[6]) || 0,
        partidosPorRonda: Number(r[7]) || 0
      };
    });

  const partidos = sheetRows(getPartidosSheet())
    .filter(r => r[0]).map(r => {
      let sets = [];
      try {
        sets = JSON.parse(r[12] || '[]');
      } catch (err) {
        throw new Error('El resultado guardado del partido ' + String(r[0]) + ' no tiene un formato JSON válido.');
      }
      return {
        id: String(r[0]), jornada: String(r[1]), fecha: formatSheetDate(r[2]),
        categoria: r[3], ronda: r[4], grupo: r[5] || '', orden: Number(r[6]) || 0,
        estado: r[7] || 'Pendiente', idsA: String(r[8] || '').split('|').filter(Boolean),
        nomA: String(r[9] || '').split(' / ').filter(Boolean),
        idsB: String(r[10] || '').split('|').filter(Boolean),
        nomB: String(r[11] || '').split(' / ').filter(Boolean),
        sets: Array.isArray(sets) ? sets : [], ganador: r[13] || '',
        formato: r[14] || '', puntosSet: Number(r[15]) || '', registrado: ''
      };
    });

  return {
    socios: getSocios(),
    jornadas: getJornadas(),
    inscritos,
    competiciones,
    partidos,
    revision: getSheetsRevision()
  };
}

function formatSheetDate(value) {
  if (value instanceof Date) return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return value == null ? '' : String(value);
}

function crearJornada(j) {
  const sheet = getJornadasSheet();
  const columns = getJornadasColumns(sheet);
  if (sheetRows(sheet).some(r => String(r[columns.id]) === String(j.id)))
    throw new Error('Ya existe una jornada con ese ID.');
  sheet.appendRow(jornadaRow(j, columns));
  return j;
}

function guardarJornadaDefinitiva(idJornada) {
  return cambiarEstadoJornada(idJornada, 'Definitiva');
}

function reabrirJornada(idJornada) {
  return cambiarEstadoJornada(idJornada, 'En Curso');
}

function cambiarEstadoJornada(idJornada, estado) {
  const sheet = getJornadasSheet();
  const data = sheet.getDataRange().getValues();
  const columns = getJornadasColumns(sheet);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][columns.id]) === String(idJornada)) {
      sheet.getRange(i + 1, columns.estado + 1).setValue(estado);
      return true;
    }
  }
  throw new Error('Jornada no encontrada: ' + idJornada);
}

function borrarJornada(idJornada) {
  const columns = getJornadasColumns(getJornadasSheet());
  _delWhere('Jornadas',     ['ID','Fecha','Modalidad','Formato','Desde','PuntosSet','GanarPor2','Estado','ParejasRotativas'], r => String(r[columns.id])===String(idJornada));
  _delWhere('Inscritos',    ['JornadaID','Categoria','ParticipanteID','IDs','Nombres'],                   r => String(r[0])===String(idJornada));
  _delWhere('Competiciones',_hC(),                                                                      r => String(r[0])===String(idJornada));
  _delWhere('Partidos',     _hP(),                                                                        r => String(r[1])===String(idJornada));
  return true;
}

// ─── INSCRIPCIONES ───────────────────────────────────────────────────

function anadirInscrito(idJornada, categoria, ids, nombres) {
  const sheet = getOrCreateSheet('Inscritos', ['JornadaID','Categoria','ParticipanteID','IDs','Nombres']);
  const partId = [...ids].sort((a,b)=>Number(a)-Number(b)).join('+');
  if (sheetRows(sheet).some(r=>String(r[0])===String(idJornada)&&r[1]===categoria&&String(r[2])===partId))
    throw new Error('Participante ya inscrito.');
  sheet.appendRow([idJornada, categoria, partId, ids.join('|'), (nombres||[]).join(' / ')]);
  return true;
}

function quitarInscrito(idJornada, categoria, idPart) {
  _delWhere('Inscritos', ['JornadaID','Categoria','ParticipanteID','IDs','Nombres'],
    r => String(r[0])===String(idJornada) && r[1]===categoria && String(r[2])===String(idPart));
  return true;
}

// ─── COMPETICION Y PARTIDOS ───────────────────────────────────────────

function _hP() {
  return ['ID','JornadaID','Fecha','Categoria','Ronda','Grupo','Orden',
          'Estado','IdsA','NomA','IdsB','NomB','Sets','Ganador','FormatoPartido','PuntosPartido'];
}

function _hC() {
  return ['JornadaID','Categoria','Sistema','Grupos','Clasifican','PuntosPrecalculados','Rondas','PartidosPorRonda'];
}

function getCompeticionesSheet() {
  const headers = _hC();
  const sheet = getOrCreateSheet('Competiciones', headers);
  const lastColumn = sheet.getLastColumn();
  const existingPointHeader = lastColumn >= 6 ? sheet.getRange(1, 6).getValue() : '';
  if (!existingPointHeader) {
    sheet.getRange(1, 6).setValue(headers[5]).setFontWeight('bold');
  } else if (existingPointHeader !== headers[5]) {
    throw new Error('La columna F de Competiciones debe llamarse PuntosPrecalculados. Revisa los encabezados antes de sincronizar.');
  }
  for (let column = 7; column <= headers.length; column++) {
    const existingHeader = lastColumn >= column ? sheet.getRange(1, column).getValue() : '';
    if (!existingHeader) {
      sheet.getRange(1, column).setValue(headers[column - 1]).setFontWeight('bold');
    } else if (existingHeader !== headers[column - 1]) {
      throw new Error('Las columnas G y H de Competiciones deben llamarse Rondas y PartidosPorRonda. Revisa los encabezados antes de sincronizar.');
    }
  }
  return sheet;
}

function getPartidosSheet() {
  const headers = _hP();
  const sheet = getOrCreateSheet('Partidos', headers);
  if (typeof sheet.getLastColumn === 'function') {
    for (let column = 15; column <= headers.length; column++) {
      const headerCell = sheet.getRange(1, column);
      const hasHeaderValue = typeof headerCell.getValue === 'function';
      if (
        (hasHeaderValue && headerCell.getValue() !== headers[column - 1]) ||
        (!hasHeaderValue && sheet.getLastColumn() < column)
      ) {
        headerCell.setValue(headers[column - 1]).setFontWeight('bold');
      }
    }
  }
  return sheet;
}

function _partidoRow(p) {
  return [
    p.id, p.jornada, p.fecha, p.categoria, p.ronda, p.grupo||'', p.orden||0,
    p.estado||'Pendiente',
    (p.idsA||[]).join('|'), (p.nomA||[]).join(' / '),
    (p.idsB||[]).join('|'), (p.nomB||[]).join(' / '),
    JSON.stringify(p.sets||[]), p.ganador||'', p.formato||'', p.puntosSet||''
  ];
}

function crearCompeticion(idJornada, categoria, cfg, partidos) {
  const sC = getCompeticionesSheet();
  if (sheetRows(sC).some(r=>String(r[0])===String(idJornada)&&r[1]===categoria))
    throw new Error('Ya existe una competicion para esa jornada/categoria.');
  sC.appendRow([
    idJornada, categoria, cfg.sistema, cfg.grupos || 0,
    cfg.clasifican || 0, '{}', cfg.rondas || 0, cfg.partidosPorRonda || 0
  ]);

  if (partidos && partidos.length > 0) {
    const sP = getPartidosSheet();
    partidos.forEach(p => sP.appendRow(_partidoRow(p)));
  }
  return true;
}

function actualizarCompeticionRotativos(idJornada, categoria, cfg, partidos) {
  if (!Number.isInteger(Number(cfg && cfg.rondas)) || Number(cfg.rondas) < 1 || Number(cfg.rondas) > 30) {
    throw new Error('El número de rondas debe estar entre 1 y 30.');
  }
  if (!Number.isInteger(Number(cfg && cfg.partidosPorRonda)) || Number(cfg.partidosPorRonda) < 1) {
    throw new Error('Los partidos por ronda deben ser un número entero positivo.');
  }
  if (!Array.isArray(partidos) || partidos.length !== Number(cfg.rondas) * Number(cfg.partidosPorRonda)) {
    throw new Error('La cantidad de partidos no coincide con las rondas y partidos configurados.');
  }

  const competitionsSheet = getCompeticionesSheet();
  const competitionData = competitionsSheet.getDataRange().getValues();
  const rowIndex = competitionData.findIndex((row, index) =>
    index > 0 && String(row[0]) === String(idJornada) && String(row[1]) === String(categoria)
  );
  if (rowIndex < 0 || competitionData[rowIndex][2] !== 'ROTATIVOS') {
    throw new Error('No existe una competición de parejas rotativas para esta categoría.');
  }
  const competitionRow = rowIndex + 1;
  competitionsSheet.getRange(competitionRow, 7, 1, 2).setValues([[
    Number(cfg.rondas), Number(cfg.partidosPorRonda)
  ]]);

  const matchesSheet = getPartidosSheet();
  const existingMatches = matchesSheet.getDataRange().getValues();
  for (let index = existingMatches.length - 1; index >= 1; index--) {
    const row = existingMatches[index];
    if (
      String(row[1]) === String(idJornada) &&
      String(row[3]) === String(categoria) &&
      (row[4] === 'Fase de grupos' || row[4] === 'Final')
    ) {
      matchesSheet.deleteRow(index + 1);
    }
  }
  partidos.forEach(partido => matchesSheet.appendRow(_partidoRow(partido)));
  return true;
}

function guardarPartidos(partidos) {
  if (!Array.isArray(partidos) || partidos.length === 0)
    throw new Error('No se recibieron partidos para guardar.');

  const sheet = getPartidosSheet();
  const data = sheet.getDataRange().getValues();
  const rowsById = new Map();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0]) rowsById.set(String(data[i][0]), i + 1);
  }

  let created = 0;
  let updated = 0;
  partidos.forEach(p => {
    if (!p || !p.id) throw new Error('Se recibió un partido sin ID.');
    const row = _partidoRow(p);
    const existingRow = rowsById.get(String(p.id));
    if (existingRow) {
      sheet.getRange(existingRow, 1, 1, row.length).setValues([row]);
      updated++;
    } else {
      sheet.appendRow(row);
      rowsById.set(String(p.id), sheet.getLastRow());
      created++;
    }
  });
  return { created, updated };
}

function reemplazarCuadro(idJornada, categoria, partidos) {
  const sheet = getPartidosSheet();
  const width = Math.max(sheet.getLastColumn(), _hP().length);
  const lastRow = sheet.getLastRow();
  const range = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, width) : null;
  const backup = range ? range.getValues() : [];
  if (range) {
    const formulas = range.getFormulas();
    backup.forEach((row, y) => row.forEach((value, x) => {
      if (formulas[y][x]) row[x] = formulas[y][x];
    }));
  }
  const retained = backup.filter(row =>
    !(String(row[1]) === String(idJornada) && String(row[3]) === String(categoria) &&
      String(row[4]) !== 'Fase de grupos')
  );
  const retainedIds = new Set(retained.filter(row => row[0]).map(row => String(row[0])));
  if (partidos.some(partido => retainedIds.has(String(partido.id)))) {
    throw new Error('Un partido del nuevo cuadro coincide con un partido existente.');
  }
  const newRows = partidos.map(partido => {
    const row = _partidoRow(partido);
    while (row.length < width) row.push('');
    return row;
  });
  try {
    replaceSheetRows(sheet, width, [...retained, ...newRows]);
  } catch (error) {
    try {
      replaceSheetRows(sheet, width, backup);
    } catch (rollbackError) {
      throw new Error('Falló el reemplazo del cuadro y no se pudieron restaurar los partidos: ' +
        (rollbackError.message || String(rollbackError)));
    }
    throw new Error('Falló el reemplazo del cuadro; se restauraron los partidos anteriores: ' +
      (error.message || String(error)));
  }
  return { created: partidos.length, updated: 0, replaced: backup.length - retained.length };
}

function borrarCompeticion(idJornada, categoria) {
  _delWhere('Competiciones', _hC(),
    r => String(r[0])===String(idJornada) && r[1]===categoria);
  _delWhere('Partidos', _hP(),
    r => String(r[1])===String(idJornada) && r[3]===categoria);
  return true;
}

function validarResultado(partido, sets, jornadaOverride) {
  if (!Array.isArray(sets) || sets.length < 1 || sets.length > 3)
    throw new Error('Introduce entre uno y tres sets completos.');
  if (!partido || !partido.idsA || !partido.idsA.length || !partido.idsB || !partido.idsB.length)
    throw new Error('No se puede puntuar un enfrentamiento sin dos participantes.');

  const jornada = jornadaOverride || getJornadas().find(j => String(j.id) === String(partido.jornada));
  if (!jornada) throw new Error('No se encuentra la jornada del partido.');
  if (partido.puntosSet && [7, 15, 21].indexOf(Number(partido.puntosSet)) === -1)
    throw new Error('La puntuación individual del partido no es válida.');
  const target = Number(partido.puntosSet) || Number(jornada.puntosSet);
  if (!Number.isInteger(target) || target < 1 || target > 50)
    throw new Error('La jornada tiene una puntuación por set no válida.');

  const winners = sets.map((set, index) => {
    if (!Array.isArray(set) || set.length !== 2 ||
        !set.every(score => Number.isInteger(score) && score >= 0 && score <= 50))
      throw new Error('El set ' + (index + 1) + ' debe tener dos puntuaciones enteras entre 0 y 50.');
    if (set[0] === set[1]) throw new Error('El set ' + (index + 1) + ' no puede terminar empatado.');
    const winnerScore = Math.max(set[0], set[1]);
    const loserScore = Math.min(set[0], set[1]);
    if (jornada.ganarPor2) {
      if (winnerScore < target || winnerScore - loserScore < 2)
        throw new Error('El set ' + (index + 1) + ' debe alcanzar ' + target + ' puntos y ganarse por al menos dos.');
    } else if (winnerScore !== target || loserScore >= target) {
      throw new Error('El set ' + (index + 1) + ' debe terminar al llegar a ' + target + ' puntos.');
    }
    return set[0] > set[1] ? 'A' : 'B';
  });

  let format = partido.formato || jornada.formato;
  if (partido.formato && partido.formato !== 'UNO' && partido.formato !== 'TRES')
    throw new Error('El formato individual del partido no es válido.');
  if (format === 'MIXTO') {
    const threshold = String(jornada.desde || '').trim().toLocaleLowerCase('es');
    const roundStages = {
      'Fase de grupos': 0,
      Dieciseisavos: 1,
      Octavos: 2,
      Cuartos: 3,
      Semifinal: 4,
      Final: 5
    };
    let configuredStage = threshold.indexOf('eliminatoria') !== -1 ? Number.MIN_VALUE : undefined;
    if (configuredStage === undefined) {
      Object.keys(roundStages).some(round => {
        if (threshold.indexOf(round.toLocaleLowerCase('es')) === -1) return false;
        configuredStage = roundStages[round];
        return true;
      });
    }
    if (configuredStage === undefined)
      throw new Error('Configura "Desde" con una ronda válida para aplicar el formato mixto.');
    const dynamicRound = /^Ronda de (\\d+)$/.exec(String(partido.ronda));
    const dynamicSize = dynamicRound ? Number(dynamicRound[1]) : 0;
    const matchStage = roundStages[partido.ronda] !== undefined ? roundStages[partido.ronda]
      : Number.isSafeInteger(dynamicSize) && dynamicSize > 32 && Number.isInteger(Math.log2(dynamicSize))
        ? 32 / dynamicSize : undefined;
    if (matchStage === undefined)
      throw new Error('No se puede determinar el formato para la ronda "' + partido.ronda + '".');
    format = matchStage >= configuredStage ? 'TRES' : 'UNO';
  }

  if (format === 'UNO' && sets.length !== 1)
    throw new Error('Este partido se juega a un solo set.');
  if (format === 'TRES') {
    if (sets.length < 2) throw new Error('Este partido requiere al menos dos sets.');
    let winsA = 0;
    let winsB = 0;
    winners.forEach((winner, index) => {
      if (winner === 'A') winsA++;
      else winsB++;
      if ((winsA === 2 || winsB === 2) && index !== winners.length - 1)
        throw new Error('No se pueden registrar sets después de que un lado haya ganado dos.');
    });
    if (Math.max(winsA, winsB) !== 2)
      throw new Error('El resultado debe decidirse al mejor de tres sets.');
  } else if (format !== 'UNO') {
    throw new Error('El formato de juego de la jornada no es válido.');
  }

  const winsA = winners.filter(winner => winner === 'A').length;
  const winsB = winners.length - winsA;
  return winsA > winsB ? 'A' : 'B';
}

function guardarResultado(idPartido, sets, ganador, partido) {
  const sheet = getPartidosSheet();
  const data = sheet.getDataRange().getValues();
  const existing = data.slice(1).find(row => String(row[0]) === String(idPartido));
  const matchForValidation = existing
    ? {
        id: String(existing[0]),
        jornada: String(existing[1]),
        ronda: existing[4],
        idsA: String(existing[8] || '').split('|').filter(Boolean),
        idsB: String(existing[10] || '').split('|').filter(Boolean),
        formato: partido && String(partido.id) === String(idPartido) &&
          Object.prototype.hasOwnProperty.call(partido, 'formato')
          ? partido.formato || ''
          : existing[14] || '',
        puntosSet: partido && String(partido.id) === String(idPartido) &&
          Object.prototype.hasOwnProperty.call(partido, 'puntosSet')
          ? partido.puntosSet || ''
          : existing[15] || ''
      }
    : partido || null;
  if (!matchForValidation || String(matchForValidation.id) !== String(idPartido))
    throw new Error('No se recibió la información del partido para validar el resultado.');
  const calculatedWinner = validarResultado(matchForValidation, sets);
  if (String(ganador) !== calculatedWinner)
    throw new Error('El ganador indicado no coincide con el marcador de los sets.');

  for (let i=1; i<data.length; i++) {
    if (String(data[i][0])===String(idPartido)) {
      sheet.getRange(i+1,8).setValue('Jugado');
      sheet.getRange(i+1,13).setValue(JSON.stringify(sets));
      sheet.getRange(i+1,14).setValue(ganador||'');
      sheet.getRange(i+1,15).setValue(matchForValidation.formato || '');
      sheet.getRange(i+1,16).setValue(matchForValidation.puntosSet || '');
      return true;
    }
  }
  if (!partido || String(partido.id) !== String(idPartido))
    throw new Error('Partido no encontrado y no se recibió su información para recuperarlo: ' + idPartido);
  sheet.appendRow(_partidoRow({
    ...partido,
    estado: 'Jugado',
    sets,
    ganador: ganador || ''
  }));
  return true;
}

function borrarResultado(idPartido) {
  const sheet = getPartidosSheet();
  const data = sheet.getDataRange().getValues();
  for (let i=1; i<data.length; i++) {
    if (String(data[i][0])===String(idPartido)) {
      sheet.getRange(i+1,8).setValue('Pendiente');
      sheet.getRange(i+1,13).setValue('[]');
      sheet.getRange(i+1,14).setValue('');
      return true;
    }
  }
  throw new Error('Partido no encontrado: ' + idPartido);
}

// ─── SYNC COMPLETO ───────────────────────────────────────────────────

function syncAll(data, expectedRevision) {
  if (!data || !Array.isArray(data.socios) || !Array.isArray(data.jornadas) || !Array.isArray(data.partidos) ||
      !data.inscritos || typeof data.inscritos !== 'object' ||
      !data.competiciones || typeof data.competiciones !== 'object') {
    throw new Error('El conjunto de datos para sincronizar no tiene un formato válido.');
  }
  const actualRevision = getSheetsRevision();
  if (!expectedRevision || String(expectedRevision) !== actualRevision) {
    throw new Error('Los datos de Google Sheets cambiaron desde la última carga. No se sobrescribieron; vuelve a cargar y revisar los cambios.');
  }

  const socioRows = data.socios.map(socio => {
    if (!socio || socio.id == null || String(socio.id).trim() === '') {
      throw new Error('La lista de socios contiene un registro sin ID.');
    }
    return [
      socio.id,
      socio.nombre || '',
      socio.apellidos || '',
      socio.categoria || '',
      socio.sexo || ''
    ];
  });
  const jornadasSheet = getJornadasSheet();
  const jornadaColumns = getJornadasColumns(jornadasSheet);
  const currentJornadaRows = sheetRows(jornadasSheet);
  const currentJornadaRowsById = new Map(
    currentJornadaRows.map(row => [String(row[jornadaColumns.id]), row])
  );
  const jornadaRows = data.jornadas.map(j =>
    jornadaRow(j, jornadaColumns, currentJornadaRowsById.get(String(j.id)))
  );
  const inscritoRows = [];
  Object.entries(data.inscritos).forEach(([key, list]) => {
    if (!Array.isArray(list)) throw new Error('La lista de inscritos contiene datos inválidos.');
    const parts = key.split('_');
    list.forEach(p => inscritoRows.push([
      parts[0], parts.slice(1).join('_'), p.id, (p.ids || []).join('|'), (p.nombres || []).join(' / ')
    ]));
  });
  const competicionRows = Object.entries(data.competiciones).map(([key, comp]) => {
    const parts = key.split('_');
    return [
      parts[0], parts.slice(1).join('_'), comp.sistema, comp.grupos || 0,
      comp.clasifican || 0, JSON.stringify(comp.puntosPrecalculados || {}),
      comp.rondas || 0, comp.partidosPorRonda || 0
    ];
  });
  const partidoRows = data.partidos.map(_partidoRow);

  const tables = [
    [getOrCreateSheet('Socios', ['ID','Nombre','Apellidos','Categoria','Sexo']), 5, socioRows],
    [jornadasSheet, jornadaColumns.width, jornadaRows],
    [getOrCreateSheet('Inscritos', ['JornadaID','Categoria','ParticipanteID','IDs','Nombres']), 5, inscritoRows],
    [getCompeticionesSheet(), 8, competicionRows],
    [getPartidosSheet(), _hP().length, partidoRows]
  ];
  const backups = tables.map(([sheet, width]) => {
    const lastRow = sheet.getLastRow();
    return lastRow < 2 ? [] : sheet.getRange(2, 1, lastRow - 1, width).getValues();
  });

  try {
    tables.forEach(([sheet, width, rows]) => replaceSheetRows(sheet, width, rows));
  } catch (error) {
    const rollbackErrors = [];
    tables.forEach(([sheet, width], index) => {
      try {
        replaceSheetRows(sheet, width, backups[index]);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError.message || String(rollbackError));
      }
    });
    if (rollbackErrors.length) {
      throw new Error('Falló la sincronización y no se pudieron restaurar todas las hojas: ' + rollbackErrors.join(' | '));
    }
    throw new Error('Falló la sincronización; se restauraron los datos anteriores: ' + (error.message || error));
  }

  return {
    jornadas: data.jornadas.length,
    partidos: data.partidos.length,
    revision: getSheetsRevision()
  };
}

// ─── HELPERS ─────────────────────────────────────────────────────────

function replaceSheetRows(sheet, width, rows) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, width).clearContent();
  if (rows.length) sheet.getRange(2, 1, rows.length, width).setValues(rows);
}

function _clearRows(sheet) {
  const last = sheet.getLastRow();
  if (last > 1) sheet.deleteRows(2, last - 1);
}

function _delWhere(name, headers, predFn) {
  const sheet = name === 'Partidos'
    ? getPartidosSheet()
    : name === 'Competiciones'
      ? getCompeticionesSheet()
      : getOrCreateSheet(name, headers);
  const data = sheet.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    if (predFn(data[i])) sheet.deleteRow(i + 1);
  }
}
`;
