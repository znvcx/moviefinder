import { LOVED } from '../../public/js/score.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import { q, uuid, now } from '../db/index.js';
import { config } from '../config.js';
import { hashPassword, verifyPassword, needsRehash, safeEqual, sha256, randomToken } from '../lib/crypto.js';
import { createSession, destroySession, rateLimit, requireAuth } from '../lib/auth.js';
import { HttpError, cleanText, jsonParse } from '../lib/util.js';
import { checkNewPassword, EMAIL_RE } from '../lib/password.js';
import { getSetting, tmdbStatus, publicConfig, getConfigVersion, instanceKeysForNewAccount } from '../services/settings.js';
import { userLimits } from '../services/limits.js';
import { askTelemetry } from '../services/telemetry.js';
import { enginesFor, usedToday, listEngines, hasInstanceAccess, canUseOwnKeys } from '../services/engines.js';

export const router = Router();

// Haché factice : une adresse inconnue coûte le même calcul qu'un vrai compte (pas d'énumération par le temps de réponse).
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

export const adminExists = () => !!q.one("SELECT 1 FROM users WHERE role = 'admin' AND disabled = 0");

export const validRegion = (r) => (/^[A-Z]{2}$/.test(String(r || '')) ? String(r) : null);
export const validLanguage = (l) => (/^[a-z]{2}-[A-Z]{2}$/.test(String(l || '')) ? String(l) : null);

/** Plateformes choisies par la personne (identifiants TMDB des fournisseurs). */
export const userProviders = (u) => (jsonParse(u?.providers, []) || []).filter((x) => Number.isInteger(x) && x > 0).slice(0, 40);

export function mePayload(userId) {
  const u = q.one('SELECT * FROM users WHERE id = ?', userId);
  const engines = enginesFor(u);
  const own = canUseOwnKeys(u) ? listEngines(u.id).length > 0 : false;
  const quota = getSetting('dailyQuota');
  const counts = q.one(
    `SELECT SUM(seen) AS seen, SUM(rating IS NOT NULL) AS rated, SUM(watchlist) AS watchlist, SUM(rating >= ${LOVED}) AS loved FROM marks WHERE user_id = ?`,
    u.id
  );
  return {
    telemetryAsk: askTelemetry(u.role === 'admin'),
    user: {
      id: u.uuid,
      email: u.email,
      name: u.name,
      role: u.role,
      region: u.region,
      language: u.language,
      social: !!u.social,
      stremioSearch: !!u.stremio_search,
      limits: userLimits(u),
      tasteNote: u.taste_note,
      calibrated: !!u.calibrated,
      createdAt: u.created_at,
      providers: userProviders(u),
      maxAge: u.max_age ?? null,
      sso: !!u.sso_user,
      hasPassword: !!u.password_hash,
      // Compte du portail sans adresse connue (ou déjà prise) : adresse de remplacement, à changer dans les réglages.
      noEmail: u.email.endsWith('@portail.invalid'),
    },
    ai: {
      available: engines.chain.length > 0,
      own,
      reason: engines.reason,
      // Faux : ce compte ne peut utiliser que sa propre clé.
      instanceKeys: hasInstanceAccess(u),
      quota: !own && hasInstanceAccess(u) && u.role !== 'admin' && quota > 0 ? { limit: quota, used: usedToday(u.id) } : null,
    },
    counts: { seen: counts.seen || 0, rated: counts.rated || 0, watchlist: counts.watchlist || 0, loved: counts.loved || 0 },
    instance: {
      name: getSetting('instanceName'),
      userKeys: canUseOwnKeys(u),
      tmdb: tmdbStatus().configured,
      portal: u.sso_user ? config.sso.portal || null : null,
      configVersion: getConfigVersion(),
      config: publicConfig(),
    },
  };
}

router.post('/register', (req, res) => {
  const noAdmin = !adminExists();
  const code = cleanText(req.body.setupCode, 200);
  // Le code d'installation ne se devine pas à force d'essais.
  if (code) rateLimit(`setup:${req.ip}`, 8, 3600_000);
  const codeOk = !!config.setupCode && !!code && safeEqual(code, config.setupCode);
  if (code && config.setupCode && !codeOk) throw new HttpError(403, "Ce code d'installation n'est pas le bon.");
  // Sans code configuré (installation locale), le tout premier compte devient administrateur.
  const firstUser = !q.one('SELECT 1 FROM users LIMIT 1');
  const becomesAdmin = noAdmin && (codeOk || (!config.setupCode && firstUser));
  if (getSetting('registrationMode') === 'closed' && !becomesAdmin) throw new HttpError(403, 'Les inscriptions sont fermées sur cette instance.');

  const email = cleanText(req.body.email, 254).toLowerCase();
  const name = cleanText(req.body.name, 40);
  const password = String(req.body.password || '');
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "L'adresse e-mail n'est pas valide.");
  if (!name) throw new HttpError(400, 'Indique un prénom ou un pseudo.');
  checkNewPassword(password, { email, name });
  // Compté après la vérification du formulaire (une faute de frappe ne coûte rien), avant de dire si l'adresse est prise.
  rateLimit(`register:${req.ip}`, 8, 3600_000);
  if (q.one('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'Un compte existe déjà avec cette adresse.');
  const region = validRegion(req.body.region) || getSetting('defaultRegion');
  const language = getSetting('defaultLanguage');
  const r = q.run(
    "INSERT INTO users (uuid, email, name, password_hash, role, region, language, instance_keys, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))",
    uuid(),
    email,
    name,
    hashPassword(password),
    becomesAdmin ? 'admin' : 'user',
    region,
    language,
    instanceKeysForNewAccount()
  );
  if (becomesAdmin) console.log(`[comptes] ${email} est administrateur de l'instance.`);
  createSession(res, r.lastInsertRowid);
  res.status(201).json(mePayload(r.lastInsertRowid));
});

router.post('/login', (req, res) => {
  const email = cleanText(req.body.email, 254).toLowerCase();
  const password = String(req.body.password || '');
  rateLimit(`login:${req.ip}`);
  rateLimit(`login-id:${email}`, 20);
  const user = q.one('SELECT * FROM users WHERE email = ?', email);
  const valid = verifyPassword(password, user?.password_hash || DUMMY_HASH) && !!user?.password_hash;
  if (!user || !valid) throw new HttpError(401, 'Adresse e-mail ou mot de passe incorrect.');
  if (user.disabled) throw new HttpError(403, 'Ce compte a été suspendu par un administrateur.');
  if (needsRehash(user.password_hash)) q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), user.id);
  createSession(res, user.id);
  res.json(mePayload(user.id));
});

router.post('/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json(mePayload(req.user.id)));

// ---------------------------------------------------------------- mot de passe oublié (lien créé par un administrateur)

const RESET_TTL = 48 * 3600_000;

/** Crée un lien de réinitialisation (valable 48 h) ; les liens précédents de la personne sont annulés. */
export function createResetToken(userId) {
  const token = randomToken(24);
  q.run('DELETE FROM reset_tokens WHERE user_id = ?', userId);
  q.run('INSERT INTO reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, now(RESET_TTL));
  return { token, path: `#/nouveau-mot-de-passe/${token}`, expiresAt: now(RESET_TTL) };
}

function resetRow(token) {
  const t = cleanText(token, 100);
  if (!t) return null;
  return q.one(
    `SELECT r.*, u.name, u.email, u.disabled FROM reset_tokens r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ? AND r.expires_at > ?`,
    sha256(t),
    now()
  );
}

router.get('/reset/:token', (req, res) => {
  rateLimit(`reset:${req.ip}`, 30);
  const r = resetRow(req.params.token);
  if (!r || r.disabled) throw new HttpError(404, "Ce lien n'est plus valable. Demande-en un nouveau à un administrateur.");
  res.json({ name: r.name, email: r.email });
});

router.post('/reset', (req, res) => {
  rateLimit(`reset:${req.ip}`, 30);
  const r = resetRow(req.body.token);
  if (!r || r.disabled) throw new HttpError(404, "Ce lien n'est plus valable. Demande-en un nouveau à un administrateur.");
  const password = checkNewPassword(req.body.password, r);
  q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), r.user_id);
  // Lien à usage unique ; les sessions ouvertes avant (peut-être par quelqu'un d'autre) sont fermées.
  q.run('DELETE FROM reset_tokens WHERE user_id = ?', r.user_id);
  q.run('DELETE FROM sessions WHERE user_id = ?', r.user_id);
  createSession(res, r.user_id);
  res.json(mePayload(r.user_id));
});
