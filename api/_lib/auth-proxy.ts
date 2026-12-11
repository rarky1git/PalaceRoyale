/**
 * Same-origin proxy for Neon Auth.
 *
 * The browser talks to /api/auth/* on Palace Royale's own domain, and this
 * function forwards each call to the Neon Auth URL configured in Vercel.
 * Neon's session cookie then belongs to Palace Royale's domain, so Safari,
 * iOS browsers and other browsers that block third-party cookies keep the
 * session after sign-in instead of dropping it.
 */
type FetchFn = typeof fetch;

const COOKIE_PREFIX = '__Secure-neon-auth';
const FORWARD_REQUEST = ['user-agent', 'authorization', 'referer', 'content-type', 'accept', 'x-neon-client-info'];
const FORWARD_RESPONSE = ['content-type', 'set-auth-jwt', 'set-auth-token', 'location', 'x-neon-ret-request-id'];

export function neonAuthBase(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.VITE_NEON_AUTH_URL || env.NEON_AUTH_BASE_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.href.replace(/\/+$/, '') : null;
  } catch { return null; }
}

/** Keep only Neon Auth's own cookies when talking to Neon. */
export function neonCookies(header: string | null): string {
  if (!header) return '';
  return header.split(';').map(part => part.trim())
    .filter(part => part.startsWith(COOKIE_PREFIX) && part.includes('='))
    .join('; ');
}

/** Rewrite one upstream Set-Cookie so it becomes a first-party cookie on this site. */
export function firstPartyCookie(setCookie: string): string {
  const [pair, ...attributes] = setCookie.split(';').map(part => part.trim());
  const kept = attributes.filter(attr => {
    const name = attr.split('=')[0].trim().toLowerCase();
    return name === 'path' || name === 'max-age' || name === 'expires' || name === 'httponly';
  });
  if (!kept.some(attr => attr.toLowerCase().startsWith('path='))) kept.unshift('Path=/');
  return [pair, ...kept, 'Secure', 'SameSite=Lax'].join('; ');
}

export async function neonAuthProxy(request: Request, path: string, options: {
  base?: string | null; enabled?: boolean; fetchFn?: FetchFn;
} = {}): Promise<Response> {
  const base = options.base === undefined ? neonAuthBase() : options.base;
  const enabled = options.enabled
    ?? (process.env.PALACE_ACCOUNTS_ENABLED === '1' || process.env.VITE_PALACE_ACCOUNTS_ENABLED === '1');
  if (!enabled || !base) return Response.json({ message: 'Accounts are not enabled here.' }, { status: 404 });
  if (!/^[a-z0-9][a-z0-9\-/]{0,120}$/i.test(path) || path.includes('//')) {
    return Response.json({ message: 'Unknown sign-in route.' }, { status: 404 });
  }

  const incoming = new URL(request.url);
  const upstream = new URL(base + '/' + path);
  incoming.searchParams.forEach((value, key) => { if (key !== 'route') upstream.searchParams.append(key, value); });

  const headers = new Headers();
  for (const name of FORWARD_REQUEST) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('origin', request.headers.get('origin') || incoming.origin);
  const cookie = neonCookies(request.headers.get('cookie'));
  if (cookie) headers.set('cookie', cookie);
  headers.set('x-neon-auth-middleware', 'true');

  const method = request.method.toUpperCase();
  let response: Response;
  try {
    response = await (options.fetchFn ?? fetch)(upstream.toString(), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : await request.text(),
      redirect: 'manual',
    });
  } catch {
    return Response.json({ message: 'Could not reach the sign-in service. Try again in a moment.' }, { status: 502 });
  }

  const out = new Headers({ 'cache-control': 'no-store' });
  for (const name of FORWARD_RESPONSE) {
    const value = response.headers.get(name);
    if (value) out.set(name, value);
  }
  for (const setCookie of response.headers.getSetCookie()) out.append('set-cookie', firstPartyCookie(setCookie));
  return new Response(method === 'HEAD' ? null : response.body, { status: response.status, statusText: response.statusText, headers: out });
}
