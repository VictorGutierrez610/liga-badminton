import { randomBytes } from 'node:crypto';

const COOKIE_NAME = 'liga_admin_session';
const READ_ACTIONS = new Set(['getAllData', 'getJornadas']);
const ADMIN_ACTIONS = new Set([
  'getSocios', 'crearJornada', 'guardarJornadaDefinitiva', 'reabrirJornada', 'borrarJornada',
  'anadirInscrito', 'quitarInscrito', 'crearCompeticion',
  'actualizarCompeticionRotativos', 'guardarPartidos', 'reemplazarCuadro', 'borrarCompeticion',
  'guardarResultado', 'borrarResultado', 'syncAll'
]);

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

function getSession(request) {
  const cookies = request.headers.get('cookie') || '';
  const match = cookies.match(new RegExp('(?:^|;\\s*)' + COOKIE_NAME + '=([A-Za-z0-9_-]{43})(?:;|$)'));
  return match ? match[1] : '';
}

function cookie(value, secure, maxAge) {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function allowedBackend(url) {
  const configured = (process.env.APPS_SCRIPT_URLS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (!configured.includes(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'script.google.com' &&
      /^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(parsed.pathname) &&
      !parsed.search && !parsed.hash && !parsed.username && !parsed.password && !parsed.port;
  } catch {
    return false;
  }
}

async function backend(url, data) {
  const serviceSecret = process.env.APPS_SCRIPT_SERVICE_SECRET;
  if (!serviceSecret || serviceSecret.length < 32) {
    throw new Error('El servidor no tiene configurado el secreto de Apps Script.');
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...data, serviceSecret }),
    signal: AbortSignal.timeout(35000)
  });
  if (!response.ok) throw new Error('No se pudo consultar Apps Script.');
  const result = await response.json();
  if (!result || typeof result !== 'object') throw new Error('Respuesta inválida de Apps Script.');
  return result;
}

export default {
  async fetch(request) {
    const requestUrl = new URL(request.url);
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(requestUrl.hostname);
    if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
    if (requestUrl.protocol !== 'https:' && !isLocal) return json({ error: 'Se requiere HTTPS.' }, 403);
    if (request.headers.get('origin') !== requestUrl.origin ||
        !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
      return json({ error: 'Origen de la petición no permitido.' }, 403);
    }

    let input;
    try {
      const body = await request.text();
      if (body.length > 4_000_000) return json({ error: 'La petición es demasiado grande.' }, 413);
      input = JSON.parse(body);
    } catch {
      return json({ error: 'La petición no contiene JSON válido.' }, 400);
    }
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.url !== 'string' || !allowedBackend(input.url)) {
      return json({ error: 'La implementación de Apps Script no está autorizada en el servidor.' }, 400);
    }

    const { action, url } = input;
    const sessionToken = getSession(request);
    const secure = requestUrl.protocol === 'https:';
    try {
      if (action === 'login') {
        if (typeof input.pin !== 'string' || !input.pin || input.pin.length > 256) {
          return json({ error: 'Introduce un PIN válido.' }, 400);
        }
        const token = randomBytes(32).toString('base64url');
        const result = await backend(url, { action, pin: input.pin, sessionToken: token });
        if (result.error || result.success !== true) return json({ error: result.error || 'No se pudo iniciar sesión.' }, 401);
        return json({ success: true }, 200, { 'Set-Cookie': cookie(token, secure, 8 * 60 * 60) });
      }
      if (action === 'logout') {
        const result = await backend(url, { action, sessionToken });
        if (result.error || result.success !== true) return json({ error: result.error || 'No se pudo cerrar la sesión.' }, 502);
        return json({ success: true }, 200, { 'Set-Cookie': cookie('', secure, 0) });
      }
      if (action === 'session') {
        if (!sessionToken) return json({ authenticated: false });
        const result = await backend(url, { action, sessionToken });
        if (result.error || result.success !== true) return json({ error: result.error || 'No se pudo comprobar la sesión.' }, 502);
        return json({ authenticated: result.result === true });
      }
      if (!READ_ACTIONS.has(action) && !ADMIN_ACTIONS.has(action)) {
        return json({ error: 'Acción no permitida.' }, 400);
      }
      if (ADMIN_ACTIONS.has(action) && !sessionToken) {
        return json({ error: 'Se requiere una sesión de administración.' }, 401);
      }
      const { pin, serviceSecret, sessionToken: ignoredToken, ...payload } = input;
      const result = await backend(url, { ...payload, sessionToken });
      if (result.error) return json({ error: result.error }, 400);
      if (result.success !== true) return json({ error: 'Respuesta inválida de Apps Script.' }, 502);
      return json(result);
    } catch (error) {
      console.error('Error al comunicar con el backend de la liga:', error instanceof Error ? error.message : String(error));
      return json({ error: 'No se pudo comunicar con el servidor de la liga. Comprueba su configuración y conexión.' }, 503);
    }
  }
};
