import { Router } from 'express';
import { q } from '../db/index.js';
import { HttpError, cleanText, jsonParse } from '../lib/util.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { destroySession, revokeOtherSessions, rateLimit } from '../lib/auth.js';
import { getSetting } from '../services/settings.js';
import { listEngines, publicEngine, addEngine, updateEngine, removeEngine, setDefault, testEngine } from '../services/engines.js';
import { PROVIDERS } from '../llm/index.js';
import { mePayload, validRegion, validLanguage } from './auth.js';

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
  q.run('UPDATE users SET name = ?, region = ?, language = ?, taste_note = ?, calibrated = ? WHERE id = ?', name, region, language, note, calibrated, u.id);
  res.json(mePayload(u.id));
});

router.post('/password', (req, res) => {
  rateLimit(`password:${req.user.id}`, 10);
  if (!verifyPassword(String(req.body.current || ''), req.user.password_hash)) throw new HttpError(400, 'Le mot de passe actuel est incorrect.');
  const next = String(req.body.password || '');
  if (next.length < 10 || next.length > 256) throw new HttpError(400, 'Le nouveau mot de passe doit faire au moins 10 caractères.');
  q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), req.user.id);
  const revoked = revokeOtherSessions(req, req.user.id);
  res.json({ ok: true, revoked });
});

router.delete('/', (req, res) => {
  rateLimit(`delete:${req.user.id}`, 5);
  if (!verifyPassword(String(req.body.password || ''), req.user.password_hash)) throw new HttpError(400, 'Mot de passe incorrect.');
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
  ).map((m) => ({ media: m.media, tmdbId: m.tmdb_id, title: jsonParse(m.data, {}).title || null, year: jsonParse(m.data, {}).year || null, seen: !!m.seen, rating: m.rating, watchlist: !!m.watchlist, hidden: !!m.hidden, updatedAt: m.updated_at }));
  const searches = q.all('SELECT prompt, created_at FROM searches WHERE user_id = ? ORDER BY id', req.user.id);
  res.set('Content-Disposition', 'attachment; filename="moviefinder-export.json"');
  res.json({ exportedAt: new Date().toISOString(), account: mePayload(req.user.id).user, marks, searches });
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
