// Addon Stremio : les rangées de MovieFinder (pour toi, à voir, listes, recherches) affichées dans Stremio.
// Stremio n'a pas la session de la personne : chaque compte a une adresse d'installation qui porte un jeton secret
// (services/stremio.js). Les titres sont désignés par leur identifiant IMDb : Stremio affiche lui-même la fiche et
// les addons de lecture de la personne trouvent les sources. Sur chaque fiche, l'addon ajoute deux liens (« à voir »,
// « je l'ai vu ») qui ouvrent une petite page de MovieFinder : ce qu'on regarde dans Stremio nourrit ainsi les goûts.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DISLIKED, MAX, isRating, legacyRating } from '../../public/js/score.js';
import { Router } from 'express';
import { config } from '../config.js';
import { q, now } from '../db/index.js';
import { jsonParse, norm, pool, truncate, cleanText } from '../lib/util.js';
import { rateLimit } from '../lib/auth.js';
import { getSetting } from '../services/settings.js';
import { userCtx, writeMark, markOf } from '../services/marks.js';
import { filterForAge, isLimited } from '../services/parental.js';
import { userOfToken, onTokenChange, publicBase, touchStremio } from '../services/stremio.js';
import { userProviders } from './auth.js';
import { homeData } from './catalog.js';
import { runSearch } from '../reco/pipeline.js';
import { heuristicIntent } from '../reco/intent.js';
import { getDetails, quickSearch, findByImdb } from '../tmdb/api.js';
import { parseRef } from '../tmdb/normalize.js';
import { ageAllowed } from '../tmdb/certs.js';
import { genreLabel } from '../tmdb/genres.js';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

export const router = Router();

const PAGE = 100;
const MINUTE = 60_000;
const MEDIA = { movie: 'movie', series: 'tv' };
// Temps laissé à la frappe : certaines versions de Stremio cherchent pendant qu'on tape.
const SETTLE_MS = 1500;
// Une même demande déjà faite (dans l'application ou dans Stremio) est reprise telle quelle pendant ce délai.
const REUSE_DAYS = 3;

// ---------------------------------------------------------------- mémoire courte

// L'accueil Stremio demande toutes ses rangées d'un coup : un calcul en cours est partagé, puis gardé un moment.
const MEMO_MAX = 1000;
const memo = new Map();
const peek = (key) => {
  const hit = memo.get(key);
  return hit && hit.until > Date.now() ? hit.value : null;
};
/**
 * Calcul partagé et gardé ttlMs. Un échec n'est pas gardé ; un résultat que isKept refuse (recherche sans résultat)
 * n'est gardé que RETRY_GRACE_MS, le temps que le second catalogue de Stremio reprenne le même calcul.
 * Une entrée n'est retirée que si elle porte encore ce calcul : un remplaçant plus récent reste.
 */
const RETRY_GRACE_MS = 15_000;
function remember(key, ttlMs, fn, isKept = () => true) {
  const hit = peek(key);
  if (hit) return hit;
  const mine = () => memo.get(key)?.value === value;
  const value = Promise.resolve()
    .then(fn)
    .then((result) => {
      if (!isKept(result) && mine()) memo.get(key).until = Math.min(memo.get(key).until, Date.now() + RETRY_GRACE_MS);
      return result;
    })
    .catch((err) => {
      if (mine()) memo.delete(key);
      throw err;
    });
  memo.delete(key);
  memo.set(key, { until: Date.now() + ttlMs, value });
  // Borne : les entrées les plus anciennes partent en premier (ordre d'insertion).
  while (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
  return value;
}
const forget = (userId) => {
  for (const k of memo.keys()) if (k.startsWith(`${userId}|`)) memo.delete(k);
};
onTokenChange(forget);

// Dernière recherche tapée par compte, pour ne lancer que la phrase finale.
const typing = new Map();
setInterval(() => {
  const t = Date.now();
  for (const [k, v] of memo) if (v.until <= t) memo.delete(k);
  for (const [k, v] of typing) if (v.at < t - MINUTE) typing.delete(k);
}, 10 * MINUTE).unref();

// ---------------------------------------------------------------- titres → fiches Stremio

const image = (p, size) => (p ? `${config.tmdbImages}/${size}${p}` : undefined);
const yearsOf = (it) => (!it.year ? undefined : it.media === 'tv' && it.lastYear && it.lastYear !== it.year ? `${it.year}-${it.lastYear}` : String(it.year));

function metaOf(it, imdb) {
  const pitch = [it.hook, it.pitch].filter(Boolean).join(' · ');
  return {
    id: imdb,
    type: it.media === 'tv' ? 'series' : 'movie',
    name: it.title,
    poster: image(it.poster, 'w342'),
    posterShape: 'poster',
    background: image(it.backdrop, 'w1280'),
    description: truncate(pitch || it.overview || '', 500) || undefined,
    releaseInfo: yearsOf(it),
    genres: (it.genres || []).map(genreLabel),
  };
}

/**
 * Identifiants IMDb des titres : pris sur l'élément s'il le porte, sinon lus en une requête dans les fiches résumées,
 * sinon sur la fiche TMDB (en cache, et gardée en base ensuite). null : le titre n'a pas d'identifiant IMDb.
 */
async function imdbIds(list, media, user) {
  const ids = new Map(list.filter((it) => it.imdb !== undefined).map((it) => [it.id, it.imdb || null]));
  const ask = list.filter((it) => !ids.has(it.id)).map((it) => it.id);
  if (ask.length) {
    const rows = q.all(
      `SELECT tmdb_id, json_extract(data, '$.imdb') AS imdb, json_type(data, '$.imdb') AS kind FROM titles
       WHERE media = ? AND tmdb_id IN (SELECT value FROM json_each(?))`,
      media,
      JSON.stringify(ask)
    );
    for (const r of rows) if (r.kind) ids.set(r.tmdb_id, r.imdb || null);
  }
  const missing = list.filter((it) => !ids.has(it.id));
  const found = await pool(missing, 6, (it) => getDetails(media, it.id, userCtx(user)));
  missing.forEach((it, i) => ids.set(it.id, found[i]?.imdb || null));
  return ids;
}

/** Titres du type demandé, convertis en fiches Stremio ; ceux sans identifiant IMDb sont laissés de côté. */
async function metasOf(items, type, user) {
  const media = MEDIA[type];
  const list = items.filter((it) => it && it.media === media && Number.isInteger(it.id));
  const ids = await imdbIds(list, media, user);
  const seen = new Set();
  const metas = [];
  for (const it of list) {
    const imdb = ids.get(it.id);
    if (typeof imdb !== 'string' || !/^tt\d{5,10}$/.test(imdb) || seen.has(imdb)) continue;
    seen.add(imdb);
    metas.push(metaOf(it, imdb));
  }
  return metas;
}

// ---------------------------------------------------------------- sources des rangées

const storedItems = (rows) => rows.map((r) => ({ ...jsonParse(r.data, {}), media: r.media, id: r.tmdb_id }));

const home = (user) => remember(`${user.id}|home`, 20 * MINUTE, () => homeData(user, { withHero: false }));
const homeRow = (id) => ({ get: async (user) => (await home(user)).rows.find((r) => r.id === id)?.items || [], maxAge: 1800 });

const watchlist = (user, media, skip) =>
  storedItems(
    q.all(
      `SELECT m.media, m.tmdb_id, t.data FROM marks m JOIN titles t ON t.media = m.media AND t.tmdb_id = m.tmdb_id
       WHERE m.user_id = ? AND m.watchlist = 1 AND m.media = ? ORDER BY m.updated_at DESC LIMIT ? OFFSET ?`,
      user.id,
      media,
      PAGE,
      skip
    )
  );

const listContent = (uuid) => (user, media, skip) =>
  storedItems(
    q.all(
      `SELECT i.media, i.tmdb_id, t.data FROM lists l JOIN list_items i ON i.list_id = l.id
       JOIN titles t ON t.media = i.media AND t.tmdb_id = i.tmdb_id
       WHERE l.uuid = ? AND l.user_id = ? AND i.media = ? ORDER BY i.added_at DESC LIMIT ? OFFSET ?`,
      uuid,
      user.id,
      media,
      PAGE,
      skip
    )
  );

const lastSearch = (user) => jsonParse(q.one('SELECT results FROM searches WHERE user_id = ? ORDER BY id DESC LIMIT 1', user.id)?.results, {}).items || [];

// ---------------------------------------------------------------- recherche IA depuis Stremio

/** Forme comparable d'une phrase : minuscules, sans accents ni ponctuation. */
const plain = (s) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * La phrase décrit-elle une envie (plutôt qu'un titre ou un début de frappe) ? Trois mots au moins, ou un indice
 * que l'analyse simple reconnaît (genre, pays, époque, « comme… »). Sans IA ni réseau.
 */
function describesAWish(prompt) {
  if (plain(prompt).split(' ').length >= 3) return true;
  const h = heuristicIntent(prompt);
  return !!(h.genres.length || h.excludeGenres.length || h.countries.length || h.yearFrom || h.yearTo || h.similarTo.length || h.media !== 'any' || h.popularity !== 'any');
}

/** La phrase est-elle exactement le titre d'un film, d'une série ou le nom d'une personne ? (TMDB, sans IA.) */
async function isAName(prompt, language) {
  const p = plain(prompt);
  const hits = await quickSearch(prompt, language).catch(() => []);
  return hits.some((h) => plain(h.title) === p || (h.originalTitle && plain(h.originalTitle) === p));
}

/** Résultats d'une même demande faite récemment (dans l'application ou dans Stremio), s'il y en a. */
function recentSame(user, prompt) {
  const p = plain(prompt);
  const rows = q.all('SELECT prompt, results FROM searches WHERE user_id = ? AND parent_id IS NULL AND created_at > ? ORDER BY id DESC LIMIT 50', user.id, now(-REUSE_DAYS * 24 * 60 * MINUTE));
  const items = jsonParse(rows.find((r) => plain(r.prompt) === p)?.results, {}).items;
  if (!items?.length) return null;
  // Ce qui a été vu ou écarté depuis n'est pas reproposé.
  const done = new Set(q.all('SELECT media, tmdb_id FROM marks WHERE user_id = ? AND (seen = 1 OR rating <= ? OR hidden = 1)', user.id, DISLIKED).map((m) => `${m.media}:${m.tmdb_id}`));
  return items.filter((it) => !done.has(`${it.media}:${it.id}`));
}

/** Note ce qui vient d'être tapé, avant tout retour anticipé : une attente plus ancienne devient caduque. */
const noteTyping = (userId, key) => typing.set(userId, { key, at: Date.now() });

/** Laisse finir la frappe : vrai si personne n'a tapé autre chose entre-temps. */
async function settled(userId, key) {
  await new Promise((r) => setTimeout(r, SETTLE_MS));
  return typing.get(userId)?.key === key;
}

/**
 * Recherche tapée dans la barre de Stremio. Stremio sert déjà les titres : l'IA n'est appelée que pour une envie
 * décrite, une fois la frappe finie, et jamais deux fois pour la même phrase. Stremio interroge les catalogues films
 * et séries en même temps : une seule recherche est lancée, chacun en prend sa part. Elle rejoint l'historique.
 */
async function stremioSearch(user, raw) {
  // Coupée dans les réglages : vaut aussi pour un addon installé avant, qui propose encore la recherche.
  if (!user.stremio_search) return [];
  const prompt = cleanText(raw, 600);
  const key = `${user.id}|search|${plain(prompt)}`;
  noteTyping(user.id, key);
  const known = peek(key);
  if (known) return known;
  if (plain(prompt).length < 4 || !describesAWish(prompt)) return [];
  if (!(await settled(user.id, key))) return [];
  // Pendant l'attente, l'addon a pu être désactivé, la recherche coupée ou l'adresse renouvelée.
  const fresh = q.one('SELECT * FROM users WHERE id = ? AND disabled = 0', user.id);
  if (!fresh || !fresh.stremio_search || !fresh.stremio_token || fresh.stremio_token !== user.stremio_token) return [];
  user = fresh;
  return remember(key, 60 * MINUTE, async () => {
    const reused = recentSame(user, prompt);
    if (reused) return reused;
    if (await isAName(prompt, userCtx(user).language)) return [];
    rateLimit(`search:${user.id}`, 30, 10 * MINUTE, 'Beaucoup de recherches en peu de temps.');
    const id = await runSearch({ user, prompt, media: 'any', mode: 'new' });
    return jsonParse(q.one('SELECT results FROM searches WHERE uuid = ?', id)?.results, {}).items || [];
  }, (items) => items.length > 0);
}

// ---------------------------------------------------------------- catalogues

/**
 * Rangées de l'accueil Stremio. get(user, media, skip, extra) renvoie des titres ; paged : la rangée a une suite
 * (Stremio demande la page suivante avec skip) ; maxAge : durée de garde côté Stremio, en secondes.
 */
const ROWS = [
  { id: 'for-you', name: 'Pour toi', types: ['movie', 'series'], ...homeRow('for-you') },
  { id: 'watchlist', name: 'À voir', types: ['movie', 'series'], get: watchlist, paged: true, maxAge: 300 },
  { id: 'on-mine', name: 'Sur tes plateformes', types: ['movie', 'series'], ...homeRow('on-mine'), when: (u) => userProviders(u).length > 0 },
  { id: 'last-search', name: 'Dernière recherche', types: ['movie', 'series'], get: lastSearch, maxAge: 300 },
  { id: 'gems', name: 'Pépites méconnues', types: ['movie'], ...homeRow('gems') },
];
// Plusieurs personnes peuvent installer leur addon sur un même compte Stremio (la télé du salon) : le nom de l'addon,
// des rangées et des liens dit à qui ils sont.
const addonName = (user) => `${getSetting('instanceName') || 'MovieFinder'} · ${user.name}`;
const ROW_BY_ID = new Map(ROWS.map((r) => [`mf.${r.id}`, r]));
const LIST_PREFIX = 'mf.list.';
const SEARCH_ID = 'mf.search';

/** Ce que sert un identifiant de catalogue : une rangée fixe, une liste personnelle, ou la recherche. */
function sourceOf(id) {
  if (ROW_BY_ID.has(id)) return ROW_BY_ID.get(id);
  if (id.startsWith(LIST_PREFIX) && /^[\w-]{1,40}$/.test(id.slice(LIST_PREFIX.length))) return { get: listContent(id.slice(LIST_PREFIX.length)), paged: true, maxAge: 300 };
  if (id === SEARCH_ID) return { get: (user, _media, _skip, extra) => stremioSearch(user, extra.search), maxAge: 3600 };
  return null;
}

function manifest(user, req) {
  const instance = getSetting('instanceName') || 'MovieFinder';
  const label = (name) => `${user.name} · ${name}`;
  const skip = [{ name: 'skip' }];
  const catalogs = [];
  for (const row of ROWS) {
    if (row.when && !row.when(user)) continue;
    for (const type of row.types) catalogs.push({ type, id: `mf.${row.id}`, name: label(row.name), extra: row.paged ? skip : [] });
  }
  // Listes personnelles : une rangée par liste et par type présent dans la liste.
  const lists = q.all(
    `SELECT l.uuid, l.name, SUM(i.media = 'movie') AS movies, SUM(i.media = 'tv') AS shows FROM lists l
     JOIN list_items i ON i.list_id = l.id WHERE l.user_id = ? GROUP BY l.id ORDER BY l.updated_at DESC LIMIT 30`,
    user.id
  );
  for (const l of lists) {
    if (l.movies) catalogs.push({ type: 'movie', id: LIST_PREFIX + l.uuid, name: label(l.name), extra: skip });
    if (l.shows) catalogs.push({ type: 'series', id: LIST_PREFIX + l.uuid, name: label(l.name), extra: skip });
  }
  if (user.stremio_search) for (const type of ['movie', 'series']) catalogs.push({ type, id: SEARCH_ID, name: label('Recherche'), extra: [{ name: 'search', isRequired: true }] });

  // Un identifiant propre à l'instance et au compte : deux serveurs, ou deux personnes d'un même serveur, installés
  // dans le même Stremio ne se confondent pas. Il ne change pas quand on renouvelle l'adresse.
  const own = crypto.createHash('sha256').update(`${publicBase(req)}|${user.uuid}`).digest('hex').slice(0, 10);
  return {
    id: `community.moviefinder.${own}`,
    version: pkg.version,
    name: addonName(user),
    description: `Les suggestions de ${instance} pour ${user.name} : d'après tes goûts, ta liste « à voir », tes listes et tes recherches.${user.stremio_search ? " Décris une envie dans la recherche de Stremio (« un thriller coréen pas trop violent ») pour la confier à l'IA." : ''}`,
    logo: `${publicBase(req)}/favicon.svg`,
    resources: ['catalog', 'stream'],
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
    catalogs,
    behaviorHints: { configurable: false, configurationRequired: false },
  };
}

// ---------------------------------------------------------------- routes

// Stremio (application et version web) lit l'addon depuis une autre origine, sans cookie.
router.use((req, res, next) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Referrer-Policy': 'no-referrer' });
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Lecture seule.' });
  rateLimit(`stremio:${req.ip}`, 240, MINUTE, 'Trop de requêtes.');
  next();
});

// Le compte est retrouvé une fois par requête, d'après le jeton de l'adresse.
router.param('token', (req, res, next, token) => {
  req.user = userOfToken(token);
  if (!req.user) return res.status(404).json({ error: "Adresse d'addon inconnue : réinstalle-le depuis les réglages de MovieFinder." });
  touchStremio(req.user);
  next();
});

/** Paramètres de la fin d'adresse (search=…&skip=…), lus bruts : la recherche peut contenir « & » encodé. */
function extraOf(req) {
  const m = /\/catalog\/[^/]+\/[^/]+\/([^/]+)\.json$/.exec(req.originalUrl.split('?')[0]);
  const out = {};
  for (const part of m ? m[1].split('&') : []) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    try {
      out[decodeURIComponent(part.slice(0, at))] = decodeURIComponent(part.slice(at + 1));
    } catch {}
  }
  return out;
}

router.get('/:token/manifest.json', (req, res) => {
  res.set('Cache-Control', 'private, no-cache');
  res.json(manifest(req.user, req));
  warm(req.user);
});

/**
 * Prépare l'accueil Stremio en arrière-plan dès la lecture du manifeste (installation, démarrage de Stremio) :
 * les rangées et les identifiants IMDb de leurs titres sont prêts quand Stremio les demande.
 */
function warm(user) {
  if (peek(`${user.id}|home`)) return;
  home(user)
    .then(async (h) => {
      for (const row of h.rows) for (const type of Object.keys(MEDIA)) await metasOf(row.items, type, user);
    })
    .catch(() => {});
}

async function catalog(req, res) {
  const user = req.user;
  const media = MEDIA[req.params.type];
  const source = media && sourceOf(String(req.params.id));
  if (!source) return res.json({ metas: [] });
  const extra = extraOf(req);
  const skip = Math.max(0, Math.min(10_000, Number.parseInt(extra.skip, 10) || 0));
  let metas = [];
  try {
    // Rangée sans suite : la page suivante est vide.
    let items = skip && !source.paged ? [] : await source.get(user, media, skip, extra);
    // Les résultats gardés en mémoire ou repris de l'historique peuvent précéder un changement d'âge limite.
    if (isLimited(user)) items = await filterForAge(items, user);
    metas = await metasOf(items, req.params.type, user);
  } catch (err) {
    if (!err.status || err.status >= 500) console.error('[stremio]', err);
    return res.json({ metas: [], cacheMaxAge: 0 });
  }
  // Réponse vide (liste encore vide, début de frappe) : rien n'est gardé, la prochaine demande refait le calcul.
  const maxAge = metas.length ? source.maxAge : 0;
  res.set('Cache-Control', maxAge ? `private, max-age=${Math.min(maxAge, 300)}` : 'no-store');
  res.json({ metas, cacheMaxAge: maxAge, staleRevalidate: maxAge ? 3600 : 0, staleError: 24 * 3600 });
}

router.get('/:token/catalog/:type/:id.json', catalog);
router.get('/:token/catalog/:type/:id/:extra.json', catalog);

// ---------------------------------------------------------------- actions sur les fiches Stremio

const refOf = (t) => `${t.media === 'tv' ? 't' : 'm'}${t.id}`;
const actUrl = (req, ref, action, query = '') => `${publicBase(req)}/stremio/${req.params.token}/act/${ref}/${action}${query}`;

/**
 * Deux « sources » de plus sur la fiche d'un titre dans Stremio : l'ajouter à « à voir » (ou l'en retirer),
 * et dire qu'on l'a vu, avec son avis. Elles ouvrent une page de MovieFinder dans le navigateur.
 */
router.get('/:token/stream/:type/:id.json', async (req, res) => {
  const user = req.user;
  const imdb = String(req.params.id).split(':')[0];
  res.set('Cache-Control', 'no-store');
  const t = MEDIA[req.params.type] && /^tt\d{5,10}$/.test(imdb) ? await findByImdb(imdb, userCtx(user).language).catch(() => null) : null;
  // Un même identifiant IMDb ne désigne qu'un type : pas de liens de film pour une requête de série, ni l'inverse.
  if (!t || t.media !== MEDIA[req.params.type] || (isLimited(user) && !(await filterForAge([t], user)).length)) return res.json({ streams: [], cacheMaxAge: 0 });
  const ref = refOf(t);
  const mark = markOf(q.one('SELECT * FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, t.media, t.id));
  const name = addonName(user);
  // description : versions récentes de Stremio ; title : les plus anciennes.
  const stream = (text, externalUrl) => ({ name, description: text, title: text, externalUrl });
  const streams = [
    stream(mark?.watchlist ? '✓ Dans ta liste « à voir »\nLa retirer' : '+ Ajouter à ma liste « à voir »', actUrl(req, ref, 'watchlist', `?on=${mark?.watchlist ? 0 : 1}`)),
    stream(mark?.rating != null ? `Vu · ${mark.rating}/${MAX}\nChanger mon avis` : mark?.seen ? 'Vu\nDonner mon avis' : "Je l'ai vu\nDonner mon avis", actUrl(req, ref, 'seen')),
  ];
  res.json({ streams, cacheMaxAge: 0 });
});

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Petite page autonome (sans script) : ce qui vient d'être fait, et la suite possible. */
function actionPage(res, status, { title, poster, message, links = [], rateUrl, rating }) {
  res.status(status).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  res.send(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#120E1A;color:#F3EEE6;font:16px/1.5 system-ui,sans-serif}
main{max-width:26rem;padding:2rem 1.5rem;text-align:center}img{width:9rem;border-radius:10px;box-shadow:0 10px 30px #0008}
h1{font-size:1.35rem;margin:1rem 0 .25rem}p{color:#C9C0D3;margin:.25rem 0 1.25rem}nav{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:center}
a{color:inherit;text-decoration:none;border:1px solid #4A4058;border-radius:999px;padding:.5em 1em}
form{display:grid;gap:.5rem;margin:0 auto 1.25rem;max-width:16rem}select,button{font:inherit;padding:.35em .7em;border-radius:.5rem}button{cursor:pointer}
small{display:block;margin-top:1.5rem;color:#8E849B}</style></head><body><main>
${poster ? `<img src="${esc(poster)}" alt="">` : ''}<h1>${esc(title)}</h1><p>${esc(message)}</p>
${rateUrl ? `<form action="${esc(rateUrl)}" method="get">
<label for="score">Ta note de 0 à ${MAX}</label>
<select id="score" name="score" required><option value="">Choisir une note</option>
${Array.from({ length: MAX + 1 }, (_, v) => `<option value="${v}"${rating === v ? ' selected' : ''}>${v}/${MAX}</option>`).join('')}</select>
<button type="submit">Enregistrer</button></form>` : ''}
<nav>${links.map((l) => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join('')}</nav>
<small>Tu peux fermer cet onglet et revenir à Stremio.</small></main></body></html>`);
}

const ACTIONS = {
  watchlist: (req) => ({ watchlist: req.query.on !== '0' }),
  seen: () => ({ seen: true }),
  rate: (req) => {
    const { score, v } = req.query;
    if (score === undefined) {
      const rating = legacyRating(Number(v));
      return rating == null ? null : { rating };
    }
    const rating = typeof score === 'string' && /^\d{1,2}$/.test(score) ? Number(score) : null;
    return isRating(rating) ? { rating } : null;
  },
};

/**
 * Applique l'action choisie dans Stremio. C'est un simple lien (Stremio ne sait qu'ouvrir une adresse) : l'action
 * est idempotente (« mettre dans à voir », « noter aimé »), et l'adresse porte le jeton secret du compte.
 */
router.get('/:token/act/:ref/:action', async (req, res) => {
  const user = req.user;
  const r = parseRef(req.params.ref);
  const action = Object.hasOwn(ACTIONS, req.params.action) ? ACTIONS[req.params.action](req) : null;
  rateLimit(`stremio-act:${user.id}`, 60, 10 * MINUTE, 'Trop de changements en peu de temps.');
  const d = r && action ? await getDetails(r.media, r.id, userCtx(user)).catch(() => null) : null;
  if (!d) return actionPage(res, 404, { title: 'Lien inconnu', message: "Ce titre est introuvable. Rouvre la fiche dans Stremio et réessaie." });
  if (isLimited(user) && !ageAllowed(d, user.max_age)) return actionPage(res, 403, { title: d.title, message: "Ce titre n'est pas accessible avec ce compte (contrôle parental)." });
  const mark = await writeMark(user, r.media, r.id, action);
  forget(user.id);
  const ref = refOf(d);
  const message =
    req.params.action === 'watchlist'
      ? mark?.watchlist
        ? 'Ajouté à ta liste « à voir ».'
        : 'Retiré de ta liste « à voir ».'
      : req.params.action === 'rate'
        ? `Noté : ${mark.rating}/${MAX}. Tes prochaines suggestions en tiendront compte.`
        : 'Noté comme vu. Qu’en as-tu pensé ?';
  const rateUrl = mark?.seen ? actUrl(req, ref, 'rate') : null;
  const links = mark?.seen ? [] : [{ label: "Je l'ai vu", href: actUrl(req, ref, 'seen') }];
  links.push({ label: 'Fiche dans MovieFinder', href: `${publicBase(req)}/#/t/${d.media}/${d.id}` });
  actionPage(res, 200, { title: d.year ? `${d.title} (${d.year})` : d.title, poster: image(d.poster, 'w342'), message, links, rateUrl, rating: mark?.rating });
});

router.use((_req, res) => res.status(404).json({ error: 'Ressource inconnue.' }));
router.use((err, req, res, _next) => {
  if (!err.status || err.status >= 500) console.error('[stremio]', err);
  const message = err.status ? err.message : 'Erreur interne.';
  // Les liens d'action s'ouvrent dans un navigateur : une page lisible plutôt que du JSON.
  if (req.path.includes('/act/')) return actionPage(res, err.status || 500, { title: 'Action impossible', message });
  res.status(err.status || 500).json({ error: message });
});
