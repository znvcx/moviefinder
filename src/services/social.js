// Les autres personnes de l'instance. Rien n'est partagé sans accord : il faut s'être rendu visible
// (réglages) pour voir les autres, regarder à plusieurs ou se conseiller des titres.
import { q } from '../db/index.js';
import { HttpError } from '../lib/util.js';
import { buildProfile } from '../reco/taste.js';
import { userLimits, mergeLimits } from './limits.js';

export function members(user) {
  if (!user.social) return [];
  return q.all('SELECT uuid AS id, name FROM users WHERE social = 1 AND disabled = 0 AND id <> ? ORDER BY name COLLATE NOCASE LIMIT 100', user.id);
}

/** Comptes désignés par leur identifiant public. strict : refuse dès qu'un n'est pas disponible. */
export function resolveCompanions(user, ids, { strict = true } = {}) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, 6);
  if (!wanted.length) return [];
  const placeholders = wanted.map(() => '?').join(', ');
  const matches = user.social ? q.all(`SELECT * FROM users WHERE uuid IN (${placeholders}) AND social = 1 AND disabled = 0 AND id <> ?`, ...wanted, user.id) : [];
  const byUuid = new Map(matches.map((row) => [row.uuid, row]));
  const rows = wanted.map((id) => byUuid.get(id)).filter(Boolean);
  if (strict && rows.length !== wanted.length) throw new HttpError(400, "Une de ces personnes n'est plus disponible pour regarder à plusieurs.");
  return rows;
}

/**
 * Profil et contraintes d'une séance à plusieurs : ce que quelqu'un a vu ou détesté est écarté,
 * l'âge le plus bas et toutes les limites s'appliquent. La liste « à voir » des compagnons n'est pas lue.
 */
export function groupContext(user, companions = []) {
  const profile = buildProfile(user.id, user.taste_note);
  const others = companions.map((u) => buildProfile(u.id, u.taste_note, { watchlist: false }));
  for (const p of others) {
    for (const r of p.seen) profile.seen.add(r);
    for (const r of p.disliked) profile.disliked.add(r);
    for (const r of p.excluded) profile.excluded.add(r);
  }
  profile.companions = others;
  const ages = [user, ...companions].map((u) => u.max_age).filter((a) => a !== null && a !== undefined);
  return { profile, maxAge: ages.length ? Math.min(...ages) : null, limits: mergeLimits([user, ...companions].map(userLimits)) };
}
