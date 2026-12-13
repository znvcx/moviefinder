// Contrôle parental : pour un compte limité en âge, chaque titre montré est vérifié sur sa fiche (classification).
import { pool } from '../lib/util.js';
import { getDetails } from '../tmdb/api.js';
import { ageAllowed } from '../tmdb/certs.js';
import { userCtx } from './marks.js';
import { userLimits, hasLimits, limitHits } from './limits.js';

export const isLimited = (user) => user?.max_age !== null && user?.max_age !== undefined;

/**
 * Garde, dans une liste de cartes, les titres qui conviennent à l'âge du compte. Sans limite, la liste
 * revient telle quelle. Les fiches sont en cache : le coût ne se paie qu'une fois par titre.
 */
export async function filterForAge(list, user) {
  if (!isLimited(user) || !list?.length) return list || [];
  const ctx = userCtx(user);
  const checks = await pool(list, 8, (c) => (c.media === 'person' ? true : getDetails(c.media, c.id, ctx).then((d) => !!d && ageAllowed(d, user.max_age))));
  return list.filter((_, i) => checks[i] === true);
}

/**
 * Pour ce qui est proposé (et non les listes de la personne) : l'âge, plus ce qu'elle ne veut pas voir.
 */
export async function filterSuggestions(list, user) {
  const limits = userLimits(user);
  const byAge = await filterForAge(list, user);
  if (!hasLimits(limits) || !byAge.length) return byAge;
  const ctx = userCtx(user);
  const checks = await pool(byAge, 8, (c) => (c.media === 'person' ? true : getDetails(c.media, c.id, ctx).then((d) => !!d && !limitHits(d, limits).length)));
  return byAge.filter((_, i) => checks[i] === true);
}
