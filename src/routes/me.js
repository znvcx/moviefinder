import { MAX } from '../../public/js/score.js';
import { Router } from 'express';
import { q, db, now } from '../db/index.js';
import { HttpError, cleanText, jsonParse } from '../lib/util.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { destroySession, revokeOtherSessions, rateLimit, createSession, currentSessionHash } from '../lib/auth.js';
import { checkNewPassword, EMAIL_RE } from '../lib/password.js';
import { getSetting } from '../services/settings.js';
import { availableModels, listEngines, publicEngine, addEngine, updateEngine, removeEngine, setDefault, testEngine } from '../services/engines.js';
import { PROVIDERS } from '../llm/index.js';
import { mePayload, validRegion, validLanguage } from './auth.js';
import { readFiles, runImport, MAX_ENTRIES } from '../services/import.js';
import { sanitizeLimits } from '../services/limits.js';
import { stremioToken, renewStremioToken, disableStremio, manifestUrl } from '../services/stremio.js';

export const router = Router();

router.patch('/', (req, res) => {
  const b = req.body;
  const u = req.user;
  const name = b.name === undefined ? u.name : cleanText(b.name, 40);
  if (!name) throw new HttpError(400, 'Indique un prénom ou un pseudo.');
  const region = b.region === undefined ? u.region : validRegion(b.region);
  if (!region) throw new HttpError(400, 'Pays invalide.');
  const language = b.language === undefined ? u.language : validLanguage(b.language);
  if (!language) throw new HttpError(400, 'Langue invalide.');
  const note = b.tasteNote === undefined ? u.taste_note : cleanText(b.tasteNote, 800);
  const calibrated = b.calibrated === undefined ? u.calibrated : b.calibrated ? 1 : 0;
  let providers = u.providers;
  if (b.providers !== undefined) {
    if (!Array.isArray(b.providers)) throw new HttpError(400, 'Plateformes invalides.');
    providers = JSON.stringify([...new Set(b.providers.map(Number).filter((x) => Number.isInteger(x) && x > 0 && x < 1e7))].slice(0, 40));
  }
  const social = b.social === undefined ? u.social : b.social ? 1 : 0;
  const limits = b.limits === undefined ? u.limits : JSON.stringify(sanitizeLimits(b.limits));
  const stremioSearch = b.stremioSearch === undefined ? u.stremio_search : b.stremioSearch ? 1 : 0;
  q.run(
    'UPDATE users SET name = ?, region = ?, language = ?, taste_note = ?, calibrated = ?, providers = ?, social = ?, limits = ?, stremio_search = ? WHERE id = ?',
    name, region, language, note, calibrated, providers, social, limits, stremioSearch, u.id
  );
  res.json(mePayload(u.id));
});

/**
 * Confirme une action sensible par le mot de passe actuel. Un compte du portail sans mot de passe
 * est déjà authentifié par le portail : rien à demander de plus.
 */
function confirmPassword(req, field = 'current') {
  rateLimit(`confirm:${req.user.id}`, 10, 15 * 60_000, 'Trop de mots de passe incorrects. Réessaie dans quelques minutes.');
  if (req.user.password_hash && !verifyPassword(String(req.body[field] || ''), req.user.password_hash)) throw new HttpError(400, 'Le mot de passe actuel est incorrect.');
}

router.post('/password', (req, res) => {
  // Un compte venu du portail n'a pas encore de mot de passe : il peut en définir un sans l'ancien.
  confirmPassword(req);
  const next = checkNewPassword(req.body.password, req.user);
  if (req.user.password_hash && verifyPassword(next, req.user.password_hash)) throw new HttpError(400, "C'est déjà ton mot de passe actuel.");
  q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), req.user.id);
  q.run('DELETE FROM reset_tokens WHERE user_id = ?', req.user.id);
  const revoked = revokeOtherSessions(req, req.user.id);
  res.json({ ok: true, revoked });
});

router.post('/email', (req, res) => {
  confirmPassword(req);
  const email = cleanText(req.body.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email) || email.endsWith('@portail.invalid')) throw new HttpError(400, "L'adresse e-mail n'est pas valide.");
  if (email === req.user.email.toLowerCase()) throw new HttpError(400, "C'est déjà ton adresse.");
  if (q.one('SELECT 1 FROM users WHERE email = ? AND id <> ?', email, req.user.id)) throw new HttpError(409, 'Un autre compte utilise déjà cette adresse.');
  q.run('UPDATE users SET email = ? WHERE id = ?', email, req.user.id);
  // L'adresse sert à se connecter : les autres appareils et les liens de réinitialisation en cours sont annulés.
  q.run('DELETE FROM reset_tokens WHERE user_id = ?', req.user.id);
  const revoked = revokeOtherSessions(req, req.user.id);
  console.log(`[comptes] compte #${req.user.id} : adresse modifiée.`);
  res.json({ ...mePayload(req.user.id), revoked });
});

// ---------------------------------------------------------------- appareils connectés

router.get('/sessions', (req, res) => {
  const mine = currentSessionHash(req);
  const rows = q.all('SELECT rowid AS id, token_hash, device, via, created_at, last_used_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_used_at, created_at) DESC', req.user.id, now());
  res.json({
    sessions: rows.map((s) => ({ id: s.id, device: s.device || 'Appareil inconnu', portal: s.via === 'sso', createdAt: s.created_at, lastUsedAt: s.last_used_at || s.created_at, current: s.token_hash === mine })),
  });
});

router.delete('/sessions/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = Number.isInteger(id) ? q.one('SELECT token_hash FROM sessions WHERE rowid = ? AND user_id = ?', id, req.user.id) : null;
  if (!row) throw new HttpError(404, 'Cet appareil est déjà déconnecté.');
  if (row.token_hash === currentSessionHash(req)) throw new HttpError(400, 'Pour cet appareil-ci, utilise « Se déconnecter ».');
  q.run('DELETE FROM sessions WHERE token_hash = ?', row.token_hash);
  res.json({ ok: true });
});

router.delete('/sessions', (req, res) => res.json({ ok: true, revoked: revokeOtherSessions(req, req.user.id) }));

// ---------------------------------------------------------------- addon Stremio

const stremioPayload = (req, token) => {
  const usedAt = token ? q.one('SELECT stremio_used_at FROM users WHERE id = ?', req.user.id)?.stremio_used_at || null : null;
  return { url: token ? manifestUrl(req, token) : null, usedAt };
};

router.get('/stremio', (req, res) => res.json(stremioPayload(req, stremioToken(req.user))));
// Active l'addon, ou change son adresse (l'ancienne cesse de fonctionner).
router.post('/stremio', (req, res) => {
  rateLimit(`stremio-token:${req.user.id}`, 20, 60 * 60_000);
  res.json(stremioPayload(req, renewStremioToken(req.user)));
});
router.delete('/stremio', (req, res) => {
  disableStremio(req.user);
  res.json(stremioPayload(req, null));
});

// ---------------------------------------------------------------- portail : rattacher un compte classique

/**
 * Une personne arrivée par le portail reprend son ancien compte classique en prouvant qu'il est à elle
 * (adresse et mot de passe). Ce qu'elle a fait depuis son arrivée par le portail est versé dans l'ancien compte,
 * qui devient son compte du portail.
 */
router.post('/link', (req, res) => {
  const me = req.user;
  if (!me.sso_user) throw new HttpError(400, 'Réservé aux comptes ouverts par le portail.');
  const email = cleanText(req.body.email, 254).toLowerCase();
  rateLimit(`login-id:${email}`, 20);
  rateLimit(`link:${me.id}`, 10);
  const target = q.one('SELECT * FROM users WHERE email = ? AND id <> ?', email, me.id);
  if (!target || !target.password_hash || !verifyPassword(String(req.body.password || ''), target.password_hash)) throw new HttpError(400, 'Adresse e-mail ou mot de passe incorrect.');
  if (target.sso_user) throw new HttpError(409, 'Ce compte est déjà rattaché à un autre compte du portail.');
  if (target.disabled) throw new HttpError(403, 'Ce compte a été suspendu par un administrateur.');
  db.exec('BEGIN IMMEDIATE');
  try {
    // Avis : ceux de l'ancien compte priment ; les nouveaux titres s'ajoutent.
    q.run(
      `INSERT OR IGNORE INTO marks (user_id, media, tmdb_id, seen, rating, watchlist, hidden, updated_at)
       SELECT ?, media, tmdb_id, seen, rating, watchlist, hidden, updated_at FROM marks WHERE user_id = ?`,
      target.id,
      me.id
    );
    if (q.one('SELECT 1 FROM ai_engines WHERE user_id = ?', target.id)) q.run('UPDATE ai_engines SET is_default = 0 WHERE user_id = ?', me.id);
    for (const table of ['progress', 'tonight', 'alerts']) q.run(`UPDATE OR IGNORE ${table} SET user_id = ? WHERE user_id = ?`, target.id, me.id);
    q.run('UPDATE OR IGNORE recos SET from_id = ? WHERE from_id = ?', target.id, me.id);
    q.run('UPDATE OR IGNORE recos SET to_id = ? WHERE to_id = ?', target.id, me.id);
    for (const table of ['lists', 'searches', 'ai_engines', 'usage', 'journal']) q.run(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`, target.id, me.id);
    q.run('UPDATE OR IGNORE shares SET user_id = ? WHERE user_id = ?', target.id, me.id);
    q.run('DELETE FROM users WHERE id = ?', me.id);
    q.run(
      `UPDATE users SET sso_user = ?, role = CASE WHEN ? = 'admin' THEN 'admin' ELSE role END,
       taste_note = CASE WHEN taste_note = '' THEN ? ELSE taste_note END WHERE id = ?`,
      me.sso_user,
      me.role,
      me.taste_note || '',
      target.id
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log(`[comptes] compte #${me.id} rattaché au compte #${target.id}.`);
  createSession(res, target.id, 'sso');
  res.json(mePayload(target.id));
});

router.delete('/', (req, res) => {
  rateLimit(`delete:${req.user.id}`, 5);
  if (req.user.password_hash ? !verifyPassword(String(req.body.password || ''), req.user.password_hash) : req.body.confirm !== true) throw new HttpError(400, 'Mot de passe incorrect.');
  console.log(`[comptes] compte #${req.user.id} supprimé.`);
  if (req.user.role === 'admin' && q.one("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").n <= 1) {
    throw new HttpError(400, "Tu es le seul administrateur : nomme quelqu'un d'autre avant de supprimer ton compte.");
  }
  destroySession(req, res);
  q.run('DELETE FROM users WHERE id = ?', req.user.id);
  res.json({ ok: true });
});

/** Toutes les données de la personne, lisibles (droit à la portabilité). */
router.get('/export', (req, res) => {
  const marks = q.all(
    `SELECT m.media, m.tmdb_id, m.seen, m.rating, m.watchlist, m.hidden, m.updated_at, t.data FROM marks m
     LEFT JOIN titles t ON t.media = m.media AND t.tmdb_id = m.tmdb_id WHERE m.user_id = ?`,
    req.user.id
  ).map((m) => {
    const t = jsonParse(m.data, {});
    return { media: m.media, tmdbId: m.tmdb_id, title: t.title || null, year: t.year || null, seen: !!m.seen, rating: m.rating, watchlist: !!m.watchlist, hidden: !!m.hidden, updatedAt: m.updated_at };
  });
  const searches = q.all('SELECT prompt, created_at FROM searches WHERE user_id = ? ORDER BY id', req.user.id);
  const listRows = q.all('SELECT id, name FROM lists WHERE user_id = ? ORDER BY updated_at DESC', req.user.id);
  const itemsByList = new Map();
  if (listRows.length) {
    const itemRows = q.all(
      `SELECT i.list_id, i.media, i.tmdb_id, i.position, i.note, i.added_at, t.data FROM list_items i
       JOIN lists l ON l.id = i.list_id
       JOIN titles t ON t.media = i.media AND t.tmdb_id = i.tmdb_id
       WHERE l.user_id = ? ORDER BY COALESCE(i.position, 999999) ASC, i.added_at DESC`,
      req.user.id
    );
    for (const r of itemRows) {
      const t = jsonParse(r.data, {});
      let arr = itemsByList.get(r.list_id);
      if (!arr) itemsByList.set(r.list_id, (arr = []));
      arr.push({
        media: r.media,
        tmdbId: r.tmdb_id,
        title: t.title,
        year: t.year,
        ...(r.position != null ? { position: r.position } : {}),
        ...(r.note ? { note: r.note } : {}),
        addedAt: r.added_at,
      });
    }
  }
  const lists = listRows.map((l) => ({ name: l.name, items: itemsByList.get(l.id) || [] }));
  const titled = (rows) => rows.map(({ data, ...r }) => ({ title: jsonParse(data, {}).title || null, ...r }));
  const progress = titled(q.all("SELECT p.tmdb_id AS tmdbId, p.state, p.season, p.episode, p.updated_at AS updatedAt, t.data FROM progress p LEFT JOIN titles t ON t.media = 'tv' AND t.tmdb_id = p.tmdb_id WHERE p.user_id = ?", req.user.id));
  const journal = titled(q.all('SELECT j.media, j.tmdb_id AS tmdbId, j.watched_on AS watchedOn, j.with_who AS withWho, j.note, t.data FROM journal j LEFT JOIN titles t ON t.media = j.media AND t.tmdb_id = j.tmdb_id WHERE j.user_id = ? ORDER BY j.watched_on', req.user.id));
  const recommendations = titled(q.all('SELECT r.media, r.tmdb_id AS tmdbId, r.note, r.created_at AS createdAt, t.data FROM recos r LEFT JOIN titles t ON t.media = r.media AND t.tmdb_id = r.tmdb_id WHERE r.from_id = ?', req.user.id));
  res.set('Content-Disposition', 'attachment; filename="moviefinder-export.json"');
  res.json({ exportedAt: new Date().toISOString(), ratingScale: MAX, account: mePayload(req.user.id).user, marks, lists, searches, progress, journal, recommendations });
});

/**
 * Importe un historique (Letterboxd, IMDb, CSV, export MovieFinder). Réponse en flux NDJSON :
 * le nombre d'entrées lues, l'avancement, puis le bilan.
 */
router.post('/import', async (req, res) => {
  rateLimit(`import:${req.user.id}`, 6, 3600_000, "Beaucoup d'imports en peu de temps : réessaie dans une heure.");
  const files = (Array.isArray(req.body.files) ? req.body.files : []).filter((f) => f && typeof f.text === 'string').slice(0, 40);
  if (!files.length) throw new HttpError(400, 'Choisis un fichier à importer.');
  const parsed = readFiles(files.map((f) => ({ name: cleanText(f.name, 200), text: f.text })));
  const listCount = [...parsed.lists.values()].reduce((n, l) => n + l.length, 0);
  if (!parsed.entries.length && !listCount) throw new HttpError(400, "Aucun titre reconnu dans ces fichiers. Formats lus : export Letterboxd, notes ou liste IMDb, export MovieFinder, ou un CSV avec une colonne « titre ».");
  if (parsed.entries.length + listCount > MAX_ENTRIES) throw new HttpError(400, `${MAX_ENTRIES} titres au plus par import : découpe le fichier.`);
  res.status(200);
  res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-store' });
  res.flushHeaders();
  const send = (obj) => !res.writableEnded && res.write(JSON.stringify(obj) + '\n');
  const keepAlive = setInterval(() => send({ type: 'ping' }), 10_000);
  try {
    send({ type: 'parsed', total: parsed.entries.length + listCount, formats: parsed.formats, lists: parsed.lists.size });
    const result = await runImport(req.user, parsed, (p) => send({ type: 'progress', ...p }));
    send({ type: 'done', ...result, me: mePayload(req.user.id) });
  } catch (err) {
    console.error('[import]', err);
    send({ type: 'error', message: "L'import s'est arrêté en cours de route. Ce qui a été importé est gardé ; tu peux relancer, les doublons sont ignorés." });
  } finally {
    clearInterval(keepAlive);
    res.end();
  }
});

// ---------------------------------------------------------------- moteurs IA personnels

function requireUserKeys(_req, _res, next) {
  if (!getSetting('userKeys')) throw new HttpError(403, "Cette instance n'autorise pas les clés IA personnelles.");
  next();
}

router.get('/providers', (_req, res) => res.json({ providers: PROVIDERS }));
router.get('/engines', requireUserKeys, (req, res) => res.json({ engines: listEngines(req.user.id).map(publicEngine) }));
router.post('/engines', requireUserKeys, async (req, res) => res.status(201).json(await addEngine(req.user.id, req.body)));
router.patch('/engines/:id', requireUserKeys, async (req, res) => res.json(await updateEngine(req.user.id, req.params.id, req.body)));
router.post('/engines/models', requireUserKeys, async (req, res) => {
  rateLimit(`engine-models:${req.user.id}`, 60);
  res.json({ models: await availableModels(req.user.id, req.body) });
});
router.post('/engines/:id/default', requireUserKeys, (req, res) => {
  setDefault(req.user.id, req.params.id);
  res.json({ ok: true });
});
router.post('/engines/:id/test', requireUserKeys, async (req, res) => {
  rateLimit(`engine-test:${req.user.id}`, 20);
  res.json(await testEngine(req.user.id, req.params.id));
});
router.delete('/engines/:id', requireUserKeys, (req, res) => {
  removeEngine(req.user.id, req.params.id);
  res.json({ ok: true });
});
