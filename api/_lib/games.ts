import { ensureSchema, type QueryFn } from './db.js';
import type { ChatLiveQuery } from './neon-realtime.js';

/**
 * Game API, ported from the old Supabase Edge Function
 * (supabase/functions/server/index.tsx). Routes, request bodies,
 * response bodies and status codes are unchanged; only the storage moved
 * from Supabase's kv table to a Neon `games` table.
 */

interface LobbyPlayer {
  id: string;
  name: string;
  emoji: string;
}

interface GameData {
  code: string;
  playerCount: number;
  hostId: string;
  players: LobbyPlayer[];
  state: { version?: number } | null;
  createdAt: number;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Max-Age': '600',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function generateCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

async function getGame(query: QueryFn, code: string): Promise<GameData | null> {
  const rows = await query('SELECT data FROM games WHERE code = $1', [code]);
  return rows.length ? (rows[0].data as GameData) : null;
}

async function createGame(query: QueryFn, request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    const playerName = body?.playerName;
    const playerEmoji = body?.playerEmoji;
    const playerCount = body?.playerCount;
    if (!playerName || !playerCount) {
      return json({ error: 'playerName and playerCount required' }, 400);
    }

    const playerId = 'player-0';
    for (let attempt = 0; attempt < 11; attempt++) {
      const code = generateCode();
      const gameData: GameData = {
        code,
        playerCount: Number(playerCount),
        hostId: playerId,
        players: [{ id: playerId, name: String(playerName), emoji: (playerEmoji as string) || '🦆' }],
        state: null, // Game state set when game starts
        createdAt: Date.now(),
      };
      // ON CONFLICT keeps codes unique without a separate check-then-write.
      const rows = await query(
        'INSERT INTO games (code, data) VALUES ($1, $2::jsonb) ON CONFLICT (code) DO NOTHING RETURNING code',
        [code, JSON.stringify(gameData)],
      );
      if (rows.length) {
        console.log(`Game created: ${code} by ${playerName}`);
        return json({ code, playerId });
      }
    }
    return json({ error: 'Failed to create game: could not find a free code' }, 500);
  } catch (e) {
    console.log(`Error creating game: ${errorMessage(e)}`);
    return json({ error: `Failed to create game: ${errorMessage(e)}` }, 500);
  }
}

async function joinGame(query: QueryFn, code: string, request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    const playerName = body?.playerName;
    const playerEmoji = body?.playerEmoji;
    if (!playerName) return json({ error: 'playerName required' }, 400);

    // One atomic update, so two people joining at the same moment can't
    // both be given the same seat.
    const rows = await query(
      `UPDATE games
          SET data = jsonb_set(
                data,
                '{players}',
                (data->'players') || jsonb_build_array(jsonb_build_object(
                  'id', 'player-' || jsonb_array_length(data->'players'),
                  'name', $2::text,
                  'emoji', $3::text
                ))
              ),
              updated_at = now()
        WHERE code = $1
          AND data->>'inviteOnly' IS DISTINCT FROM 'true'
          AND jsonb_array_length(data->'players') < (data->>'playerCount')::int
          AND (data->'state' IS NULL OR jsonb_typeof(data->'state') = 'null')
        RETURNING data`,
      [code, String(playerName), (playerEmoji as string) || '🦆'],
    );

    if (!rows.length) {
      const gameData = await getGame(query, code);
      if (!gameData) return json({ error: 'Game not found' }, 404);
      if ((gameData as GameData & {inviteOnly?: boolean}).inviteOnly) return json({ error: 'Join this game from your Palace Royale invite.' }, 403);
      if (gameData.players.length >= gameData.playerCount) {
        return json({ error: 'Game is full' }, 400);
      }
      return json({ error: 'Game already started' }, 400);
    }

    const gameData = rows[0].data as GameData;
    const playerId = gameData.players[gameData.players.length - 1].id;
    console.log(`Player ${playerName} joined game ${code} as ${playerId}`);
    return json({ playerId, players: gameData.players });
  } catch (e) {
    console.log(`Error joining game: ${errorMessage(e)}`);
    return json({ error: `Failed to join game: ${errorMessage(e)}` }, 500);
  }
}

async function readGame(query: QueryFn, code: string): Promise<Response> {
  try {
    const gameData = await getGame(query, code);
    if (!gameData) return json({ error: 'Game not found' }, 404);
    return json(gameData);
  } catch (e) {
    console.log(`Error getting game: ${errorMessage(e)}`);
    return json({ error: `Failed to get game: ${errorMessage(e)}` }, 500);
  }
}

async function updateGameState(query: QueryFn, code: string, request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    const state = body?.state;
    if (!state || typeof state !== 'object') {
      return json({ error: 'state required' }, 400);
    }

    // Optimistic concurrency, same rule as before: reject when the stored
    // state exists and the incoming version is not newer. Done in a single
    // statement so two players can't both win the same version.
    const rows = await query(
      `UPDATE games
          SET data = jsonb_set(data, '{state}', $2::jsonb),
              updated_at = now()
        WHERE code = $1
          AND (
            data->'state' IS NULL
            OR jsonb_typeof(data->'state') = 'null'
            OR NOT COALESCE(
              ($2::jsonb->>'version')::numeric <= (data->'state'->>'version')::numeric,
              false
            )
          )
        RETURNING code`,
      [code, JSON.stringify(state)],
    );

    if (!rows.length) {
      const gameData = await getGame(query, code);
      if (!gameData) return json({ error: 'Game not found' }, 404);
      return json({ error: 'Stale state', currentVersion: gameData.state?.version }, 409);
    }
    return json({ success: true });
  } catch (e) {
    console.log(`Error updating game state: ${errorMessage(e)}`);
    return json({ error: `Failed to update: ${errorMessage(e)}` }, 500);
  }
}

async function deleteGame(query: QueryFn, code: string): Promise<Response> {
  try {
    await query('DELETE FROM games WHERE code = $1', [code]);
    await query('DELETE FROM game_chat WHERE game_code = $1', [code]);
    return json({ success: true });
  } catch (e) {
    return json({ error: `Failed to delete: ${errorMessage(e)}` }, 500);
  }
}

const MAX_CHAT_LENGTH = 45;

/** Saves a chat line. Neon Realtime then pushes it to everyone in the game. */
async function sendChat(query: QueryFn, code: string, request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    const senderId = typeof body?.senderId === 'string' ? body.senderId : '';
    const text = typeof body?.text === 'string' ? body.text.slice(0, MAX_CHAT_LENGTH) : '';
    if (!senderId || !text) return json({ error: 'senderId and text required' }, 400);

    const gameData = await getGame(query, code);
    if (!gameData) return json({ error: 'Game not found' }, 404);
    if (!gameData.players.some(p => p.id === senderId)) {
      return json({ error: 'Not a player in this game' }, 403);
    }

    await query(
      `INSERT INTO game_chat (game_code, sender_id, text) VALUES ($1, $2, $3)
       ON CONFLICT (game_code, sender_id)
       DO UPDATE SET text = EXCLUDED.text, seq = game_chat.seq + 1, updated_at = now()`,
      [code, senderId, text],
    );
    return json({ success: true });
  } catch (e) {
    console.log(`Error sending chat: ${errorMessage(e)}`);
    return json({ error: `Failed to send chat: ${errorMessage(e)}` }, 500);
  }
}

/** Returns a sealed Neon Realtime query for this game's chat. */
async function chatLive(
  query: QueryFn,
  code: string,
  seal: (code: string) => Promise<ChatLiveQuery>,
): Promise<Response> {
  try {
    const gameData = await getGame(query, code);
    if (!gameData) return json({ error: 'Game not found' }, 404);
    const live = await seal(code);
    return new Response(JSON.stringify(live), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...CORS_HEADERS },
    });
  } catch (e) {
    console.log(`Error sealing chat query: ${errorMessage(e)}`);
    return json({ error: `Live chat unavailable: ${errorMessage(e)}` }, 500);
  }
}

/** Splits "games/ABC123/join" into ["games", "ABC123", "join"]. */
function routeSegments(route: string): string[] {
  return route
    .replace(/^\/+/, '')
    .replace(/^api(\/|$)/, '')
    .split('/')
    .filter(Boolean)
    .map(decodeURIComponent);
}

export interface ApiDeps {
  query: QueryFn;
  /** Handles GET /ably-token. Injected so tests can run without Ably. */
  ablyToken?: (request: Request) => Promise<Response>;
  /** Seals the Neon Realtime chat query. Injected so tests can run without Neon. */
  sealChatQuery?: (code: string) => Promise<ChatLiveQuery>;
}

/**
 * Handles one API request. `route` is the path after /api,
 * for example "games/ABC123/join".
 */
export async function handleApi(request: Request, route: string, deps: ApiDeps): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });

  const parts = routeSegments(route);

  if (parts.length === 1 && parts[0] === 'health' && method === 'GET') {
    return json({ status: 'ok' });
  }

  if (parts.length === 1 && parts[0] === 'ably-token' && method === 'GET' && deps.ablyToken) {
    return deps.ablyToken(request);
  }

  if (parts[0] === 'games') {
    try {
      await ensureSchema(deps.query);
    } catch (e) {
      console.log(`Database setup error: ${errorMessage(e)}`);
      return json({ error: `Database unavailable: ${errorMessage(e)}` }, 500);
    }

    if (parts.length === 1 && method === 'POST') return createGame(deps.query, request);
    if (parts.length === 2) {
      const code = parts[1];
      if (method === 'GET') return readGame(deps.query, code);
      if (method === 'PUT') return updateGameState(deps.query, code, request);
      if (method === 'DELETE') return deleteGame(deps.query, code);
    }
    if (parts.length === 3 && parts[2] === 'join' && method === 'POST') {
      return joinGame(deps.query, parts[1], request);
    }
    if (parts.length === 3 && parts[2] === 'chat' && method === 'POST') {
      return sendChat(deps.query, parts[1], request);
    }
    if (parts.length === 4 && parts[2] === 'chat' && parts[3] === 'live' && deps.sealChatQuery) {
      // POST, as Neon's docs suggest for handing out a sealed query; GET also works.
      if (method === 'POST' || method === 'GET') return chatLive(deps.query, parts[1], deps.sealChatQuery);
    }
  }

  return json({ error: 'Not found' }, 404);
}
