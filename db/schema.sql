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

-- In-game chat: the latest line per player per game. Neon Realtime streams
-- this table to players' browsers. seq goes up by one on every message.
CREATE TABLE IF NOT EXISTS game_chat (
  game_code  TEXT NOT NULL,
  sender_id  TEXT NOT NULL,
  text       TEXT NOT NULL,
  seq        INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (game_code, sender_id)
);
