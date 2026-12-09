import { neon } from '@neondatabase/serverless';

/** A row returned by a query. */
export type Row = Record<string, unknown>;

/** Runs one parameterised SQL statement and returns its rows. */
export type QueryFn = (text: string, params?: unknown[]) => Promise<Row[]>;

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS games (
    code       TEXT PRIMARY KEY,
    data       JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS games_updated_at_idx ON games (updated_at)`,
  // Latest chat line per player per game. Neon Realtime streams this table
  // to the browser; seq goes up by one on every message so repeats still show.
  `CREATE TABLE IF NOT EXISTS game_chat (
    game_code  TEXT NOT NULL,
    sender_id  TEXT NOT NULL,
    text       TEXT NOT NULL,
    seq        INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_code, sender_id)
  )`,
];

let cachedQuery: QueryFn | null = null;

/**
 * Returns a query function backed by Neon's HTTP driver.
 * DATABASE_URL is read on the server only and never reaches the browser.
 */
export function getNeonQuery(): QueryFn {
  if (cachedQuery) return cachedQuery;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set. Add your Neon connection string to the environment.');
  }
  const sql = neon(url);
  cachedQuery = async (text, params = []) => (await sql.query(text, params)) as Row[];
  return cachedQuery;
}

const schemaReady = new WeakMap<QueryFn, Promise<void>>();

/** Creates the games table once per running instance if it doesn't exist yet. */
export function ensureSchema(query: QueryFn): Promise<void> {
  let ready = schemaReady.get(query);
  if (!ready) {
    ready = (async () => {
      for (const stmt of SCHEMA_SQL) await query(stmt);
    })();
    // If creation fails, let the next request try again.
    ready.catch(() => schemaReady.delete(query));
    schemaReady.set(query, ready);
  }
  return ready;
}
