import { LOVED } from '../../public/js/score.js';
// Alertes dans l'application : sortie d'un titre attendu, arrivée sur une plateforme, nouvelle saison.
// Elles sont calculées à la visite, au plus toutes les six heures, en comparant avec le dernier état connu.
import { q, now, tx } from '../db/index.js';
import { jsonParse, pool } from '../lib/util.js';
import { getDetails } from '../tmdb/api.js';
import { ageAllowed } from '../tmdb/certs.js';
import { userProviders } from '../routes/auth.js';
import { userCtx } from './marks.js';
import { queueMail } from './mail-notify.js';

const EVERY_MS = 6 * 3600_000;
const RETRY_ON_FAILURE_MS = 15 * 60_000;

export function notify(userId, { key, message, link }) {
  const r = q.run('INSERT OR IGNORE INTO alerts (user_id, key, message, link) VALUES (?, ?, ?, ?)', userId, key, message, link);
  // Une alerte nouvelle part aussi par e-mail pour qui l'a demandé (la clé évite tout doublon).
  if (r.changes) queueMail(userId, { key, title: message, link });
}

export const listAlerts = (userId) =>
  q
    .all('SELECT id, message, link, read_at, created_at FROM alerts WHERE user_id = ? ORDER BY id DESC LIMIT 60', userId)
    .map((a) => ({ id: a.id, message: a.message, link: a.link, read: !!a.read_at, createdAt: a.created_at }));

export const unreadCount = (userId) => q.one('SELECT COUNT(*) AS n FROM alerts WHERE user_id = ? AND read_at IS NULL', userId).n;

const today = () => new Date().toISOString().slice(0, 10);

export async function refreshAlerts(user) {
  const last = q.one('SELECT alerts_checked_at AS at FROM users WHERE id = ?', user.id)?.at;
  if (last && last > now(-EVERY_MS)) return;
  // Marqué tout de suite : deux requêtes simultanées ne calculent pas deux fois.
  q.run('UPDATE users SET alerts_checked_at = ? WHERE id = ?', now(), user.id);
  const followed = q.all(
    `SELECT media, tmdb_id FROM (
       SELECT media, tmdb_id, updated_at FROM marks WHERE user_id = ? AND (watchlist = 1 OR (media = 'tv' AND rating >= ${LOVED}))
       UNION SELECT 'tv', tmdb_id, updated_at FROM progress WHERE user_id = ? AND state <> 'dropped'
     ) GROUP BY media, tmdb_id ORDER BY MAX(updated_at) DESC LIMIT 80`,
    user.id,
    user.id
  );
  const mine = new Set(userProviders(user));
  const details = await pool(followed, 6, (f) => getDetails(f.media, f.tmdb_id, userCtx(user)));
  if (followed.length && details.every((d) => !d || d instanceof Error)) {
    q.run('UPDATE users SET alerts_checked_at = ? WHERE id = ?', now(-(EVERY_MS - RETRY_ON_FAILURE_MS)), user.id);
    return;
  }
  tx(() => {
    details.forEach((d, i) => {
      if (!d || d instanceof Error || !ageAllowed(d, user.max_age)) return;
      const { media, tmdb_id: id } = followed[i];
      const state = {
        on: (d.streamIds || []).filter((x) => mine.has(x)),
        released: !!d.date && d.date <= today(),
        seasons: (d.seasonList || []).filter((s) => s.date && s.date <= today()).length,
      };
      const prevRow = q.one('SELECT data FROM watch_state WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, media, id);
      const prev = prevRow ? jsonParse(prevRow.data, null) : null;
      const link = `#/t/${media}/${id}`;
      const ref = `${media}:${id}`;
      // Première observation : on note l'état, sans alerte.
      if (prev) {
        const arrived = state.on.filter((x) => !prev.on.includes(x));
        if (arrived.length) {
          const p = [...(d.providers?.stream || []), ...(d.providers?.free || [])].find((x) => x.id === arrived[0]);
          notify(user.id, { key: `on:${ref}:${arrived[0]}`, message: `« ${d.title} » est arrivé sur ${p?.name || 'une de tes plateformes'}.`, link });
        }
        if (state.released && !prev.released) notify(user.id, { key: `out:${ref}`, message: `« ${d.title} » est sorti.`, link });
        if (media === 'tv' && state.seasons > prev.seasons && prev.seasons > 0) notify(user.id, { key: `season:${ref}:${state.seasons}`, message: `« ${d.title} » : la saison ${state.seasons} est là.`, link });
      }
      q.run(
        'INSERT INTO watch_state (user_id, media, tmdb_id, data) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, media, tmdb_id) DO UPDATE SET data = excluded.data',
        user.id,
        media,
        id,
        JSON.stringify(state)
      );
    });
  });
}
