CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  uuid          TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  disabled      INTEGER NOT NULL DEFAULT 0,
  language      TEXT NOT NULL DEFAULT 'fr-FR',
  region        TEXT NOT NULL DEFAULT 'FR',
  taste_note    TEXT NOT NULL DEFAULT '',
  calibrated    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at  TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- Réglages de l'instance (clé TMDB chiffrée, inscriptions, quotas…)
CREATE TABLE IF NOT EXISTS settings (
  key    TEXT PRIMARY KEY,
  value  TEXT
);

-- Moteurs IA : user_id NULL = moteur de l'instance (administration), sinon moteur personnel.
CREATE TABLE IF NOT EXISTS ai_engines (
  id            INTEGER PRIMARY KEY,
  uuid          TEXT NOT NULL UNIQUE,
  user_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL,
  model         TEXT NOT NULL,
  label         TEXT,
  api_key_enc   TEXT,
  key_hint      TEXT,
  base_url      TEXT,
  is_default    INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'ok',
  last_error    TEXT,
  last_error_at TEXT,
  price_in      REAL,
  price_out     REAL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ai_engines_user ON ai_engines (user_id);

-- Fiches TMDB résumées, gardées pour la bibliothèque et le profil de goût.
CREATE TABLE IF NOT EXISTS titles (
  media       TEXT NOT NULL CHECK (media IN ('movie', 'tv')),
  tmdb_id     INTEGER NOT NULL,
  data        TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (media, tmdb_id)
);

-- Ce que chaque personne a vu, aimé, détesté, veut voir ou a écarté.
-- rating : 2 = adoré, 1 = aimé, -1 = pas aimé, NULL = pas d'avis.
CREATE TABLE IF NOT EXISTS marks (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media       TEXT NOT NULL,
  tmdb_id     INTEGER NOT NULL,
  seen        INTEGER NOT NULL DEFAULT 0,
  rating      INTEGER CHECK (rating IN (-1, 1, 2)),
  watchlist   INTEGER NOT NULL DEFAULT 0,
  hidden      INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, media, tmdb_id)
);
CREATE INDEX IF NOT EXISTS marks_user ON marks (user_id, updated_at DESC);

-- Recherches IA : demande, compréhension, résultats ; parent_id pour les affinages successifs.
CREATE TABLE IF NOT EXISTS searches (
  id          INTEGER PRIMARY KEY,
  uuid        TEXT NOT NULL UNIQUE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id   INTEGER REFERENCES searches(id) ON DELETE SET NULL,
  prompt      TEXT NOT NULL,
  intent      TEXT,
  results     TEXT,
  engine      TEXT,
  instance_ai INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS searches_user ON searches (user_id, created_at DESC);

-- Consommation IA (jetons et coût estimé) par appel.
CREATE TABLE IF NOT EXISTS usage (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  engine_id   INTEGER REFERENCES ai_engines(id) ON DELETE SET NULL,
  instance_ai INTEGER NOT NULL DEFAULT 1,
  kind        TEXT NOT NULL,
  input       INTEGER NOT NULL DEFAULT 0,
  output      INTEGER NOT NULL DEFAULT 0,
  cost        REAL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS usage_created ON usage (created_at);

-- Cache des réponses TMDB.
CREATE TABLE IF NOT EXISTS cache (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);
