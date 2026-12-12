// Classifications par âge (contrôle parental) : ce qu'une classification veut dire, pays par pays.

// Âge minimal conseillé pour chaque classification, dans l'ordre croissant (l'ordre sert au filtre de TMDB).
const TABLES = {
  FR: [['U', 0], ['TP', 0], ['10', 10], ['12', 12], ['16', 16], ['18', 18]],
  BE: [['AL', 0], ['KT', 0], ['6', 6], ['9', 9], ['12', 12], ['14', 14], ['16', 16], ['18', 18]],
  CH: [['0', 0], ['6', 6], ['8', 8], ['10', 10], ['12', 12], ['14', 14], ['16', 16], ['18', 18]],
  DE: [['0', 0], ['6', 6], ['12', 12], ['16', 16], ['18', 18]],
  GB: [['U', 0], ['PG', 8], ['12A', 12], ['12', 12], ['15', 15], ['18', 18], ['R18', 18]],
  US: [['G', 0], ['PG', 8], ['PG-13', 13], ['R', 17], ['NC-17', 18]],
  CA: [['G', 0], ['PG', 8], ['14A', 14], ['18A', 18], ['R', 18]],
};
// Séries américaines (TV Parental Guidelines), souvent seule classification connue.
const US_TV = { 'TV-Y': 0, 'TV-Y7': 7, 'TV-G': 0, 'TV-PG': 10, 'TV-14': 14, 'TV-MA': 17 };
const GENERAL = new Set(['U', 'TP', 'G', 'AL', 'KT', 'ALL', 'TOUS PUBLICS', 'TOUT PUBLIC', 'L', 'A']);

/** Âge correspondant à une classification, ou null si elle est inconnue. */
export function certAge(cert, country = 'US') {
  const c = String(cert || '').trim().toUpperCase();
  if (!c) return null;
  const table = TABLES[country] || [];
  const hit = table.find(([k]) => k === c);
  if (hit) return hit[1];
  if (US_TV[c] !== undefined) return US_TV[c];
  for (const t of [TABLES.US, TABLES.GB]) {
    const h = t.find(([k]) => k === c);
    if (h) return h[1];
  }
  if (GENERAL.has(c)) return 0;
  // « -12 », « 12+ », « FSK 16 », « M/14 » : le premier nombre plausible est l'âge.
  const n = /(\d{1,2})/.exec(c);
  return n && Number(n[1]) <= 21 ? Number(n[1]) : null;
}

/** Âge d'une fiche complète (classification du pays de la personne, sinon des États-Unis). */
export const ageOf = (d) => certAge(d.certification, d.certCountry || 'US');

/**
 * Le titre convient-il à un compte limité à maxAge ans ? Sans classification connue, seuls
 * l'animation et les titres familiaux passent : dans le doute, on écarte.
 */
export function ageAllowed(d, maxAge) {
  if (maxAge === null || maxAge === undefined) return true;
  if (d.adult) return false;
  const a = ageOf(d);
  if (a !== null) return a <= maxAge;
  return (d.genres || []).some((g) => g === 'animation' || g === 'family');
}

/** Filtre de découverte TMDB pour les films (classification maximale du pays), ou rien si le pays n'est pas connu. */
export function certFilter(region, maxAge) {
  if (maxAge === null || maxAge === undefined) return {};
  const country = TABLES[region] ? region : 'US';
  const ok = TABLES[country].filter(([, age]) => age <= maxAge);
  if (!ok.length) return {};
  return { certification_country: country, 'certification.lte': ok.at(-1)[0] };
}

export const AGE_CHOICES = [0, 6, 10, 12, 14, 16];
