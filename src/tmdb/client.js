// Client TMDB : cache SQLite, requêtes identiques fusionnées, parallélisme borné.
import { q } from '../db/index.js';
import { config } from '../config.js';
import { tmdbKey, getSetting } from '../services/settings.js';
import { HttpError } from '../lib/util.js';

const MAX_INFLIGHT = 10;
const maxInflight = () => Math.max(2, Math.min(20, Number(getSetting('performance.tmdbMaxInflight')) || MAX_INFLIGHT));
let inflight = 0;
const queue = [];
const pending = new Map();
// Trêve en mémoire (clé de cache → fin en ms) après un échec servi par une copie périmée ; `expires_at` reste intact pour la purge.
const truces = new Map();

async function slot() {
  if (inflight < maxInflight() && !queue.length) {
    inflight++;
    return;
  }
  await new Promise((resolve) => queue.push(resolve));
}
function release() {
  const next = queue.shift();
  if (next) next();
  else inflight--;
}

export class TmdbError extends HttpError {}

function authFor(key) {
  // Jeton de lecture « v4 » (JWT) : en-tête Authorization ; clé « v3 » : paramètre api_key.
  return key.startsWith('eyJ') ? { headers: { authorization: `Bearer ${key}` }, param: null } : { headers: {}, param: key };
}

function buildUrl(path, params, keyParam) {
  const url = new URL(config.tmdbBase + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  if (keyParam) url.searchParams.set('api_key', keyParam);
  return url;
}

async function fetchJson(path, params, key = tmdbKey()) {
  if (!key) throw new TmdbError(503, "La base de films n'est pas encore branchée : un administrateur doit saisir une clé TMDB.");
  const { headers, param } = authFor(key);
  const url = buildUrl(path, params, param);
  for (let attempt = 0; attempt < 3; attempt++) {
    await slot();
    let res;
    try {
      res = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(12_000), redirect: 'error' });
    } catch (err) {
      release();
      if (attempt < 2) continue;
      throw new TmdbError(502, `TMDB ne répond pas (${err.name === 'TimeoutError' ? 'délai dépassé' : 'réseau'}).`);
    }
    release();
    if (res.status === 429) {
      res.body?.cancel?.().catch(() => {});
      if (attempt < 2) {
        const wait = Math.max(1, Math.min(5, Number(res.headers.get('retry-after')) || 1));
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      throw new TmdbError(502, 'TMDB est saturé, réessaie dans un instant.');
    }
    if (!res.ok) res.body?.cancel?.().catch(() => {});
    if (res.status === 401) throw new TmdbError(503, 'TMDB refuse la clé configurée : un administrateur doit la vérifier.');
    if (res.status === 404) throw new TmdbError(404, 'Ce titre est introuvable sur TMDB.');
    if (!res.ok) throw new TmdbError(502, `TMDB a répondu ${res.status}.`);
    try {
      return await res.json();
    } catch {
      throw new TmdbError(502, 'TMDB a renvoyé une réponse illisible.');
    }
  }
}

/**
 * GET TMDB avec cache. ttl en secondes. La clé de cache ne contient jamais la clé API.
 */
export async function tmdb(path, params = {}, ttl) {
  const effectiveTtl = ttl ?? (Number(getSetting('performance.tmdbCacheTtl')) || 86_400);
  const cacheKey = path + '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').sort()).toString();
  const hit = q.one('SELECT value, expires_at FROM cache WHERE key = ?', cacheKey);
  if (hit && hit.expires_at > Date.now()) return JSON.parse(hit.value);
  if (hit && truces.has(cacheKey)) {
    // Panne récente : on sert la copie périmée sans réinterroger TMDB (jusqu'à 3 essais de 12 s) avant la fin de la trêve.
    if (truces.get(cacheKey) > Date.now()) return JSON.parse(hit.value);
    truces.delete(cacheKey);
  }
  if (pending.has(cacheKey)) return pending.get(cacheKey);
  const p = fetchJson(path, params)
    .then((data) => {
      q.run(
        'INSERT INTO cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
        cacheKey,
        JSON.stringify(data),
        Date.now() + effectiveTtl * 1000
      );
      return data;
    })
    .catch((err) => {
      // TMDB indisponible : une copie périmée vaut mieux qu'une page vide.
      if (hit && !(err.status === 404)) {
        truces.set(cacheKey, Date.now() + 60_000);
        return JSON.parse(hit.value);
      }
      throw err;
    })
    .finally(() => pending.delete(cacheKey));
  pending.set(cacheKey, p);
  return p;
}

/** Vérifie une clé avant de l'enregistrer (sans cache). */
export async function testKey(key) {
  const data = await fetchJson('/configuration', {}, key);
  return !!data?.images;
}

// Purge horaire des entrées expirées depuis plus d'une semaine (elles servent encore de secours entre-temps).
setInterval(() => {
  q.run('DELETE FROM cache WHERE expires_at < ?', Date.now() - 7 * 86_400_000);
  for (const [k, until] of truces) if (until <= Date.now()) truces.delete(k);
}, 3600_000).unref();
