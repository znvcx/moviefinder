import { q, now, uuid } from '../db/index.js';
import { config } from '../config.js';
import { randomToken, sha256 } from './crypto.js';
import { HttpError, cleanText } from './util.js';
import { getSetting, instanceKeysForNewAccount } from '../services/settings.js';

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
// SameSite=Strict : l'interface n'utilise le cookie que dans ses propres appels à l'API, jamais lors d'une
// navigation venue d'un autre site ; un lien ou un formulaire extérieur arrive donc toujours sans session.
const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'strict', secure: config.secureCookies || !!req?.secure, path: config.basePath });

const MAX_SESSIONS = 20;

/** Libellé lisible de l'appareil, d'après l'en-tête User-Agent (« Firefox · Windows »). */
export function deviceLabel(ua = '') {
  ua = String(ua);
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|node|undici/i.test(ua) ? 'Script' : 'Navigateur';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

export function createSession(res, userId, via = 'password') {
  const token = randomToken();
  q.run(
    'INSERT INTO sessions (token_hash, user_id, expires_at, device, last_used_at, via) VALUES (?, ?, ?, ?, ?, ?)',
    sha256(token),
    userId,
    now(TTL_MS),
    deviceLabel(res.req?.headers['user-agent']),
    now(),
    via
  );
  // Au-delà de 20 appareils, les plus anciennes sessions sont fermées.
  q.run(
    `DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY COALESCE(last_used_at, created_at) DESC LIMIT ${MAX_SESSIONS})`,
    userId,
    userId
  );
  res.cookie(COOKIE, token, { ...cookieOptions(res.req), maxAge: TTL_MS });
}

/** Empreinte de la session de la requête (pour la reconnaître dans la liste des appareils). */
export const currentSessionHash = (req) => {
  const token = readCookie(req, COOKIE);
  return token ? sha256(token) : null;
};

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

/** Attache req.user si une session valide existe (compte non désactivé), ou si le portail (SSO) identifie la personne. */
export function loadUser(req, res, next) {
  const token = readCookie(req, COOKIE);
  if (token) {
    const row = q.one(
      `SELECT u.*, s.via AS session_via, s.last_used_at AS session_used FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
      sha256(token),
      now()
    );
    if (row) req.user = row;
  }
  const login = ssoLogin(req);
  if (config.sso.header && fromProxy(req) && !login && req.user?.session_via === 'sso') {
    // Déconnecté du portail : la session qu'il avait ouverte se ferme aussi (ordinateur partagé).
    destroySession(req, res);
    req.user = undefined;
  }
  // Le portail fait foi : s'il annonce quelqu'un d'autre que la session en cours, on suit le portail.
  if (login && req.user?.sso_user !== login) {
    const u = ssoAccount(req, login);
    if (u) {
      if (token) q.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
      createSession(res, u.id, 'sso');
      req.user = { ...u, session_via: 'sso' };
    } else if (req.user) {
      // Le compte annoncé par le portail est suspendu : ne pas garder la session précédente.
      destroySession(req, res);
      req.user = undefined;
    }
  }
  if (req.user && token && req.user.session_used && Date.now() - Date.parse(req.user.session_used.replace(' ', 'T') + 'Z') > 300_000) {
    q.run('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?', now(), sha256(token));
  }
  if (req.user && (!req.user.last_seen_at || Date.now() - Date.parse(req.user.last_seen_at.replace(' ', 'T') + 'Z') > 300_000)) {
    q.run('UPDATE users SET last_seen_at = ? WHERE id = ?', now(), req.user.id);
  }
  next();
}

// ---------------------------------------------------------------- portail (SSO)

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Les en-têtes arrivent en latin-1 ; le portail y met de l'UTF-8 (nom complet accentué).
const headerText = (v) => (typeof v === 'string' ? Buffer.from(v, 'latin1').toString('utf8') : '');

/**
 * Identifiant annoncé par le portail, ou null. L'en-tête n'est cru que s'il vient du proxy local :
 * un client qui joindrait le port directement ne peut pas se faire passer pour quelqu'un.
 * Sur YunoHost, SSOwat efface aussi tout en-tête ynh_* envoyé par le visiteur lui-même.
 */
const fromProxy = (req) => LOOPBACK.has(req.socket?.remoteAddress);

export function ssoLogin(req) {
  const { header } = config.sso;
  if (!header || !fromProxy(req)) return null;
  const v = cleanText(headerText(req.headers[header]), 100).toLowerCase();
  return /^[a-z0-9][a-z0-9._@-]{0,99}$/.test(v) ? v : null;
}

/**
 * Compte lié à un identifiant du portail : retrouvé, ou créé. Null si suspendu.
 * Jamais rattaché d'office à un compte classique de même adresse : l'application ne vérifie pas les adresses,
 * n'importe qui aurait pu créer ce compte avant la première visite de la personne et récupérer ainsi
 * tout ce qu'elle ferait ensuite. Le rattachement se fait depuis les réglages, avec le mot de passe du compte classique.
 */
function ssoAccount(req, login) {
  const { emailHeader, nameHeader, admins } = config.sso;
  let u = q.one('SELECT * FROM users WHERE sso_user = ?', login);
  const email = cleanText(headerText(req.headers[emailHeader]), 254).toLowerCase();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
  if (!u) {
    const name = cleanText(headerText(req.headers[nameHeader]), 40) || login;
    let addr = validEmail || `${login}@portail.invalid`;
    if (q.one('SELECT 1 FROM users WHERE email = ?', addr)) addr = `${login}.${uuid().slice(0, 8)}@portail.invalid`;
    const role = admins.includes(login) ? 'admin' : 'user';
    const r = q.run(
      "INSERT INTO users (uuid, email, name, password_hash, role, region, language, sso_user, instance_keys, last_seen_at) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, datetime('now'))",
      uuid(),
      addr,
      name,
      role,
      getSetting('defaultRegion'),
      getSetting('defaultLanguage'),
      login,
      instanceKeysForNewAccount()
    );
    console.log(`[comptes] ${login} arrive par le portail${role === 'admin' ? ' (administrateur)' : ''}.`);
    u = q.one('SELECT * FROM users WHERE id = ?', r.lastInsertRowid);
  }
  return u.disabled ? null : u;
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
  q.run('DELETE FROM reset_tokens WHERE expires_at <= ?', now());
}, 10 * 60_000).unref();
