// Partage en lecture seule : une recherche, une liste ou une fiche, lisible par n'importe qui ayant le lien.
// La page publique est construite à partir de la base seulement (aucun appel à TMDB ni à l'IA pour un visiteur).
import { Router } from 'express';
import { q } from '../db/index.js';
import { HttpError, cleanText, jsonParse, truncate } from '../lib/util.js';
import { randomToken } from '../lib/crypto.js';
import { rateLimit } from '../lib/auth.js';
import { parseRef } from '../tmdb/normalize.js';
import { intentChips, sanitizeIntent } from '../reco/intent.js';

export const router = Router();
export const publicRouter = Router();

const KINDS = ['search', 'list', 'title'];

function checkTarget(user, kind, target) {
  if (kind === 'search' && !q.one('SELECT 1 FROM searches WHERE uuid = ? AND user_id = ?', target, user.id)) throw new HttpError(404, 'Recherche introuvable.');
  if (kind === 'list' && !q.one('SELECT 1 FROM lists WHERE uuid = ? AND user_id = ?', target, user.id)) throw new HttpError(404, 'Liste introuvable.');
  if (kind === 'title') {
    const r = parseRef(target);
    if (!r || !q.one('SELECT 1 FROM titles WHERE media = ? AND tmdb_id = ?', r.media, r.id)) throw new HttpError(404, 'Titre introuvable.');
  }
}

/** Crée le lien (ou renvoie celui qui existe déjà pour la même cible). */
router.post('/', (req, res) => {
  const kind = KINDS.includes(req.body.kind) ? req.body.kind : null;
  const target = cleanText(req.body.target, 40);
  if (!kind || !target) throw new HttpError(400, 'Partage invalide.');
  checkTarget(req.user, kind, target);
  let row = q.one('SELECT token FROM shares WHERE user_id = ? AND kind = ? AND target = ?', req.user.id, kind, target);
  if (!row) {
    if (q.one('SELECT COUNT(*) AS n FROM shares WHERE user_id = ?', req.user.id).n >= 500) throw new HttpError(400, 'Trop de liens de partage : retires-en quelques-uns.');
    row = { token: randomToken(18) };
    q.run('INSERT INTO shares (token, user_id, kind, target) VALUES (?, ?, ?, ?)', row.token, req.user.id, kind, target);
  }
  res.status(201).json({ token: row.token });
});

router.get('/', (req, res) => {
  res.json({ shares: q.all('SELECT token, kind, target, created_at FROM shares WHERE user_id = ? ORDER BY created_at DESC', req.user.id) });
});

router.delete('/:token', (req, res) => {
  q.run('DELETE FROM shares WHERE token = ? AND user_id = ?', String(req.params.token), req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- page publique

/** Ce qu'un visiteur voit d'un titre : de quoi le reconnaître, rien de plus. */
function publicItem(t, extra = {}) {
  return {
    media: t.media,
    id: t.id,
    title: t.title,
    originalTitle: t.originalTitle || '',
    year: t.year || null,
    lastYear: t.lastYear || null,
    poster: t.poster || null,
    backdrop: t.backdrop || null,
    genres: t.genres || [],
    countries: (t.countries || []).slice(0, 3),
    runtime: t.runtime || null,
    seasons: t.seasons || null,
    vote: t.vote || 0,
    votes: t.votes || 0,
    overview: truncate(t.overview || '', 600),
    directors: (t.directors || []).slice(0, 2).map((p) => (typeof p === 'string' ? p : p.name)),
    cast: (t.cast || []).slice(0, 4).map((p) => (typeof p === 'string' ? p : p.name)),
    ...extra,
  };
}

const storedTitle = (media, id) => {
  const r = q.one('SELECT data FROM titles WHERE media = ? AND tmdb_id = ?', media, id);
  return r ? { ...jsonParse(r.data, {}), media, id } : null;
};

/** Dernier argument écrit pour ce titre dans les recherches de la personne, s'il y en a un. */
function lastPitch(userId, ref) {
  for (const s of q.all('SELECT results FROM searches WHERE user_id = ? ORDER BY id DESC LIMIT 80', userId)) {
    const it = (jsonParse(s.results, {}).items || []).find((i) => i.ref === ref);
    if (it?.pitch) return { pitch: it.pitch, hook: it.hook || '' };
  }
  return {};
}

export function sharedPayload(token) {
  const sh = q.one('SELECT s.*, u.name AS owner, u.disabled FROM shares s JOIN users u ON u.id = s.user_id WHERE s.token = ?', String(token));
  if (!sh || sh.disabled) return null;
  const base = { kind: sh.kind, owner: sh.owner, createdAt: sh.created_at };
  if (sh.kind === 'search') {
    const row = q.one('SELECT * FROM searches WHERE uuid = ? AND user_id = ?', sh.target, sh.user_id);
    if (!row) return null;
    const results = jsonParse(row.results, {});
    const intent = sanitizeIntent(jsonParse(row.intent, {}));
    return {
      ...base,
      title: row.prompt,
      summary: intent.summary,
      chips: intentChips(intent).filter((c) => c.kind !== 'provider'),
      intro: results.intro || '',
      items: (results.items || []).map((i) => publicItem(i, { pitch: i.pitch || '', hook: i.hook || '', score: i.score || null })),
    };
  }
  if (sh.kind === 'list') {
    const l = q.one('SELECT * FROM lists WHERE uuid = ? AND user_id = ?', sh.target, sh.user_id);
    if (!l) return null;
    const rows = q.all(
      'SELECT i.media, i.tmdb_id, i.note, t.data FROM list_items i JOIN titles t ON t.media = i.media AND t.tmdb_id = i.tmdb_id WHERE i.list_id = ? ORDER BY COALESCE(i.position, 100000), i.added_at DESC LIMIT 1000',
      l.id
    );
    return { ...base, title: l.name, items: rows.map((r) => publicItem({ ...jsonParse(r.data, {}), media: r.media, id: r.tmdb_id }, r.note ? { pitch: r.note } : {})) };
  }
  const r = parseRef(sh.target);
  const t = r && storedTitle(r.media, r.id);
  if (!t) return null;
  return { ...base, title: t.title, items: [publicItem(t, lastPitch(sh.user_id, sh.target))] };
}

publicRouter.get('/:token', (req, res) => {
  rateLimit(`shared:${req.ip}`, 120, 60_000, 'Trop de pages ouvertes en une minute.');
  const data = sharedPayload(req.params.token);
  if (!data) throw new HttpError(404, "Ce lien de partage n'existe pas ou n'est plus actif.");
  res.json(data);
});
