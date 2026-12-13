// Suivi des séries : en cours, en pause, abandonnée ou terminée, avec la saison et l'épisode atteints.
import { q, now, tx } from '../db/index.js';
import { HttpError, jsonParse } from '../lib/util.js';
import { ensureTitle, writeMarkSync } from './marks.js';

export const STATES = ['watching', 'paused', 'dropped', 'done'];

const shape = (r) => (r ? { state: r.state, season: r.season, episode: r.episode, updatedAt: r.updated_at } : null);
export const progressOf = (userId, tmdbId) => shape(q.one('SELECT * FROM progress WHERE user_id = ? AND tmdb_id = ?', userId, tmdbId));

const int = (v, fallback, max) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Number(v) : fallback);

export async function setProgress(user, tmdbId, body) {
  if (!STATES.includes(body.state)) throw new HttpError(400, 'Suivi invalide.');
  await ensureTitle(user, 'tv', tmdbId);
  const cur = q.one('SELECT * FROM progress WHERE user_id = ? AND tmdb_id = ?', user.id, tmdbId) || { season: 1, episode: 0 };
  tx(() => {
    q.run(
      `INSERT INTO progress (user_id, tmdb_id, state, season, episode, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, tmdb_id) DO UPDATE SET state = excluded.state, season = excluded.season, episode = excluded.episode, updated_at = excluded.updated_at`,
      user.id,
      tmdbId,
      body.state,
      Math.max(1, int(body.season, cur.season, 200)),
      int(body.episode, cur.episode, 5000),
      now()
    );
    // Terminée : elle compte comme vue. Commencée : elle n'est plus « à voir ».
    if (body.state === 'done') writeMarkSync(user, 'tv', tmdbId, { seen: true });
    else writeMarkSync(user, 'tv', tmdbId, { watchlist: false });
  });
  return progressOf(user.id, tmdbId);
}

export const clearProgress = (user, tmdbId) => q.run('DELETE FROM progress WHERE user_id = ? AND tmdb_id = ?', user.id, tmdbId);

/** Séries suivies, avec leur fiche résumée. */
export function progressList(userId) {
  return q
    .all(
      `SELECT p.*, t.data FROM progress p JOIN titles t ON t.media = 'tv' AND t.tmdb_id = p.tmdb_id
       WHERE p.user_id = ? ORDER BY p.updated_at DESC LIMIT 500`,
      userId
    )
    .map((r) => ({ ...jsonParse(r.data, {}), media: 'tv', id: r.tmdb_id, ref: `t${r.tmdb_id}`, progress: shape(r) }));
}
