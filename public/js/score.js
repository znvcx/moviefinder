// Échelle commune à la notation, à la bibliothèque et au profil de goût.
export const MAX = 10;
export const LOVED = 9;
export const LIKED = 6;
export const DISLIKED = 4;

export const isRating = (v) => Number.isInteger(v) && v >= 0 && v <= MAX;
export const band = (v) => (!isRating(v) ? null : v >= LOVED ? 'loved' : v >= LIKED ? 'liked' : v <= DISLIKED ? 'disliked' : 'mixed');

const WEIGHTS = [-2.2, -1.8, -1.5, -1.1, -0.6, 0, 0.5, 1, 1.4, 2, 2.3];
export const ratingWeight = (v) => (isRating(v) ? WEIGHTS[v] : 0);

export const legacyRating = (v) => (v === 2 ? 9 : v === 1 ? 7 : v === -1 ? 3 : null);
