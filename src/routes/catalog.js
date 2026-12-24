import { isRating, legacyRating, ratingWeight, LOVED, LIKED, DISLIKED } from '../../public/js/score.js';
import { Router } from 'express';
import { q, tx } from '../db/index.js';
import { HttpError, jsonParse, cleanText, pool } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { getDetails, trending, recommendationsOf, discover, topRated, popular, person, quickSearch, collection, upcoming } from '../tmdb/api.js';
import { ref, parseRef } from '../tmdb/normalize.js';
import { mePayload, userProviders } from './auth.js';
import { GENRES, genreLabel } from '../tmdb/genres.js';
import { buildProfile, tasteScore, profileSummary } from '../reco/taste.js';
import { markOf, writeMark, writeMarkSync, ensureTitle, userCtx } from '../services/marks.js';
import { filterForAge, filterSuggestions, isLimited } from '../services/parental.js';
import { userLimits, hasLimits, limitHits } from '../services/limits.js';
import { progressOf, progressList } from '../services/progress.js';
import { ageAllowed, certFilter } from '../tmdb/certs.js';
import { watchProviders } from '../tmdb/providers.js';

export const router = Router();
export { parseMedia, parseId, marksMap, withMarks, itemOfRow };

// Garde-fou : chaque page sollicite TMDB, on borne le rythme par personne.
router.use((req, _res, next) => {
  rateLimit(`catalog:${req.user.id}`, 300, 60_000, 'Doucement : trop de pages ouvertes en une minute.');
  next();
});

const ctx = userCtx;

function parseMedia(m) {
  if (m !== 'movie' && m !== 'tv') throw new HttpError(400, 'Type de titre inconnu.');
  return m;
}
function parseId(v) {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0 || id > 1e9) throw new HttpError(400, 'Identifiant invalide.');
  return id;
}

function marksMap(userId, titles) {
  if (titles?.length === 0) return new Map();
  const rows = titles ? q.all(
    `WITH resultats(media, tmdb_id) AS (VALUES ${titles.map(() => '(?, ?)').join(', ')})
     SELECT m.* FROM resultats r
     JOIN marks m ON m.user_id = ? AND m.media = r.media AND m.tmdb_id = r.tmdb_id`,
    ...titles.flatMap((t) => [t.media, t.id]), userId
  ) : q.all('SELECT * FROM marks WHERE user_id = ?', userId);
  return new Map(rows.map((m) => [`${m.media === 'tv' ? 't' : 'm'}${m.tmdb_id}`, m]));
}
const withMarks = (list, marks) => list.map((c) => ({ ...c, ref: ref(c), mark: markOf(marks.get(ref(c))) }));

const bayes = (c) => (c.vote * c.votes + 6.6 * 150) / (c.votes + 150);

// ---------------------------------------------------------------- accueil

router.get('/home', async (req, res) => res.json(await homeData(req.user)));

/** Rangées de l'accueil (aussi servies à Stremio par l'addon, qui n'a pas besoin du titre à la une). */
export async function homeData(user, { withHero = true } = {}) {
  const { language, region } = ctx(user);
  const profile = buildProfile(user.id, user.taste_note);
  const marks = marksMap(user.id);
  const services = userProviders(user);
  const limited = isLimited(user);
  const hide = (c) => !profile.disliked.has(ref(c));
  const fresh = (c) => hide(c) && !profile.seen.has(ref(c));
  const rows = [];

  // Compte limité en âge : les listes larges partent de titres familiaux et de films classés pour cet âge.
  const safe = limited ? { ...certFilter(region, user.max_age) } : {};
  const trend = limited
    ? (await discover('movie', { sort_by: 'popularity.desc', 'vote_count.gte': 200, ...safe }, language).catch(() => [])).filter(hide)
    : (await trending(language).catch(() => [])).filter(hide);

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
        cur.hits += 0.6 + ratingWeight(anchors[i].rating) * 0.4;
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

  // Sur ses plateformes : ce qui est inclus dans ses abonnements, classé selon ses goûts.
  let onMine = [];
  if (services.length) {
    const base = { with_watch_providers: services.join('|'), watch_region: region, with_watch_monetization_types: 'flatrate|free|ads', 'vote_count.gte': 150, sort_by: 'popularity.desc' };
    const lists = await Promise.allSettled([discover('movie', { ...base, ...safe }, language, 2), limited ? Promise.resolve([]) : discover('tv', base, language, 2)]);
    onMine = lists
      .flatMap((l) => (l.status === 'fulfilled' ? l.value : []))
      .filter((c) => fresh(c) && c.poster)
      .map((c) => ({ c, s: (bayes(c) - 6.6) * 0.8 + tasteScore(c, profile) * 2.5 + Math.log10(Math.max(1, c.popularity)) * 0.3 }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 20)
      .map((x) => x.c);
  }

  // Bientôt : prochaines sorties du pays, celles qui collent au profil d'abord.
  const soon = (await upcoming(region, language).catch(() => []))
    .filter((c) => hide(c) && c.poster && c.date)
    .map((c) => ({ c, s: tasteScore(c, profile) * 3 + Math.log10(Math.max(1, c.popularity)) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 20)
    .map((x) => ({ ...x.c, soon: x.c.date }))
    .sort((a, b) => a.soon.localeCompare(b.soon));

  const watching = progressList(user.id).filter((s) => s.progress.state === 'watching');
  if (watching.length) rows.push({ id: 'watching', title: 'Reprendre', hint: 'Tes séries en cours', items: watching.slice(0, 20).map(({ progress, ...s }) => s) });
  if (forYou.length >= 4) rows.push({ id: 'for-you', title: 'Pour toi', hint: "D'après les titres que tu as aimés", items: forYou });
  const watch = profile.lists.watchlist.filter((m) => m.title).map((m) => ({ ...m.title, media: m.media, id: m.tmdb_id }));
  if (watch.length) rows.push({ id: 'watchlist', title: 'À voir', hint: 'Ta liste', items: watch.slice(0, 20) });
  if (onMine.length >= 4) rows.push({ id: 'on-mine', title: 'Sur tes plateformes', hint: 'Inclus dans tes abonnements', items: onMine });
  rows.push({ id: 'trending', title: limited ? 'Populaires en ce moment' : 'Tendances de la semaine', items: trend.slice(0, 20) });
  if (because) rows.push({ id: 'because', title: `Parce que tu as aimé ${because.title}`, items: because.items });
  if (soon.length >= 4) rows.push({ id: 'soon', title: 'Bientôt', hint: 'Les prochaines sorties, selon tes goûts', items: soon });

  // Pépites : très bien notées mais peu vues, dans le genre favori.
  const favGenre = [...profile.raw.genres].sort((a, b) => b[1] - a[1]).find(([, v]) => v > 0)?.[0];
  const g = favGenre && GENRES[favGenre]?.movie?.[0];
  const gems = await discover('movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 150, 'vote_count.lte': 1800, ...(g ? { with_genres: g } : {}), 'primary_release_date.gte': '1990-01-01', ...safe }, language).catch(() => []);
  const gemList = gems.filter((c) => fresh(c) && c.poster);
  if (gemList.length >= 5) rows.push({ id: 'gems', title: favGenre ? `Pépites méconnues : ${genreLabel(favGenre).toLowerCase()}` : 'Pépites méconnues', hint: 'Très bien notées, encore peu vues', items: gemList.slice(0, 20) });

  const tvTop = limited
    ? (await discover('tv', { with_genres: '10762|10751|16', sort_by: 'popularity.desc', 'vote_count.gte': 50 }, language).catch(() => [])).filter((c) => fresh(c) && c.poster)
    : (await popular('tv', language).catch(() => [])).filter((c) => fresh(c) && c.poster);
  if (tvTop.length >= 5) rows.push({ id: 'tv', title: 'Séries populaires', items: tvTop.slice(0, 20) });

  // Compte limité en âge : chaque titre montré est vérifié sur sa fiche.
  // Ses propres listes restent entières pour ce qu'il ne veut pas voir : seules les suggestions sont filtrées.
  if (limited || hasLimits(userLimits(user))) {
    const own = new Set(['watchlist', 'watching']);
    for (const r of rows) r.items = own.has(r.id) ? await filterForAge(r.items, user) : await filterSuggestions(r.items, user);
    forYou = await filterSuggestions(forYou, user);
  }
  const shown = rows.filter((r) => r.items.length);

  // À la une : le meilleur titre « pour toi », sinon la tendance du moment, avec sa fiche (logo, bande-annonce).
  const heroPick = withHero && [...forYou, ...(shown.find((r) => r.id === 'trending')?.items || [])].find((c) => c.backdrop && fresh(c));
  let hero = null;
  if (heroPick) {
    const d = await getDetails(heroPick.media, heroPick.id, { language, region }).catch(() => null);
    if (d) hero = { ...pickHero(d), ref: ref(d), mark: markOf(marks.get(ref(d))), reason: forYou.includes(heroPick) ? 'forYou' : 'trending' };
  }

  return { hero, rows: shown.map((r) => ({ ...r, items: withMarks(r.items, marks) })), profile: { rated: profile.rated } };
}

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
  if (isLimited(req.user) && !ageAllowed(d, req.user.max_age)) throw new HttpError(403, "Ce titre n'est pas accessible avec ce compte (contrôle parental).");
  const marks = marksMap(req.user.id);
  const profile = buildProfile(req.user.id);
  const services = new Set(userProviders(req.user));
  // Saga : les autres volets, dans l'ordre, avec ce que la personne en a vu.
  let saga = null;
  if (d.collection) {
    const c = await collection(d.collection.id, ctx(req.user).language).catch(() => null);
    if (c && c.parts.length > 1) saga = { name: c.name || d.collection.name, parts: withMarks(await filterForAge(c.parts.filter((p) => p.poster || p.id === d.id), req.user), marks) };
  }
  const lists = q.all(
    `SELECT l.uuid, l.name, EXISTS (SELECT 1 FROM list_items i WHERE i.list_id = l.id AND i.media = ? AND i.tmdb_id = ?) AS has
     FROM lists l WHERE l.user_id = ? ORDER BY l.updated_at DESC`,
    media,
    id,
    req.user.id
  );
  const { streamIds, ...rest } = d;
  res.json({
    ...rest,
    trailer: d.trailer?.key || null,
    ref: ref(d),
    mark: markOf(marks.get(ref(d))),
    affinity: profile.rated >= 3 ? Math.round(tasteScore(d, profile) * 100) : null,
    onMine: (streamIds || []).filter((x) => services.has(x)),
    warnings: limitHits(d, userLimits(req.user)),
    progress: media === 'tv' ? progressOf(req.user.id, id) : null,
    tonight: !!q.one('SELECT 1 FROM tonight WHERE user_id = ? AND media = ? AND tmdb_id = ?', req.user.id, media, id),
    journal: q.all('SELECT id, watched_on AS date, with_who AS withWho, note FROM journal WHERE user_id = ? AND media = ? AND tmdb_id = ? ORDER BY watched_on DESC, id DESC LIMIT 20', req.user.id, media, id),
    saga,
    lists: lists.map((l) => ({ id: l.uuid, name: l.name, has: !!l.has })),
    recommendations: withMarks(await filterSuggestions(d.recommendations.filter((c) => !profile.disliked.has(ref(c))), req.user), marks),
  });
});

router.get('/person/:id', async (req, res) => {
  const p = await person(parseId(req.params.id), ctx(req.user).language);
  res.json({ ...p, works: withMarks(await filterForAge(p.works, req.user), marksMap(req.user.id)) });
});

// Plateformes du pays de la personne (pour les choisir dans les réglages).
router.get('/providers', async (req, res) => {
  const list = await watchProviders(ctx(req.user).region, ctx(req.user).language);
  const mine = new Set(userProviders(req.user));
  res.json({ region: ctx(req.user).region, providers: list.slice(0, 80).map((p) => ({ ...p, mine: mine.has(p.id) })) });
});

router.get('/quick', async (req, res) => {
  rateLimit(`quick:${req.user.id}`, 120, 60_000, 'Doucement : trop de recherches en une minute.');
  const query = cleanText(req.query.q, 100);
  if (query.length < 2) return res.json({ results: [] });
  const results = await filterForAge(await quickSearch(query, ctx(req.user).language), req.user);
  const marks = marksMap(req.user.id, results.filter((r) => r.media !== 'person'));
  res.json({ results: results.map((r) => (r.media === 'person' ? r : { ...r, ref: ref(r), mark: markOf(marks.get(ref(r))) })) });
});

// ---------------------------------------------------------------- marques (vu, aimé, à voir…)

router.put('/marks/:media/:id', async (req, res) => {
  const media = parseMedia(req.params.media);
  const id = parseId(req.params.id);
  const { rating, seen, watchlist, hidden } = req.body;
  res.json({ mark: await writeMark(req.user, media, id, { rating, seen, watchlist, hidden }) });
});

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
  res.json({ items: await filterForAge(out, req.user), more: page < 8 });
});

const tmdbList = (fn) => fn().catch(() => []);

// Enregistre d'un coup les titres choisis à l'accueil.
router.post('/welcome', async (req, res) => {
  rateLimit(`welcome:${req.user.id}`, 10, 60_000, 'Doucement : réessaie dans une minute.');
  const pick = (list) => (Array.isArray(list) ? list.map(parseRef).filter(Boolean) : []);
  const loved = pick(req.body?.loved);
  const liked = pick(req.body?.liked);
  const rated = (Array.isArray(req.body?.rated) ? req.body.rated : [])
    .map((r) => ({ ...parseRef(r?.ref), rating: r?.rating }))
    .filter((r) => r.id && isRating(r.rating));
  const items = [...loved.map((r) => ({ ...r, rating: legacyRating(2) })), ...liked.map((r) => ({ ...r, rating: legacyRating(1) })), ...rated];
  if (items.length > 120) throw new HttpError(400, 'Trop de titres à la fois.');
  const resolved = await pool(items, 6, async (it) => {
    await ensureTitle(req.user, it.media, it.id);
    return it;
  });
  const ok = resolved.filter((r) => !(r instanceof Error));
  const saved = tx(() => {
    let n = 0;
    for (const it of ok) {
      writeMarkSync(req.user, it.media, it.id, { rating: it.rating });
      n++;
    }
    return n;
  });
  res.json({ saved, me: mePayload(req.user.id) });
});

const LISTS = {
  watchlist: 'm.watchlist = 1',
  seen: 'm.seen = 1',
  loved: `m.rating >= ${LOVED}`,
  liked: `m.rating BETWEEN ${LIKED} AND ${LOVED - 1}`,
  disliked: `(m.rating <= ${DISLIKED} OR m.hidden = 1)`,
};

const LIST_COUNTS_SQL = `SELECT ${Object.entries(LISTS)
  .map(([k, w]) => `COALESCE(SUM(CASE WHEN ${w} THEN 1 ELSE 0 END), 0) AS ${k}`)
  .join(', ')} FROM marks m WHERE m.user_id = ?`;

const itemOfRow = (r) => {
  const t = jsonParse(r.data, {});
  return { ...t, media: r.media, id: r.tmdb_id, ref: `${r.media === 'tv' ? 't' : 'm'}${r.tmdb_id}`, mark: markOf(r.seen === undefined ? null : r), markedAt: r.updated_at || r.added_at };
};

router.get('/library', async (req, res) => {
  const list = Object.hasOwn(LISTS, req.query.list) ? req.query.list : 'watchlist';
  const rows = q.all(
    `SELECT m.*, t.data FROM marks m JOIN titles t ON t.media = m.media AND t.tmdb_id = m.tmdb_id
     WHERE m.user_id = ? AND ${LISTS[list]} ORDER BY m.updated_at DESC LIMIT 1000`,
    req.user.id
  );
  const counts = q.one(LIST_COUNTS_SQL, req.user.id);
  res.json({ list, counts, items: await filterForAge(rows.map(itemOfRow), req.user) });
});

/**
 * Où regarder les titres d'une liste, parmi les plateformes de la personne (pour trier et filtrer).
 * À part, car il faut la fiche de chaque titre : la liste s'affiche d'abord, la disponibilité ensuite.
 */
router.get('/library/availability', async (req, res) => {
  const services = new Set(userProviders(req.user));
  if (!services.size) return res.json({ services: {} });
  const key = String(req.query.list || 'watchlist');
  let rows;
  if (key.startsWith('l:')) {
    const l = q.one('SELECT id FROM lists WHERE uuid = ? AND user_id = ?', key.slice(2), req.user.id);
    if (!l) throw new HttpError(404, 'Liste introuvable.');
    rows = q.all('SELECT media, tmdb_id FROM list_items WHERE list_id = ? ORDER BY added_at DESC LIMIT 200', l.id);
  } else {
    const where = Object.hasOwn(LISTS, key) ? LISTS[key] : LISTS.watchlist;
    rows = q.all(`SELECT m.media, m.tmdb_id FROM marks m WHERE m.user_id = ? AND ${where} ORDER BY m.updated_at DESC LIMIT 200`, req.user.id);
  }
  const details = await pool(rows, 8, (r) => getDetails(r.media, r.tmdb_id, ctx(req.user)));
  const out = {};
  details.forEach((d, i) => {
    if (!d || d instanceof Error) return;
    const on = (d.streamIds || []).filter((x) => services.has(x));
    if (on.length) out[`${rows[i].media === 'tv' ? 't' : 'm'}${rows[i].tmdb_id}`] = on;
  });
  res.json({ services: out });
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
  res.json({ items: await filterForAge(out, req.user) });
});

