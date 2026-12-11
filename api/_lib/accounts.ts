import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createECDH, ECDH, randomInt, randomUUID } from 'node:crypto';
import webpush from 'web-push';
import type { QueryFn } from './db.js';
import { ensureSchema } from './db.js';

const STAT_KEYS = ['gold', 'silver', 'bronze', 'losses', 'gamesPlayed'] as const;
type Stats = Record<(typeof STAT_KEYS)[number], number>;
const nil: Stats = { gold: 0, silver: 0, bronze: 0, losses: 0, gamesPlayed: 0 };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const handle = /^[a-z][a-z0-9_]{2,19}$/;
const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
type Identity = { id: string; verified: boolean };
type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type Deps = {
  query: QueryFn;
  identity?: (req: Request) => Promise<Identity | null>;
  notify?: (subscription: Subscription, id: string) => Promise<unknown>;
  notificationsAvailable?: boolean;
};

const configured = process.env.NEON_AUTH_BASE_URL;
const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
const trust = (() => {
  try {
    if (!configured || !jwksUrl) return null;
    const auth = new URL(configured), keys = new URL(jwksUrl);
    return auth.protocol === 'https:' && auth.origin === keys.origin
      ? { origin: auth.origin, jwks: createRemoteJWKSet(keys) } : null;
  } catch { return null; }
})();
async function identify(req: Request): Promise<Identity | null> {
  const token = /^Bearer ([^\s]{20,8000})$/.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token || !trust) return null;
  try {
    const { payload } = await jwtVerify(token, trust.jwks, {
      issuer: trust.origin, audience: trust.origin, algorithms: ['EdDSA'], requiredClaims: ['sub', 'exp'],
    });
    if (!payload.sub || payload.sub.length > 128 || payload.banned === true) return null;
    return { id: payload.sub, verified: payload.emailVerified === true || payload.email_verified === true };
  } catch { return null; }
}

const schema = process.env.VERCEL_ENV === 'production' ? 'palace_accounts' : 'palace_accounts_preview';
const ddl = [
  `CREATE SCHEMA IF NOT EXISTS ${schema}`,
  `REVOKE ALL ON SCHEMA ${schema} FROM PUBLIC`,
  `CREATE TABLE IF NOT EXISTS ${schema}.profiles (
    id text PRIMARY KEY, username text NOT NULL UNIQUE,
    last_friend timestamptz, last_nudge timestamptz
  )`,
  `CREATE TABLE IF NOT EXISTS ${schema}.stat_events (
    account text NOT NULL REFERENCES ${schema}.profiles(id), source uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('import','round')), totals jsonb NOT NULL,
    PRIMARY KEY (account,source,kind)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS one_import_per_browser ON ${schema}.stat_events(source) WHERE kind='import'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS one_import_per_account ON ${schema}.stat_events(account) WHERE kind='import'`,
  `CREATE TABLE IF NOT EXISTS ${schema}.friends (
    lo text NOT NULL REFERENCES ${schema}.profiles(id), hi text NOT NULL REFERENCES ${schema}.profiles(id),
    requested_by text NOT NULL, accepted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (lo,hi), CHECK (lo<>hi AND requested_by IN (lo,hi))
  )`,
  `CREATE TABLE IF NOT EXISTS ${schema}.subscriptions (
    endpoint text PRIMARY KEY, account text NOT NULL REFERENCES ${schema}.profiles(id),
    p256dh text NOT NULL, auth text NOT NULL, touched_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS subscriptions_account ON ${schema}.subscriptions(account)`,
  `CREATE TABLE IF NOT EXISTS ${schema}.invites (
    id uuid PRIMARY KEY, sender text NOT NULL REFERENCES ${schema}.profiles(id), game_code text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS ${schema}.invite_members (
    invite uuid NOT NULL REFERENCES ${schema}.invites(id) ON DELETE CASCADE,
    recipient text NOT NULL REFERENCES ${schema}.profiles(id), PRIMARY KEY(invite,recipient)
  )`,
  `CREATE INDEX IF NOT EXISTS invite_members_recipient ON ${schema}.invite_members(recipient)`,
  `ALTER TABLE ${schema}.profiles ADD COLUMN IF NOT EXISTS nickname text`,
  `ALTER TABLE ${schema}.profiles ADD COLUMN IF NOT EXISTS look text`,
  `ALTER TABLE ${schema}.invite_members ADD COLUMN IF NOT EXISTS joined boolean NOT NULL DEFAULT false`,
  `ALTER TABLE ${schema}.profiles ADD COLUMN IF NOT EXISTS last_seen timestamptz`,
  `ALTER TABLE ${schema}.profiles ADD COLUMN IF NOT EXISTS show_online boolean NOT NULL DEFAULT true`,
  `CREATE TABLE IF NOT EXISTS ${schema}.avatars (
    account text PRIMARY KEY REFERENCES ${schema}.profiles(id) ON DELETE CASCADE,
    mime text NOT NULL CHECK (mime IN ('image/webp','image/jpeg','image/png')),
    data text NOT NULL, version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS ${schema}.crews (
    id uuid PRIMARY KEY, owner text NOT NULL REFERENCES ${schema}.profiles(id) ON DELETE CASCADE,
    name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS crews_owner ON ${schema}.crews(owner)`,
  `CREATE TABLE IF NOT EXISTS ${schema}.crew_members (
    crew uuid NOT NULL REFERENCES ${schema}.crews(id) ON DELETE CASCADE,
    member text NOT NULL REFERENCES ${schema}.profiles(id) ON DELETE CASCADE, PRIMARY KEY (crew,member)
  )`,
];
const ready = new WeakMap<QueryFn, Promise<void>>();
function setup(query: QueryFn) {
  let current = ready.get(query);
  if (!current) {
    current = (async () => {
      // DDL runs serially under one database statement/advisory lock, including across cold starts.
      await query(`DO $palace$ BEGIN
        PERFORM pg_advisory_xact_lock(531229114);
        ${ddl.map(sql => sql + ';').join('\n')}
      END; $palace$`);
    })();
    ready.set(query, current);
    current.catch(() => ready.delete(query));
  }
  return current;
}

const response = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});
const failure = (message: string, status = 400) => response({ error: message }, status);
function validateStats(value: unknown, round: boolean): Stats | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const obj = value as Stats;
  const stats = { ...nil };
  for (const k of STAT_KEYS) {
    if (!Number.isSafeInteger(obj[k]) || obj[k] < 0 || obj[k] > (round ? 1 : 100000)) return null;
    stats[k] = obj[k];
  }
  if (stats.gamesPlayed < 1 || (round && stats.gamesPlayed !== 1)) return null;
  return stats.gold + stats.silver + stats.bronze + stats.losses <= stats.gamesPlayed ? stats : null;
}
const nicknamePattern = /^[\p{L}\p{N}][\p{L}\p{N} '._-]{0,19}$/u;
const emojiPattern = /^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f]+$/u;
/** A player's look is their initial or one short emoji. */
function validLook(value: unknown): string | null {
  if (value === 'initial' || value === 'image') return value;
  if (typeof value !== 'string' || !value || value.length > 32) return null;
  const chars = Array.from(value);
  return chars.length <= 8 && emojiPattern.test(value) && /\p{Extended_Pictographic}/u.test(value) ? value : null;
}
type Me = { user: string; name: string; emoji: string; image?: string };
const avatarUrl = (username: unknown, version: unknown) =>
  typeof username === 'string' && Number.isSafeInteger(Number(version)) && Number(version) > 0 ? `/api/avatar/${username}?v=${Number(version)}` : null;
function seatFor(profile: Record<string, unknown>): Me {
  const user = String(profile.username);
  const name = typeof profile.nickname === 'string' && profile.nickname ? profile.nickname : user;
  const look = validLook(profile.look);
  const image = look === 'image' ? avatarUrl(user, profile.avatar_version) : null;
  // Effects in the game still use an emoji, so a picture seat keeps the initial for those.
  const emoji = look === 'initial' || look === 'image' ? Array.from(name)[0].toUpperCase() : look ?? '⚔️';
  return image ? { user, name, emoji, image } : { user, name, emoji };
}
const crewName = /^[\p{L}\p{N}\p{Extended_Pictographic}][\p{L}\p{N}\p{Extended_Pictographic}\u200d\ufe0f '&.!?_-]{0,29}$/u;
/** Reads the first bytes to tell which image this is; anything else is refused. */
function imageType(bytes: Buffer): string | null {
  if (bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}
const MAX_AVATAR_BYTES = 48 * 1024;

/** Serves a player's seat picture. Pictures are public to anyone who knows the username. */
export async function avatarApi(req: Request, username: string, deps: { query: QueryFn; enabled?: boolean }): Promise<Response> {
  if (!(deps.enabled ?? process.env.PALACE_ACCOUNTS_ENABLED === '1')) return new Response('Not found', { status: 404 });
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  if (!handle.test(username)) return new Response('Not found', { status: 404 });
  try {
    await setup(deps.query);
    const [row] = await deps.query(`SELECT a.mime, a.data FROM ${schema}.avatars a JOIN ${schema}.profiles p ON p.id=a.account
      WHERE p.username=$1`, [username]);
    if (!row || typeof row.data !== 'string') return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    const bytes = Buffer.from(row.data, 'base64');
    return new Response(req.method === 'HEAD' ? null : bytes, { headers: {
      'Content-Type': String(row.mime), 'Content-Length': String(bytes.length),
      'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
    } });
  } catch {
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
function vapid() {
  const privateKey = process.env.PALACE_PUSH_PRIVATE_KEY ?? '';
  if (!/^[\w-]{43}$/.test(privateKey)) return null;
  try {
    const key = createECDH('prime256v1');
    key.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    return { subject: 'https://palace-royale.vercel.app', publicKey: key.getPublicKey().toString('base64url'), privateKey };
  } catch { return null; }
}
function endpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1200) return false;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash || u.href !== value) return false;
    if (u.hostname === 'fcm.googleapis.com') return /^\/fcm\/send\/[\w:.-]+$/.test(u.pathname) && !u.search;
    if (u.hostname === 'updates.push.services.mozilla.com') return /^\/wpush\/v[12]\/[\w.-]+$/.test(u.pathname) && !u.search;
    if (u.hostname === 'web.push.apple.com') return /^\/[\w.-]+$/.test(u.pathname) && !u.search;
    return false;
  } catch { return false; }
}
function subscription(value: unknown): Subscription | null {
  if (!value || typeof value !== 'object') return null;
  const { endpoint: url, keys } = value as Subscription;
  if (!endpoint(url) || !keys || typeof keys.auth !== 'string' || typeof keys.p256dh !== 'string'
    || !/^[\w-]{22}$/.test(keys.auth) || !/^[\w-]{87}$/.test(keys.p256dh)) return null;
  const key = Buffer.from(keys.p256dh, 'base64url');
  if (key.length !== 65 || key[0] !== 4) return null;
  try { ECDH.convertKey(key, 'prime256v1'); } catch { return null; }
  return { endpoint: url, keys: { auth: keys.auth, p256dh: keys.p256dh } };
}
async function notify(sub: Subscription, id: string) {
  const credentials = vapid();
  if (!credentials || !endpoint(sub.endpoint)) throw Error('Notifications unavailable');
  return webpush.sendNotification(sub, JSON.stringify({ invite: id }), { vapidDetails: credentials, TTL: 1800, timeout: 3500 });
}

async function totals(query: QueryFn, id: string) {
  const [row] = await query(`SELECT
    ${STAT_KEYS.map(k => `COALESCE(SUM((totals->>'${k}')::integer),0)::integer AS "${k}"`).join(',')},
    COALESCE(BOOL_OR(kind='import'),false) AS imported FROM ${schema}.stat_events WHERE account=$1`, [id]);
  return { stats: Object.fromEntries(STAT_KEYS.map(k => [k, Number(row?.[k] ?? 0)])), imported: Boolean(row?.imported) };
}

async function friendList(query: QueryFn, id: string) {
  const rows = await query(`SELECT p.username, p.nickname, p.look, f.accepted, f.requested_by=$1 AS outgoing,
    f.accepted AND EXISTS (SELECT 1 FROM ${schema}.subscriptions s WHERE s.account=p.id) AS notifications,
    f.accepted AND p.show_online AND p.last_seen > now()-interval '2 minutes' AS online,
    CASE WHEN p.look='image' THEN a.version END AS avatar_version
    FROM ${schema}.friends f JOIN ${schema}.profiles p ON p.id=CASE WHEN f.lo=$1 THEN f.hi ELSE f.lo END
    LEFT JOIN ${schema}.avatars a ON a.account=p.id
    WHERE f.lo=$1 OR f.hi=$1 ORDER BY p.username LIMIT 100`, [id]);
  return rows.map(({ avatar_version, ...row }) => ({ ...row, online: row.online === true, image: avatarUrl(row.username, avatar_version) }));
}

async function crewList(query: QueryFn, id: string) {
  const rows = await query(`SELECT c.id, c.name, ARRAY(
      SELECT p.username FROM ${schema}.crew_members m JOIN ${schema}.profiles p ON p.id=m.member
      JOIN ${schema}.friends f ON f.lo=least(p.id,$1) AND f.hi=greatest(p.id,$1) AND f.accepted
      WHERE m.crew=c.id ORDER BY p.username
    ) AS members FROM ${schema}.crews c WHERE c.owner=$1 ORDER BY lower(c.name), c.created_at LIMIT 12`, [id]);
  return rows.map(r => ({ id: String(r.id), name: String(r.name), members: Array.isArray(r.members) ? r.members.map(String) : [] }));
}

/** Recent tables that started with at least one friend, for one-tap rematches. */
async function recentTables(query: QueryFn, id: string) {
  const rows = await query(`SELECT i.id, i.created_at, ARRAY(
      SELECT p.username FROM (
        SELECT i.sender AS account UNION SELECT m.recipient FROM ${schema}.invite_members m WHERE m.invite=i.id AND m.joined
      ) seated JOIN ${schema}.profiles p ON p.id=seated.account
      JOIN ${schema}.friends f ON f.lo=least(p.id,$1) AND f.hi=greatest(p.id,$1) AND f.accepted
      WHERE seated.account<>$1 ORDER BY p.username
    ) AS members
    FROM ${schema}.invites i
    WHERE (i.sender=$1 OR EXISTS (SELECT 1 FROM ${schema}.invite_members m WHERE m.invite=i.id AND m.recipient=$1 AND m.joined))
      AND EXISTS (SELECT 1 FROM ${schema}.invite_members m WHERE m.invite=i.id AND m.joined)
      AND i.created_at>now()-interval '60 days'
    ORDER BY i.created_at DESC LIMIT 20`, [id]);
  const seen = new Set<string>();
  const tables: { id: string; at: unknown; members: string[] }[] = [];
  for (const row of rows) {
    const members = Array.isArray(row.members) ? row.members.map(String) : [];
    const key = members.join(',');
    if (!members.length || seen.has(key)) continue;
    seen.add(key);
    tables.push({ id: String(row.id), at: row.created_at, members });
    if (tables.length === 3) break;
  }
  return tables;
}

async function pushInvite(query: QueryFn, invite: string, recipients: string[] | null, send: Deps['notify']) {
  const devices = await query(`SELECT account,endpoint,p256dh,auth FROM (
      SELECT s.*, row_number() OVER(PARTITION BY s.account ORDER BY touched_at DESC) AS rn
      FROM ${schema}.subscriptions s JOIN ${schema}.invite_members m ON m.recipient=s.account
      WHERE m.invite=$1 AND ($2::text[] IS NULL OR m.recipient=ANY($2::text[]))
    ) recent WHERE rn<=3`, [invite, recipients]);
  const delivered = new Set<string>();
  await Promise.all(devices.map(async d => {
    const sub = subscription({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } });
    if (!sub) return;
    try {
      await (send ?? notify)(sub, invite);
      delivered.add(String(d.account));
    } catch (e) {
      if ([404,410].includes((e as { statusCode?: number })?.statusCode ?? 0)) {
        await query(`DELETE FROM ${schema}.subscriptions WHERE account=$1 AND endpoint=$2`, [d.account,d.endpoint]).catch(() => {});
      }
    }
  }));
  return delivered.size;
}

/** Nudges more friends to a table the sender already has open. */
async function addToTable(query: QueryFn, id: string, invite: string, targets: string[], send: Deps['notify']) {
  await ensureSchema(query);
  const [result] = await query(`WITH mine AS (
      SELECT i.id, i.game_code FROM ${schema}.invites i JOIN games g ON g.code=i.game_code
      WHERE i.id=$2 AND i.sender=$1 AND i.created_at>now()-interval '30 minutes' AND g.data->'state'='null'::jsonb
    ), candidates AS MATERIALIZED (
      SELECT p.id FROM ${schema}.profiles p JOIN ${schema}.friends f
      ON f.lo=least(p.id,$1) AND f.hi=greatest(p.id,$1) AND f.accepted
      WHERE p.username=ANY($3::text[]) AND p.id<>$1 AND EXISTS (SELECT 1 FROM ${schema}.subscriptions s WHERE s.account=p.id)
        AND NOT EXISTS (SELECT 1 FROM ${schema}.invite_members m WHERE m.invite=$2 AND m.recipient=p.id)
    ), allowed AS (
      UPDATE ${schema}.profiles AS p SET last_nudge=now()
      WHERE p.id=$1 AND (last_nudge IS NULL OR last_nudge < now()-interval '3 seconds')
        AND EXISTS (SELECT 1 FROM mine)
        AND (SELECT count(*) FROM candidates)=cardinality($3::text[])
        AND (SELECT count(*) FROM ${schema}.invite_members WHERE invite=$2)+cardinality($3::text[])<=7
        AND EXISTS (SELECT 1 FROM ${schema}.subscriptions s WHERE s.account=p.id)
      RETURNING p.id
    ), members AS (
      INSERT INTO ${schema}.invite_members(invite,recipient) SELECT $2,candidates.id FROM candidates,allowed RETURNING recipient
    ), grow AS (
      UPDATE games SET data=jsonb_set(data,'{playerCount}',to_jsonb((data->>'playerCount')::integer+cardinality($3::text[]))), updated_at=now()
      WHERE code=(SELECT game_code FROM mine) AND EXISTS (SELECT 1 FROM allowed) RETURNING code
    )
    SELECT (SELECT count(*)::integer FROM members) AS sent,
      (SELECT COALESCE(array_agg(recipient),'{}') FROM members) AS added,
      (SELECT code FROM grow) AS code`, [id, invite, targets]);
  if (result?.sent !== targets.length || typeof result?.code !== 'string') {
    return failure('Those friends can’t be added to this table. They may already be invited, have notifications off, or the table may be full or closed.', 409);
  }
  const added = (result.added as unknown[]).map(String);
  const pushAccepted = await pushInvite(query, invite, added, send);
  return response({ code: result.code, invite, sent: targets.length, pushAccepted, playerId: 'player-0' });
}

async function sendNudge(query: QueryFn, id: string, me: Me, targets: string[], send: Deps['notify']) {
  await ensureSchema(query);
  const invite = randomUUID();
  const code = Array.from({length: 6}, () => chars[randomInt(chars.length)]).join('');
  const game = { code, inviteOnly: true, playerCount: targets.length + 1, hostId: 'player-0', players: [{ id: 'player-0', ...me }], state: null, createdAt: Date.now() };
  const [created] = await query(`WITH candidates AS MATERIALIZED (
      SELECT p.id FROM ${schema}.profiles p JOIN ${schema}.friends f
      ON f.lo=least(p.id,$1) AND f.hi=greatest(p.id,$1) AND f.accepted
      WHERE p.username=ANY($2::text[]) AND p.id<>$1 AND EXISTS (SELECT 1 FROM ${schema}.subscriptions s WHERE s.account=p.id)
    ), allowed AS (
      UPDATE ${schema}.profiles AS p SET last_nudge=now()
      WHERE p.id=$1 AND (last_nudge IS NULL OR last_nudge < now()-interval '90 seconds')
        AND (SELECT count(*) FROM candidates)=cardinality($2::text[])
        AND EXISTS (SELECT 1 FROM ${schema}.subscriptions s WHERE s.account=p.id)
      RETURNING p.id
    ), game AS (
      INSERT INTO games(code,data) SELECT $3,$4::jsonb FROM allowed ON CONFLICT DO NOTHING RETURNING code
    ), invite AS (
      INSERT INTO ${schema}.invites(id,sender,game_code) SELECT $5,$1,code FROM game RETURNING id
    ), members AS (
      INSERT INTO ${schema}.invite_members(invite,recipient) SELECT invite.id,candidates.id FROM invite,candidates RETURNING recipient
    )
    SELECT (SELECT count(*)::integer FROM members) AS sent`, [id, targets, code, JSON.stringify(game), invite]);
  if (created?.sent !== targets.length) return failure('Nudges require notifications on both sides and a 90-second pause between new tables. Refresh your friends and try again.', 409);
  const pushAccepted = await pushInvite(query, invite, null, send);
  return response({ code, invite, sent: targets.length, pushAccepted, playerId: 'player-0' });
}

export async function accountApi(req: Request, tail: string, deps: Deps): Promise<Response> {
  const { query } = deps;
  const enabled = process.env.PALACE_ACCOUNTS_ENABLED === '1';
  if (!enabled && !deps.identity) return failure('Accounts are not enabled here.', 404);
  const identity = await (deps.identity ?? identify)(req);
  if (!identity) return failure('Sign in from the Palace Royale home page.', 401);
  if (!identity.verified) return failure('Verify your email before opening your account.', 403);
  const id = identity.id;
  const method = req.method;
  if (method !== 'GET' && method !== 'POST') return failure('Method not allowed.', 405);
  const pushKey = vapid()?.publicKey ?? null;
  try {
    let body: Record<string, unknown> = {};
    if (method === 'POST') {
      if (!req.headers.get('content-type')?.startsWith('application/json')) return failure('Expected JSON.', 415);
      const raw = await req.text();
      if (raw.length > (tail === 'profile/image' ? 72000 : 12000)) return failure('Request too large.', 413);
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || Array.isArray(data)) return failure('Expected an object.');
      body = data;
    }
    await setup(query);
    if (method === 'POST' && tail === 'profile') {
      const name = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      if (!handle.test(name)) return failure('Use 3–20 letters, numbers or underscores, starting with a letter.');
      const [created] = await query(`INSERT INTO ${schema}.profiles(id,username) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING username`, [id,name]);
      if (!created) {
        const [existing] = await query(`SELECT username FROM ${schema}.profiles WHERE id=$1`, [id]);
        if (!existing) return failure('That username is taken.', 409);
      }
    }
    if (method === 'POST' && tail === 'profile/image') {
      if (body.action === 'remove') {
        await query(`DELETE FROM ${schema}.avatars WHERE account=$1`, [id]);
        await query(`UPDATE ${schema}.profiles SET look='initial' WHERE id=$1 AND look='image'`, [id]);
      } else {
        const encoded = typeof body.data === 'string' ? body.data : '';
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > Math.ceil(MAX_AVATAR_BYTES / 3) * 4) return failure('Pick a smaller picture.', 413);
        const bytes = Buffer.from(encoded, 'base64');
        const mime = imageType(bytes);
        if (!mime) return failure('Use a JPEG, PNG or WebP picture.', 415);
        const [saved] = await query(`WITH me AS (UPDATE ${schema}.profiles SET look='image' WHERE id=$1 RETURNING id)
          INSERT INTO ${schema}.avatars(account,mime,data) SELECT id,$2,$3 FROM me
          ON CONFLICT(account) DO UPDATE SET mime=excluded.mime, data=excluded.data, version=${schema}.avatars.version+1, updated_at=now()
          RETURNING version`, [id, mime, bytes.toString('base64')]);
        if (!saved) return failure('Choose your username first.', 409);
      }
    }
    if (method === 'POST' && tail === 'profile/privacy') {
      if (typeof body.showOnline !== 'boolean') return failure('Choose whether friends can see you online.');
      await query(`UPDATE ${schema}.profiles SET show_online=$2 WHERE id=$1`, [id, body.showOnline]);
    }
    if (method === 'POST' && tail === 'profile/look') {
      const nickname = typeof body.nickname === 'string' ? body.nickname.trim().replace(/\s+/g, ' ') : '';
      if (nickname && !nicknamePattern.test(nickname)) return failure('Use up to 20 letters, numbers, spaces or . _ - \' for your nickname.');
      const look = validLook(body.look);
      if (!look) return failure('Choose your initial or one emoji.');
      const [saved] = await query(`UPDATE ${schema}.profiles SET nickname=$2, look=$3 WHERE id=$1 RETURNING id`, [id, nickname || null, look]);
      if (!saved) return failure('Choose your username first.', 409);
    }
    const [profile] = await query(`SELECT p.username, p.nickname, p.look, p.show_online, a.version AS avatar_version
      FROM ${schema}.profiles p LEFT JOIN ${schema}.avatars a ON a.account=p.id WHERE p.id=$1`, [id]);
    if ((method === 'GET' || method === 'POST') && /^profile(?:\/(?:look|image|privacy))?$/.test(tail)) {
      return response({ username: profile?.username ?? null, nickname: profile?.nickname ?? null, look: profile?.look ?? null,
        image: profile ? avatarUrl(profile.username, profile.avatar_version) : null, showOnline: profile?.show_online !== false,
        ...(await totals(query,id)), pushKey });
    }
    if (!profile) return failure('Choose your username first.', 409);
    if (method === 'GET' && tail === 'social') {
      await ensureSchema(query);
      const invites = await query(`SELECT i.id,p.username,i.created_at
        FROM ${schema}.invite_members m JOIN ${schema}.invites i ON i.id=m.invite
        JOIN ${schema}.profiles p ON p.id=i.sender
        JOIN ${schema}.friends f ON f.lo=least(i.sender,$1) AND f.hi=greatest(i.sender,$1) AND f.accepted
        JOIN games g ON g.code=i.game_code AND g.data->'state'='null'::jsonb
        WHERE m.recipient=$1 AND i.created_at>now()-interval '30 minutes'
        ORDER BY i.created_at DESC LIMIT 20`, [id]);
      return response({ friends: await friendList(query,id), invites, tables: await recentTables(query,id), crews: await crewList(query,id) });
    }
    if (method !== 'POST') return failure('Not found.', 404);
    if (tail === 'presence') {
      await query(`UPDATE ${schema}.profiles SET last_seen=now() WHERE id=$1 AND (last_seen IS NULL OR last_seen < now()-interval '20 seconds')`, [id]);
      return response({ ok: true });
    }
    if (tail === 'crews') {
      if (body.action === 'delete') {
        if (typeof body.id !== 'string' || !uuid.test(body.id)) return failure('Choose a crew.');
        await query(`DELETE FROM ${schema}.crews WHERE id=$1 AND owner=$2`, [body.id, id]);
        return response({ crews: await crewList(query,id) });
      }
      if (body.action !== 'save') return failure('Choose a crew action.');
      const title = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
      if (!crewName.test(title)) return failure('Give the crew a name of up to 30 characters.');
      const names = body.usernames;
      if (!Array.isArray(names) || names.length < 1 || names.length > 7 || names.some(x => typeof x !== 'string' || !handle.test(x))
        || new Set(names).size !== names.length) return failure('Pick one to seven friends for the crew.');
      const editing = body.id !== undefined;
      if (editing && (typeof body.id !== 'string' || !uuid.test(body.id))) return failure('Choose a crew.');
      const crew = editing ? String(body.id) : randomUUID();
      const [saved] = await query(`WITH members AS MATERIALIZED (
          SELECT p.id FROM ${schema}.profiles p JOIN ${schema}.friends f
          ON f.lo=least(p.id,$1) AND f.hi=greatest(p.id,$1) AND f.accepted WHERE p.username=ANY($4::text[]) AND p.id<>$1
        ), ok AS (
          SELECT 1 WHERE (SELECT count(*) FROM members)=cardinality($4::text[])
            AND ($5::boolean OR (SELECT count(*) FROM ${schema}.crews WHERE owner=$1)<12)
            AND (NOT $5::boolean OR EXISTS (SELECT 1 FROM ${schema}.crews WHERE id=$2 AND owner=$1))
        ), upsert AS (
          INSERT INTO ${schema}.crews(id,owner,name) SELECT $2,$1,$3 FROM ok
          ON CONFLICT(id) DO UPDATE SET name=excluded.name WHERE ${schema}.crews.owner=$1 RETURNING id
        ), cleared AS (
          DELETE FROM ${schema}.crew_members WHERE crew=(SELECT id FROM upsert) AND member NOT IN (SELECT id FROM members) RETURNING member
        ), added AS (
          INSERT INTO ${schema}.crew_members(crew,member) SELECT upsert.id, members.id FROM upsert, members ON CONFLICT DO NOTHING RETURNING member
        ) SELECT (SELECT count(*) FROM upsert)::integer AS saved`, [id, crew, title, names, editing]);
      if (saved?.saved !== 1) return failure('That crew couldn’t be saved. Crew members must be friends, and you can keep up to 12 crews.', 409);
      return response({ crews: await crewList(query,id), id: crew });
    }
    if (tail === 'stats/import' || tail === 'stats/round') {
      const kind = tail === 'stats/import' ? 'import' : 'round';
      const stats = validateStats(body.stats, kind === 'round');
      if (typeof body.source !== 'string' || !uuid.test(body.source) || !stats) return failure('Those stats are not valid.');
      const [created] = await query(`INSERT INTO ${schema}.stat_events(account,source,kind,totals)
        VALUES($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING RETURNING source`, [id,body.source,kind,JSON.stringify(stats)]);
      if (!created && kind === 'import') {
        const [own] = await query(`SELECT 1 FROM ${schema}.stat_events WHERE account=$1 AND source=$2 AND kind='import'`, [id,body.source]);
        if (!own) {
          const current = await totals(query,id);
          if (current.imported) return failure('This account has already imported browser stats.',409);
          return failure('This browser’s stats have already been claimed by another account.', 409);
        }
      }
      return response({ ...(await totals(query,id)), duplicate: !created });
    }
    if (tail === 'friends') {
      const name = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      if (!handle.test(name) || name === profile.username) return failure('Enter your friend’s exact username.');
      const [other] = await query(`SELECT id FROM ${schema}.profiles WHERE username=$1`, [name]);
      if (typeof other?.id !== 'string') return failure('No account matches that username.', 404);
      if (body.action === 'request') {
        await query(`WITH can_request AS (
          UPDATE ${schema}.profiles SET last_friend=now() WHERE id=$1 AND
            (last_friend IS NULL OR last_friend<now()-interval '8 seconds') AND
            (SELECT count(*) FROM ${schema}.friends WHERE lo=$1 OR hi=$1)<100
          RETURNING id
        ) INSERT INTO ${schema}.friends(lo,hi,requested_by)
          SELECT least($1,$2),greatest($1,$2),id FROM can_request ON CONFLICT DO NOTHING`, [id,other.id]);
      } else if (body.action === 'accept') {
        await query(`UPDATE ${schema}.friends SET accepted=true WHERE lo=least($1,$2) AND hi=greatest($1,$2) AND requested_by=$2`, [id,other.id]);
      } else if (body.action === 'remove') {
        await query(`DELETE FROM ${schema}.friends WHERE lo=least($1,$2) AND hi=greatest($1,$2)`, [id,other.id]);
      } else return failure('Choose a friend action.');
      return response({ friends: await friendList(query,id) });
    }
    if (tail === 'subscription') {
      if (body.action === 'remove' && endpoint(body.endpoint)) {
        await query(`DELETE FROM ${schema}.subscriptions WHERE account=$1 AND endpoint=$2`, [id,body.endpoint]);
        return response({ enabled: false });
      }
      const sub = subscription(body.subscription);
      if (!sub) return failure('This browser’s push subscription is not supported.');
      if (!pushKey && !deps.notificationsAvailable) return failure('Notifications have not been configured for this release.',503);
      await query(`INSERT INTO ${schema}.subscriptions(account,endpoint,p256dh,auth) VALUES($1,$2,$3,$4)
        ON CONFLICT(endpoint) DO UPDATE SET account=excluded.account,p256dh=excluded.p256dh,auth=excluded.auth,touched_at=now()`,
        [id,sub.endpoint,sub.keys.p256dh,sub.keys.auth]);
      return response({ enabled: true });
    }
    if (tail === 'invites/join') {
      if (typeof body.inviteId !== 'string' || !uuid.test(body.inviteId)) return failure('Invalid game invite.');
      const me = seatFor(profile);
      const username = me.user;
      const image = me.image ?? null;
      const fallback = typeof body.playerEmoji === 'string' ? Array.from(body.playerEmoji).slice(0,8).join('') : '⚔️';
      const emoji = profile.look ? me.emoji : fallback;
      const [grant] = await query(`SELECT i.game_code FROM ${schema}.invite_members m
        JOIN ${schema}.invites i ON i.id=m.invite
        JOIN ${schema}.friends f ON f.lo=least(i.sender,$1) AND f.hi=greatest(i.sender,$1) AND f.accepted
        WHERE m.recipient=$1 AND m.invite=$2 AND i.created_at>now()-interval '30 minutes'`, [id,body.inviteId]);
      if (typeof grant?.game_code !== 'string') return failure('This game invite is unavailable or has expired.',404);
      const code = grant.game_code;
      const [updated] = await query(`UPDATE games SET data=jsonb_set(data,'{players}',data->'players' || jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object('id','player-' || jsonb_array_length(data->'players'),'name',$4::text,'emoji',$3::text,'user',$2::text,'image',$5::text)))), updated_at=now()
        WHERE code=$1 AND data->>'inviteOnly'='true' AND data->'state'='null'::jsonb
          AND jsonb_array_length(data->'players') < (data->>'playerCount')::integer
          AND NOT (data->'players' @> jsonb_build_array(jsonb_build_object('user',$2::text)))
          AND NOT (data->'players' @> jsonb_build_array(jsonb_build_object('name',$2::text)))
        RETURNING data`, [code, username, emoji, me.name, image]);
      const [existing] = updated ? [updated] : await query("SELECT data FROM games WHERE code=$1 AND data->>'inviteOnly'='true'", [code]);
      const game = existing?.data as {players: {id:string;name:string;user?:string}[];state?: unknown} | undefined;
      const seat = game?.players.find(p => p.user===username || (!p.user && p.name===username));
      if (!seat || !game) return failure('That lobby is full or has already started.',409);
      await query(`UPDATE ${schema}.invite_members SET joined=true WHERE invite=$1 AND recipient=$2`, [body.inviteId, id]);
      return response({code,playerId:seat.id,players:game.players});
    }
    if (tail === 'nudges') {
      if (!pushKey && !deps.notificationsAvailable) return failure('Notifications have not been configured for this release.',503);
      if (!Array.isArray(body.usernames) || body.usernames.length < 1 || body.usernames.length > 7
        || body.usernames.some(x => typeof x !== 'string' || !handle.test(x) || x === profile.username)
        || new Set(body.usernames).size !== body.usernames.length) return failure('Select one to seven friends.');
      if (body.inviteId !== undefined) {
        if (typeof body.inviteId !== 'string' || !uuid.test(body.inviteId)) return failure('Invalid table.');
        return await addToTable(query,id,body.inviteId,body.usernames,deps.notify);
      }
      return await sendNudge(query,id,seatFor(profile),body.usernames,deps.notify);
    }
    return failure('Not found.', 404);
  } catch (err) {
    if (err instanceof SyntaxError) return failure('Invalid JSON.');
    console.error('Palace account operation failed:', tail, (err as { code?: string })?.code ?? 'unknown');
    return failure('Account service is temporarily unavailable. Try again.', 503);
  }
}
