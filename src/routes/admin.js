import { Router } from 'express';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { q, validateBackup } from '../db/index.js';
import { HttpError, cleanText, clamp } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { verifyPassword } from '../lib/crypto.js';
import {
  allSettings,
  setTmdbKey,
  tmdbStatus,
  adminConfigPayload,
  updateSettings,
  resetSettings,
  listAudit,
  rollbackAudit,
  exportConfig,
  importConfig,
  publicConfig,
  getConfigVersion,
} from '../services/settings.js';
import { availableModels, listEngines, publicEngine, addEngine, updateEngine, removeEngine, setDefault, testEngine, instanceSpendThisMonth } from '../services/engines.js';
import { testKey } from '../tmdb/client.js';
import { config } from '../config.js';
import { sendMail, mailSettings } from '../services/mail.js';
import { validRegion, validLanguage, createResetToken } from './auth.js';
import { AGE_CHOICES } from '../tmdb/certs.js';
import { telemetryStatus, setTelemetry } from '../services/telemetry.js';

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
    env: { setupCode: !!config.setupCode, tmdbFromEnv: !!config.tmdbKey, allowPrivateUrls: config.allowPrivateUrls, sso: !!config.sso.header },
  });
});

router.patch('/settings', (req, res) => {
  const b = req.body;
  const patch = {};
  if (b.instanceName !== undefined) patch.instanceName = cleanText(b.instanceName, 40) || 'MovieFinder';
  if (b.allowRegistration !== undefined) patch.registrationMode = b.allowRegistration ? 'open' : 'closed';
  if (b.registrationMode !== undefined) patch.registrationMode = b.registrationMode;
  if (b.userKeys !== undefined) patch.userKeys = !!b.userKeys;
  if (b.dailyQuota !== undefined) patch.dailyQuota = clamp(Math.round(Number(b.dailyQuota) || 0), 0, 10_000);
  if (b.monthlyBudget !== undefined) patch.monthlyBudget = clamp(Number(b.monthlyBudget) || 0, 0, 100_000);
  if (b.defaultRegion !== undefined) {
    const r = validRegion(b.defaultRegion);
    if (!r) throw new HttpError(400, 'Pays invalide.');
    patch.defaultRegion = r;
  }
  if (b.defaultLanguage !== undefined) {
    const l = validLanguage(b.defaultLanguage);
    if (!l) throw new HttpError(400, 'Langue invalide.');
    patch.defaultLanguage = l;
  }
  updateSettings(patch, req.user.id, { action: 'update', summary: 'Mise à jour des réglages' });
  res.json({ settings: allSettings(), configVersion: getConfigVersion(), publicConfig: publicConfig() });
});

// ---------------------------------------------------------------- participation aux statistiques communes

router.get('/telemetry', (_req, res) => res.json(telemetryStatus()));
router.post('/telemetry', (req, res) => {
  if (typeof req.body.enabled !== 'boolean') throw new HttpError(400, 'Réponds par oui ou par non.');
  res.json(setTelemetry(req.body.enabled));
});

// ---------------------------------------------------------------- panneau de configuration dynamique

router.get('/config', (_req, res) => {
  res.json({ ...adminConfigPayload(), tmdb: tmdbStatus() });
});

router.patch('/config', (req, res) => {
  const patch = req.body.values && typeof req.body.values === 'object' ? req.body.values : req.body;
  const result = updateSettings(patch, req.user.id, {
    action: 'update',
    summary: cleanText(req.body.summary, 120) || '',
  });
  res.json({
    ...result,
    audit: listAudit(30),
    publicConfig: publicConfig(),
    settings: allSettings(),
  });
});

router.post('/config/reset', (req, res) => {
  const domain = cleanText(req.body.domain, 40) || 'all';
  const result = resetSettings(domain, req.user.id);
  res.json({
    ...result,
    audit: listAudit(30),
    publicConfig: publicConfig(),
    settings: allSettings(),
  });
});

router.get('/config/audit', (req, res) => {
  res.json({ audit: listAudit(req.query.limit || 30) });
});

router.post('/config/rollback/:id', (req, res) => {
  const result = rollbackAudit(req.params.id, req.user.id);
  res.json({
    ...result,
    audit: listAudit(30),
    publicConfig: publicConfig(),
    settings: allSettings(),
  });
});

router.get('/config/export', (_req, res) => {
  const data = exportConfig();
  const name = `moviefinder-config-${new Date().toISOString().slice(0, 10)}.json`;
  res.set({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}"`,
    'Cache-Control': 'no-store',
  });
  res.send(JSON.stringify(data, null, 2));
});

router.post('/config/import', (req, res) => {
  const dryRun = !!req.body.dryRun;
  const payload = req.body.payload !== undefined ? req.body.payload : req.body;
  const result = importConfig(payload, req.user.id, { dryRun });
  if (dryRun) return res.json(result);
  res.json({
    ...result,
    audit: listAudit(30),
    publicConfig: publicConfig(),
    settings: allSettings(),
  });
});

// Message d'essai vers l'adresse du compte administrateur lui-même : jamais vers une adresse saisie, pour ne pas servir de relais.
router.post('/mail/test', async (req, res) => {
  rateLimit(`mail-test:${req.user.id}`, 6, 10 * 60_000);
  const s = mailSettings();
  await sendMail({
    to: req.user.email,
    force: true,
    subject: `Essai d'envoi depuis ${s.fromName || 'Finder'}`,
    text: `Bonjour,\n\nCe message confirme que l'envoi d'e-mails par Mailgun fonctionne sur cette instance.\n\nPense à activer « Envoyer des e-mails » dans la configuration si ce n'est pas déjà fait.`,
  });
  res.json({ ok: true, to: req.user.email, enabled: s.enabled, publicUrl: !!s.publicUrl });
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
router.post('/engines/models', async (req, res) => {
  rateLimit(`engine-models:${req.user.id}`, 60);
  res.json({ models: await availableModels(null, req.body) });
});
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
  const like = search.replace(/[\\%_]/g, '\\$&');
  const rows = q.all(
    `SELECT u.*, (SELECT COUNT(*) FROM searches s WHERE s.user_id = u.id) AS searches,
            (SELECT COUNT(*) FROM marks m WHERE m.user_id = u.id) AS marks,
            (SELECT COUNT(*) FROM searches s WHERE s.user_id = u.id AND s.instance_ai = 1 AND s.created_at >= date('now')) AS today,
            EXISTS (SELECT 1 FROM ai_engines e WHERE e.user_id = u.id) AS own_key
     FROM users u WHERE (? = '' OR u.email LIKE '%' || ? || '%' ESCAPE '\\' OR u.name LIKE '%' || ? || '%' ESCAPE '\\')
     ORDER BY u.created_at DESC LIMIT 300`,
    search,
    like,
    like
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
      maxAge: u.max_age ?? null,
      instanceKeys: !!u.instance_keys,
      ownKey: !!u.own_key,
      sso: u.sso_user || null,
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
    // Un administrateur n'a pas de contrôle parental.
    q.run('UPDATE users SET role = ?, max_age = CASE WHEN ? = \'admin\' THEN NULL ELSE max_age END WHERE id = ?', req.body.role, req.body.role, u.id);
    console.log(`[admin] #${req.user.id} : compte #${u.id} devient ${req.body.role === 'admin' ? 'administrateur' : 'membre'}.`);
  }
  if (req.body.disabled !== undefined) {
    q.run('UPDATE users SET disabled = ? WHERE id = ?', req.body.disabled ? 1 : 0, u.id);
    if (req.body.disabled) q.run('DELETE FROM sessions WHERE user_id = ?', u.id);
    console.log(`[admin] #${req.user.id} : compte #${u.id} ${req.body.disabled ? 'suspendu' : 'réactivé'}.`);
  }
  if (req.body.instanceKeys !== undefined) {
    if (typeof req.body.instanceKeys !== 'boolean') throw new HttpError(400, 'Valeur invalide.');
    q.run('UPDATE users SET instance_keys = ? WHERE id = ?', req.body.instanceKeys, u.id);
    console.log(`[admin] #${req.user.id} : compte #${u.id} ${req.body.instanceKeys ? 'a accès aux' : "n'a plus accès aux"} clés IA de l'instance.`);
  }
  if (req.body.maxAge !== undefined) {
    const age = req.body.maxAge === null ? null : Number(req.body.maxAge);
    if (age !== null && !AGE_CHOICES.includes(age)) throw new HttpError(400, 'Âge invalide.');
    if (age !== null && u.role === 'admin') throw new HttpError(400, "Un administrateur ne peut pas avoir de contrôle parental : retire-lui d'abord ce rôle.");
    q.run('UPDATE users SET max_age = ? WHERE id = ?', age, u.id);
  }
  res.json({ ok: true });
});

// Mot de passe oublié : un lien à transmettre soi-même à la personne (pas d'envoi d'e-mail pour l'instant).
router.post('/users/:id/reset-link', (req, res) => {
  const u = target(req);
  if (u.disabled) throw new HttpError(400, "Ce compte est suspendu : réactive-le d'abord.");
  console.log(`[admin] #${req.user.id} crée un lien de mot de passe pour #${u.id}.`);
  res.json(createResetToken(u.id));
});

// ---------------------------------------------------------------- consommation IA

const MONTH_RE = /^\d{4}-\d{2}$/;

router.get('/usage', (req, res) => {
  const months = q.all(
    `SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS calls, COALESCE(SUM(cost), 0) AS cost, COALESCE(SUM(input), 0) AS input, COALESCE(SUM(output), 0) AS output
     FROM usage WHERE instance_ai = 1 AND created_at >= date('now', 'start of month', '-11 months') GROUP BY month ORDER BY month`
  );
  const searches = new Map(
    q.all(`SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS n FROM searches WHERE created_at >= date('now', 'start of month', '-11 months') GROUP BY month`).map((r) => [r.month, r.n])
  );
  // Les douze derniers mois, y compris ceux sans aucun appel.
  const all = [];
  const d = new Date();
  d.setUTCDate(1);
  for (let i = 11; i >= 0; i--) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7);
    const row = months.find((x) => x.month === m) || { month: m, calls: 0, cost: 0, input: 0, output: 0 };
    all.push({ ...row, searches: searches.get(m) || 0 });
  }
  const month = MONTH_RE.test(String(req.query.month || '')) ? String(req.query.month) : all.at(-1).month;
  const people = q.all(
    `SELECT u.uuid, u.name, u.email,
            (SELECT COUNT(*) FROM searches s WHERE s.user_id = u.id AND strftime('%Y-%m', s.created_at) = ?) AS searches,
            (SELECT COUNT(*) FROM searches s WHERE s.user_id = u.id AND s.instance_ai = 1 AND strftime('%Y-%m', s.created_at) = ?) AS aiSearches,
            (SELECT COUNT(*) FROM usage g WHERE g.user_id = u.id AND g.instance_ai = 1 AND strftime('%Y-%m', g.created_at) = ?) AS calls,
            (SELECT COALESCE(SUM(cost), 0) FROM usage g WHERE g.user_id = u.id AND g.instance_ai = 1 AND strftime('%Y-%m', g.created_at) = ?) AS cost
     FROM users u`,
    month,
    month,
    month,
    month
  )
    .filter((p) => p.searches || p.calls)
    .sort((a, b) => b.cost - a.cost || b.searches - a.searches)
    .map((p) => ({ id: p.uuid, name: p.name, email: p.email, searches: p.searches, aiSearches: p.aiSearches, calls: p.calls, cost: p.cost }));
  res.json({ months: all, month, people });
});

// ---------------------------------------------------------------- sauvegarde et restauration

/** Copie cohérente de la base, à télécharger. Le secret de chiffrement n'y est pas : les clés y restent chiffrées. */
/**
 * Sauvegarde et restauration touchent tous les comptes : le mot de passe de l'administrateur est redemandé
 * (une session volée ne suffit pas). Un administrateur venu du portail sans mot de passe n'a rien à saisir.
 */
function confirmAdmin(req, password) {
  rateLimit(`confirm:${req.user.id}`, 10, 15 * 60_000, 'Trop de mots de passe incorrects. Réessaie dans quelques minutes.');
  if (req.user.password_hash && !verifyPassword(String(password || ''), req.user.password_hash)) throw new HttpError(403, 'Mot de passe incorrect.');
}

router.post('/backup', (req, res) => {
  rateLimit(`backup:${req.user.id}`, 10);
  confirmAdmin(req, req.body.password);
  const backupDir = path.join(config.dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(backupDir, 0o700);
  const file = path.join(backupDir, `backup-${process.pid}-${Date.now()}.db`);
  q.run('VACUUM INTO ?', file);
  fs.chmodSync(file, 0o600);
  console.log(`[base] Sauvegarde téléchargée par #${req.user.id}.`);
  const name = `moviefinder-${new Date().toISOString().slice(0, 10)}.db`;
  res.download(file, name, { headers: { 'Cache-Control': 'no-store' } }, () => fs.rm(file, { force: true }, () => {}));
});

/**
 * Restaure une sauvegarde : la base reçue est vérifiée, mise de côté, puis le service redémarre pour la charger.
 * Sous YunoHost (systemd), le redémarrage est automatique ; ailleurs, il faut relancer l'application.
 */
function guardRestore(req, _res, next) {
  rateLimit(`restore:${req.user.id}`, 5, 3600_000);
  let pw = '';
  try {
    pw = decodeURIComponent(String(req.headers['x-mf-password'] || ''));
  } catch {}
  confirmAdmin(req, pw);
  next();
}

router.post('/restore', guardRestore, express.raw({ type: 'application/octet-stream', limit: '256mb' }), (req, res) => {
  const body = req.body;
  if (!Buffer.isBuffer(body) || body.length < 512 || body.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') {
    throw new HttpError(400, "Ce fichier n'est pas une sauvegarde de MovieFinder (base SQLite attendue).");
  }
  const upload = path.join(config.dataDir, 'restore-upload.db');
  fs.writeFileSync(upload, body, { mode: 0o600 });
  let check;
  try {
    check = validateBackup(upload);
  } catch {
    fs.rmSync(upload, { force: true });
    throw new HttpError(400, "Ce fichier n'est pas une sauvegarde de MovieFinder valide, ou il est abîmé.");
  }
  if (!check.admins) {
    fs.rmSync(upload, { force: true });
    throw new HttpError(400, "Cette sauvegarde n'a aucun administrateur actif : personne ne pourrait plus gérer l'instance.");
  }
  fs.renameSync(upload, path.join(config.dataDir, 'restore-pending.db'));
  console.log(`[base] Restauration demandée par #${req.user.id} : redémarrage.`);
  res.json({ ok: true, users: check.users });
  // Code de sortie non nul : systemd (Restart=on-failure) relance le service, qui charge la sauvegarde au démarrage.
  res.on('finish', () => setTimeout(() => process.emit('mf:restart'), 300));
});

router.delete('/users/:id', (req, res) => {
  const u = target(req);
  q.run('DELETE FROM users WHERE id = ?', u.id);
  res.json({ ok: true });
});
