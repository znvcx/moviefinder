import { band } from '../../public/js/score.js';
import { Router } from 'express';
import { q } from '../db/index.js';
import { HttpError, cleanText } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { runSearch, publicSearch } from '../reco/pipeline.js';
import { filterForAge } from '../services/parental.js';
import { getSetting } from '../services/settings.js';
import { mePayload } from './auth.js';

export const router = Router();

/**
 * Lance une recherche. La réponse est un flux NDJSON : une ligne par étape, puis la recherche complète.
 * Le flux permet à l'interface d'afficher l'avancement réel (comprendre, rassembler, vérifier, choisir).
 */
router.post('/', async (req, res) => {
  const searchLimit = Number(getSetting('performance.searchRateLimit')) || 30;
  const maxLen = Number(getSetting('behavior.maxPromptLength')) || 600;
  const minLen = Number(getSetting('behavior.minPromptLength')) || 2;
  rateLimit(`search:${req.user.id}`, searchLimit, 10 * 60_000, 'Beaucoup de recherches en peu de temps : patiente quelques minutes.');
  const mode = ['new', 'refine', 'more'].includes(req.body.mode) ? req.body.mode : 'new';
  const prompt = cleanText(req.body.prompt, maxLen);
  const media = ['movie', 'tv'].includes(req.body.media) ? req.body.media : 'any';
  const parentUuid = req.body.parent ? cleanText(req.body.parent, 40) : null;
  if (mode !== 'more' && prompt.length < minLen) throw new HttpError(400, `Décris ce que tu as envie de voir (au moins ${minLen} caractères).`);
  if (mode !== 'new' && !parentUuid) throw new HttpError(400, 'Recherche à affiner manquante.');

  res.status(200);
  res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-store' });
  res.flushHeaders();
  const ac = new AbortController();
  const send = (obj) => {
    if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(obj) + '\n');
  };
  const keepAlive = setInterval(() => send({ type: 'ping' }), 10_000);
  res.on('close', () => {
    if (!res.writableFinished) {
      clearInterval(keepAlive);
      ac.abort();
    }
  });
  try {
    const companions = Array.isArray(req.body.companions) ? req.body.companions : undefined;
    const id = await runSearch({ user: req.user, prompt, media, parentUuid, mode, companions, onEvent: send, signal: ac.signal });
    const row = q.one('SELECT * FROM searches WHERE uuid = ?', id);
    send({ type: 'done', search: publicSearch(row, req.user.id), me: mePayload(req.user.id) });
  } catch (err) {
    if (!err.aborted && !ac.signal.aborted) {
      const status = err.status || 500;
      if (status >= 500 && !err.status) console.error('[recherche]', err);
      send({ type: 'error', status, message: status >= 500 && !err.status ? 'La recherche a échoué. Réessaie dans un instant.' : err.message });
    }
  } finally {
    clearInterval(keepAlive);
    if (!res.writableEnded) res.end();
  }
});

router.get('/', (req, res) => {
  const rows = q.all(
    `SELECT s.uuid, s.prompt, s.created_at, s.results, (SELECT COUNT(*) FROM searches c WHERE c.parent_id = s.id) AS children
     FROM searches s WHERE s.user_id = ? ORDER BY s.created_at DESC, s.id DESC LIMIT 60`,
    req.user.id
  );
  const marks = new Map(q.all('SELECT media, tmdb_id, seen, rating FROM marks WHERE user_id = ?', req.user.id).map((m) => [`${m.media === 'tv' ? 't' : 'm'}${m.tmdb_id}`, m]));
  res.json({
    searches: rows.map((r) => {
      const items = JSON.parse(r.results || '{}').items || [];
      return { id: r.uuid, prompt: r.prompt, createdAt: r.created_at, count: items.length, posters: items.slice(0, 4).map((i) => i.poster).filter(Boolean), feedback: feedbackOf(items, marks) };
    }),
  });
});

/** Ce que la personne a pensé des titres proposés, une fois vus : la recherche avait-elle vu juste ? */
export function feedbackOf(items, marks) {
  const f = { seen: 0, loved: 0, liked: 0, disliked: 0 };
  for (const it of items) {
    const m = marks.get(it.ref);
    if (!m || !(m.seen || m.rating !== null)) continue;
    f.seen++;
    const level = band(m.rating);
    if (level && level !== 'mixed') f[level]++;
  }
  return f;
}

router.get('/:id', async (req, res) => {
  const row = q.one('SELECT * FROM searches WHERE uuid = ? AND user_id = ?', String(req.params.id), req.user.id);
  if (!row) throw new HttpError(404, 'Cette recherche est introuvable.');
  const data = publicSearch(row, req.user.id);
  data.items = await filterForAge(data.items, req.user);
  res.json(data);
});

router.delete('/:id', (req, res) => {
  q.run('DELETE FROM searches WHERE uuid = ? AND user_id = ?', String(req.params.id), req.user.id);
  q.run("DELETE FROM shares WHERE user_id = ? AND kind = 'search' AND target = ?", req.user.id, String(req.params.id));
  res.json({ ok: true });
});

router.delete('/', (req, res) => {
  q.run('DELETE FROM searches WHERE user_id = ?', req.user.id);
  q.run("DELETE FROM shares WHERE user_id = ? AND kind = 'search'", req.user.id);
  res.json({ ok: true });
});
