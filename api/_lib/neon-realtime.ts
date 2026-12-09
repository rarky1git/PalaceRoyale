import { createRealtime, rawSql, type SealedLiveQuery } from '@neon/realtime/server';

/** One row of the live chat query. */
export interface ChatRow {
  sender_id: string;
  text: string;
  seq: number;
}

/** What the browser needs to start (or renew) the live chat subscription. */
export interface ChatLiveQuery {
  /** Neon Realtime WebSocket endpoint (not a secret). */
  url: string;
  /** Sealed query: a short-lived bearer capability (about 60 seconds). */
  query: SealedLiveQuery<ChatRow>;
}

let realtime: ReturnType<typeof createRealtime> | null = null;

/** Database name sealed into every query: NEON_REALTIME_DB, else the one in DATABASE_URL. */
function databaseName(): string {
  if (process.env.NEON_REALTIME_DB) return process.env.NEON_REALTIME_DB;
  try {
    const name = new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '');
    if (name) return decodeURIComponent(name);
  } catch {
    /* fall through */
  }
  return 'neondb';
}

/**
 * Seals the live chat query for one game. The secret stays on the server;
 * the browser only gets a capability for this exact query.
 */
export async function sealChatQuery(code: string): Promise<ChatLiveQuery> {
  const url = process.env.NEON_REALTIME_URL;
  const secret = process.env.NEON_REALTIME_SECRET;
  if (!url || !secret) {
    throw new Error('NEON_REALTIME_URL and NEON_REALTIME_SECRET must both be set');
  }
  if (!realtime) realtime = createRealtime({ secret, db: databaseName() });
  const query = await realtime.seal({
    query: rawSql<ChatRow>('select sender_id, text, seq from game_chat where game_code = $1', [code]),
  });
  return { url, query };
}
