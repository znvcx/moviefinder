// Mise en forme des réponses TMDB : une carte compacte (listes) et une fiche complète (page d'un titre).
import { genreKeys } from './genres.js';

const year = (d) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);

/** Carte compacte, commune aux films et aux séries. */
export function card(r, mediaHint) {
  const media = r.media_type === 'tv' || r.media_type === 'movie' ? r.media_type : mediaHint || (r.first_air_date !== undefined || r.name ? 'tv' : 'movie');
  const date = media === 'tv' ? r.first_air_date : r.release_date;
  return {
    media,
    id: r.id,
    title: (media === 'tv' ? r.name : r.title) || r.original_title || r.original_name || '',
    originalTitle: (media === 'tv' ? r.original_name : r.original_title) || '',
    year: year(date),
    date: date || null,
    overview: r.overview || '',
    poster: r.poster_path || null,
    backdrop: r.backdrop_path || null,
    genres: genreKeys(media, r.genre_ids || (r.genres || []).map((g) => g.id)),
    lang: r.original_language || null,
    countries: r.origin_country?.length ? r.origin_country : (r.production_countries || []).map((c) => c.iso_3166_1),
    vote: Math.round((r.vote_average || 0) * 10) / 10,
    votes: r.vote_count || 0,
    popularity: Math.round(r.popularity || 0),
    adult: !!r.adult,
  };
}

export const ref = (c) => `${c.media === 'tv' ? 't' : 'm'}${c.id}`;
export function parseRef(s) {
  const m = /^([mt])(\d{1,9})$/.exec(String(s || ''));
  return m ? { media: m[1] === 't' ? 'tv' : 'movie', id: Number(m[2]) } : null;
}

function trailerOf(videos) {
  const list = (videos?.results || []).filter((v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key || ''));
  const rank = (v) => (v.type === 'Trailer' ? 0 : v.type === 'Teaser' ? 1 : 2) + (v.official ? 0 : 0.5);
  list.sort((a, b) => rank(a) - rank(b) || (b.size || 0) - (a.size || 0));
  return list[0] ? { key: list[0].key, name: list[0].name, lang: list[0].iso_639_1 } : null;
}

function logoOf(images, lang) {
  const logos = (images?.logos || []).filter((l) => l.file_path && !l.file_path.endsWith('.svg'));
  const short = String(lang || 'fr').slice(0, 2);
  return (logos.find((l) => l.iso_639_1 === short) || logos.find((l) => l.iso_639_1 === 'en') || logos.find((l) => !l.iso_639_1))?.file_path || null;
}

function providersOf(wp, region) {
  const r = wp?.results?.[region];
  if (!r) return null;
  const list = (arr, n = 8) => (arr || []).slice(0, n).map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path }));
  return { link: /^https?:\/\//i.test(r.link || '') ? r.link : null, stream: list(r.flatrate, 20), free: list([...(r.free || []), ...(r.ads || [])], 12), rent: list(r.rent), buy: list(r.buy) };
}

/** Classification d'âge du pays demandé, sinon celle des États-Unis, avec le pays d'où elle vient. */
function certificationOf(d, media, region) {
  const pick = (list, get) => {
    for (const country of [region, 'US']) {
      const entry = list?.find((r) => r.iso_3166_1 === country);
      const cert = entry && String(get(entry) || '').trim();
      if (cert) return { cert, country };
    }
    return { cert: null, country: null };
  };
  return media === 'movie'
    ? pick(d.release_dates?.results, (r) => r.release_dates?.find((x) => x.certification?.trim())?.certification)
    : pick(d.content_ratings?.results, (r) => r.rating);
}

/** Fiche complète, depuis /movie/{id} ou /tv/{id} avec append_to_response. */
export function details(d, media, { region = 'FR', language = 'fr-FR' } = {}) {
  const base = card({ ...d, media_type: media }, media);
  const keywords = (d.keywords?.keywords || d.keywords?.results || []).map((k) => k.name);
  const crew = d.credits?.crew || [];
  const directors = media === 'tv' ? (d.created_by || []).map((p) => ({ id: p.id, name: p.name })) : crew.filter((p) => p.job === 'Director').map((p) => ({ id: p.id, name: p.name }));
  const cast = (d.aggregate_credits?.cast || d.credits?.cast || []).slice(0, 15).map((p) => ({
    id: p.id,
    name: p.name,
    character: p.character || p.roles?.[0]?.character || '',
    profile: p.profile_path || null,
  }));
  const countries = media === 'tv' ? [...new Set([...(d.origin_country || []), ...(d.production_countries || []).map((c) => c.iso_3166_1)])] : (d.production_countries || []).map((c) => c.iso_3166_1);
  const recs = [...(d.recommendations?.results || []), ...(d.similar?.results || [])];
  const seen = new Set();
  const cert = certificationOf(d, media, region);
  const providers = providersOf(d['watch/providers'], region);
  return {
    ...base,
    countries,
    tagline: d.tagline || '',
    runtime: media === 'tv' ? d.episode_run_time?.[0] || d.last_episode_to_air?.runtime || null : d.runtime || null,
    seasons: d.number_of_seasons || null,
    seasonList: media === 'tv' ? (d.seasons || []).filter((s) => s.season_number > 0).map((s) => ({ n: s.season_number, episodes: s.episode_count || 0, date: s.air_date || null })) : [],
    episodes: d.number_of_episodes || null,
    status: d.status || null,
    inProduction: !!d.in_production,
    lastYear: media === 'tv' ? year(d.last_air_date) : null,
    genreNames: (d.genres || []).map((g) => g.name),
    keywords,
    directors,
    cast,
    companies: (d.production_companies || []).slice(0, 4).map((c) => c.name),
    networks: (d.networks || []).slice(0, 3).map((n) => n.name),
    trailer: trailerOf(d.videos),
    logo: logoOf(d.images, language),
    providers,
    // Plateformes où le titre est inclus (abonnement, gratuit, avec pub) dans le pays de la personne.
    streamIds: providers ? [...new Set([...providers.stream, ...providers.free].map((p) => p.id))] : [],
    certification: cert.cert,
    certCountry: cert.country,
    collection: d.belongs_to_collection?.id ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name || '' } : null,
    imdb: d.external_ids?.imdb_id || d.imdb_id || null,
    homepage: /^https?:\/\//.test(d.homepage || '') ? d.homepage : null,
    recommendations: recs
      .map((r) => card(r, media))
      .filter((c) => c.poster && !seen.has(`${c.media}:${c.id}`) && seen.add(`${c.media}:${c.id}`))
      .slice(0, 18),
  };
}

/** Données gardées en base pour la bibliothèque et le profil de goût (sans la liste des recommandations). */
export function stored(full) {
  const { recommendations, providers, streamIds, trailer, overview, ...rest } = full;
  return { ...rest, overview: (overview || '').slice(0, 600), cast: (rest.cast || []).slice(0, 6) };
}
