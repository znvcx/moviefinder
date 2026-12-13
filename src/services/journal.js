// Journal des séances : ce qu'on a regardé, quand, avec qui. Seules les séances déclarées y entrent
// (marquer « déjà vu » un vieux film ne veut pas dire qu'on l'a regardé aujourd'hui).
import { q } from '../db/index.js';
import { HttpError, cleanText } from '../lib/util.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Date d'une séance : réelle, pas avant le cinéma ni dans le futur (un jour de marge pour les fuseaux). */
export function watchDate(v) {
  if (v === undefined || v === '') return new Date().toISOString().slice(0, 10);
  const t = Date.parse(`${v}T00:00:00Z`);
  if (!DATE_RE.test(String(v)) || !Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v || v < '1900-01-01' || t > Date.now() + 86_400_000) throw new HttpError(400, 'Date invalide.');
  return v;
}

export function addJournal(userId, media, id, { date, withWho = '', note = '' } = {}) {
  if (q.one('SELECT COUNT(*) AS n FROM journal WHERE user_id = ?', userId).n >= 10_000) throw new HttpError(400, 'Ton journal est plein.');
  const r = q.run('INSERT INTO journal (user_id, media, tmdb_id, watched_on, with_who, note) VALUES (?, ?, ?, ?, ?, ?)', userId, media, id, watchDate(date), cleanText(withWho, 120), cleanText(note, 500));
  return Number(r.lastInsertRowid);
}
