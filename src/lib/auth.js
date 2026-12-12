import { q, now } from '../db/index.js';
import { config } from '../config.js';
import { randomToken, sha256 } from './crypto.js';
import { HttpError } from './util.js';

const COOKIE = 'mf_sid';
const TTL_MS = 30 * 24 * 3600 * 1000;

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k !== name) continue;
    try {
      return decodeURIComponent(v.join('='));
    } catch {
      return null;
    }
  }
  return null;
}

// Secure si SECURE_COOKIES le dit, ou si la requête est arrivée en HTTPS à travers le proxy local.
const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'lax', secure: config.secureCookies || !!req?.secure, path: config.basePath });

export function createSession(res, userId) {
  const token = randomToken();
  q.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, now(TTL_MS));
  res.cookie(COOKIE, token, { ...cookieOptions(res.req), maxAge: TTL_MS });
}

export function destroySession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) q.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
  res.clearCookie(COOKIE, cookieOptions(req));
}

/** Supprime toutes les sessions de la personne sauf celle de la requête. */
export function revokeOtherSessions(req, userId) {
  const token = readCookie(req, COOKIE);
  return q.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, token ? sha256(token) : '').changes;
}

/** Attache req.user si une session valide existe (compte non désactivé). */
export function loadUser(req, _res, next) {
  const token = readCookie(req, COOKIE);
  if (token) {
    const row = q.one(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
      sha256(token),
      now()
    );
    if (row) {
      req.user = row;
      if (!row.last_seen_at || Date.now() - Date.parse(row.last_seen_at.replace(' ', 'T') + 'Z') > 300_000) {
        q.run('UPDATE users SET last_seen_at = ? WHERE id = ?', now(), row.id);
      }
    }
  }
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) throw new HttpError(401, 'Connecte-toi pour continuer.');
  next();
}

export function requireAdmin(req, _res, next) {
  if (req.user?.role !== 'admin') throw new HttpError(403, 'Réservé aux administrateurs.');
  next();
}

/**
 * Protection CSRF : toute requête qui modifie doit porter l'en-tête X-MovieFinder, qu'un formulaire
 * d'un autre site ne peut pas ajouter (et un fetch d'un autre site ne passe pas sans CORS).
 */
export function requireHeader(req, _res, next) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-moviefinder'] !== '1') {
    throw new HttpError(403, 'Requête refusée.');
  }
  next();
}

// Limiteur en mémoire (connexion, inscription, recherches IA…), purgé régulièrement.
const attempts = new Map();
export function rateLimit(key, max = 10, windowMs = 15 * 60_000, message = 'Trop de tentatives. Réessaie dans quelques minutes.') {
  const t = Date.now();
  const entry = attempts.get(key);
  if (!entry || t > entry.until) {
    attempts.set(key, { until: t + windowMs, count: 1 });
    return;
  }
  entry.count += 1;
  if (entry.count > max) throw new HttpError(429, message);
}
setInterval(() => {
  const t = Date.now();
  for (const [k, e] of attempts) if (t > e.until) attempts.delete(k);
  q.run('DELETE FROM sessions WHERE expires_at <= ?', now());
}, 10 * 60_000).unref();
