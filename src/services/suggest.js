import { ratingWeight } from '../../public/js/score.js';
// Sélection immédiate, sans IA ni coût : sert à « Choisis pour moi » et au match à plusieurs.
import { pool } from '../lib/util.js';
import { getDetails, recommendationsOf, trending, popular, topRated } from '../tmdb/api.js';
import { ref } from '../tmdb/normalize.js';
import { ageAllowed } from '../tmdb/certs.js';
import { groupScore } from '../reco/taste.js';
import { userProviders } from '../routes/auth.js';
import { limitHits } from './limits.js';
import { userCtx } from './marks.js';

const bayes = (c) => (c.vote * c.votes + 6.6 * 150) / (c.votes + 150);

async function candidates(profile, media, language) {
  const profiles = [profile, ...(profile.companions || [])];
  const out = new Map();
  const add = (c, bonus = 0) => {
    if (!c?.poster || (media !== 'any' && c.media !== media)) return;
    const k = ref(c);
    const cur = out.get(k) || { c: { ...c, ref: k }, bonus: 0 };
    cur.bonus += bonus;
    out.set(k, cur);
  };
  // Ce que chacun a mis de côté compte le plus, puis ce qui ressemble à ce qu'il a aimé.
  for (const p of profiles) for (const m of p.lists.watchlist.slice(0, 40)) if (m.title) add({ ...m.title, media: m.media, id: m.tmdb_id }, 1.6);
  const anchors = profiles.flatMap((p) => [...p.lists.loved, ...p.lists.liked].slice(0, 4));
  const recs = await pool(anchors, 4, (m) => recommendationsOf(m.media, m.tmdb_id, language));
  recs.forEach((list, i) => {
    if (Array.isArray(list)) for (const c of list) add(c, 0.2 + ratingWeight(anchors[i].rating) * 0.2);
  });
  const kinds = media === 'any' ? ['movie', 'tv'] : [media];
  const broad = await Promise.allSettled([trending(language), ...kinds.flatMap((k) => [popular(k, language), topRated(k, language)])]);
  for (const r of broad) if (r.status === 'fulfilled') for (const c of r.value) add(c);
  return [...out.values()];
}

/**
 * Jusqu'à n fiches qui respectent les contraintes, les plus adaptées d'abord. Le hasard évite
 * de toujours reproposer les mêmes. maxMinutes : durée du film, ou d'un épisode pour une série.
 */
export async function suggest({ user, context, media = 'any', maxMinutes = null, skip = new Set(), n = 1 }) {
  const { profile, maxAge, limits } = context;
  const { language, region } = userCtx(user);
  const mine = new Set(userProviders(user));
  const today = new Date().toISOString().slice(0, 10);
  const scored = (await candidates(profile, media, language))
    .filter(({ c }) => !profile.seen.has(c.ref) && !profile.disliked.has(c.ref) && !skip.has(c.ref) && !(c.date && c.date > today))
    .map(({ c, bonus }) => ({ c, s: groupScore(c, profile) * 2.5 + (bayes(c) - 6.6) * 0.8 + Math.min(bonus, 3) + Math.random() * 0.9 }))
    .sort((a, b) => b.s - a.s);
  const out = [];
  const batch = Math.max(12, n + 6);
  for (let start = 0; start < scored.length && out.length < n && start < batch * 4; start += batch) {
    const part = scored.slice(start, start + batch);
    const full = await pool(part, 8, ({ c }) => getDetails(c.media, c.id, { language, region }));
    full.forEach((d, i) => {
      if (out.length >= n || !d || d instanceof Error) return;
      if (d.adult || !ageAllowed(d, maxAge) || limitHits(d, limits).length) return;
      if (d.date && d.date > today) return;
      if (maxMinutes && (!d.runtime || d.runtime > maxMinutes + 5)) return;
      const onMine = [...(d.providers?.stream || []), ...(d.providers?.free || [])].filter((p) => mine.has(p.id));
      out.push({ d: { ...d, ref: part[i].c.ref }, onMine });
    });
  }
  return out;
}

/** Ce qu'une carte de sélection garde. */
export const suggestionItem = ({ d, onMine }) => ({
  ref: d.ref,
  media: d.media,
  id: d.id,
  title: d.title,
  year: d.year,
  lastYear: d.lastYear,
  poster: d.poster,
  backdrop: d.backdrop,
  genres: d.genres,
  countries: (d.countries || []).slice(0, 2),
  runtime: d.runtime,
  seasons: d.seasons,
  vote: d.vote,
  votes: d.votes,
  overview: d.overview,
  trailer: d.trailer?.key || null,
  onMine: [...new Map(onMine.map((p) => [p.id, { id: p.id, name: p.name }])).values()].slice(0, 3),
});
