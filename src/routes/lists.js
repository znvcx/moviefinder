// Listes personnelles (« Pour Noël », « Avec les enfants »…).
import { Router } from 'express';
import { q, uuid, now, tx } from '../db/index.js';
import { HttpError, cleanText, jsonParse } from '../lib/util.js';
import { ensureTitle } from '../services/marks.js';
import { filterForAge } from '../services/parental.js';
import { parseMedia, parseId, itemOfRow } from './catalog.js';

export const router = Router();

const MAX_LISTS = 100;
const MAX_ITEMS = 1000;

export function ownList(user, id) {
  const l = q.one('SELECT * FROM lists WHERE uuid = ? AND user_id = ?', String(id), user.id);
  if (!l) throw new HttpError(404, 'Cette liste est introuvable.');
  return l;
}

const listName = (v) => {
  const name = cleanText(v, 60);
  if (!name) throw new HttpError(400, 'Donne un nom à la liste.');
  return name;
};

/** Titres d'une liste, avec leur fiche résumée et l'avis de la personne. */
export function listItems(listId, userId) {
  return q
    .all(
      `SELECT i.media, i.tmdb_id, i.added_at, i.position, i.note, t.data, m.seen, m.rating, m.watchlist, m.hidden FROM list_items i
       JOIN titles t ON t.media = i.media AND t.tmdb_id = i.tmdb_id
       LEFT JOIN marks m ON m.user_id = ? AND m.media = i.media AND m.tmdb_id = i.tmdb_id
       WHERE i.list_id = ? ORDER BY COALESCE(i.position, 100000), i.added_at DESC LIMIT ${MAX_ITEMS}`,
      userId,
      listId
    )
    .map((r) => ({ ...itemOfRow({ ...r, seen: r.seen ?? undefined }), mark: r.seen == null ? null : { seen: !!r.seen, rating: r.rating, watchlist: !!r.watchlist, hidden: !!r.hidden }, markedAt: r.added_at, position: r.position, note: r.note }));
}

export function listSummaries(userId) {
  const lists = q.all(
    `SELECT l.*, (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id) AS n,
            (SELECT token FROM shares s WHERE s.user_id = l.user_id AND s.kind = 'list' AND s.target = l.uuid) AS share
     FROM lists l WHERE l.user_id = ? ORDER BY l.updated_at DESC`,
    userId
  );
  if (!lists.length) return [];
  const postersByList = new Map();
  const posterRows = q.all(
    `SELECT i.list_id, t.data FROM (
       SELECT li.list_id, li.media, li.tmdb_id, ROW_NUMBER() OVER (PARTITION BY li.list_id ORDER BY li.added_at DESC) AS rn
       FROM list_items li
       JOIN lists l ON l.id = li.list_id
       WHERE l.user_id = ?
     ) i
     JOIN titles t ON t.media = i.media AND t.tmdb_id = i.tmdb_id
     WHERE i.rn <= 4
     ORDER BY i.list_id, i.rn`,
    userId
  );
  for (const r of posterRows) {
    const poster = jsonParse(r.data, {}).poster;
    if (!poster) continue;
    let arr = postersByList.get(r.list_id);
    if (!arr) postersByList.set(r.list_id, (arr = []));
    arr.push(poster);
  }
  return lists.map((l) => ({
    id: l.uuid,
    name: l.name,
    count: l.n,
    shared: !!l.share,
    posters: postersByList.get(l.id) || [],
  }));
}

router.get('/', (req, res) => res.json({ lists: listSummaries(req.user.id) }));

router.post('/', async (req, res) => {
  const name = listName(req.body.name);
  const overQuota = () => q.one('SELECT COUNT(*) AS n FROM lists WHERE user_id = ?', req.user.id).n >= MAX_LISTS;
  if (overQuota()) throw new HttpError(400, `${MAX_LISTS} listes au plus.`);
  // Créer une liste depuis une fiche : le titre y entre tout de suite. Il est récupéré avant la création,
  // pour ne pas laisser une liste vide s'il est refusé.
  const first = req.body.item;
  const firstMedia = first ? parseMedia(first.media) : null;
  const firstId = first ? parseId(first.id) : null;
  if (first) await ensureTitle(req.user, firstMedia, firstId);
  const id = uuid();
  // Après l'attente, le quota est revérifié et la liste créée dans la même transaction synchrone.
  tx(() => {
    if (overQuota()) throw new HttpError(400, `${MAX_LISTS} listes au plus.`);
    q.run('INSERT INTO lists (uuid, user_id, name) VALUES (?, ?, ?)', id, req.user.id, name);
    if (first) addItemSync(req.user, ownList(req.user, id), firstMedia, firstId);
  });
  res.status(201).json({ list: listSummaries(req.user.id).find((l) => l.id === id) });
});

router.get('/:id', async (req, res) => {
  const l = ownList(req.user, req.params.id);
  const share = q.one("SELECT token FROM shares WHERE user_id = ? AND kind = 'list' AND target = ?", req.user.id, l.uuid);
  res.json({ id: l.uuid, name: l.name, createdAt: l.created_at, share: share?.token || null, items: await filterForAge(listItems(l.id, req.user.id), req.user) });
});

router.patch('/:id', (req, res) => {
  const l = ownList(req.user, req.params.id);
  q.run('UPDATE lists SET name = ?, updated_at = ? WHERE id = ?', listName(req.body.name), now(), l.id);
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const l = ownList(req.user, req.params.id);
  tx(() => {
    q.run("DELETE FROM shares WHERE user_id = ? AND kind = 'list' AND target = ?", req.user.id, l.uuid);
    q.run('DELETE FROM lists WHERE id = ?', l.id);
  });
  res.json({ ok: true });
});

export function addItemSync(user, l, media, id, { position = null, note = '', count } = {}) {
  const current = count ?? q.one('SELECT COUNT(*) AS n FROM list_items WHERE list_id = ?', l.id).n;
  if (current >= MAX_ITEMS) throw new HttpError(400, `${MAX_ITEMS} titres au plus par liste.`);
  const info = q.run('INSERT INTO list_items (list_id, media, tmdb_id, position, note) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', l.id, media, id, position, note || '');
  if (info.changes) q.run('UPDATE lists SET updated_at = ? WHERE id = ?', now(), l.id);
  return current + (info.changes > 0 ? 1 : 0);
}

export async function addItem(user, l, media, id) {
  if (q.one('SELECT COUNT(*) AS n FROM list_items WHERE list_id = ?', l.id).n >= MAX_ITEMS) throw new HttpError(400, `${MAX_ITEMS} titres au plus par liste.`);
  await ensureTitle(user, media, id);
  addItemSync(user, l, media, id);
}

router.put('/:id/items/:media/:tmdb', async (req, res) => {
  const l = ownList(req.user, req.params.id);
  await addItem(req.user, l, parseMedia(req.params.media), parseId(req.params.tmdb));
  res.json({ ok: true });
});

router.delete('/:id/items/:media/:tmdb', (req, res) => {
  const l = ownList(req.user, req.params.id);
  q.run('DELETE FROM list_items WHERE list_id = ? AND media = ? AND tmdb_id = ?', l.id, parseMedia(req.params.media), parseId(req.params.tmdb));
  res.json({ ok: true });
});
