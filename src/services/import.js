// Import d'un historique : Letterboxd (CSV de l'export), IMDb (notes, liste « à voir »), CSV libre,
// ou l'export JSON de MovieFinder. Chaque titre est retrouvé sur TMDB ; les avis existants ne sont jamais écrasés.
import { q, uuid, now, tx } from '../db/index.js';
import { cleanText, norm, pool, jsonParse } from '../lib/util.js';
import { findTitle, findByImdb, getDetails } from '../tmdb/api.js';
import { ensureTitle, writeMarkSync, userCtx } from './marks.js';
import { isRating, legacyRating, MAX } from '../../public/js/score.js';
import { addItemSync } from '../routes/lists.js';

export const MAX_ENTRIES = 5000;

// ---------------------------------------------------------------- lecture CSV

/** Découpe un CSV (guillemets, retours à la ligne dans les champs, séparateur , ou ;). */
export function parseCsv(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const firstLine = src.split('\n', 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Lignes en objets, d'après la ligne d'en-tête (noms normalisés : minuscules, sans accents). */
function records(rows) {
  if (!rows.length) return [];
  const head = rows[0].map((h) => norm(h).replace(/[^a-z0-9]+/g, ' ').trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const pick = (rec, names) => {
  for (const n of names) if (rec[n] !== undefined && rec[n] !== '') return rec[n];
  return '';
};

// ---------------------------------------------------------------- avis

/** Convertit une note explicite en entier de 0 à 10. */
export function ratingFrom(value, scale) {
  if (value == null || String(value).trim() === '' || !Number.isFinite(scale) || scale <= 0) return null;
  const v = Number(String(value).replace(',', '.'));
  return Number.isFinite(v) && v >= 0 && v <= scale ? Math.round((v / scale) * MAX) : null;
}

/** Échelle d'une colonne de notes : la plus petite échelle courante qui contient toutes les valeurs. */
function scaleOf(values) {
  const max = Math.max(0, ...values.map((v) => Number(String(v).replace(',', '.'))).filter(Number.isFinite));
  return [5, 10, 20, 100].find((s) => max <= s) || null;
}

const validTmdbId = (v) => Number.isInteger(v) && v > 0 && v <= 1e9;
const yearOf = (v) => {
  const m = /(18|19|20)\d{2}/.exec(String(v || ''));
  return m ? Number(m[0]) : null;
};
const mediaOf = (v) => {
  const t = norm(v);
  if (!t) return null;
  if (/episode|video ?game|jeu|podcast/.test(t)) return 'skip';
  if (/tv|serie|show|mini/.test(t)) return 'tv';
  if (/movie|film|short|court/.test(t)) return 'movie';
  return null;
};

// ---------------------------------------------------------------- formats

/**
 * Transforme les fichiers reçus en entrées à importer.
 * Entrée : { title, year, media, imdb, tmdb, seen, rating, watchlist, liked, at, list }
 */
export function readFiles(files) {
  const entries = [];
  const formats = new Set();
  const lists = new Map(); // nom de liste → entrées
  const addList = (listName, items) => {
    if (!listName || !items.length) return;
    const prev = lists.get(listName);
    lists.set(listName, prev ? [...prev, ...items] : items);
  };
  for (const f of files) {
    const name = String(f.name || '').toLowerCase();
    const text = String(f.text || '');
    if (name.endsWith('.json') || /^\s*\{/.test(text)) {
      const data = jsonParse(text, null);
      if (data && Array.isArray(data.marks)) {
        formats.add('moviefinder');
        for (const m of data.marks) {
          if (!m || !['movie', 'tv'].includes(m.media) || !validTmdbId(m.tmdbId)) continue;
          const rating = data.ratingScale === MAX ? (isRating(m.rating) ? m.rating : null) : legacyRating(m.rating);
          entries.push({ media: m.media, tmdb: m.tmdbId, title: cleanText(m.title, 200), year: m.year, seen: !!m.seen, rating, watchlist: !!m.watchlist, hidden: !!m.hidden, at: m.updatedAt });
        }
        for (const l of Array.isArray(data.lists) ? data.lists : []) {
          const listName = cleanText(l?.name, 60);
          const items = (Array.isArray(l?.items) ? l.items : [])
            .filter((i) => i && ['movie', 'tv'].includes(i.media) && validTmdbId(i.tmdbId))
            .map((i) => ({
              media: i.media,
              tmdb: i.tmdbId,
              title: cleanText(i.title, 200),
              position: Number.isInteger(i.position) && i.position > 0 && i.position <= 10_000 ? i.position : null,
              note: cleanText(i.note, 240),
            }));
          addList(listName, items);
        }
      }
      continue;
    }
    const rows = parseCsv(text);
    // Liste Letterboxd : un bloc de présentation (Date, Name, URL…), puis les titres sous « Position,Name,Year ».
    const at = rows.findIndex((r) => norm(r[0]) === 'position' && r.some((c) => norm(c) === 'name'));
    if (at > 0 && rows.some((r) => /letterboxd/i.test(r.join(',')))) {
      formats.add('letterboxd');
      const head = rows.findIndex((r, i) => i < at && norm(r[0]) === 'date' && r.some((c) => norm(c) === 'name'));
      const meta = head >= 0 ? records(rows.slice(head, at)) : [];
      const listName = cleanText(meta[0]?.name, 60) || cleanText(name.replace(/^.*\//, '').replace(/\.csv$/, ''), 60);
      const items = records(rows.slice(at))
        .map((r) => ({ title: cleanText(r.name, 200), year: yearOf(r.year), media: 'movie' }))
        .filter((i) => i.title);
      addList(listName, items);
      continue;
    }
    const recs = records(rows);
    if (!recs.length) continue;
    const keys = Object.keys(recs[0]);
    if (keys.includes('letterboxd uri')) {
      formats.add('letterboxd');
      // Le nom du fichier dit ce qu'il contient : watched, ratings, diary, watchlist, likes/films.
      const kind = /watchlist/.test(name) ? 'watchlist' : /likes/.test(name) ? 'likes' : 'seen';
      for (const r of recs) {
        const e = { title: r.name, year: yearOf(r.year), media: 'movie', at: r['watched date'] || r.date };
        if (kind === 'watchlist') e.watchlist = true;
        else {
          e.seen = true;
          if (kind === 'likes') e.liked = true;
          if (r.rating) e.rating = ratingFrom(r.rating, 5);
        }
        entries.push(e);
      }
      continue;
    }
    if (keys.includes('const')) {
      formats.add('imdb');
      const rated = keys.includes('your rating');
      for (const r of recs) {
        const media = mediaOf(r['title type']);
        if (media === 'skip') continue;
        const e = { imdb: r.const, title: r.title || r['original title'], year: yearOf(r.year || r['release date']), media };
        if (rated) {
          e.seen = true;
          e.rating = ratingFrom(r['your rating'], 10);
          e.at = r['date rated'];
        } else e.watchlist = true;
        entries.push(e);
      }
      continue;
    }
    // CSV libre : on cherche des colonnes qui ressemblent à titre, année, note, type, statut, identifiants.
    const titleKey = ['title', 'titre', 'name', 'nom', 'original title', 'titre original'].find((k) => keys.includes(k));
    const tmdbKey = ['tmdb', 'tmdb id', 'tmdbid', 'tmdb_id'].find((k) => keys.includes(k));
    const imdbKey = ['imdb', 'imdb id', 'imdbid', 'imdb_id', 'const'].find((k) => keys.includes(k));
    if (!titleKey && !tmdbKey && !imdbKey) continue;
    formats.add('csv');
    const ratingKey = ['rating', 'note', 'my rating', 'ma note', 'your rating', 'score'].find((k) => keys.includes(k));
    const scale = ratingKey ? scaleOf(recs.map((r) => r[ratingKey]).filter(Boolean)) : null;
    for (const r of recs) {
      const status = norm(pick(r, ['status', 'statut', 'etat', 'list', 'liste']));
      const media = mediaOf(pick(r, ['type', 'media', 'title type', 'kind']));
      if (media === 'skip') continue;
      const e = {
        title: titleKey ? r[titleKey] : '',
        year: yearOf(pick(r, ['year', 'annee', 'release year', 'date de sortie', 'release date'])),
        media,
        imdb: imdbKey ? r[imdbKey] : '',
        tmdb: tmdbKey && validTmdbId(Number(r[tmdbKey])) ? Number(r[tmdbKey]) : null,
      };
      if (/a voir|envie|watchlist|to watch|want/.test(status)) e.watchlist = true;
      else {
        e.seen = true;
        if (ratingKey && r[ratingKey]) e.rating = ratingFrom(r[ratingKey], scale);
      }
      entries.push(e);
    }
  }
  return { entries: merge(entries), lists, formats: [...formats] };
}

/** Un même titre peut venir de plusieurs fichiers (vu, noté, aimé) : on fusionne avant de chercher sur TMDB. */
function merge(entries) {
  const byKey = new Map();
  for (const e of entries) {
    const title = cleanText(e.title, 200);
    if (!title && !e.imdb && !e.tmdb) continue;
    const key = e.tmdb ? `${e.media}:${e.tmdb}` : e.imdb ? `imdb:${e.imdb}` : `${norm(title)}|${e.year || ''}|${e.media || ''}`;
    const cur = byKey.get(key) || { title, year: e.year || null, media: e.media || null, imdb: e.imdb || null, tmdb: e.tmdb || null };
    if (e.seen) cur.seen = true;
    if (e.watchlist) cur.watchlist = true;
    if (e.hidden) cur.hidden = true;
    if (e.liked) cur.liked = true;
    if (e.rating !== undefined && e.rating !== null) cur.rating = e.rating;
    if (e.at && (!cur.at || String(e.at) > String(cur.at))) cur.at = e.at;
    byKey.set(key, cur);
  }
  return [...byKey.values()].map((e) => {
    // Un « j'aime » Letterboxd sans note vaut « aimé ».
    if (e.liked && e.rating == null) e.rating = legacyRating(1);
    return e;
  });
}

// ---------------------------------------------------------------- recherche et écriture

async function resolve(e, language) {
  if (e.tmdb && (e.media === 'movie' || e.media === 'tv')) {
    const d = await getDetails(e.media, e.tmdb, { language }).catch(() => null);
    if (d) return { media: d.media, id: d.id };
  }
  if (e.imdb && /^tt\d+$/.test(e.imdb)) {
    const c = await findByImdb(e.imdb, language).catch(() => null);
    if (c) return { media: c.media, id: c.id };
  }
  if (e.title) {
    const c = await findTitle({ title: e.title, year: e.year, media: e.media === 'movie' || e.media === 'tv' ? e.media : null }, language).catch(() => null);
    if (c) return { media: c.media, id: c.id };
  }
  return null;
}

const dateOf = (v) => {
  const d = Date.parse(String(v || ''));
  return Number.isFinite(d) && d < Date.now() + 86_400_000 ? new Date(d).toISOString().replace('T', ' ').slice(0, 19) : undefined;
};

/**
 * Importe les entrées pour la personne. Ce qu'elle a déjà noté ou classé dans MovieFinder reste tel quel :
 * l'import complète, il ne corrige pas.
 */
export async function runImport(user, { entries, lists }, onProgress = () => {}) {
  const { language } = userCtx(user);
  const stats = { found: 0, seen: 0, rated: 0, watchlist: 0, kept: 0, lists: 0, listItems: 0 };
  const missing = [];
  let done = 0;
  const total = entries.length + [...lists.values()].reduce((n, l) => n + l.length, 0);
  const tick = () => {
    done++;
    if (done % 10 === 0 || done === total) onProgress({ done, total });
  };
  const BATCH = 100;
  const resolvedEntries = await pool(entries, 6, async (e) => {
    try {
      const found = await resolve(e, language);
      if (!found) {
        missing.push(e.year ? `${e.title} (${e.year})` : e.title || e.imdb);
        return null;
      }
      await ensureTitle(user, found.media, found.id);
      return { e, found };
    } finally {
      tick();
    }
  });
  const validEntries = resolvedEntries.filter((r) => r && !(r instanceof Error));
  for (let i = 0; i < validEntries.length; i += BATCH) {
    const chunk = validEntries.slice(i, i + BATCH);
    tx(() => {
      for (const { e, found } of chunk) {
        stats.found++;
        const cur = q.one('SELECT * FROM marks WHERE user_id = ? AND media = ? AND tmdb_id = ?', user.id, found.media, found.id);
        const at = dateOf(e.at);
        if (cur && (cur.rating !== null || cur.seen || cur.hidden)) {
          stats.kept++;
          continue;
        }
        if (e.rating !== undefined && e.rating !== null) {
          writeMarkSync(user, found.media, found.id, { rating: e.rating, at });
          stats.rated++;
        } else if (e.seen) {
          writeMarkSync(user, found.media, found.id, { seen: true, at });
          stats.seen++;
        } else if (e.hidden) {
          writeMarkSync(user, found.media, found.id, { hidden: true, at });
        } else if (e.watchlist && !cur?.watchlist) {
          writeMarkSync(user, found.media, found.id, { watchlist: true, at });
          stats.watchlist++;
        } else stats.kept++;
      }
    });
  }
  for (const [name, items] of lists) {
    let l = q.one('SELECT * FROM lists WHERE user_id = ? AND name = ?', user.id, name);
    if (!l) {
      if (q.one('SELECT COUNT(*) AS n FROM lists WHERE user_id = ?', user.id).n >= 100) {
        for (const _ of items) tick();
        continue;
      }
      const id = uuid();
      q.run('INSERT INTO lists (uuid, user_id, name, updated_at) VALUES (?, ?, ?, ?)', id, user.id, name, now());
      l = q.one('SELECT * FROM lists WHERE uuid = ?', id);
      stats.lists++;
    }
    const resolvedItems = await pool(items, 6, async (e) => {
      try {
        const found = await resolve(e, language);
        if (!found) {
          missing.push(e.year ? `${e.title} (${e.year})` : e.title);
          return null;
        }
        await ensureTitle(user, found.media, found.id);
        return { found, position: e.position ?? null, note: e.note || '' };
      } finally {
        tick();
      }
    });
    const validItems = resolvedItems.filter((r) => r && !(r instanceof Error));
    for (let i = 0; i < validItems.length; i += BATCH) {
      const chunk = validItems.slice(i, i + BATCH);
      tx(() => {
        let count = q.one('SELECT COUNT(*) AS n FROM list_items WHERE list_id = ?', l.id).n;
        for (const { found, position, note } of chunk) {
          try {
            const next = addItemSync(user, l, found.media, found.id, { position, note, count });
            if (next > count) {
              count = next;
              stats.listItems++;
            }
          } catch {
            // Liste pleine ou titre illisible : on passe au suivant.
          }
        }
      });
    }
  }
  return { stats, missing: [...new Set(missing)].slice(0, 200), missingCount: new Set(missing).size };
}
