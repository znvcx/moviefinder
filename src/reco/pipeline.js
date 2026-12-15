// Recherche complète : comprendre → rassembler → vérifier → choisir. Chaque étape est annoncée (onEvent)
// pour que l'interface montre l'avancement en direct.
import { q, uuid } from '../db/index.js';
import { jsonParse, pool, HttpError, promptText, truncate } from '../lib/util.js';
import { intentSystem, intentPrompt, sanitizeIntent, heuristicIntent, refineHeuristicIntent, intentChips } from './intent.js';
import { gather } from './retrieve.js';
import { preScore, fullScore, rejectReason, candidateLine, rankSystem, rankPrompt, sanitizePicks, basicPitch, basicMatch } from './rank.js';
import { profileText, seenText, suggestionFeedback } from './taste.js';
import { resolveCompanions, groupContext } from '../services/social.js';
import { limitsPrompt } from '../services/limits.js';
import { getDetails } from '../tmdb/api.js';
import { enginesFor, callChain } from '../services/engines.js';
import { providerName } from '../llm/index.js';
import { watchProviders, matchProvider, withVariants } from '../tmdb/providers.js';
import { userProviders } from '../routes/auth.js';
import { markOf } from '../services/marks.js';

/**
 * Plateformes visées par la demande, retrouvées dans la liste du pays : « sur mes plateformes » donne
 * celles de la personne, « sur Netflix » celle-là (et ses déclinaisons avec pub). Renvoie une note si rien ne colle.
 */
async function resolveServices(intent, mine, list) {
  intent.providers = [];
  if (intent.onMyServices) {
    if (!mine.length) {
      intent.onMyServices = false;
      return 'no_services';
    }
    intent.providers = mine.map((id) => ({ id, name: list.find((p) => p.id === id)?.name || `#${id}` }));
    return null;
  }
  if (!intent.platforms.length) return null;
  const found = new Map();
  for (const name of intent.platforms) {
    const p = matchProvider(name, list);
    if (p) for (const v of withVariants(p, list)) found.set(v.id, { id: v.id, name: v.id === p.id ? p.name : v.name });
  }
  if (!found.size) return 'unknown_platform';
  // L'étiquette ne nomme que les plateformes demandées, pas leurs déclinaisons.
  const named = intent.platforms.map((n) => matchProvider(n, list)).filter(Boolean);
  intent.providers = [...named.map((p) => ({ id: p.id, name: p.name })), ...[...found.values()].filter((v) => !named.some((p) => p.id === v.id)).map((v) => ({ id: v.id, name: '' }))];
  return null;
}

const DETAIL_BATCH = 36;
const RANK_LIST = 30;

function chainOf(parentId, userId) {
  const chain = [];
  const visited = new Set();
  let id = parentId;
  while (id && !visited.has(id)) {
    visited.add(id);
    const row = q.one('SELECT * FROM searches WHERE id = ? AND user_id = ?', id, userId);
    if (!row) break;
    chain.unshift(row);
    id = row.parent_id;
  }
  return chain;
}

const engineLabel = (ai) => (ai.row?.label ? ai.row.label : `${providerName(ai.provider)} · ${ai.model}`);

const checkAborted = (signal) => {
  if (signal?.aborted) throw Object.assign(new Error('Recherche annulée.'), { aborted: true });
};

/**
 * mode : 'new' (nouvelle demande), 'refine' (affiner la précédente avec un message), 'more' (autres idées, même plan).
 */
export async function runSearch({ user, prompt, media = 'any', parentUuid = null, mode = 'new', companions = undefined, onEvent = () => {}, signal = null }) {
  const language = user.language || 'fr-FR';
  const region = user.region || 'FR';
  const before = parentUuid ? q.one('SELECT results FROM searches WHERE uuid = ? AND user_id = ?', String(parentUuid), user.id) : null;
  // Affiner garde les personnes avec qui la recherche était faite, sauf choix contraire.
  const group = companions === undefined ? resolveCompanions(user, (jsonParse(before?.results, {}).group || []).map((g) => g.id), { strict: false }) : resolveCompanions(user, companions);
  const { profile, maxAge, limits } = groupContext(user, group);
  profile.feedback = suggestionFeedback(user.id, profile);
  const mine = userProviders(user);
  profile.services = new Set(mine);
  // Liste des plateformes du pays : pour reconnaître « sur Netflix » et nommer celles de la personne.
  const providerList = await watchProviders(region, language).catch(() => []);
  const servicesText = truncate(
    mine.map((id) => promptText(providerList.find((p) => p.id === id)?.name, 40)).filter(Boolean).join(', '),
    600
  );
  const parent = parentUuid ? q.one('SELECT * FROM searches WHERE uuid = ? AND user_id = ?', String(parentUuid), user.id) : null;
  if (parentUuid && !parent) throw new HttpError(404, 'Recherche introuvable.');
  const ancestors = parent ? chainOf(parent.id, user.id) : [];
  const chain = ancestors.slice(-6);
  const history = chain.map((r) => r.prompt);
  const rawFull = [...history, mode === 'more' ? null : prompt].filter(Boolean).join('\nThen: ');
  const fullPrompt = rawFull.length > 1200 ? '…' + rawFull.slice(-1199) : rawFull;
  // Ce qui a déjà été montré dans ce fil n'est pas reproposé.
  const exclude = new Set(ancestors.flatMap((r) => (jsonParse(r.results, {}).items || []).map((i) => i.ref)));

  const engines = enginesFor(user);
  let usedAI = false;
  let engineUsed = null;
  const notes = [];
  if (engines.reason === 'quota') notes.push('quota');
  if (engines.reason === 'budget') notes.push('budget');

  // À plusieurs, l'IA reçoit aussi les goûts des autres, sans leurs noms.
  const tastes = [profileText(profile), ...(profile.companions || []).map((p, i) => `Watching together with viewer ${i + 2}, find titles everyone would enjoy:\n${profileText(p)}`)].filter(Boolean).join('\n\n');

  // 1. Comprendre
  onEvent({ type: 'step', step: 'understand' });
  let intent;
  if (mode === 'more' && parent) {
    intent = sanitizeIntent(jsonParse(parent.intent, {}));
    intent.candidates = [];
  } else if (engines.chain.length) {
    try {
      const previous = parent ? jsonParse(parent.intent, null) : null;
      const { data, engine } = await callChain(engines.chain, { userId: user.id, instance: engines.instance, kind: 'intent' }, {
        system: intentSystem(language),
        prompt: intentPrompt({ prompt, previous, profileText: tastes, seenText: seenText(profile), mediaHint: media, servicesText, maxAge, limits: limitsPrompt(limits) }),
        maxTokens: 2200,
        temperature: 0.4,
      });
      intent = sanitizeIntent(data, '');
      if (!intent.summary) intent.summary = heuristicIntent(prompt, media).summary;
      usedAI = true;
      engineUsed = engine;
    } catch (err) {
      notes.push('ai_error');
      onEvent({ type: 'warning', message: `L'IA n'a pas pu lire ta demande (${err.message}). Je continue avec l'analyse simple.` });
    }
  }
  if (!intent) {
    intent = parent && mode === 'refine' ? refineHeuristicIntent(jsonParse(parent.intent, {}), prompt, media, providerList) : heuristicIntent(prompt, media, providerList);
  }
  if (media === 'movie' || media === 'tv') intent.media = media;
  if (mode !== 'more') {
    const issue = await resolveServices(intent, mine, providerList);
    if (issue === 'no_services') onEvent({ type: 'warning', message: "Tu n'as pas encore choisi tes plateformes : je cherche partout. Indique-les dans Réglages, Mes plateformes." });
    if (issue === 'unknown_platform') onEvent({ type: 'warning', message: `Je ne connais pas la plateforme « ${intent.platforms.join(', ')} » dans ton pays : je cherche partout.` });
    if (issue) notes.push(issue);
  }
  onEvent({ type: 'intent', intent: publicIntent(intent), chips: intentChips(intent) });
  checkAborted(signal);

  // 2. Rassembler
  onEvent({ type: 'step', step: 'gather' });
  let pings = 0;
  const { reserve, ai, anchors } = await gather(intent, { language, region, maxAge, onProgress: () => onEvent({ type: 'progress', step: 'gather', done: ++pings }) });
  for (const a of anchors) exclude.add(`${a.media === 'tv' ? 't' : 'm'}${a.id}`);
  onEvent({ type: 'gathered', count: reserve.size, aiProposed: ai.proposed, aiVerified: ai.verified });
  checkAborted(signal);

  // 3. Vérifier : fiches complètes des meilleurs candidats, contraintes dures appliquées sur données réelles.
  onEvent({ type: 'step', step: 'verify' });
  const ranked = [...reserve.values()]
    .filter((c) => !exclude.has(c.ref) && !profile.disliked.has(c.ref) && (intent.includeSeen || !profile.seen.has(c.ref)))
    .map((c) => ({ c, s: preScore(c, intent, profile) }))
    .sort((a, b) => b.s - a.s);
  const kept = [];
  const rejected = {};
  for (let start = 0; start < ranked.length && kept.length < RANK_LIST && start < DETAIL_BATCH * 2; start += DETAIL_BATCH) {
    checkAborted(signal);
    const batch = ranked.slice(start, start + DETAIL_BATCH);
    const full = await pool(batch, 8, ({ c }) => getDetails(c.media, c.id, { language, region }));
    full.forEach((d, i) => {
      if (!d || d instanceof Error) return;
      const merged = { ...d, ref: batch[i].c.ref, sources: batch[i].c.sources };
      const why = rejectReason(merged, intent, profile, { exclude, maxAge, limits });
      if (why) rejected[why] = (rejected[why] || 0) + 1;
      else kept.push({ d: merged, s: fullScore(merged, intent, profile) });
    });
    onEvent({ type: 'progress', step: 'verify', done: Math.min(start + DETAIL_BATCH, ranked.length), total: Math.min(ranked.length, DETAIL_BATCH * 2) });
  }
  kept.sort((a, b) => b.s - a.s);
  const shortlist = kept.slice(0, RANK_LIST);
  checkAborted(signal);

  // 4. Choisir
  onEvent({ type: 'step', step: 'curate' });
  let picks;
  let intro = '';
  let followups = [];
  const byRef = new Map(shortlist.map((x) => [x.d.ref, x]));
  if (shortlist.length && engines.chain.length && !notes.includes('ai_error')) {
    try {
      const { data, engine } = await callChain(engines.chain, { userId: user.id, instance: engines.instance, kind: 'rank' }, {
        system: rankSystem(language),
        prompt: rankPrompt({ prompt: fullPrompt || prompt, intent, profileText: tastes, lines: shortlist.map((x) => candidateLine(x.d, onMineNames(x.d, profile, providerList))), servicesText, maxAge, limits }),
        maxTokens: 3000,
        temperature: 0.5,
      });
      const clean = sanitizePicks(data, byRef);
      if (clean.picks.length) {
        picks = clean.picks.map((p) => ({ ...p, d: byRef.get(p.ref).d }));
        intro = clean.intro;
        followups = clean.followups;
        usedAI = true;
        engineUsed = engine;
      }
    } catch (err) {
      notes.push('rank_error');
      onEvent({ type: 'warning', message: `L'IA n'a pas pu trier les résultats (${err.message}). Classement calculé à la place.` });
    }
  }
  if (!picks) {
    const best = shortlist[0]?.s || 1;
    picks = shortlist.slice(0, 12).map((x) => ({ ref: x.d.ref, score: basicMatch(x.s, best), hook: '', pitch: basicPitch(x.d, intent, profile), d: x.d }));
    followups = defaultFollowups(intent);
  }
  // Une idée d'affinage de plus quand la personne a des plateformes et ne les a pas demandées.
  if (mine.length && !intent.providers.length && !followups.some((f) => /plateforme/i.test(f))) followups = ['Sur mes plateformes', ...followups].slice(0, 4);

  const items = picks.map(({ d, score, hook, pitch }) => resultItem(d, { score, hook, pitch, onMine: onMineOf(d, profile) }));
  checkAborted(signal);
  const id = uuid();
  q.run(
    'INSERT INTO searches (uuid, user_id, parent_id, prompt, intent, results, engine, instance_ai) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    user.id,
    parent?.id ?? null,
    mode === 'more' ? parent.prompt : prompt,
    JSON.stringify(intent),
    JSON.stringify({ items, intro, followups, notes, group: group.map((u) => ({ id: u.uuid, name: u.name })), stats: { pool: reserve.size, checked: kept.length + Object.values(rejected).reduce((a, b) => a + b, 0), rejected, ai } }),
    usedAI && engineUsed ? engineLabel(engineUsed) : null,
    usedAI && engines.instance ? 1 : 0
  );
  return id;
}

function defaultFollowups(intent) {
  const f = [];
  if (intent.media !== 'tv') f.push('Seulement des séries');
  if (intent.media !== 'movie') f.push('Seulement des films');
  if (intent.popularity !== 'hidden') f.push('Moins connu');
  if (!intent.yearFrom) f.push('Plus récent');
  return f.slice(0, 4);
}

/** Ce qu'une carte de résultat garde : de quoi s'afficher sans rappeler TMDB. */
function resultItem(d, extra) {
  return {
    ref: d.ref,
    media: d.media,
    id: d.id,
    title: d.title,
    originalTitle: d.originalTitle,
    year: d.year,
    lastYear: d.lastYear,
    poster: d.poster,
    backdrop: d.backdrop,
    genres: d.genres,
    countries: (d.countries || []).slice(0, 3),
    vote: d.vote,
    votes: d.votes,
    runtime: d.runtime,
    seasons: d.seasons,
    directors: (d.directors || []).slice(0, 2).map((p) => p.name),
    cast: (d.cast || []).slice(0, 3).map((p) => p.name),
    overview: d.overview,
    trailer: d.trailer?.key || null,
    ...extra,
  };
}

const publicIntent = ({ candidates, ...rest }) => rest;

/** Plateformes de la personne où le titre est inclus (nom et logo, pour la carte de résultat). */
function onMineOf(d, profile) {
  const out = new Map();
  for (const p of [...(d.providers?.stream || []), ...(d.providers?.free || [])]) if (profile.services.has(p.id) && !out.has(p.id)) out.set(p.id, { id: p.id, name: p.name, logo: p.logo });
  return [...out.values()].slice(0, 3);
}

/** Noms des plateformes de la personne où le titre est inclus. */
function onMineNames(d, profile, list) {
  return (d.streamIds || []).filter((x) => profile.services.has(x)).map((x) => list.find((p) => p.id === x)?.name).filter(Boolean);
}

/** Recherche enregistrée, telle que l'interface la reçoit (avec les marques de la personne sur chaque titre). */
export function publicSearch(row, userId) {
  const results = jsonParse(row.results, {});
  const intent = sanitizeIntent(jsonParse(row.intent, {}));
  const chain = chainOf(row.id, userId);
  const marks = new Map(
    q.all('SELECT media, tmdb_id, seen, rating, watchlist, hidden FROM marks WHERE user_id = ?', userId).map((m) => [`${m.media === 'tv' ? 't' : 'm'}${m.tmdb_id}`, m])
  );
  return {
    id: row.uuid,
    prompt: row.prompt,
    thread: chain.map((r) => ({ id: r.uuid, prompt: r.prompt })),
    createdAt: row.created_at,
    intent: publicIntent(intent),
    chips: intentChips(intent),
    intro: results.intro || '',
    followups: results.followups || [],
    notes: results.notes || [],
    stats: results.stats || null,
    group: results.group || [],
    engine: row.engine,
    items: (results.items || []).map((it) => ({ ...it, mark: markOf(marks.get(it.ref)) })),
  };
}

export { markOf };
