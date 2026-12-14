import crypto from 'node:crypto';
import { config } from '../config.js';

// Clé dérivée par HKDF ; chaque texte chiffré est lié à son contexte (données associées, AAD) :
// copiée vers une autre ligne ou un autre réglage, une clé chiffrée devient indéchiffrable.
const key = Buffer.from(crypto.hkdfSync('sha256', config.secret, 'moviefinder', 'secrets:v1', 32));
const b64 = (x) => x.toString('base64url');

/** Chiffre une chaîne en AES-256-GCM, liée à `context`. Format : v1.iv.tag.data (base64url). */
export function encrypt(plain, context) {
  if (!context) throw new Error('Contexte de chiffrement manquant');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', b64(iv), b64(cipher.getAuthTag()), b64(data)].join('.');
}

export function decrypt(payload, context) {
  const [v, iv, tag, data] = String(payload).split('.');
  if (v !== 'v1' || !iv || !tag || data === undefined) throw new Error('Format de chiffrement inconnu');
  const tagBuf = Buffer.from(tag, 'base64url');
  if (tagBuf.length !== 16) throw new Error('Format de chiffrement inconnu');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(String(context), 'utf8'));
  decipher.setAuthTag(tagBuf);
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

/** Déchiffre, ou null si le secret a changé (la clé devra être ressaisie). */
export function tryDecrypt(payload, context) {
  if (!payload) return null;
  try {
    return decrypt(payload, context);
  } catch {
    return null;
  }
}

export const engineKeyContext = (engineUuid) => `ai_engine:${engineUuid}`;
export const settingContext = (name) => `setting:${name}`;

const SCRYPT_V1 = { N: 16384, r: 8, p: 1 };
const SCRYPT_V2 = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT_V2);
  return `scrypt2$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password, stored) {
  const [algo, salt, hash] = String(stored).split('$');
  const params = algo === 'scrypt2' ? SCRYPT_V2 : algo === 'scrypt' ? SCRYPT_V1 : null;
  if (!params || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  if (expected.length === 0) return false;
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64url'), expected.length, params);
  return crypto.timingSafeEqual(expected, actual);
}

export const needsRehash = (stored) => !String(stored).startsWith('scrypt2$');

/** Comparaison à temps constant de deux chaînes (code d'installation…). */
export function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y) && String(a).length === String(b).length;
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Indice affichable d'une clé : ses 4 derniers caractères. */
export const keyHint = (k) => (k && k.length > 8 ? `…${k.slice(-4)}` : '…');
