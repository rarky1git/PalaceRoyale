import { ensureSchema, type QueryFn } from './db.js';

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
          AND jsonb_array_length(data->'players') < (data->>'playerCount')::int
          AND (data->'state' IS NULL OR jsonb_typeof(data->'state') = 'null')
        RETURNING data`,
      [code, String(playerName), (playerEmoji as string) || '🦆'],
    );

    if (!rows.length) {
      const gameData = await getGame(query, code);
      if (!gameData) return json({ error: 'Game not found' }, 404);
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
    return json({ success: true });
  } catch (e) {
    return json({ error: `Failed to delete: ${errorMessage(e)}` }, 500);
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
  }

  return json({ error: 'Not found' }, 404);
}
