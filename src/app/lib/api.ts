/**
 * Base URL for the game API (Vercel Functions in /api, backed by Neon).
 * Same origin by default; set VITE_API_BASE_URL only if the API lives elsewhere.
 */
export const API = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api').replace(/\/+$/, '');

/** Headers for JSON requests to the game API. No key is needed in the browser. */
export const API_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
};
