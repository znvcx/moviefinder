// Genres canoniques : un même mot pour les films et les séries, qui n'ont pas les mêmes identifiants TMDB.
// Un genre absent côté séries (romance, horreur, thriller…) y est cherché par mot-clé TMDB.
export const GENRES = {
  action: { label: 'Action', movie: [28], tv: [10759], words: ['action', 'baston', 'castagne', 'explosions?', 'cascades?'] },
  adventure: { label: 'Aventure', movie: [12], tv: [10759], words: ['aventures?', 'adventure', 'quete', 'quest', 'epopee'] },
  animation: { label: 'Animation', movie: [16], tv: [16], words: ['animation', 'anime', 'animes', 'dessins? animes?', 'cartoon', 'pixar', 'ghibli'] },
  comedy: { label: 'Comédie', movie: [35], tv: [35], words: ['comedies?', 'comedy', 'drole', 'droles', 'rire', 'marrant', 'humour', 'funny', 'sitcom'] },
  crime: { label: 'Crime', movie: [80], tv: [80], words: ['crimes?', 'policiers?', 'polar', 'gangsters?', 'mafia', 'braquage', 'heist', 'detective', 'enquete'] },
  documentary: { label: 'Documentaire', movie: [99], tv: [99], words: ['documentaires?', 'docu', 'documentary'] },
  drama: { label: 'Drame', movie: [18], tv: [18], words: ['drames?', 'drama', 'dramatique', 'emouvant', 'pleurer'] },
  family: { label: 'Familial', movie: [10751], tv: [10751], words: ['familial', 'famille', 'family', 'enfants', 'kids'] },
  fantasy: { label: 'Fantastique', movie: [14], tv: [10765], words: ['fantasy', 'fantastique', 'magie', 'dragons?', 'sorciers?'] },
  history: { label: 'Histoire', movie: [36], tv: [], words: ['histoire vraie', 'historiques?', 'history', 'epoque', 'biopic'] },
  horror: { label: 'Horreur', movie: [27], tv: [], words: ['horreur', 'horror', 'flippant', 'epouvante', 'gore', 'peur', 'slasher'] },
  music: { label: 'Musique', movie: [10402], tv: [], words: ['musique', 'musical', 'comedie musicale', 'music', 'concert'] },
  mystery: { label: 'Mystère', movie: [9648], tv: [9648], words: ['mysteres?', 'mystery', 'whodunit', 'enigmes?'] },
  romance: { label: 'Romance', movie: [10749], tv: [], words: ['romance', 'romantiques?', 'amour', 'love', 'amoureux', 'histoire d amour', 'romcom'] },
  scifi: { label: 'Science-fiction', movie: [878], tv: [10765], words: ['science-fiction', 'science fiction', 'sf', 'sci-fi', 'scifi', 'futur', 'espace', 'extraterrestres?', 'aliens?', 'robots?', 'dystopie'] },
  thriller: { label: 'Thriller', movie: [53], tv: [], words: ['thrillers?', 'suspense', 'haletant', 'tension'] },
  war: { label: 'Guerre', movie: [10752], tv: [10768], words: ['guerre', 'war', 'militaire', 'soldats?'] },
  western: { label: 'Western', movie: [37], tv: [37], words: ['westerns?', 'cowboys?', 'far west', 'far-west'] },
  reality: { label: 'Téléréalité', movie: [], tv: [10764], words: ['telerealite', 'reality'] },
};

/** Mot-clé TMDB (en anglais) qui remplace un genre absent pour un type de média. */
export const GENRE_KEYWORD = { romance: 'romance', horror: 'horror', thriller: 'thriller', history: 'historical', music: 'music' };

const BY_ID = { movie: new Map(), tv: new Map() };
for (const [key, g] of Object.entries(GENRES)) {
  for (const id of g.movie) if (!BY_ID.movie.has(id)) BY_ID.movie.set(id, key);
  for (const id of g.tv) if (!BY_ID.tv.has(id)) BY_ID.tv.set(id, key);
}
// Les genres doubles des séries comptent pour leurs deux moitiés.
const TV_DOUBLE = { 10759: ['action', 'adventure'], 10765: ['scifi', 'fantasy'], 10768: ['war'] };

/** Genres canoniques d'une liste d'identifiants TMDB. */
export function genreKeys(media, ids = []) {
  const out = new Set();
  for (const id of ids) {
    if (media === 'tv' && TV_DOUBLE[id]) TV_DOUBLE[id].forEach((k) => out.add(k));
    else if (BY_ID[media]?.has(id)) out.add(BY_ID[media].get(id));
  }
  return [...out];
}

export const genreLabel = (key) => GENRES[key]?.label || key;
export const isGenre = (key) => Object.hasOwn(GENRES, key);
