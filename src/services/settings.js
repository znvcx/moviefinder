// Réglages de l'instance, modifiables à chaud par l'administration.
// Persistance SQLite + cache mémoire invalidé à chaque écriture + fallback garanti sur les valeurs par défaut.
import { q, tx } from '../db/index.js';
import { config } from '../config.js';
import { encrypt, settingContext, tryDecrypt, keyHint } from '../lib/crypto.js';
import { jsonParse } from '../lib/util.js';
import {
  CONFIG_DOMAINS,
  CONFIG_SCHEMA,
  SCHEMA_MAP,
  LEGACY_KEYS,
  REDACTED_MARKER,
  validateSettingValue,
  modernizePatch,
  clientSchema,
} from './config-schema.js';

let cache = null;
let configVersion = 1;

function valuesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function loadCache() {
  if (cache) return cache;
  const rows = q.all('SELECT key, value FROM settings');
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const next = new Map();
  for (const def of CONFIG_SCHEMA) {
    if (def.secret) {
      // Les secrets restent chiffrés en base et ne sont chargés que sous forme de statut (jamais en clair dans le cache général).
      const raw = map.get(def.key);
      const dec = raw ? tryDecrypt(jsonParse(raw, null), settingContext(def.key)) : null;
      next.set(def.key, { configured: !!dec, hint: dec ? keyHint(dec) : null });
      continue;
    }
    const raw = map.get(def.key);
    if (raw === undefined) {
      next.set(def.key, def.default);
      continue;
    }
    const parsed = jsonParse(raw, undefined);
    const check = validateSettingValue(def, parsed);
    next.set(def.key, check.ok ? check.value : def.default);
  }
  cache = next;
  return cache;
}

export function invalidateConfigCache() {
  cache = null;
  configVersion++;
}

export const getConfigVersion = () => configVersion;

export function getSetting(name) {
  const def = SCHEMA_MAP.get(name);
  if (!def) {
    const row = q.one('SELECT value FROM settings WHERE key = ?', name);
    return row ? jsonParse(row.value, undefined) : undefined;
  }
  if (def.secret) {
    const row = q.one('SELECT value FROM settings WHERE key = ?', name);
    return row ? tryDecrypt(jsonParse(row.value, null), settingContext(name)) : null;
  }
  const c = loadCache();
  return c.has(name) ? c.get(name) : def.default;
}

export function setSetting(name, value) {
  const def = SCHEMA_MAP.get(name);
  if (def?.secret) {
    if (!value) q.run('DELETE FROM settings WHERE key = ?', name);
    else {
      q.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        name,
        JSON.stringify(encrypt(value, settingContext(name)))
      );
    }
  } else {
    q.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      name,
      JSON.stringify(value)
    );
  }
  invalidateConfigCache();
}

/** Droit d'un nouveau compte aux moteurs IA de l'instance, selon le mode d'inscription (1 ou 0). */
export const instanceKeysForNewAccount = () => (getSetting('registrationMode') === 'own_keys' ? 0 : 1);

/** Compatibilité : renvoie les 7 réglages historiques attendus par l'ancienne API /admin. */
export const allSettings = () => Object.fromEntries(LEGACY_KEYS.map((k) => [k, getSetting(k)]));

/** Renvoie toutes les valeurs (secrets masqués sous forme { configured, hint }). */
export function fullConfigValues() {
  const c = loadCache();
  const out = {};
  for (const def of CONFIG_SCHEMA) {
    out[def.key] = c.get(def.key);
  }
  return out;
}

/** Renvoie la projection publique (uniquement les champs marqués public: true, jamais de secret). */
export function publicConfig() {
  const c = loadCache();
  const out = {};
  for (const def of CONFIG_SCHEMA) {
    if (def.public && !def.secret) out[def.key] = c.get(def.key);
  }
  return out;
}

export function adminConfigPayload() {
  return {
    version: configVersion,
    schema: clientSchema(),
    values: fullConfigValues(),
    audit: listAudit(30),
  };
}

function recordAudit(userId, action, summary, diff) {
  if (!diff.length) return;
  q.run(
    'INSERT INTO settings_audit (user_id, action, summary, diff) VALUES (?, ?, ?, ?)',
    userId ?? null,
    action,
    summary || '',
    JSON.stringify(diff)
  );
}

/**
 * Valide un lot de modifications sans écrire en base.
 * Retourne { valid, errors, ignored, changes }.
 */
export function validatePatch(patch, { ignoreUnknown = false } = {}) {
  const valid = {};
  const errors = [];
  const ignored = [];
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { valid, errors: [{ key: '*', error: 'Objet JSON attendu.' }], ignored, changes: [] };
  }
  const c = loadCache();
  const changes = [];
  for (const [key, raw] of Object.entries(modernizePatch(patch))) {
    const def = SCHEMA_MAP.get(key);
    if (!def) {
      if (ignoreUnknown) {
        ignored.push({ key, reason: 'unknown' });
        continue;
      }
      errors.push({ key, error: 'Paramètre inconnu.' });
      continue;
    }
    const res = validateSettingValue(def, raw);
    if (!res.ok) {
      errors.push({ key, error: res.error });
      continue;
    }
    if (res.skip) {
      ignored.push({ key, reason: 'redacted' });
      continue;
    }
    valid[key] = res.value;
    if (def.secret) {
      const prev = c.get(key);
      const willConfigure = !!res.value;
      if (willConfigure !== prev.configured || res.value) {
        changes.push({ key, label: def.label, from: prev.configured ? REDACTED_MARKER : '', to: willConfigure ? REDACTED_MARKER : '', secret: true });
      }
    } else {
      const prev = c.get(key);
      if (!valuesEqual(prev, res.value)) {
        changes.push({ key, label: def.label, from: prev, to: res.value, secret: false });
      }
    }
  }
  return { valid, errors, ignored, changes };
}

/**
 * Applique un lot validé en transaction, journalise le diff (secrets masqués) et invalide le cache.
 */
export function updateSettings(patch, userId, { action = 'update', summary = '', ignoreUnknown = false } = {}) {
  const check = validatePatch(patch, { ignoreUnknown });
  if (check.errors.length) {
    const err = new Error(check.errors.map((e) => `${e.key} : ${e.error}`).join(' ; '));
    err.status = 400;
    err.details = check.errors;
    throw err;
  }
  if (!check.changes.length) {
    return { updated: 0, changes: [], ignored: check.ignored, version: configVersion, values: fullConfigValues() };
  }
  tx(() => {
    for (const ch of check.changes) {
      const def = SCHEMA_MAP.get(ch.key);
      const val = check.valid[ch.key];
      if (def.secret) {
        if (!val) q.run('DELETE FROM settings WHERE key = ?', ch.key);
        else {
          q.run(
            'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
            ch.key,
            JSON.stringify(encrypt(val, settingContext(ch.key)))
          );
        }
      } else {
        q.run(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
          ch.key,
          JSON.stringify(val)
        );
      }
    }
    const label = summary || (check.changes.length === 1 ? `Modification de « ${check.changes[0].label} »` : `${check.changes.length} paramètres mis à jour`);
    recordAudit(userId, action, label, check.changes.map(({ key, label: l, from, to, secret }) => ({ key, label: l, from, to, ...(secret ? { secret: true } : {}) })));
  });
  invalidateConfigCache();
  return { updated: check.changes.length, changes: check.changes, ignored: check.ignored, version: configVersion, values: fullConfigValues() };
}

/**
 * Réinitialise une section (domain) ou l'ensemble des paramètres à leurs valeurs par défaut.
 * Les clés secrètes ne sont pas effacées lors d'une réinitialisation partielle/globale sans demande explicite.
 */
export function resetSettings(domain, userId) {
  let targetDefs;
  let action;
  let summary;
  if (domain && domain !== 'all') {
    const dom = CONFIG_DOMAINS.find((d) => d.id === domain);
    if (!dom) {
      const err = new Error('Section inconnue.');
      err.status = 400;
      throw err;
    }
    targetDefs = CONFIG_SCHEMA.filter((d) => d.domain === domain && !d.secret);
    action = 'reset_section';
    summary = `Réinitialisation de la section « ${dom.label} »`;
  } else {
    targetDefs = CONFIG_SCHEMA.filter((d) => !d.secret);
    action = 'reset_all';
    summary = 'Réinitialisation globale des paramètres';
  }
  const patch = Object.fromEntries(targetDefs.map((d) => [d.key, d.default]));
  return updateSettings(patch, userId, { action, summary });
}

export function listAudit(limit = 30) {
  const rows = q.all(
    `SELECT a.id, a.action, a.summary, a.diff, a.created_at, u.name AS user_name, u.email AS user_email
     FROM settings_audit a
     LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.id DESC
     LIMIT ?`,
    Math.min(Math.max(1, Number(limit) || 30), 100)
  );
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    summary: r.summary,
    diff: jsonParse(r.diff, []),
    createdAt: r.created_at,
    author: r.user_name || 'Système',
  }));
}

export function rollbackAudit(auditId, userId) {
  const row = q.one('SELECT * FROM settings_audit WHERE id = ?', Number(auditId));
  if (!row) {
    const err = new Error('Entrée d’historique introuvable.');
    err.status = 404;
    throw err;
  }
  const diff = jsonParse(row.diff, []);
  const before = modernizePatch(Object.fromEntries(diff.map((ch) => [ch.key, ch.from])));
  const patch = {};
  for (const [key, value] of Object.entries(before)) {
    const def = SCHEMA_MAP.get(key);
    if (!def || def.secret) continue;
    patch[key] = value;
  }
  return updateSettings(patch, userId, { action: 'rollback', summary: `Retour avant l’entrée #${row.id}` });
}

/** Exporte toute la configuration en JSON (secrets automatiquement masqués). */
export function exportConfig() {
  const c = loadCache();
  const values = {};
  for (const def of CONFIG_SCHEMA) {
    values[def.key] = def.secret ? REDACTED_MARKER : c.get(def.key);
  }
  return {
    app: 'moviefinder',
    schemaVersion: 1,
    configVersion,
    exportedAt: new Date().toISOString(),
    values,
  };
}

/**
 * Importe une configuration JSON (avec validation complète avant écriture).
 * Si dryRun = true, renvoie uniquement le rapport de prévisualisation.
 */
export function importConfig(payload, userId, { dryRun = false } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const err = new Error('Le fichier JSON doit contenir un objet.');
    err.status = 400;
    throw err;
  }
  const values = payload.values && typeof payload.values === 'object' && !Array.isArray(payload.values) ? payload.values : payload;
  if (dryRun) {
    const check = validatePatch(values, { ignoreUnknown: true });
    return {
      ok: check.errors.length === 0,
      errors: check.errors,
      ignored: check.ignored,
      changes: check.changes,
    };
  }
  return updateSettings(values, userId, {
    action: 'import',
    summary: 'Importation de configuration JSON',
    ignoreUnknown: true,
  });
}

// ---------------------------------------------------------------- clé TMDB (chiffrée en base)

export function tmdbKey() {
  if (config.tmdbKey) return config.tmdbKey;
  const row = q.one("SELECT value FROM settings WHERE key = 'tmdbKey'");
  return row ? tryDecrypt(jsonParse(row.value, null), settingContext('tmdbKey')) : null;
}

export function setTmdbKey(key) {
  if (!key) return q.run("DELETE FROM settings WHERE key = 'tmdbKey'");
  q.run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    'tmdbKey',
    JSON.stringify(encrypt(key, settingContext('tmdbKey')))
  );
  invalidateConfigCache();
}

export function tmdbStatus() {
  if (config.tmdbKey) return { configured: true, fromEnv: true, hint: keyHint(config.tmdbKey) };
  const k = tmdbKey();
  return { configured: !!k, fromEnv: false, hint: k ? keyHint(k) : null };
}
