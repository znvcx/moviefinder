import { Router } from 'express';
import crypto from 'node:crypto';
import { q, uuid } from '../db/index.js';
import { config } from '../config.js';
import { hashPassword, verifyPassword, safeEqual } from '../lib/crypto.js';
import { createSession, destroySession, rateLimit, requireAuth } from '../lib/auth.js';
import { HttpError, cleanText } from '../lib/util.js';
import { getSetting, tmdbStatus } from '../services/settings.js';
import { enginesFor, usedToday, listEngines } from '../services/engines.js';

export const router = Router();

// Haché factice : une adresse inconnue coûte le même calcul qu'un vrai compte (pas d'énumération par le temps de réponse).
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

export const adminExists = () => !!q.one("SELECT 1 FROM users WHERE role = 'admin' AND disabled = 0");

export const validRegion = (r) => (/^[A-Z]{2}$/.test(String(r || '')) ? String(r) : null);
export const validLanguage = (l) => (/^[a-z]{2}-[A-Z]{2}$/.test(String(l || '')) ? String(l) : null);

export function mePayload(userId) {
  const u = q.one('SELECT * FROM users WHERE id = ?', userId);
  const engines = enginesFor(u);
  const own = getSetting('userKeys') ? listEngines(u.id).length > 0 : false;
  const quota = getSetting('dailyQuota');
  const counts = q.one(
    `SELECT SUM(seen) AS seen, SUM(rating IS NOT NULL) AS rated, SUM(watchlist) AS watchlist, SUM(rating = 2) AS loved FROM marks WHERE user_id = ?`,
    u.id
  );
  return {
    user: {
      id: u.uuid,
      email: u.email,
      name: u.name,
      role: u.role,
      region: u.region,
      language: u.language,
      tasteNote: u.taste_note,
      calibrated: !!u.calibrated,
      createdAt: u.created_at,
    },
    ai: {
      available: engines.chain.length > 0,
      own,
      reason: engines.reason,
      quota: !own && u.role !== 'admin' && quota > 0 ? { limit: quota, used: usedToday(u.id) } : null,
    },
    counts: { seen: counts.seen || 0, rated: counts.rated || 0, watchlist: counts.watchlist || 0, loved: counts.loved || 0 },
    instance: { name: getSetting('instanceName'), userKeys: !!getSetting('userKeys'), tmdb: tmdbStatus().configured },
  };
}

router.post('/register', (req, res) => {
  rateLimit(`register:${req.ip}`, 8, 3600_000);
  const noAdmin = !adminExists();
  const code = cleanText(req.body.setupCode, 200);
  const codeOk = !!config.setupCode && !!code && safeEqual(code, config.setupCode);
  if (code && config.setupCode && !codeOk) throw new HttpError(403, "Ce code d'installation n'est pas le bon.");
  // Sans code configuré (installation locale), le tout premier compte devient administrateur.
  const firstUser = !q.one('SELECT 1 FROM users LIMIT 1');
  const becomesAdmin = noAdmin && (codeOk || (!config.setupCode && firstUser));
  if (!getSetting('allowRegistration') && !becomesAdmin) throw new HttpError(403, 'Les inscriptions sont fermées sur cette instance.');

  const email = cleanText(req.body.email, 254).toLowerCase();
  const name = cleanText(req.body.name, 40);
  const password = String(req.body.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "L'adresse e-mail n'est pas valide.");
  if (!name) throw new HttpError(400, 'Indique un prénom ou un pseudo.');
  if (password.length < 10 || password.length > 256) throw new HttpError(400, 'Le mot de passe doit faire au moins 10 caractères.');
  if (q.one('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'Un compte existe déjà avec cette adresse.');
  const region = validRegion(req.body.region) || getSetting('defaultRegion');
  const language = getSetting('defaultLanguage');
  const r = q.run(
    "INSERT INTO users (uuid, email, name, password_hash, role, region, language, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))",
    uuid(),
    email,
    name,
    hashPassword(password),
    becomesAdmin ? 'admin' : 'user',
    region,
    language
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
  const valid = verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !valid) throw new HttpError(401, 'Adresse e-mail ou mot de passe incorrect.');
  if (user.disabled) throw new HttpError(403, 'Ce compte a été suspendu par un administrateur.');
  createSession(res, user.id);
  res.json(mePayload(user.id));
});

router.post('/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json(mePayload(req.user.id)));
