import { band, ratingWeight, LIKED, DISLIKED } from '../../public/js/score.js';
// Profil de goût : les coups de cœur de la personne, ce qu'elle a aimé, détesté, vu ou mis de côté, résumé en affinités.
import { q } from '../db/index.js';
import { cleanText, jsonParse, promptText, truncate } from '../lib/util.js';
import { genreLabel } from '../tmdb/genres.js';

const refOf = (media, id) => `${media === 'tv' ? 't' : 'm'}${id}`;

export function loadMarks(userId) {
  return q
    .all(
      `SELECT m.*, t.data FROM marks m LEFT JOIN titles t ON t.media = m.media AND t.tmdb_id = m.tmdb_id
       WHERE m.user_id = ? ORDER BY m.updated_at DESC`,
      userId
    )
    .map((r) => ({ ...r, ref: refOf(r.media, r.tmdb_id), title: jsonParse(r.data, null) }));
}

function bump(map, key, w) {
  if (key == null || key === '') return;
  map.set(key, (map.get(key) || 0) + w);
}

/** Affinités normalisées dans [-1, 1] pour une dimension. */
function normalize(map) {
  const max = Math.max(1, ...[...map.values()].map((v) => Math.abs(v)));
  return new Map([...map].map(([k, v]) => [k, v / max]));
}

/**
 * watchlist : false pour le profil d'un compagnon. Sa liste « à voir » reste privée : elle ne sert
 * ni de candidats ni d'affinités dans une séance lancée par quelqu'un d'autre.
 */
export function buildProfile(userId, note = '', { watchlist = true } = {}) {
  const marks = loadMarks(userId).map((m) => (watchlist || !m.watchlist ? m : { ...m, watchlist: 0 }));
  const dims = { genres: new Map(), countries: new Map(), keywords: new Map(), people: new Map(), decades: new Map() };
  const excluded = new Set();
  const seen = new Set();
  const disliked = new Set();
  const lists = { loved: [], liked: [], disliked: [], watchlist: [] };
  for (const m of marks) {
    if (m.seen) seen.add(m.ref);
    const level = band(m.rating);
    if (level === 'disliked' || m.hidden) disliked.add(m.ref);
    if (m.seen || m.rating != null || m.hidden) excluded.add(m.ref);
    if (level && level !== 'mixed') lists[level].push(m);
    if (m.watchlist) lists.watchlist.push(m);
    const w = m.rating != null ? ratingWeight(m.rating) : m.watchlist ? 0.6 : m.seen ? 0.25 : m.hidden ? -0.6 : 0;
    const t = m.title;
    if (!w || !t) continue;
    for (const g of t.genres || []) bump(dims.genres, g, w);
    for (const c of (t.countries || []).slice(0, 2)) bump(dims.countries, c, w * 0.8);
    for (const k of (t.keywords || []).slice(0, 12)) bump(dims.keywords, k.toLowerCase(), w * 0.6);
    for (const p of [...(t.directors || []).slice(0, 2), ...(t.cast || []).slice(0, 4)]) bump(dims.people, p.id, w * 0.7);
    if (t.year) bump(dims.decades, Math.floor(t.year / 10) * 10, w * 0.5);
  }
  const affinity = Object.fromEntries(Object.entries(dims).map(([k, v]) => [k, normalize(v)]));
  // Une série commencée (ou abandonnée) n'est plus à proposer.
  for (const p of q.all('SELECT tmdb_id FROM progress WHERE user_id = ?', userId)) {
    seen.add(`t${p.tmdb_id}`);
    excluded.add(`t${p.tmdb_id}`);
  }
  for (const list of [lists.loved, lists.liked]) list.sort((a, b) => b.rating - a.rating);
  const rated = marks.filter((m) => m.rating != null).length;
  return { marks, affinity, raw: dims, excluded, seen, disliked, lists, rated, note: cleanText(note, 800) };
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Accord d'un titre avec le profil, dans [-1, 1] environ. Les dimensions sans information ne comptent pas.
 * item peut être une carte (genres, pays) ou une fiche complète (mots-clés, personnes).
 */
export function tasteScore(item, profile) {
  if (!profile || profile.rated + profile.lists.watchlist.length < 2) return 0;
  const a = profile.affinity;
  const parts = [];
  const g = (item.genres || []).map((x) => a.genres.get(x) || 0);
  if (g.length) parts.push([0.4, avg(g) + Math.min(...g) * 0.3]);
  const c = (item.countries || []).slice(0, 2).map((x) => a.countries.get(x) || 0);
  if (c.length) parts.push([0.15, Math.max(...c)]);
  const k = (item.keywords || []).map((x) => a.keywords.get(x.toLowerCase()) || 0).filter(Boolean);
  if (k.length) parts.push([0.25, Math.max(-1, Math.min(1, k.reduce((s, v) => s + v, 0) / 2))]);
  const p = [...(item.directors || []), ...(item.cast || []).slice(0, 5)].map((x) => a.people.get(x.id) || 0).filter(Boolean);
  if (p.length) parts.push([0.2, Math.max(...p)]);
  if (item.year) parts.push([0.05, a.decades.get(Math.floor(item.year / 10) * 10) || 0]);
  const wsum = parts.reduce((s, [w]) => s + w, 0);
  return wsum ? parts.reduce((s, [w, v]) => s + w * v, 0) / wsum : 0;
}

/**
 * Accord à plusieurs : la moyenne compte, mais celui qui aimerait le moins pèse aussi.
 * Sans compagnons, c'est l'accord de la personne.
 */
export function groupScore(item, profile) {
  const own = tasteScore(item, profile);
  if (!profile?.companions?.length) return own;
  const all = [own, ...profile.companions.map((p) => tasteScore(item, p))];
  return avg(all) * 0.6 + Math.min(...all) * 0.4;
}

const top = (map, n, label = (k) => k) =>
  [...map]
    .filter(([, v]) => v > 0)
    .sort((x, y) => y[1] - x[1])
    .slice(0, n)
    .map(([k]) => label(k));
const bottom = (map, n, label = (k) => k) =>
  [...map]
    .filter(([, v]) => v < 0)
    .sort((x, y) => x[1] - y[1])
    .slice(0, n)
    .map(([k]) => label(k));

const titleLine = (m) => {
  if (!m.title) return null;
  const title = promptText(m.title.title, 120);
  return title ? `${title}${m.title.year ? ` (${m.title.year})` : ''}` : null;
};

/** Profil résumé pour l'IA : quelques lignes, pas plus de ~250 mots. */
export function profileText(profile) {
  if (!profile) return '';
  const lines = [];
  const names = (arr, n) => arr.map((m) => {
    const line = titleLine(m);
    return line && `${line} · ${m.rating}/10`;
  }).filter(Boolean).slice(0, n).join('; ');
  if (profile.lists.loved.length) lines.push(`Loved: ${names(profile.lists.loved, 15)}`);
  if (profile.lists.liked.length) lines.push(`Liked: ${names(profile.lists.liked, 12)}`);
  if (profile.lists.disliked.length) lines.push(`Disliked: ${names(profile.lists.disliked, 10)}`);
  const mixed = profile.marks.filter((m) => band(m.rating) === 'mixed');
  if (mixed.length) lines.push('Mixed: ' + names(mixed, 6));
  const likedGenres = top(profile.raw.genres, 5, genreLabel);
  const dislikedGenres = bottom(profile.raw.genres, 3, genreLabel);
  if (likedGenres.length) lines.push(`Favourite genres: ${likedGenres.join(', ')}`);
  if (dislikedGenres.length) lines.push(`Genres they tend to dislike: ${dislikedGenres.join(', ')}`);
  const countries = top(profile.raw.countries, 4).map((c) => promptText(c, 16)).filter(Boolean);
  if (countries.length) lines.push(`Countries they enjoy: ${countries.join(', ')}`);
  const kws = top(profile.raw.keywords, 8).map((k) => promptText(k, 50)).filter(Boolean);
  if (kws.length) lines.push(`Recurring themes they like: ${kws.join(', ')}`);
  if (profile.note) {
    const note = truncate(cleanText(String(profile.note).replace(/[\r\n]+/g, ' '), 800).replace(/"/g, "'"), 400);
    if (note) lines.push(`In their own words: "${note}"`);
  }
  // Ce que les recherches précédentes ont donné, une fois les titres vus : de quoi corriger le tir.
  if (profile.feedback?.hits.length) {
    const hits = profile.feedback.hits.slice(0, 8).map((h) => promptText(h, 130)).filter(Boolean);
    if (hits.length) lines.push(`Earlier suggestions they then watched and enjoyed: ${hits.join('; ')}`);
  }
  if (profile.feedback?.misses.length) {
    const misses = profile.feedback.misses.slice(0, 8).map((h) => promptText(h, 130)).filter(Boolean);
    if (misses.length) lines.push(`Earlier suggestions they then watched and disliked (avoid what made these miss): ${misses.join('; ')}`);
  }
  return lines.join('\n');
}

/** Ce que la personne a déjà vu (titres), pour que l'IA ne le propose pas. */
export function seenText(profile, n = 40) {
  const out = profile.marks
    .filter((m) => m.seen || m.rating != null || m.hidden)
    .map(titleLine)
    .filter(Boolean)
    .slice(0, n)
    .join('; ');
  return truncate(out, 2400);
}

/** Résumé lisible pour la page « Mes goûts ». */
export function profileSummary(profile) {
  const dim = (map, n, label) =>
    [...map]
      .sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
      .slice(0, n)
      .map(([k, v]) => ({ key: String(k), label: label ? label(k) : String(k), value: Math.round(v * 100) / 100 }));
  return {
    rated: profile.rated,
    seen: profile.seen.size,
    watchlist: profile.lists.watchlist.length,
    genres: dim(profile.raw.genres, 10, genreLabel),
    countries: dim(profile.raw.countries, 8),
    decades: [...profile.raw.decades].sort((x, y) => x[0] - y[0]).map(([k, v]) => ({ key: String(k), label: `${k}`, value: Math.round(v * 100) / 100 })),
    keywords: top(profile.raw.keywords, 14),
  };
}

/** Titres proposés par les recherches passées, puis vus et notés : réussites et ratés. */
export function suggestionFeedback(userId, profile) {
  const byRef = new Map(profile.marks.map((m) => [m.ref, m]));
  const hits = [];
  const misses = [];
  const seen = new Set();
  for (const s of q.all('SELECT results FROM searches WHERE user_id = ? ORDER BY id DESC LIMIT 40', userId)) {
    for (const it of jsonParse(s.results, {}).items || []) {
      const m = byRef.get(it.ref);
      if (!m || m.rating === null || seen.has(it.ref)) continue;
      seen.add(it.ref);
      const line = `${it.title}${it.year ? ` (${it.year})` : ''} · ${m.rating}/10`;
      if (m.rating >= LIKED) hits.push(line);
      else if (m.rating <= DISLIKED) misses.push(line);
    }
  }
  return { hits, misses };
}
