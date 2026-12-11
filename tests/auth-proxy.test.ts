import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstPartyCookie, neonAuthBase, neonAuthProxy, neonCookies } from '../api/_lib/auth-proxy.js';

const base = 'https://ep-test.neonauth.example.neon.tech/neondb/auth';

test('rewrites Neon cookies into first-party cookies', () => {
  const out = firstPartyCookie('__Secure-neon-auth.session_token=abc.def; Domain=neon.tech; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=None; Partitioned');
  assert.equal(out, '__Secure-neon-auth.session_token=abc.def; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax');
  assert.equal(firstPartyCookie('a=b'), 'a=b; Path=/; Secure; SameSite=Lax');
});

test('sends only Neon Auth cookies upstream', () => {
  assert.equal(neonCookies('palace=1; __Secure-neon-auth.session_token=x; other=2'), '__Secure-neon-auth.session_token=x');
  assert.equal(neonCookies(null), '');
});

test('reads the configured auth URL and refuses plain http', () => {
  assert.equal(neonAuthBase({ VITE_NEON_AUTH_URL: base + '/' }), base);
  assert.equal(neonAuthBase({ NEON_AUTH_BASE_URL: base }), base);
  assert.equal(neonAuthBase({ VITE_NEON_AUTH_URL: 'http://insecure.example/auth' }), null);
  assert.equal(neonAuthBase({}), null);
});

test('forwards a sign-in and returns the session cookie as first-party', async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const fetchFn = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    const headers = new Headers({ 'content-type': 'application/json', 'set-auth-jwt': 'jwt-token' });
    headers.append('set-cookie', '__Secure-neon-auth.session_token=tok; Path=/; HttpOnly; Secure; SameSite=None; Partitioned');
    return new Response('{"user":{"id":"u1"}}', { status: 200, headers });
  }) as unknown as typeof fetch;
  const request = new Request('https://palace-royale.vercel.app/api?route=auth/sign-in/email&x=1', {
    method: 'POST', body: '{"email":"a@b.co"}',
    headers: { origin: 'https://palace-royale.vercel.app', 'content-type': 'application/json', cookie: 'mine=1; __Secure-neon-auth.session_token=old' },
  });
  const res = await neonAuthProxy(request, 'sign-in/email', { base, enabled: true, fetchFn });
  assert.equal(res.status, 200);
  assert.ok(seen);
  const { url, init } = seen!;
  assert.equal(url, base + '/sign-in/email?x=1');
  const sent = new Headers(init.headers);
  assert.equal(sent.get('origin'), 'https://palace-royale.vercel.app');
  assert.equal(sent.get('cookie'), '__Secure-neon-auth.session_token=old');
  assert.equal(init.body, '{"email":"a@b.co"}');
  assert.equal(res.headers.get('set-auth-jwt'), 'jwt-token');
  assert.equal(res.headers.getSetCookie()[0], '__Secure-neon-auth.session_token=tok; Path=/; HttpOnly; Secure; SameSite=Lax');
  assert.equal(await res.text(), '{"user":{"id":"u1"}}');
});

test('stays off when accounts are disabled and rejects odd paths', async () => {
  const req = new Request('https://palace-royale.vercel.app/api/auth/get-session');
  assert.equal((await neonAuthProxy(req, 'get-session', { base, enabled: false })).status, 404);
  assert.equal((await neonAuthProxy(req, '../admin', { base, enabled: true })).status, 404);
  assert.equal((await neonAuthProxy(req, 'get-session', { base: null, enabled: true })).status, 404);
});
