// Adresse d'installation de l'addon Stremio : un jeton secret propre au compte.
// En base : son empreinte (pour reconnaître le compte) et le jeton chiffré (pour le réafficher dans les réglages).
import { config } from '../config.js';
import { q, now } from '../db/index.js';
import { encrypt, tryDecrypt, randomToken, sha256 } from '../lib/crypto.js';

const TOKEN_RE = /^[\w-]{32}$/;
const context = (user) => `stremio:${user.uuid}`;
const listeners = new Set();

/** Prévenu quand l'adresse d'un compte change (pour vider ce qui est gardé en mémoire pour lui). */
export const onTokenChange = (fn) => listeners.add(fn);
const changed = (user) => listeners.forEach((fn) => fn(user.id));

/** Jeton actuel du compte, ou null si l'addon n'est pas activé. */
export const stremioToken = (user) => (user.stremio_token_enc ? tryDecrypt(user.stremio_token_enc, context(user)) : null);

/** Nouveau jeton : l'ancienne adresse cesse aussitôt de fonctionner. */
export function renewStremioToken(user) {
  const token = randomToken(24);
  q.run('UPDATE users SET stremio_token = ?, stremio_token_enc = ?, stremio_used_at = NULL WHERE id = ?', sha256(token), encrypt(token, context(user)), user.id);
  changed(user);
  return token;
}

export function disableStremio(user) {
  q.run('UPDATE users SET stremio_token = NULL, stremio_token_enc = NULL, stremio_used_at = NULL WHERE id = ?', user.id);
  changed(user);
}

/** Compte actif qui porte ce jeton, ou null. */
export const userOfToken = (token) => (TOKEN_RE.test(String(token)) ? q.one('SELECT * FROM users WHERE stremio_token = ? AND disabled = 0', sha256(String(token))) || null : null);

/** Note le passage de Stremio, au plus une fois toutes les 5 minutes (la requête n'écrit rien entre-temps). */
export function touchStremio(user) {
  q.run('UPDATE users SET stremio_used_at = ? WHERE id = ? AND (stremio_used_at IS NULL OR stremio_used_at < ?)', now(), user.id, now(-5 * 60_000));
}

/** Adresse publique de l'application, telle que le navigateur la voit (derrière le proxy). */
export const publicBase = (req) => `${req.protocol}://${req.get('host')}${config.basePath === '/' ? '' : config.basePath}`;
export const manifestUrl = (req, token) => `${publicBase(req)}/stremio/${token}/manifest.json`;
