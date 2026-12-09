// Shared helpers for the card table: seeded randomness, motion tokens and DOM anchors.
// Seeded randomness and the spring curve follow the Pineapple Bong site (util.ts `seeded`, app.css `--spring`).

/** Small seeded random so table layouts stay the same between renders and devices. */
export function seeded(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
}

/** A value in [-range, range] that is stable for the same seed. */
export function seededTilt(seed: string, range: number) {
  return (seeded(seed)() * 2 - 1) * range;
}

// Motion tokens (M7): one spring for small UI moves, one smooth ease for flights.
export const SPRING = { type: 'spring', stiffness: 420, damping: 30, mass: 0.8 } as const;
export const SOFT_SPRING = { type: 'spring', stiffness: 260, damping: 26 } as const;
export const FLIGHT_EASE = [0.22, 0.8, 0.3, 1] as const;
export const FLIGHT_MS = 480;

/** Center of an element in viewport coordinates, or null when it isn't on screen. */
export function centerOf(el: Element | null | undefined): { x: number; y: number } | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** Find a table anchor: the pile, deck, burn pile, your hand or a player's seat. */
export function anchorEl(root: ParentNode | null | undefined, anchor: string): Element | null {
  if (!root) return null;
  if (anchor.startsWith('seat:')) {
    const id = anchor.slice(5);
    return root.querySelector(`[data-seat="${CSS.escape(id)}"]`);
  }
  return root.querySelector(`[data-anchor="${CSS.escape(anchor)}"]`);
}

export function anchorCenter(root: ParentNode | null | undefined, anchor: string) {
  return centerOf(anchorEl(root, anchor));
}

/** True when the string is only emoji (chat quick picks), so it can be tossed onto the felt. */
export function isEmojiOnly(text: string) {
  const t = text.trim();
  if (!t || t.length > 12) return false;
  return /^(\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji_Modifier}|‍|️|⃣|[#*0-9])+$/u.test(t)
    && /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u.test(t);
}

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Where each of your hand cards last sat, in table coordinates (centre point).
 * The pile reads this so a played card flies in from exactly where it left your hand (M2).
 */
export const handPositions = new Map<string, { x: number; y: number; t: number }>();

/** Centre of an element relative to the table root, not the viewport. */
export function centerIn(root: Element | null | undefined, el: Element | null | undefined) {
  if (!root || !el) return null;
  const c = centerOf(el);
  if (!c) return null;
  const r = root.getBoundingClientRect();
  return { x: c.x - r.left, y: c.y - r.top };
}

export function anchorCenterIn(root: Element | null | undefined, anchor: string) {
  return centerIn(root, anchorEl(root, anchor));
}

export function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
