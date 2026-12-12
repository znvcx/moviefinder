import { HttpError } from './util.js';

// Mots de passe parmi les plus essayés (listes publiques), qui passeraient la règle de longueur.
const COMMON = new Set(
  `motdepasse motdepasse1 motdepasse123 motdepasse1234 password1234 password123 passwordpassword 1234567890 12345678910
  0123456789 1111111111 0000000000 azertyuiop azertyuiop1 azertyuiop123 qwertyuiop qwertyuiop123 qwerty1234 qwerty12345
  azerty1234 azerty12345 iloveyou12 jetaime123 jetaimetoi soleil1234 bonjour123 football123 abcdefghij abcdef1234
  1q2w3e4r5t 1qaz2wsx3edc qazwsxedc123 aaaaaaaaaa moviefinder moviefinder1 moviefinder123 cinema1234 netflix123
  changeme123 welcome123 letmein123 admin12345 administrator`.split(/\s+/)
);

/**
 * Vérifie un nouveau mot de passe : 10 caractères au moins, pas un des plus courants,
 * ni l'adresse e-mail ou le prénom de la personne. Lève une erreur 400 expliquée sinon.
 */
export function checkNewPassword(password, { email = '', name = '' } = {}) {
  const p = String(password ?? '');
  if (p.length < 10) throw new HttpError(400, 'Le mot de passe doit faire au moins 10 caractères.');
  if (p.length > 256) throw new HttpError(400, 'Le mot de passe est trop long (256 caractères au plus).');
  const low = p.toLowerCase();
  const local = String(email).toLowerCase().split('@')[0];
  if (COMMON.has(low) || /^(.)\1+$/.test(p) || /^(.{1,3})\1+$/.test(low)) throw new HttpError(400, 'Ce mot de passe est trop courant : choisis-en un autre, par exemple trois ou quatre mots sans lien entre eux.');
  if ((local.length >= 4 && low.includes(local)) || low === String(email).toLowerCase() || (name.length >= 4 && low === String(name).toLowerCase())) {
    throw new HttpError(400, "Le mot de passe ne doit pas reprendre ton adresse e-mail ou ton prénom.");
  }
  return p;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
