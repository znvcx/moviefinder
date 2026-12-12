// Rassembler des candidats réels depuis TMDB, par plusieurs chemins à la fois :
// titres cités par l'IA (vérifiés un par un), découverte filtrée, « comme X », filmographies.
import { GENRES, GENRE_KEYWORD } from '../tmdb/genres.js';
import { ref } from '../tmdb/normalize.js';
import { findTitle, discover, keywordId, findPerson, person, recommendationsOf } from '../tmdb/api.js';
import { pool } from '../lib/util.js';
import { certFilter } from '../tmdb/certs.js';

// Genres de séries hors sujet dans une recommandation (talk-shows, journaux, feuilletons, téléréalité).
const TV_NOISE = [10767, 10763, 10766, 10764];

/** Ajoute un candidat à la réserve, en cumulant ses provenances. */
function add(pool_, c, source, rank = 0) {
  if (!c || !c.id || c.adult) return;
  const k = ref(c);
  const cur = pool_.get(k);
  if (cur) {
    cur.sources[source] = Math.min(cur.sources[source] ?? Infinity, rank);
    return;
  }
  pool_.set(k, { ...c, ref: k, sources: { [source]: rank } });
}

function mediasOf(intent) {
  return intent.media === 'any' ? ['movie', 'tv'] : [intent.media];
}

async function discoverParams(intent, media, language, { region = 'FR', maxAge = null } = {}) {
  const p = {};
  // Plateformes demandées : seulement ce qui y est inclus (abonnement, gratuit ou avec pub) dans le pays.
  if (intent.providers?.length) Object.assign(p, { with_watch_providers: intent.providers.map((x) => x.id).join('|'), watch_region: region, with_watch_monetization_types: 'flatrate|free|ads' });
  // Contrôle parental : TMDB sait filtrer les films par classification ; les séries sont vérifiées fiche par fiche.
  if (media === 'movie') Object.assign(p, certFilter(region, maxAge));
  const ids = [];
  const kwGenres = [];
  for (const g of intent.genres) {
    const list = GENRES[g]?.[media] || [];
    if (list.length) ids.push(list[0]);
    else if (GENRE_KEYWORD[g]) kwGenres.push(GENRE_KEYWORD[g]);
  }
  const without = intent.excludeGenres.flatMap((g) => GENRES[g]?.[media] || []);
  if (media === 'tv' && !intent.genres.includes('reality')) without.push(...TV_NOISE);
  if (!intent.genres.includes('animation') && !intent.genres.includes('family') && intent.excludeGenres.includes('animation')) without.push(16);
  if (without.length) p.without_genres = [...new Set(without)].join(',');
  if (intent.countries.length) p.with_origin_country = intent.countries.join('|');
  else if (intent.languages.length) p.with_original_language = intent.languages.join('|');
  const dateKey = media === 'movie' ? 'primary_release_date' : 'first_air_date';
  if (intent.yearFrom) p[`${dateKey}.gte`] = `${intent.yearFrom}-01-01`;
  if (intent.yearTo) p[`${dateKey}.lte`] = `${intent.yearTo}-12-31`;
  else p[`${dateKey}.lte`] = new Date().toISOString().slice(0, 10); // pas d'annonces sans date ni notes
  if (intent.runtimeMax && media === 'movie') p['with_runtime.lte'] = intent.runtimeMax;
  if (intent.minRating) p['vote_average.gte'] = intent.minRating;
  const kwIds = (await pool(kwGenres, 3, (k) => keywordId(k))).filter((x) => Number.isInteger(x));
  return { base: p, genreIds: ids, genreKeywordIds: kwIds };
}

/** Requêtes de découverte : par genres, par thèmes, triées par popularité et par note. */
async function discoverAll(intent, language, reserve, onProgress, opts) {
  const themeIds = (await pool(intent.keywords.slice(0, 5), 4, (k) => keywordId(k))).filter((x) => Number.isInteger(x));
  const tasks = [];
  // Petit réservoir de films avec peu de votes : leurs notes sont trop instables pour servir.
  const minVotes = intent.popularity === 'hidden' ? 25 : intent.countries.length || intent.languages.length ? 20 : 80;
  for (const media of mediasOf(intent)) {
    const { base, genreIds, genreKeywordIds } = await discoverParams(intent, media, language, opts);
    // Deux genres : les deux exigés ; davantage : l'un ou l'autre (sinon presque plus rien ne passe).
    const genreFilter = genreIds.length ? { with_genres: genreIds.join(genreIds.length > 2 ? '|' : ',') } : {};
    const kwFilter = genreKeywordIds.length ? { with_keywords: genreKeywordIds.join('|') } : {};
    const sorts =
      intent.popularity === 'hidden'
        ? [{ sort_by: 'vote_average.desc', 'vote_count.gte': minVotes, 'vote_count.lte': media === 'movie' ? 2500 : 1200 }, { sort_by: 'popularity.desc', 'vote_count.gte': minVotes, 'vote_count.lte': 1500 }]
        : intent.popularity === 'mainstream'
          ? [{ sort_by: 'popularity.desc', 'vote_count.gte': 500 }, { sort_by: 'vote_count.desc' }]
          : [{ sort_by: 'popularity.desc', 'vote_count.gte': minVotes }, { sort_by: 'vote_average.desc', 'vote_count.gte': Math.max(minVotes, 150) }];
    for (const s of sorts) tasks.push({ media, params: { ...base, ...genreFilter, ...kwFilter, ...s }, source: 'discover', pages: 2 });
    if (themeIds.length) {
      // Par thème : les mots-clés sont combinés en « ou », sans exiger les genres (un thème suffit à cibler).
      tasks.push({ media, params: { ...base, ...genreFilter, with_keywords: themeIds.join('|'), sort_by: 'popularity.desc', 'vote_count.gte': Math.min(minVotes, 30) }, source: 'theme', pages: 2 });
      tasks.push({ media, params: { ...base, with_keywords: themeIds.join('|'), sort_by: 'vote_average.desc', 'vote_count.gte': Math.max(minVotes, 100) }, source: 'theme', pages: 1 });
    }
  }
  await pool(tasks, 4, async (t) => {
    const list = await discover(t.media, t.params, language, t.pages);
    list.forEach((c, i) => add(reserve, c, t.source, i));
    onProgress?.();
  });
}

/** Titres proposés par l'IA : chacun est retrouvé sur TMDB, ceux qui n'existent pas disparaissent. */
async function verifyCandidates(intent, language, reserve) {
  const found = await pool(intent.candidates, 6, (c) => findTitle({ ...c, media: c.media || (intent.media === 'any' ? null : intent.media) }, language));
  let verified = 0;
  found.forEach((c, i) => {
    if (c && !(c instanceof Error)) {
      add(reserve, c, 'ai', i);
      verified++;
    }
  });
  return { proposed: intent.candidates.length, verified };
}

async function similarAll(intent, language, reserve) {
  const anchors = [];
  await pool(intent.similarTo, 3, async (s) => {
    const base = await findTitle(s, language);
    if (!base) return;
    anchors.push(base);
    const recs = await recommendationsOf(base.media, base.id, language);
    recs.forEach((c, i) => add(reserve, c, 'similar', i));
  });
  return anchors;
}

async function peopleAll(intent, language, reserve) {
  await pool(intent.people, 3, async (p) => {
    const found = await findPerson(p.name);
    if (!found) return;
    const d = await person(found.id, language);
    d.works.slice(0, 40).forEach((c, i) => add(reserve, c, 'person', i));
  });
}

/** Réserve de candidats (Map ref → carte avec sources). Les erreurs d'un chemin n'arrêtent pas les autres. */
export async function gather(intent, { language, region = 'FR', maxAge = null, onProgress } = {}) {
  const reserve = new Map();
  const results = await Promise.allSettled([
    verifyCandidates(intent, language, reserve),
    discoverAll(intent, language, reserve, onProgress, { region, maxAge }),
    similarAll(intent, language, reserve),
    peopleAll(intent, language, reserve),
  ]);
  const failures = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
  // Tout a échoué (TMDB injoignable, clé refusée) : on remonte l'erreur plutôt qu'une liste vide.
  if (!reserve.size && failures.length) throw failures[0];
  const ai = results[0].status === 'fulfilled' ? results[0].value : { proposed: intent.candidates.length, verified: 0 };
  const anchors = results[2].status === 'fulfilled' ? results[2].value : [];
  return { reserve, ai, anchors };
}
