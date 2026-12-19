// Ce que la personne ne veut pas qu'on lui propose. Repéré d'après les mots-clés TMDB (en anglais) :
// c'est une aide, pas une garantie, car toutes les fiches ne sont pas renseignées.
import { jsonParse, cleanText, promptText, norm } from '../lib/util.js';

export const LIMITS = {
  animals: { label: 'Animaux maltraités ou qui meurent', words: ['animal abuse', 'animal cruelty', 'animal death', 'death of pet', 'death of dog', 'dog dies', 'animal killing'] },
  sexual: { label: 'Violences sexuelles', words: ['rape', 'sexual abuse', 'sexual violence', 'sexual assault'] },
  suicide: { label: 'Suicide et automutilation', words: ['suicide', 'self-harm', 'self harm'] },
  gore: { label: 'Gore et torture', words: ['gore', 'torture', 'splatter', 'body horror', 'mutilation'] },
  children: { label: 'Mort ou maltraitance d’enfant', words: ['death of child', 'child abuse', 'death of son', 'death of daughter', 'child murder'] },
  illness: { label: 'Maladie grave', words: ['cancer', 'terminal illness', 'dying and death'] },
  sad: { label: 'Fin tragique', words: ['tragic ending', 'sad ending', 'unhappy ending'] },
  spiders: { label: 'Araignées', words: ['spider', 'tarantula'] },
};

export function userLimits(user) {
  const raw = jsonParse(user?.limits, {}) || {};
  return sanitizeLimits(raw);
}

export function sanitizeLimits(raw) {
  const keys = [...new Set(Array.isArray(raw?.keys) ? raw.keys : [])].filter((k) => Object.hasOwn(LIMITS, k));
  const words = [...new Set((Array.isArray(raw?.words) ? raw.words : []).map((w) => cleanText(w, 40).toLowerCase()).filter((w) => w.length > 2))].slice(0, 15);
  return { keys, words };
}

export const hasLimits = (l) => !!(l && (l.keys.length || l.words.length));

/** Réunion des limites de plusieurs personnes (on regarde ensemble). */
export const mergeLimits = (list) => ({
  keys: [...new Set(list.flatMap((l) => l.keys))],
  words: [...new Set(list.flatMap((l) => l.words))].slice(0, 30),
});

const found = (keywords, word) => {
  const re = new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?([^a-z]|$)`);
  return keywords.some((k) => re.test(k));
};

/** Libellés des limites que ce titre touche (vide = rien de repéré). */
export function limitHits(d, limits) {
  if (!hasLimits(limits)) return [];
  const keywords = (d?.keywords || []).map(norm);
  const hits = limits.keys.filter((k) => LIMITS[k].words.some((w) => found(keywords, w))).map((k) => LIMITS[k].label);
  return [...hits, ...limits.words.filter((w) => found(keywords, norm(w)))];
}

/** Consigne pour l'IA (en anglais, comme le reste des consignes). */
export function limitsPrompt(limits) {
  if (!hasLimits(limits)) return '';
  const words = [...limits.keys.flatMap((k) => LIMITS[k].words.slice(0, 3)), ...limits.words.map((w) => promptText(w, 40).replace(/"/g, "'"))].filter(Boolean);
  if (!words.length) return '';
  return `Never suggest titles that involve any of: """${words.join(', ')}""".`;
}
