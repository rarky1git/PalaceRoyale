import { createAuthClient } from '@neondatabase/auth';
import { BetterAuthReactAdapter } from '@neondatabase/auth/react/adapters';
import type { PlayerStats } from '../game-engine';

// VITE_NEON_AUTH_URL turns accounts on. The browser still talks to Neon Auth
// through this site's own /api/auth proxy, so the session cookie is first-party
// and survives browsers that block third-party cookies (Safari, every iOS browser).
const endpoint = import.meta.env.VITE_NEON_AUTH_URL
  ? (typeof location === 'undefined' ? undefined : new URL('/api/auth', location.origin).href)
  : undefined;
export const auth = import.meta.env.VITE_PALACE_ACCOUNTS_ENABLED === '1' && endpoint
  ? createAuthClient(endpoint, { adapter: BetterAuthReactAdapter({ fetchOptions: { credentials: 'include' } }) })
  : null;
export type Identity = { id: string; email: string };
export type Profile = { username: string | null; nickname?: string | null; look?: string | null; image?: string | null; showOnline?: boolean; stats: PlayerStats; imported: boolean; pushKey: string | null };
export type Friend = { username: string; nickname?: string | null; look?: string | null; image?: string | null; online?: boolean; accepted: boolean; outgoing: boolean; notifications: boolean };
/** A named group of friends the player can nudge in one tap. */
export type Crew = { id: string; name: string; members: string[] };
export { safeImage } from '../lib/avatar';
/** Crops to the middle square, shrinks to 160px and re-encodes, so the upload is small and stripped of photo details. */
export async function squareImage(file: File): Promise<string> {
  if (!/^image\//.test(file.type)) throw Error('Pick a picture file.');
  if (file.size > 25 * 1024 * 1024) throw Error('That picture is too large.');
  const bitmap = await createImageBitmap(file).catch(() => { throw Error('That picture couldn’t be opened. Try a JPEG or PNG.'); });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('This browser can’t resize pictures.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 160, 160);
  bitmap.close();
  for (const [type, quality] of [['image/webp', 0.82], ['image/jpeg', 0.82], ['image/jpeg', 0.6]] as const) {
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, type, quality));
    if (!blob || blob.type !== type || blob.size > 46 * 1024) continue;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }
  throw Error('That picture couldn’t be made small enough. Try another.');
}
/** A recent table that started with friends, for one-tap rematches. */
export type RecentTable = { id: string; at: string; members: string[] };
export type Invite = { id: string; username: string; created_at: string };
export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}
export async function accountRequest<T>(path: string, body?: object, account?: string): Promise<T> {
  const { data } = (await auth?.getSession()) ?? {};
  const token = data?.session?.token;
  if (!token || !data?.user?.emailVerified || (account && account !== data.user.id))
    throw Error('Sign in from the home page before continuing.');
  const result = await fetch('/api/account/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(body ? {'Content-Type':'application/json'} : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store', signal: AbortSignal.timeout(18000),
  });
  const json = await result.json();
  if (!result.ok) throw Error(json.error || 'The account service is unavailable.');
  return json;
}
const guestKey = 'palace-stats';
export const emptyStats: PlayerStats = { gold: 0, silver: 0, bronze: 0, losses: 0, gamesPlayed: 0 };
export function localSnapshot(): PlayerStats | null {
  try {
    const raw = JSON.parse(localStorage.getItem(guestKey) ?? 'null');
    if (!raw || Object.keys(emptyStats).some(k => !Number.isSafeInteger(raw[k]) || raw[k] < 0 || raw[k] > 100000)
      || !raw.gamesPlayed || raw.gold+raw.silver+raw.bronze+raw.losses>raw.gamesPlayed) return null;
    return Object.fromEntries(Object.keys(emptyStats).map(k => [k,raw[k]])) as unknown as PlayerStats;
  } catch { return null; }
}
export async function legacySource(): Promise<string> {
  const get = () => {
    const key = 'palace-legacy-source-v1';
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const source = crypto.randomUUID();
    localStorage.setItem(key, source);
    return source;
  };
  return navigator.locks ? navigator.locks.request('palace-legacy-source', get) : get();
}
export function supportedPush() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
const subscribedAccount = 'palace-push-account';
export async function pushIsOn(id: string) {
  if (!supportedPush() || Notification.permission !== 'granted' || localStorage.getItem(subscribedAccount)!==id) return false;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return Boolean(await reg?.pushManager.getSubscription());
}
export async function enablePush(id: string, key: string) {
  if (!supportedPush()) throw Error('This browser doesn’t support push here. On iPhone or iPad, add Palace Royale to your Home Screen and open it there.');
  if (await Notification.requestPermission() !== 'granted') throw Error('Allow notifications in your browser settings, then try again.');
  await navigator.serviceWorker.register('/palace-push-sw.js', { scope: '/' });
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const applicationServerKey = Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
  const oldKey = sub?.options.applicationServerKey;
  if (oldKey && new Uint8Array(oldKey).join() !== applicationServerKey.join()) {
    await sub?.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  await accountRequest('subscription', { subscription: sub.toJSON() }, id);
  localStorage.setItem(subscribedAccount,id);
}
export async function disablePush(id: string) {
  if (!supportedPush() || localStorage.getItem(subscribedAccount)!==id) return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await accountRequest('subscription', { action:'remove', endpoint:sub.endpoint }, id);
    await sub.unsubscribe();
  }
  localStorage.removeItem(subscribedAccount);
}
