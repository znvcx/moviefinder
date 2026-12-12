import { Router } from 'express';
import { q } from '../db/index.js';
import { HttpError, cleanText, clamp } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { allSettings, setSetting, setTmdbKey, tmdbStatus } from '../services/settings.js';
import { listEngines, publicEngine, addEngine, updateEngine, removeEngine, setDefault, testEngine, instanceSpendThisMonth } from '../services/engines.js';
import { testKey } from '../tmdb/client.js';
import { config } from '../config.js';
import { validRegion, validLanguage } from './auth.js';

export const router = Router();

router.get('/', (_req, res) => {
  const usage = q.one(
    `SELECT COUNT(*) AS calls, COALESCE(SUM(input), 0) AS input, COALESCE(SUM(output), 0) AS output, COALESCE(SUM(cost), 0) AS cost
     FROM usage WHERE instance_ai = 1 AND created_at >= date('now', 'start of month')`
  );
  const daily = q.all(
    `SELECT date(created_at) AS day, COUNT(*) AS searches FROM searches WHERE created_at >= date('now', '-29 days') GROUP BY day ORDER BY day`
  );
  res.json({
    settings: allSettings(),
    tmdb: tmdbStatus(),
    engines: listEngines(null).map(publicEngine),
    stats: {
      users: q.one('SELECT COUNT(*) AS n FROM users').n,
      activeWeek: q.one("SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= datetime('now', '-7 days')").n,
      searchesToday: q.one("SELECT COUNT(*) AS n FROM searches WHERE created_at >= date('now')").n,
      marks: q.one('SELECT COUNT(*) AS n FROM marks').n,
      month: { ...usage, spend: instanceSpendThisMonth() },
      daily,
    },
    env: { setupCode: !!config.setupCode, tmdbFromEnv: !!config.tmdbKey, allowPrivateUrls: config.allowPrivateUrls },
  });
});

router.patch('/settings', (req, res) => {
  const b = req.body;
  if (b.instanceName !== undefined) setSetting('instanceName', cleanText(b.instanceName, 40) || 'MovieFinder');
  if (b.allowRegistration !== undefined) setSetting('allowRegistration', !!b.allowRegistration);
  if (b.userKeys !== undefined) setSetting('userKeys', !!b.userKeys);
  if (b.dailyQuota !== undefined) setSetting('dailyQuota', clamp(Math.round(Number(b.dailyQuota) || 0), 0, 10_000));
  if (b.monthlyBudget !== undefined) setSetting('monthlyBudget', clamp(Number(b.monthlyBudget) || 0, 0, 100_000));
  if (b.defaultRegion !== undefined) {
    const r = validRegion(b.defaultRegion);
    if (!r) throw new HttpError(400, 'Pays invalide.');
    setSetting('defaultRegion', r);
  }
  if (b.defaultLanguage !== undefined) {
    const l = validLanguage(b.defaultLanguage);
    if (!l) throw new HttpError(400, 'Langue invalide.');
    setSetting('defaultLanguage', l);
  }
  res.json({ settings: allSettings() });
});

router.put('/tmdb', async (req, res) => {
  rateLimit(`tmdb-key:${req.user.id}`, 15);
  if (config.tmdbKey) throw new HttpError(400, "La clé TMDB est fixée par l'environnement du serveur (TMDB_API_KEY).");
  const key = cleanText(req.body.key, 400);
  if (!key) throw new HttpError(400, 'Colle ta clé API TMDB (v3) ou ton jeton de lecture (v4).');
  try {
    await testKey(key);
  } catch (err) {
    throw new HttpError(400, err.status === 503 ? 'TMDB refuse cette clé. Vérifie-la dans ton compte TMDB, rubrique API.' : err.message);
  }
  setTmdbKey(key);
  res.json({ tmdb: tmdbStatus() });
});

router.delete('/tmdb', (_req, res) => {
  setTmdbKey(null);
  res.json({ tmdb: tmdbStatus() });
});

router.post('/engines', async (req, res) => res.status(201).json(await addEngine(null, req.body)));
router.patch('/engines/:id', async (req, res) => res.json(await updateEngine(null, req.params.id, req.body)));
router.post('/engines/:id/default', (req, res) => {
  setDefault(null, req.params.id);
  res.json({ ok: true });
});
router.post('/engines/:id/test', async (req, res) => {
  rateLimit(`engine-test:${req.user.id}`, 30);
  res.json(await testEngine(null, req.params.id));
});
router.delete('/engines/:id', (req, res) => {
  removeEngine(null, req.params.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- comptes

router.get('/users', (req, res) => {
  const search = cleanText(req.query.q, 80);
  const rows = q.all(
    `SELECT u.*, (SELECT COUNT(*) FROM searches s WHERE s.user_id = u.id) AS searches,
            (SELECT COUNT(*) FROM marks m WHERE m.user_id = u.id) AS marks,
            (SELECT COUNT(*) FROM searches s WHERE s.user_id = u.id AND s.instance_ai = 1 AND s.created_at >= date('now')) AS today
     FROM users u WHERE (? = '' OR u.email LIKE '%' || ? || '%' OR u.name LIKE '%' || ? || '%')
     ORDER BY u.created_at DESC LIMIT 300`,
    search,
    search,
    search
  );
  res.json({
    users: rows.map((u) => ({
      id: u.uuid,
      email: u.email,
      name: u.name,
      role: u.role,
      disabled: !!u.disabled,
      createdAt: u.created_at,
      lastSeenAt: u.last_seen_at,
      searches: u.searches,
      marks: u.marks,
      today: u.today,
      self: u.id === req.user.id,
    })),
  });
});

function target(req) {
  const u = q.one('SELECT * FROM users WHERE uuid = ?', String(req.params.id));
  if (!u) throw new HttpError(404, 'Compte introuvable.');
  if (u.id === req.user.id) throw new HttpError(400, 'Utilise ta page Réglages pour ton propre compte.');
  return u;
}

router.patch('/users/:id', (req, res) => {
  const u = target(req);
  if (req.body.role !== undefined) {
    if (!['user', 'admin'].includes(req.body.role)) throw new HttpError(400, 'Rôle invalide.');
    q.run('UPDATE users SET role = ? WHERE id = ?', req.body.role, u.id);
  }
  if (req.body.disabled !== undefined) {
    q.run('UPDATE users SET disabled = ? WHERE id = ?', req.body.disabled ? 1 : 0, u.id);
    if (req.body.disabled) q.run('DELETE FROM sessions WHERE user_id = ?', u.id);
  }
  res.json({ ok: true });
});

router.delete('/users/:id', (req, res) => {
  const u = target(req);
  q.run('DELETE FROM users WHERE id = ?', u.id);
  res.json({ ok: true });
});
