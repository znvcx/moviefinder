import { LOVED } from '../../public/js/score.js';
// Ce qui entoure le visionnage : suivi des séries, journal, alertes, conseils entre personnes, abonnements.
import { Router } from 'express';
import { q, tx } from '../db/index.js';
import { HttpError, cleanText, jsonParse, pool } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { getDetails } from '../tmdb/api.js';
import { watchProviders } from '../tmdb/providers.js';
import { ageAllowed } from '../tmdb/certs.js';
import { genreLabel } from '../tmdb/genres.js';
import { ensureTitle, userCtx, markOf } from '../services/marks.js';
import { setProgress, clearProgress, progressList } from '../services/progress.js';
import { addJournal, watchDate } from '../services/journal.js';
import { refreshAlerts, listAlerts, unreadCount, notify } from '../services/alerts.js';
import { members, resolveCompanions } from '../services/social.js';
import { filterForAge, isLimited } from '../services/parental.js';
import { userProviders } from './auth.js';
import { parseMedia, parseId } from './catalog.js';

export const router = Router();

// ---------------------------------------------------------------- séries suivies

router.get('/progress', async (req, res) => res.json({ items: await filterForAge(progressList(req.user.id), req.user) }));
router.put('/progress/:id', async (req, res) => res.json({ progress: await setProgress(req.user, parseId(req.params.id), req.body) }));
router.delete('/progress/:id', (req, res) => {
  clearProgress(req.user, parseId(req.params.id));
  res.json({ progress: null });
});

// ---------------------------------------------------------------- journal

const journalRows = (userId, year) =>
  q
    .all(
      `SELECT j.*, t.data FROM journal j LEFT JOIN titles t ON t.media = j.media AND t.tmdb_id = j.tmdb_id
       WHERE j.user_id = ? AND substr(j.watched_on, 1, 4) = ? ORDER BY j.watched_on DESC, j.id DESC LIMIT 2000`,
      userId,
      year
    )
    .map((r) => ({ ...r, t: jsonParse(r.data, {}) }));

/** Bilan d'une année : combien, combien d'heures, et ce qui revient. */
function recap(userId, rows) {
  const distinct = new Map(rows.map((r) => [`${r.media}:${r.tmdb_id}`, r]));
  const top = (pick) => {
    const n = new Map();
    for (const r of distinct.values()) for (const k of pick(r.t) || []) n.set(k, (n.get(k) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 5);
  };
  const loved = new Set(q.all('SELECT media, tmdb_id FROM marks WHERE user_id = ? AND rating >= ?', userId, LOVED).map((m) => `${m.media}:${m.tmdb_id}`));
  const months = Array(12).fill(0);
  for (const r of rows) months[Number(r.watched_on.slice(5, 7)) - 1]++;
  return {
    sessions: rows.length,
    movies: [...distinct.values()].filter((r) => r.media === 'movie').length,
    shows: [...distinct.values()].filter((r) => r.media === 'tv').length,
    // Films seulement : on ne sait pas combien d'épisodes couvre une séance de série.
    movieHours: Math.round(rows.filter((r) => r.media === 'movie').reduce((s, r) => s + (r.t.runtime || 0), 0) / 60),
    months,
    genres: top((t) => t.genres).map(([k, n]) => ({ label: genreLabel(k), n })),
    countries: top((t) => t.countries?.slice(0, 1)).map(([code, n]) => ({ code, n })),
    favorites: [...distinct]
      .filter(([k]) => loved.has(k))
      .slice(0, 12)
      .map(([, r]) => ({ media: r.media, id: r.tmdb_id, ref: `${r.media === 'tv' ? 't' : 'm'}${r.tmdb_id}`, title: r.t.title, poster: r.t.poster, year: r.t.year })),
  };
}

router.get('/journal', async (req, res) => {
  const years = q.all('SELECT DISTINCT substr(watched_on, 1, 4) AS y FROM journal WHERE user_id = ? ORDER BY y DESC', req.user.id).map((r) => r.y);
  const year = years.includes(String(req.query.year)) ? String(req.query.year) : years[0] || new Date().toISOString().slice(0, 4);
  const rawRows = journalRows(req.user.id, year);
  const rows = isLimited(req.user)
    ? (await filterForAge(rawRows.map((r) => ({ media: r.media, id: r.tmdb_id, r })), req.user)).map((x) => x.r)
    : rawRows;
  res.json({
    year,
    years,
    entries: rows.map((r) => ({ id: r.id, media: r.media, tmdbId: r.tmdb_id, date: r.watched_on, withWho: r.with_who, note: r.note, title: r.t.title || 'Titre', poster: r.t.poster || null })),
    recap: recap(req.user.id, rows),
  });
});

router.post('/journal', async (req, res) => {
  const media = parseMedia(req.body.media);
  const id = parseId(req.body.id);
  watchDate(req.body.date);
  await ensureTitle(req.user, media, id);
  res.status(201).json({ id: addJournal(req.user.id, media, id, req.body) });
});

router.delete('/journal/:id', (req, res) => {
  q.run('DELETE FROM journal WHERE id = ? AND user_id = ?', parseId(req.params.id), req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- alertes

router.get('/alerts', async (req, res) => {
  await refreshAlerts(req.user).catch((err) => console.error('[alertes]', err.message));
  let alerts = listAlerts(req.user.id);
  if (isLimited(req.user)) {
    const parsed = alerts.map((a) => {
      const m = /^(?:#\/)?t\/(movie|tv)\/(\d+)$/.exec(a.link || '');
      return m ? { a, media: m[1], id: Number(m[2]) } : { a, media: 'person', id: 0 };
    });
    const allowed = new Set((await filterForAge(parsed, req.user)).map((x) => x.a.id));
    alerts = alerts.filter((a) => allowed.has(a.id));
  }
  const unread = isLimited(req.user) ? alerts.filter((a) => !a.read).length : unreadCount(req.user.id);
  res.json({ alerts, unread });
});
router.post('/alerts/read', (req, res) => {
  q.run("UPDATE alerts SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL", req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- conseils entre personnes

router.get('/members', (req, res) => res.json({ social: !!req.user.social, members: members(req.user) }));

router.post('/recos', async (req, res) => {
  rateLimit(`reco:${req.user.id}`, 30, 3600_000, 'Beaucoup de conseils en peu de temps : réessaie plus tard.');
  const media = parseMedia(req.body.media);
  const id = parseId(req.body.id);
  const [to] = resolveCompanions(req.user, [req.body.to]);
  if (!to) throw new HttpError(400, 'Choisis à qui conseiller ce titre.');
  const d = await getDetails(media, id, userCtx(req.user));
  if (!ageAllowed(d, to.max_age)) throw new HttpError(400, `Ce titre ne convient pas au compte de ${to.name}.`);
  const note = cleanText(req.body.note, 300);
  tx(() => {
    q.run('INSERT INTO recos (from_id, to_id, media, tmdb_id, note) VALUES (?, ?, ?, ?, ?) ON CONFLICT (from_id, to_id, media, tmdb_id) DO UPDATE SET note = excluded.note', req.user.id, to.id, media, id, note);
    notify(to.id, { key: `reco:${req.user.id}:${media}:${id}`, message: `${req.user.name} te conseille « ${d.title} »${note ? ` : ${note}` : '.'}`, link: `t/${media}/${id}` });
  });
  res.status(201).json({ ok: true });
});

/** Conseils envoyés, avec l'accueil qu'ils ont reçu (tant que les deux restent visibles). */
router.get('/recos', (req, res) => {
  if (!req.user.social) return res.json({ sent: [] });
  const rows = q.all(
    `SELECT r.media, r.tmdb_id, r.created_at, u.name, t.data, m.seen, m.rating, m.watchlist, m.hidden FROM recos r
     JOIN users u ON u.id = r.to_id AND u.social = 1 AND u.disabled = 0
     LEFT JOIN titles t ON t.media = r.media AND t.tmdb_id = r.tmdb_id
     LEFT JOIN marks m ON m.user_id = r.to_id AND m.media = r.media AND m.tmdb_id = r.tmdb_id
     WHERE r.from_id = ? ORDER BY r.id DESC LIMIT 100`,
    req.user.id
  );
  res.json({ sent: rows.map((r) => ({ media: r.media, id: r.tmdb_id, title: jsonParse(r.data, {}).title || 'Titre', to: r.name, createdAt: r.created_at, mark: markOf(r.seen === null ? null : r) })) });
});

// ---------------------------------------------------------------- conseiller d'abonnements

/** Pour chaque plateforme : ce qu'elle contient de la liste « à voir » et des séries commencées. */
router.get('/subscriptions', async (req, res) => {
  const { language, region } = userCtx(req.user);
  const wanted = q.all(
    `SELECT media, tmdb_id FROM marks WHERE user_id = ? AND watchlist = 1
     UNION SELECT 'tv', tmdb_id FROM progress WHERE user_id = ? AND state IN ('watching', 'paused') LIMIT 150`,
    req.user.id,
    req.user.id
  );
  const details = (await pool(wanted, 8, (w) => getDetails(w.media, w.tmdb_id, { language, region }))).filter(
    (d) => d && !(d instanceof Error) && (!isLimited(req.user) || ageAllowed(d, req.user.max_age))
  );
  const all = await watchProviders(region, language).catch(() => []);
  const by = new Map();
  for (const d of details) {
    for (const p of [...(d.providers?.stream || []), ...(d.providers?.free || [])]) {
      if (!by.has(p.id)) by.set(p.id, { id: p.id, name: p.name, items: new Map() });
      by.get(p.id).items.set(`${d.media}:${d.id}`, { media: d.media, id: d.id, title: d.title });
    }
  }
  const mine = userProviders(req.user);
  const shape = (p) => ({ id: p.id, name: p.name, count: p.items.size, items: [...p.items.values()].slice(0, 12) });
  const owned = mine.map((id) => shape(by.get(id) || { id, name: all.find((p) => p.id === id)?.name || `Plateforme ${id}`, items: new Map() })).sort((a, b) => b.count - a.count);
  // Ailleurs : ce qu'un abonnement ajouterait à ceux que la personne a déjà.
  const covered = new Set(mine.flatMap((id) => [...(by.get(id)?.items.keys() || [])]));
  const others = [...by.values()]
    .filter((p) => !mine.includes(p.id))
    .map((p) => shape({ ...p, items: new Map([...p.items].filter(([k]) => !covered.has(k))) }))
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
  res.json({ wanted: details.length, covered: covered.size, owned, others });
});
