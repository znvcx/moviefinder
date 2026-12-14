import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';

/**
 * Restauration demandée depuis l'administration : la base téléversée attend dans restore-pending.db.
 * Elle remplace la base au démarrage, avant toute ouverture ; l'ancienne est gardée à côté.
 */
function applyPendingRestore() {
  const pending = path.join(config.dataDir, 'restore-pending.db');
  if (!fs.existsSync(pending)) return false;
  if (fs.existsSync(config.dbPath)) {
    // Le journal WAL peut contenir des écritures pas encore reportées : on les reporte avant de mettre la base de côté.
    const old = new DatabaseSync(config.dbPath);
    old.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    old.close();
    fs.renameSync(config.dbPath, path.join(config.dataDir, 'moviefinder.before-restore.db'));
  }
  for (const ext of ['-wal', '-shm']) fs.rmSync(config.dbPath + ext, { force: true });
  fs.renameSync(pending, config.dbPath);
  console.log("[base] Sauvegarde restaurée. L'ancienne base est gardée dans moviefinder.before-restore.db.");
  return true;
}
const restored = applyPendingRestore();

export const db = new DatabaseSync(config.dbPath);
// trusted_schema = OFF : une base restaurée ne peut pas faire exécuter de fonctions par ses vues ou déclencheurs.
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA trusted_schema = OFF; PRAGMA secure_delete = ON;');
db.exec(fs.readFileSync(path.join(import.meta.dirname, 'schema.sql'), 'utf8'));
if (restored) {
  // Une sauvegarde peut contenir d'anciens liens de réinitialisation ou des sessions révoquées depuis : on les purge.
  db.exec('DELETE FROM reset_tokens; DELETE FROM sessions;');
}

// Colonnes ajoutées après la première version : ajoutées à une base existante si elles manquent.
function addColumn(table, column, definition) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
// Plateformes de la personne (identifiants TMDB des fournisseurs, en JSON).
addColumn('users', 'providers', "TEXT NOT NULL DEFAULT '[]'");
// Contrôle parental : âge maximal des titres proposés (NULL = aucun filtre). Réglé par un administrateur.
addColumn('users', 'max_age', 'INTEGER');
// Identifiant du compte sur le portail (SSO YunoHost ou autre proxy d'authentification).
addColumn('users', 'sso_user', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_sso ON users (sso_user) WHERE sso_user IS NOT NULL');
// Addon Stremio : empreinte du jeton secret de l'adresse d'installation, et le jeton chiffré (pour le réafficher).
addColumn('users', 'stremio_token', 'TEXT');
addColumn('users', 'stremio_token_enc', 'TEXT');
// Dernière visite de Stremio (à 5 minutes près), affichée dans les réglages.
addColumn('users', 'stremio_used_at', 'TEXT');
// La recherche de Stremio est-elle confiée à l'IA pour ce compte ? Activé par défaut.
addColumn('users', 'stremio_search', 'INTEGER NOT NULL DEFAULT 1');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_stremio ON users (stremio_token) WHERE stremio_token IS NOT NULL');
// Sessions : appareil (navigateur et système), dernière activité, et origine (« sso » : ouverte par le portail).
addColumn('sessions', 'device', "TEXT NOT NULL DEFAULT ''");
addColumn('sessions', 'last_used_at', 'TEXT');
addColumn('sessions', 'via', "TEXT NOT NULL DEFAULT 'password'");

// Visible des autres personnes de l'instance (recherche à plusieurs, conseils). Désactivé par défaut.
addColumn('users', 'social', 'INTEGER NOT NULL DEFAULT 0');
// Ce que la personne ne veut pas qu'on lui propose : { keys: [], words: [] }.
addColumn('users', 'limits', "TEXT NOT NULL DEFAULT '{}'");
addColumn('users', 'alerts_checked_at', 'TEXT');
// Programmes : ordre de visionnage et mot d'explication par titre.
addColumn('list_items', 'position', 'INTEGER');
addColumn('list_items', 'note', "TEXT NOT NULL DEFAULT ''");

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}

const clean = (params) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));

export const q = {
  one: (sql, ...p) => stmt(sql).get(...clean(p)),
  all: (sql, ...p) => stmt(sql).all(...clean(p)),
  run: (sql, ...p) => stmt(sql).run(...clean(p)),
};

/** Exécute fn (synchrone) dans une transaction ; un tx imbriqué rejoint la transaction en cours. */
let depth = 0;
export function tx(fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN');
  depth++;
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth--;
  }
}

/** Horodatage SQLite (UTC, "YYYY-MM-DD HH:MM:SS"), décalé de offsetMs. */
export const now = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString().replace('T', ' ').slice(0, 19);
export const uuid = () => crypto.randomUUID();
