import { Router } from 'express';
import { q, now } from '../db/index.js';
import { HttpError, jsonParse, cleanText, pool } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { getDetails, trending, recommendationsOf, discover, topRated, popular, person, quickSearch } from '../tmdb/api.js';
import { ref, parseRef } from '../tmdb/normalize.js';
import { mePayload } from './auth.js';
import { GENRES, genreLabel } from '../tmdb/genres.js';
import { buildProfile, tasteScore, profileSummary } from '../reco/taste.js';
import { markOf } from '../reco/pipeline.js';

export const router = Router();

// Garde-fou : chaque page sollicite TMDB, on borne le rythme par personne.
router.use((req, _res, next) => {
  rateLimit(`catalog:${req.user.id}`, 300, 60_000, 'Doucement : trop de pages ouvertes en une minute.');
  next();
});

const ctx = (u) => ({ language: u.language || 'fr-FR', region: u.region || 'FR' });

function parseMedia(m) {
  if (m !== 'movie' && m !== 'tv') throw new HttpError(400, 'Type de titre inconnu.');
  return m;
}
function parseId(v) {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0 || id > 1e9) throw new HttpError(400, 'Identifiant invalide.');
  return id;
}

function marksMap(userId) {
  return new Map(q.all('SELECT * FROM marks WHERE user_id = ?', userId).map((m) => [`${m.media === 'tv' ? 't' : 'm'}${m.tmdb_id}`, m]));
}
const withMarks = (list, marks) => list.map((c) => ({ ...c, ref: ref(c), mark: markOf(marks.get(ref(c))) }));

const bayes = (c) => (c.vote * c.votes + 6.6 * 150) / (c.votes + 150);

// ---------------------------------------------------------------- accueil

router.get('/home', async (req, res) => {
  const { language, region } = ctx(req.user);
  const profile = buildProfile(req.user.id, req.user.taste_note);
  const marks = marksMap(req.user.id);
  const hide = (c) => !profile.disliked.has(ref(c));
  const fresh = (c) => hide(c) && !profile.seen.has(ref(c));
  const rows = [];

  const trend = (await trending(language).catch(() => [])).filter(hide);

  // « Pour toi » : recommandations TMDB des derniers coups de cœur, recoupées et pondérées par le profil (sans IA, donc gratuit).
  const anchors = [...profile.lists.loved, ...profile.lists.liked].slice(0, 6);
  let forYou = [];
  let because = null;
  if (anchors.length) {
    const lists = await pool(anchors, 4, (m) => recommendationsOf(m.media, m.tmdb_id, language));
    const tally = new Map();
    lists.forEach((list, i) => {
      if (!Array.isArray(list)) return;
      list.forEach((c, rank) => {
        if (!fresh(c) || !c.poster) return;
        const k = ref(c);
        const cur = tally.get(k) || { c, hits: 0, best: 99 };
        cur.hits += anchors[i].rating === 2 ? 1.4 : 1;
        cur.best = Math.min(cur.best, rank);
        tally.set(k, cur);
      });
    });
    forYou = [...tally.values()]
      .map((x) => ({ c: x.c, s: x.hits * 1.2 - x.best * 0.04 + (bayes(x.c) - 6.6) * 0.6 + tasteScore(x.c, profile) * 2 }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 20)
      .map((x) => x.c);
    const first = anchors[0];
    const recs = Array.isArray(lists[0]) ? lists[0].filter((c) => fresh(c) && c.poster && !forYou.slice(0, 8).some((f) => ref(f) === ref(c))) : [];
    if (first.title && recs.length >= 5) because = { title: first.title.title, media: first.media, id: first.tmdb_id, items: recs.slice(0, 16) };
  }

  // À la une : le meilleur titre « pour toi », sinon la tendance du moment, avec sa fiche (logo, bande-annonce).
  const heroPick = [...forYou, ...trend.filter(fresh)].find((c) => c.backdrop);
  let hero = null;
  if (heroPick) {
    const d = await getDetails(heroPick.media, heroPick.id, { language, region }).catch(() => null);
    if (d) hero = { ...pickHero(d), ref: ref(d), mark: markOf(marks.get(ref(d))), reason: forYou.includes(heroPick) ? 'forYou' : 'trending' };
  }

  if (forYou.length >= 4) rows.push({ id: 'for-you', title: 'Pour toi', hint: "D'après les titres que tu as aimés", items: forYou });
  const watch = profile.lists.watchlist.filter((m) => m.title).map((m) => ({ ...m.title, media: m.media, id: m.tmdb_id }));
  if (watch.length) rows.push({ id: 'watchlist', title: 'À voir', hint: 'Ta liste', items: watch.slice(0, 20) });
  rows.push({ id: 'trending', title: 'Tendances de la semaine', items: trend.slice(0, 20) });
  if (because) rows.push({ id: 'because', title: `Parce que tu as aimé ${because.title}`, items: because.items });

  // Pépites : très bien notées mais peu vues, dans le genre favori.
  const favGenre = [...profile.raw.genres].sort((a, b) => b[1] - a[1]).find(([, v]) => v > 0)?.[0];
  const g = favGenre && GENRES[favGenre]?.movie?.[0];
  const gems = await discover('movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 150, 'vote_count.lte': 1800, ...(g ? { with_genres: g } : {}), 'primary_release_date.gte': '1990-01-01' }, language).catch(() => []);
  const gemList = gems.filter((c) => fresh(c) && c.poster);
  if (gemList.length >= 5) rows.push({ id: 'gems', title: favGenre ? `Pépites méconnues : ${genreLabel(favGenre).toLowerCase()}` : 'Pépites méconnues', hint: 'Très bien notées, encore peu vues', items: gemList.slice(0, 20) });

  const tvTop = (await popular('tv', language).catch(() => [])).filter((c) => fresh(c) && c.poster);
  if (tvTop.length >= 5) rows.push({ id: 'tv', title: 'Séries populaires', items: tvTop.slice(0, 20) });

  res.json({ hero, rows: rows.map((r) => ({ ...r, items: withMarks(r.items, marks) })), profile: { rated: profile.rated } });
});

function pickHero(d) {
  return {
    media: d.media,
    id: d.id,
    title: d.title,
    year: d.year,
    tagline: d.tagline,
    overview: d.overview,
    backdrop: d.backdrop,
    poster: d.poster,
    logo: d.logo,
    genres: d.genres,
    runtime: d.runtime,
    seasons: d.seasons,
    vote: d.vote,
    votes: d.votes,
    trailer: d.trailer?.key || null,
    countries: d.countries.slice(0, 2),
  };
}

// ---------------------------------------------------------------- fiches

router.get('/title/:media/:id', async (req, res) => {
  const media = parseMedia(req.params.media);
  const id = parseId(req.params.id);
  const d = await getDetails(media, id, ctx(req.user));
  const marks = marksMap(req.user.id);
  const profile = buildProfile(req.user.id);
  res.json({
    ...d,
    trailer: d.trailer?.key || null,
    ref: ref(d),
    mark: markOf(marks.get(ref(d))),
    affinity: profile.rated >= 3 ? Math.round(tasteScore(d, profile) * 100) : null,
    recommendations: withMarks(d.recommendations.filter((c) => !profile.disliked.has(ref(c))), marks),
  });
});

router.get('/person/:id', async (req, res) => {
  const p = await person(parseId(req.params.id), ctx(req.user).language);
  res.json({ ...p, works: withMarks(p.works, marksMap(req.user.id)) });
});

router.get('/quick', async (req, res) => {
  rateLimit(`quick:${req.user.id}`, 120, 60_000, 'Doucement : trop de recherches en une minute.');
  const query = cleanText(req.query.q, 100);
  if (query.length < 2) return res.json({ results: [] });
  const results = await quickSearch(query, ctx(req.user).language);
  const marks = marksMap(req.user.id);
  res.json({ results: results.map((r) => (r.media === 'person' ? r : { ...r, ref: ref(r), mark: markOf(marks.get(ref(r))) })) });
});

// ---------------------------------------------------------------- marques (vu, aimé, à voir…)

router.put('/marks/:media/:id', async (req, res) => {
  const media = parseMedia(req.params.media);
  const id = parseId(req.params.id);
  res.json({ mark: await writeMark(req.user, media, id, req.body) });
});

/** Applique un avis (rating, seen, watchlist, hidden) et renvoie la marque résultante. */
async function writeMark(user, media, id, b) {
  const cur = q.one('SELECT * FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, media, id) || { seen: 0, rating: null, watchlist: 0, hidden: 0 };
  const next = { ...cur };
  if (b.rating !== undefined) {
    if (![2, 1, -1, null].includes(b.rating)) throw new HttpError(400, 'Avis invalide.');
    next.rating = b.rating;
    // Donner son avis, c'est l'avoir vu : le titre quitte la liste « à voir ».
    if (b.rating !== null) Object.assign(next, { seen: 1, watchlist: 0, hidden: 0 });
  }
  if (b.seen !== undefined) {
    next.seen = b.seen ? 1 : 0;
    if (next.seen) next.watchlist = 0;
    else next.rating = null;
  }
  if (b.watchlist !== undefined) {
    next.watchlist = b.watchlist ? 1 : 0;
    if (next.watchlist) next.hidden = 0;
  }
  if (b.hidden !== undefined) {
    next.hidden = b.hidden ? 1 : 0;
    if (next.hidden) next.watchlist = 0;
  }
  // La fiche résumée sert au profil de goût : on s'assure qu'elle est en base.
  if (!q.one('SELECT 1 FROM titles WHERE media = ? AND tmdb_id = ?', media, id)) await getDetails(media, id, ctx(user));
  if (!next.seen && next.rating == null && !next.watchlist && !next.hidden) {
    q.run('DELETE FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, media, id);
  } else {
    q.run(
      `INSERT INTO marks (user_id, media, tmdb_id, seen, rating, watchlist, hidden, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, media, tmdb_id) DO UPDATE SET seen = excluded.seen, rating = excluded.rating, watchlist = excluded.watchlist,
       hidden = excluded.hidden, updated_at = excluded.updated_at`,
      user.id,
      media,
      id,
      next.seen,
      next.rating,
      next.watchlist,
      next.hidden,
      now()
    );
  }
  return markOf(q.one('SELECT * FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, media, id));
}

// ---------------------------------------------------------------- premiers pas : « qu'as-tu aimé ? »

// Titres que presque tout le monde reconnaît : les plus votés, films et séries mêlés, genres variés.
router.get('/welcome', async (req, res) => {
  const { language } = ctx(req.user);
  const marks = marksMap(req.user.id);
  const page = Math.min(8, Math.max(1, Number(req.query.page) || 1));
  const famous = { sort_by: 'vote_count.desc', page };
  const settled = await Promise.allSettled([
    tmdbList(() => discover('movie', famous, language)),
    tmdbList(() => popular('movie', language, page)),
    tmdbList(() => topRated('movie', language, page)),
    tmdbList(() => discover('tv', famous, language)),
    tmdbList(() => popular('tv', language, page)),
    tmdbList(() => topRated('tv', language, page)),
    page === 1 ? tmdbList(() => trending(language)) : [],
  ]);
  const seen = new Set();
  const candidates = settled
    .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .filter((c) => c.poster && c.votes >= 1500 && !marks.has(ref(c)) && !seen.has(ref(c)) && seen.add(ref(c)));
  const byVotes = (a, b) => b.votes - a.votes;
  const movies = candidates.filter((c) => c.media === 'movie').sort(byVotes);
  const shows = candidates.filter((c) => c.media === 'tv').sort(byVotes);
  // Deux films pour une série, et pas plus de huit titres du même genre principal.
  const out = [];
  const perGenre = new Map();
  const take = (list) => {
    while (list.length) {
      const c = list.shift();
      const g = c.genres[0] || 'other';
      if ((perGenre.get(g) || 0) >= 8) continue;
      perGenre.set(g, (perGenre.get(g) || 0) + 1);
      out.push({ ...c, ref: ref(c) });
      return true;
    }
    return false;
  };
  while (out.length < 36 && (movies.length || shows.length)) {
    take(movies);
    take(movies);
    take(shows);
  }
  res.json({ items: out, more: page < 8 });
});

const tmdbList = (fn) => fn().catch(() => []);

// Enregistre d'un coup les titres choisis à l'accueil.
router.post('/welcome', async (req, res) => {
  rateLimit(`welcome:${req.user.id}`, 10, 60_000, 'Doucement : réessaie dans une minute.');
  const pick = (list) => (Array.isArray(list) ? list.map(parseRef).filter(Boolean) : []);
  const loved = pick(req.body?.loved);
  const liked = pick(req.body?.liked);
  const items = [...loved.map((r) => ({ ...r, rating: 2 })), ...liked.map((r) => ({ ...r, rating: 1 }))];
  if (items.length > 120) throw new HttpError(400, 'Trop de titres à la fois.');
  const results = await pool(items, 6, (it) => writeMark(req.user, it.media, it.id, { rating: it.rating }));
  const saved = results.filter((r) => !(r instanceof Error)).length;
  res.json({ saved, me: mePayload(req.user.id) });
});

const LISTS = {
  watchlist: 'm.watchlist = 1',
  seen: 'm.seen = 1',
  loved: 'm.rating = 2',
  liked: 'm.rating = 1',
  disliked: '(m.rating = -1 OR m.hidden = 1)',
};

router.get('/library', (req, res) => {
  const list = Object.hasOwn(LISTS, req.query.list) ? req.query.list : 'watchlist';
  const rows = q.all(
    `SELECT m.*, t.data FROM marks m JOIN titles t ON t.media = m.media AND t.tmdb_id = m.tmdb_id
     WHERE m.user_id = ? AND ${LISTS[list]} ORDER BY m.updated_at DESC LIMIT 1000`,
    req.user.id
  );
  const counts = Object.fromEntries(Object.entries(LISTS).map(([k, w]) => [k, q.one(`SELECT COUNT(*) AS n FROM marks m WHERE m.user_id = ? AND ${w}`, req.user.id).n]));
  res.json({
    list,
    counts,
    items: rows.map((r) => {
      const t = jsonParse(r.data, {});
      return { ...t, media: r.media, id: r.tmdb_id, ref: `${r.media === 'tv' ? 't' : 'm'}${r.tmdb_id}`, mark: markOf(r), markedAt: r.updated_at };
    }),
  });
});

router.get('/taste', (req, res) => {
  const profile = buildProfile(req.user.id, req.user.taste_note);
  res.json({ ...profileSummary(profile), note: req.user.taste_note });
});

// ---------------------------------------------------------------- calibrage (premiers avis en rafale)

router.get('/calibrate', async (req, res) => {
  const { language } = ctx(req.user);
  const marks = marksMap(req.user.id);
  const page = Math.min(5, Math.max(1, Number(req.query.round) || 1));
  const sources = await Promise.allSettled([
    popular('movie', language, page),
    topRated('movie', language, page),
    popular('tv', language, page),
    topRated('tv', language, page),
    trending(language),
    discover('movie', { sort_by: 'vote_count.desc', 'primary_release_date.gte': '2000-01-01' }, language).then((l) => l),
  ]);
  const seen = new Set();
  const all = sources
    .flatMap((s) => (s.status === 'fulfilled' ? s.value : []))
    .filter((c) => c.poster && c.votes > 800 && !marks.has(ref(c)) && !seen.has(ref(c)) && seen.add(ref(c)));
  // Mélange en gardant de la variété : pas plus de deux titres d'affilée du même genre principal.
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  const out = [];
  const byGenre = new Map();
  for (const c of all) {
    const g = c.genres[0] || 'other';
    if ((byGenre.get(g) || 0) >= 4) continue;
    byGenre.set(g, (byGenre.get(g) || 0) + 1);
    out.push({ ...c, ref: ref(c) });
    if (out.length >= 24) break;
  }
  res.json({ items: out });
});

