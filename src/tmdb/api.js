// Accès de haut niveau à TMDB : fiches, recherches, découverte, tendances, personnes.
import { tmdb } from './client.js';
import { card, details, stored } from './normalize.js';
import { q, now } from '../db/index.js';
import { norm } from '../lib/util.js';

const DAY = 86_400;
const APPEND = {
  movie: 'credits,videos,keywords,watch/providers,images,recommendations,similar,release_dates,external_ids',
  tv: 'aggregate_credits,videos,keywords,watch/providers,images,recommendations,similar,content_ratings,external_ids',
};

const okMedia = (m) => (m === 'movie' || m === 'tv' ? m : null);

/** Fiche complète d'un titre (et mise à jour de sa version résumée en base). */
export async function getDetails(media, id, { language = 'fr-FR', region = 'FR' } = {}) {
  if (!okMedia(media) || !Number.isInteger(id) || id <= 0) return null;
  const lang = language.slice(0, 2);
  const raw = await tmdb(`/${media}/${id}`, {
    language,
    append_to_response: APPEND[media],
    include_image_language: `${lang},en,null`,
    include_video_language: `${lang},en,null`,
  }, 3 * DAY);
  if (!raw.overview && !language.startsWith('en')) {
    // Pas de résumé traduit : on prend celui en anglais plutôt que rien.
    try {
      const en = await tmdb(`/${media}/${id}`, { language: 'en-US' }, 7 * DAY);
      raw.overview = en.overview || '';
      raw.tagline = raw.tagline || en.tagline || '';
    } catch {}
  }
  const full = details(raw, media, { region, language });
  remember(full);
  return full;
}

/** Garde la version résumée d'un titre (bibliothèque, profil de goût). */
export function remember(full) {
  q.run(
    `INSERT INTO titles (media, tmdb_id, data, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (media, tmdb_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    full.media,
    full.id,
    JSON.stringify(stored(full)),
    now()
  );
}

const similarity = (a, b) => {
  const x = norm(a).replace(/[^a-z0-9]+/g, ' ').trim();
  const y = norm(b).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.75;
  const wa = new Set(x.split(' '));
  const wb = y.split(' ');
  return (wb.filter((w) => wa.has(w)).length / Math.max(wa.size, wb.length)) * 0.7;
};

/**
 * Retrouve sur TMDB un titre cité par l'IA. Renvoie null si rien ne correspond assez :
 * c'est le garde-fou contre les titres inventés.
 */
export async function findTitle({ title, year, media }, language = 'fr-FR') {
  if (!title) return null;
  const kinds = okMedia(media) ? [media] : ['movie', 'tv'];
  let best = null;
  for (const kind of kinds) {
    const yearKey = kind === 'movie' ? 'primary_release_year' : 'first_air_date_year';
    let results = [];
    if (year) results = (await tmdb(`/search/${kind}`, { query: title, [yearKey]: year, language, include_adult: false }, 7 * DAY)).results || [];
    if (!results.length) results = (await tmdb(`/search/${kind}`, { query: title, language, include_adult: false }, 7 * DAY)).results || [];
    for (const r of results.slice(0, 6)) {
      const c = card(r, kind);
      const sim = Math.max(similarity(title, c.title), similarity(title, c.originalTitle));
      const yearGap = year && c.year ? Math.abs(year - c.year) : 0;
      const score = sim - Math.min(yearGap, 5) * 0.08 + Math.min(c.votes, 2000) / 40_000;
      if (sim >= 0.5 && yearGap <= 2 && (!best || score > best.score)) best = { score, card: c };
    }
  }
  return best?.card || null;
}

export async function discover(media, params, language = 'fr-FR', pages = 1) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const data = await tmdb(`/discover/${media}`, { ...params, language, include_adult: false, page }, DAY);
    out.push(...(data.results || []).map((r) => card(r, media)));
    if (page >= (data.total_pages || 1)) break;
  }
  return out;
}

export async function trending(language = 'fr-FR', media = 'all', window = 'week') {
  const data = await tmdb(`/trending/${media}/${window}`, { language }, 6 * 3600);
  return (data.results || []).filter((r) => r.media_type !== 'person').map((r) => card(r));
}

export async function topRated(media, language = 'fr-FR', page = 1) {
  const data = await tmdb(`/${media}/top_rated`, { language, page }, 3 * DAY);
  return (data.results || []).map((r) => card(r, media));
}

export async function popular(media, language = 'fr-FR', page = 1) {
  const data = await tmdb(`/${media}/popular`, { language, page }, DAY);
  return (data.results || []).map((r) => card(r, media));
}

export async function recommendationsOf(media, id, language = 'fr-FR') {
  const data = await tmdb(`/${media}/${id}/recommendations`, { language }, 3 * DAY);
  return (data.results || []).map((r) => card(r, media));
}

export async function keywordId(name) {
  const data = await tmdb('/search/keyword', { query: name }, 30 * DAY);
  const list = data.results || [];
  const exact = list.find((k) => norm(k.name) === norm(name));
  return (exact || list[0])?.id || null;
}

export async function findPerson(name) {
  const data = await tmdb('/search/person', { query: name, include_adult: false }, 30 * DAY);
  const p = (data.results || [])[0];
  return p ? { id: p.id, name: p.name, dept: p.known_for_department } : null;
}

export async function person(id, language = 'fr-FR') {
  const d = await tmdb(`/person/${id}`, { language, append_to_response: 'combined_credits' }, 3 * DAY);
  if (!d.biography && !language.startsWith('en')) {
    try {
      d.biography = (await tmdb(`/person/${id}`, { language: 'en-US' }, 7 * DAY)).biography || '';
    } catch {}
  }
  const credits = [...(d.combined_credits?.cast || []), ...(d.combined_credits?.crew || []).filter((c) => ['Director', 'Creator', 'Screenplay', 'Writer'].includes(c.job))];
  const seen = new Set();
  const works = credits
    .filter((c) => c.media_type === 'movie' || c.media_type === 'tv')
    .filter((c) => !(c.genre_ids || []).includes(10767) && !(c.genre_ids || []).includes(10763)) // talk-shows, journaux
    .map((c) => ({ ...card(c), role: c.character || c.job || '' }))
    .filter((c) => c.poster && !seen.has(c.media + c.id) && seen.add(c.media + c.id))
    .sort((a, b) => b.votes - a.votes);
  return {
    id: d.id,
    name: d.name,
    biography: d.biography || '',
    birthday: d.birthday,
    deathday: d.deathday,
    place: d.place_of_birth,
    profile: d.profile_path,
    dept: d.known_for_department,
    works: works.slice(0, 60),
  };
}

/** Recherche directe par titre ou personne (barre de recherche rapide). */
export async function quickSearch(query, language = 'fr-FR') {
  const data = await tmdb('/search/multi', { query, language, include_adult: false }, DAY);
  return (data.results || [])
    .slice(0, 12)
    .filter((r) => r.media_type === 'person' || r.media_type === 'movie' || r.media_type === 'tv')
    .map((r) => (r.media_type === 'person' ? { media: 'person', id: r.id, title: r.name, poster: r.profile_path, dept: r.known_for_department } : card(r)));
}

/** Saga d'un film : tous ses volets, dans l'ordre de sortie. */
export async function collection(id, language = 'fr-FR') {
  const d = await tmdb(`/collection/${id}`, { language }, 7 * DAY);
  const parts = (d.parts || [])
    .map((r) => card(r, 'movie'))
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  return { id: d.id, name: d.name || '', parts };
}

/** Titre retrouvé par son identifiant IMDb (tt1234567). */
export async function findByImdb(imdbId, language = 'fr-FR') {
  if (!/^tt\d{5,10}$/.test(imdbId)) return null;
  const d = await tmdb(`/find/${imdbId}`, { external_source: 'imdb_id', language }, 30 * DAY);
  const movie = (d.movie_results || [])[0];
  if (movie) return card(movie, 'movie');
  const tv = (d.tv_results || [])[0];
  return tv ? card(tv, 'tv') : null;
}

/** Sorties à venir dans le pays : films (salles et plateformes) et nouvelles séries des prochaines semaines. */
export async function upcoming(region = 'FR', language = 'fr-FR') {
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const [movies, shows] = await Promise.allSettled([
    discover('movie', { region, 'primary_release_date.gte': day(1), 'primary_release_date.lte': day(75), with_release_type: '2|3|4', sort_by: 'popularity.desc' }, language, 2),
    discover('tv', { 'first_air_date.gte': day(1), 'first_air_date.lte': day(60), sort_by: 'popularity.desc', without_genres: '10767,10763,10766,10764' }, language),
  ]);
  return [...(movies.status === 'fulfilled' ? movies.value : []), ...(shows.status === 'fulfilled' ? shows.value : [])];
}
