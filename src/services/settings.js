// Réglages de l'instance, modifiables par l'administration.
import { q } from '../db/index.js';
import { config } from '../config.js';
import { encrypt, settingContext, tryDecrypt, keyHint } from '../lib/crypto.js';
import { jsonParse } from '../lib/util.js';

const DEFAULTS = {
  instanceName: 'MovieFinder',
  allowRegistration: config.allowRegistration,
  // Recherches IA par personne et par jour sur les moteurs de l'instance (0 = illimité). Les admins n'ont pas de plafond.
  dailyQuota: 25,
  // Les personnes peuvent brancher leur propre clé IA (elle passe alors avant celles de l'instance, sans quota).
  userKeys: true,
  defaultRegion: 'FR',
  defaultLanguage: 'fr-FR',
  // Plafond de dépense mensuelle des moteurs de l'instance, en dollars (0 = aucun).
  monthlyBudget: 0,
};

export function getSetting(name) {
  const row = q.one('SELECT value FROM settings WHERE key = ?', name);
  return row ? jsonParse(row.value, DEFAULTS[name]) : DEFAULTS[name];
}

export function setSetting(name, value) {
  q.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', name, JSON.stringify(value));
}

export const allSettings = () => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, getSetting(k)]));

// ---------------------------------------------------------------- clé TMDB (chiffrée en base)

export function tmdbKey() {
  if (config.tmdbKey) return config.tmdbKey;
  const row = q.one("SELECT value FROM settings WHERE key = 'tmdbKey'");
  return row ? tryDecrypt(jsonParse(row.value, null), settingContext('tmdbKey')) : null;
}

export function setTmdbKey(key) {
  if (!key) return q.run("DELETE FROM settings WHERE key = 'tmdbKey'");
  setSetting('tmdbKey', encrypt(key, settingContext('tmdbKey')));
}

export function tmdbStatus() {
  if (config.tmdbKey) return { configured: true, fromEnv: true, hint: keyHint(config.tmdbKey) };
  const k = tmdbKey();
  return { configured: !!k, fromEnv: false, hint: k ? keyHint(k) : null };
}
