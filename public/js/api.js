export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const HEADERS = { 'content-type': 'application/json', 'x-moviefinder': '1' };

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`api${path}`, { method, credentials: 'same-origin', headers: HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Le serveur ne répond pas. Vérifie ta connexion.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login') window.dispatchEvent(new CustomEvent('mf:signed-out'));
    throw new ApiError(res.status, data.error || `Erreur ${res.status}`);
  }
  return data;
}

/** Requête dont la réponse arrive en NDJSON : onEvent est appelé pour chaque ligne. */
async function stream(path, body, onEvent, signal) {
  let res;
  try {
    res = await fetch(`api${path}`, { method: 'POST', credentials: 'same-origin', headers: HEADERS, body: JSON.stringify(body), signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Le serveur ne répond pas. Vérifie ta connexion.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error || `Erreur ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        onEvent(JSON.parse(line));
      } catch (err) {
        if (err instanceof ApiError) throw err;
      }
    }
  }
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  put: (p, b = {}) => request('PUT', p, b),
  patch: (p, b = {}) => request('PATCH', p, b),
  del: (p, b) => request('DELETE', p, b),
  stream,
};
