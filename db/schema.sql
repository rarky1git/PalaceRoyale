-- Palace Royale database schema (Neon / plain Postgres).
--
-- The API also creates this table on its own the first time it runs,
-- so running this file by hand is optional. It is kept here so the
-- schema is easy to read and to recreate.

CREATE TABLE IF NOT EXISTS games (
  code       TEXT PRIMARY KEY,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lets an optional cleanup job find old games quickly.
CREATE INDEX IF NOT EXISTS games_updated_at_idx ON games (updated_at);
