// Plateformes de streaming (fournisseurs TMDB / JustWatch) : liste par pays, et reconnaissance d'un nom cité.
import { tmdb } from './client.js';
import { norm } from '../lib/util.js';

const WEEK = 7 * 86_400;

/** Fournisseurs disponibles dans un pays, films et séries confondus, les plus courants d'abord. */
export async function watchProviders(region = 'FR', language = 'fr-FR') {
  const lists = await Promise.allSettled(['movie', 'tv'].map((m) => tmdb(`/watch/providers/${m}`, { watch_region: region, language }, WEEK)));
  const byId = new Map();
  for (const l of lists) {
    if (l.status !== 'fulfilled') continue;
    for (const p of l.value.results || []) {
      if (!Number.isInteger(p.provider_id)) continue;
      const priority = p.display_priorities?.[region] ?? p.display_priority ?? 999;
      const cur = byId.get(p.provider_id);
      if (!cur || priority < cur.priority) byId.set(p.provider_id, { id: p.provider_id, name: String(p.provider_name || ''), logo: p.logo_path || null, priority });
    }
  }
  if (!byId.size && lists.every((l) => l.status === 'rejected')) throw lists[0].reason;
  return [...byId.values()].filter((p) => p.name).sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

const flat = (s) => norm(s).replace(/\+/g, ' plus').replace(/[^a-z0-9]+/g, ' ').trim();

// Façons courantes de nommer une plateforme dans une demande (« sur Prime », « sur Canal »).
const ALIASES = {
  'amazon prime video': ['prime video', 'amazon prime', 'amazon video', 'prime'],
  'disney plus': ['disney'],
  'canal plus': ['canal', 'mycanal'],
  'apple tv plus': ['apple tv', 'apple'],
  'paramount plus': ['paramount'],
  'max': ['hbo max', 'hbo'],
  'france tv': ['france tv', 'francetv', 'france television', 'france televisions'],
  'arte': ['arte tv'],
  'ocs': ['ocs'],
  'crunchyroll': ['crunchy'],
  'netflix': ['netflix'],
};

/** Noms de recherche d'un fournisseur : son nom tel quel, et ses alias s'il en a. */
function namesOf(p) {
  const n = flat(p.name);
  const base = n.replace(/ (standard with ads|with ads|amazon channel|apple tv channel|channel)$/, '');
  return [...new Set([n, base, ...(ALIASES[base] || [])])].filter((x) => x.length >= 2);
}

/** Retrouve, dans la liste du pays, la plateforme désignée par un nom (« Netflix », « Prime »…). */
export function matchProvider(name, list) {
  const want = flat(name);
  if (!want) return null;
  // Les déclinaisons « avec pub » ou « via Amazon » passent après l'offre principale.
  const ordered = [...list].sort((a, b) => /channel|with ads/i.test(a.name) - /channel|with ads/i.test(b.name) || a.priority - b.priority);
  return ordered.find((p) => namesOf(p).includes(want)) || ordered.find((p) => flat(p.name).startsWith(want + ' ')) || null;
}

/** Plateformes citées dans un texte libre (analyse sans IA). */
export function providersInText(text, list) {
  const t = ` ${flat(text)} `;
  const found = [];
  for (const p of list.slice(0, 60)) {
    if (/channel|with ads/i.test(p.name)) continue;
    // Les noms courts et ambigus (« max », « prime ») ne comptent qu'après « sur ».
    const hit = namesOf(p).some((n) => (n.length <= 5 ? t.includes(` sur ${n} `) || t.includes(` on ${n} `) : t.includes(` ${n} `)));
    if (hit && !found.some((f) => f.id === p.id)) found.push(p);
  }
  return found.slice(0, 4);
}

/** La demande vise ce que la personne a déjà dans ses abonnements. */
export const MY_SERVICES_RE = /(mes|nos) (plateformes?|abonnements?|services?|applis?)|sur ma plateforme|ce que (j ai|on a)|(dispo|disponibles?|inclus) (chez moi|dans mon abonnement|dans mes abonnements)|my (streaming )?(services|subscriptions|platforms)/;

/** Une plateforme et ses déclinaisons (« Netflix Standard with Ads », « … Amazon Channel »). */
export function withVariants(p, list) {
  const base = flat(p.name);
  return list.filter((x) => x.id === p.id || flat(x.name).startsWith(base + ' '));
}
