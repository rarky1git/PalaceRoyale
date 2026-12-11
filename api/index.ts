import { accountApi, avatarApi } from './_lib/accounts.js';
import { neonAuthProxy } from './_lib/auth-proxy.js';
import { handleApi } from './_lib/games.js';
import { getNeonQuery, type QueryFn } from './_lib/db.js';
import { ablyTokenHandler } from './_lib/ably.js';
import { sealChatQuery } from './_lib/neon-realtime.js';

/**
 * Single Vercel Function for the whole API.
 * vercel.json rewrites /api/<anything> to /api?route=<anything>.
 */

// Resolve the Neon client lazily so a missing DATABASE_URL only fails
// requests that need the database (health and Ably token still work).
const lazyQuery: QueryFn = (text, params) => getNeonQuery()(text, params);

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = url.searchParams.get('route') ?? url.pathname;
    const authPath = /^\/?(?:api\/)?auth\/(.+)$/.exec(route);
    if (authPath) return neonAuthProxy(request, authPath[1]);
    const accountPath = /^\/?(?:api\/)?account\/(profile(?:\/(?:look|image|privacy))?|social|presence|crews|stats\/(?:round|import)|friends|subscription|nudges|invites\/join)\/?$/.exec(route);
    if (accountPath) return accountApi(request, accountPath[1], { query: lazyQuery });
    const avatarPath = /^\/?(?:api\/)?avatar\/([a-z][a-z0-9_]{2,19})\/?$/.exec(route);
    if (avatarPath) return avatarApi(request, avatarPath[1], { query: lazyQuery });
    return handleApi(request, route, {
      query: lazyQuery,
      ablyToken: ablyTokenHandler,
      sealChatQuery,
    });
  },
};
