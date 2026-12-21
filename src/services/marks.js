import { isRating } from '../../public/js/score.js';
// Avis d'une personne sur un titre (vu, aimé, à voir, écarté), partagés par les fiches, l'accueil et l'import.
import { q, now } from '../db/index.js';
import { HttpError } from '../lib/util.js';
import { getDetails } from '../tmdb/api.js';

export const markOf = (m) => (m ? { seen: !!m.seen, rating: m.rating, watchlist: !!m.watchlist, hidden: !!m.hidden } : null);
export const userCtx = (u) => ({ language: u.language || 'fr-FR', region: u.region || 'FR' });

/** La fiche résumée sert à la bibliothèque et au profil de goût : on s'assure qu'elle est en base. */
export async function ensureTitle(user, media, id) {
  if (!q.one('SELECT 1 FROM titles WHERE media = ? AND tmdb_id = ?', media, id)) await getDetails(media, id, userCtx(user));
}

/** Applique un avis en base en supposant la fiche déjà présente dans `titles`. */
export function writeMarkSync(user, media, id, b) {
  const cur = q.one('SELECT * FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, media, id) || { seen: 0, rating: null, watchlist: 0, hidden: 0 };
  const next = { ...cur };
  if (b.rating !== undefined) {
    if (b.rating !== null && !isRating(b.rating)) throw new HttpError(400, 'La note doit être un entier de 0 à 10.');
    next.rating = b.rating;
    // Donner son avis, c'est l'avoir vu : le titre quitte la liste « à voir ».
    if (b.rating !== null) Object.assign(next, { seen: 1, watchlist: 0, hidden: 0 });
  }
  if (b.seen !== undefined) {
    next.seen = b.seen ? 1 : 0;
    if (next.seen) next.watchlist = 0;
    else next.rating = null;
  }
  if (b.watchlist !== undefined) {
    next.watchlist = b.watchlist ? 1 : 0;
    if (next.watchlist) next.hidden = 0;
  }
  if (b.hidden !== undefined) {
    next.hidden = b.hidden ? 1 : 0;
    if (next.hidden) next.watchlist = 0;
  }
  if (!next.seen && next.rating == null && !next.watchlist && !next.hidden) {
    q.run('DELETE FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, media, id);
  } else {
    q.run(
      `INSERT INTO marks (user_id, media, tmdb_id, seen, rating, watchlist, hidden, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, media, tmdb_id) DO UPDATE SET seen = excluded.seen, rating = excluded.rating, watchlist = excluded.watchlist,
       hidden = excluded.hidden, updated_at = excluded.updated_at`,
      user.id,
      media,
      id,
      next.seen,
      next.rating,
      next.watchlist,
      next.hidden,
      b.at || now()
    );
  }
  return markOf(q.one('SELECT * FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, media, id));
}

/** Applique un avis (rating, seen, watchlist, hidden) et renvoie la marque résultante. */
export async function writeMark(user, media, id, b) {
  if (b.rating !== undefined && b.rating !== null && !isRating(b.rating)) throw new HttpError(400, 'La note doit être un entier de 0 à 10.');
  await ensureTitle(user, media, id);
  return writeMarkSync(user, media, id, b);
}
