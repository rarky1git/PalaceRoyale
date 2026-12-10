// Your hand as real cards (H1–H11): a fanned, overlapping hand you can pick up and move.
// Drag a card onto the pile to play it, drop it anywhere on the table to leave it there,
// or drop it back in the fan to reorder. Pointer handling follows Pineapple Bong's
// Draggable: pointer capture, a 6px threshold so a tap still selects, and arrow keys.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import type { MotionValue } from 'motion/react';
import { animate, motion, useMotionValue } from 'motion/react';
import { ArrowDownWideNarrow, ChevronLeft, ChevronRight, Hand } from 'lucide-react';
import type { Card } from '../../game-engine';
import { PlayingCard, cardName } from '../PlayingCard';
import { anchorEl, clamp, handPositions, prefersReducedMotion, seededTilt, SPRING } from './tableKit';
import type { TableSound } from './sounds';

type Loose = { fx: number; fy: number; rot: number };
type Layout = { order: string[]; loose: Record<string, Loose> };
type Target = { x: number; y: number; rot: number; scale: number; z: number };
type Rect = { left: number; top: number; width: number; height: number };
/** A selected card riding along under the one you drag, tilted so the cards beneath peek out. */
type StackMember = { id: string; dx: number; dy: number; rot: number };
type Stack = { lead: string; leadRot: number; members: StackMember[] };
type Follow = { mx: MotionValue<number>; my: MotionValue<number>; dx: number; dy: number; rot: number; z: number };

export type DropResult = 'played' | 'invalid';

interface HandFanProps {
  rootRef: RefObject<HTMLDivElement | null>;
  zoneRef: RefObject<HTMLDivElement | null>;
  cards: Card[];
  cardWidth: number;
  faceDown?: boolean;
  selectedIds: string[];
  /** Ids you can play now; others are dimmed. Null means don't dim. */
  playableIds: string[] | null;
  /** Whether tapping selects cards (your turn, or setup). */
  canSelect: boolean;
  mode: 'play' | 'setup';
  /** Setup only: palace anchors that selected cards fly to, in order. */
  setupSlotAnchors?: string[];
  /** Key for remembering your arrangement for the rest of this game (H5). */
  storageKey: string;
  /** Where new cards slide in from: the deck when drawing, the pile when picking up. */
  spawnFrom: 'deck' | 'pile';
  onToggle: (id: string) => void;
  onPlay: (ids: string[]) => DropResult;
  onDragState: (state: 'idle' | 'dragging' | 'over-pile' | 'over-palace') => void;
  sound: (name: TableSound) => void;
  /** Where to put the Sort and Tidy up buttons. */
  toolsEl?: HTMLElement | null;
}

function loadLayout(key: string): Layout {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Layout;
      if (Array.isArray(parsed.order) && parsed.loose && typeof parsed.loose === 'object') return parsed;
    }
  } catch { /* ignore */ }
  return { order: [], loose: {} };
}

function byRank(a: Card, b: Card) {
  return a.rank - b.rank || a.suit.localeCompare(b.suit) || a.id.localeCompare(b.id);
}

/** Keep your order; slot newly arrived cards in by rank so a picked-up pile lands sorted. */
function mergeOrder(order: string[], cards: Card[], sortFresh: boolean): string[] {
  const byId = new Map(cards.map(c => [c.id, c]));
  const kept = order.filter(id => byId.has(id));
  const fresh = cards.filter(c => !kept.includes(c.id));
  if (kept.length === 0) return (sortFresh ? [...fresh].sort(byRank) : fresh).map(c => c.id);
  const out = [...kept];
  for (const c of [...fresh].sort(byRank)) {
    const at = out.findIndex(id => {
      const other = byId.get(id);
      return other ? byRank(other, c) > 0 : false;
    });
    if (at === -1) out.push(c.id); else out.splice(at, 0, c.id);
  }
  return out;
}

export function HandFan({
  rootRef, zoneRef, cards, cardWidth, faceDown, selectedIds, playableIds, canSelect, mode,
  setupSlotAnchors, storageKey, spawnFrom, onToggle, onPlay, onDragState, sound, toolsEl,
}: HandFanProps) {
  const cw = cardWidth;
  const ch = cw * 1.4;
  const [layout, setLayout] = useState<Layout>(() => (mode === 'play' ? loadLayout(storageKey) : { order: [], loose: {} }));
  const [rootSize, setRootSize] = useState({ w: 0, h: 0 });
  const [zone, setZone] = useState<Rect | null>(null);
  const [slotPoints, setSlotPoints] = useState<Record<string, { x: number; y: number }>>({});
  const rootSizeRef = useRef(rootSize);
  const zoneStateRef = useRef<Rect | null>(null);
  const slotKeyRef = useRef('{}');
  const [scrollX, setScrollX] = useState(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [invalidId, setInvalidId] = useState<string | null>(null);
  const [stack, setStack] = useState<Stack | null>(null);
  // Where the dragged card is (its top-left), so the rest of the stack can follow it.
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const prevIdsRef = useRef<Set<string> | null>(null);
  const keyRef = useRef(storageKey);

  // A new game (or setup phase) starts from a clean, sorted hand.
  useEffect(() => {
    if (keyRef.current === storageKey) return;
    keyRef.current = storageKey;
    setLayout(mode === 'play' ? loadLayout(storageKey) : { order: [], loose: {} });
    prevIdsRef.current = null;
  }, [storageKey, mode]);

  const order = useMemo(() => mergeOrder(layout.order, cards, !faceDown), [layout.order, cards, faceDown]);
  const cardById = useMemo(() => new Map(cards.map(c => [c.id, c])), [cards]);
  const loose = useMemo(() => {
    const out: Record<string, Loose> = {};
    for (const [id, v] of Object.entries(layout.loose)) if (cardById.has(id)) out[id] = v;
    return out;
  }, [layout.loose, cardById]);

  // Remember the arrangement for the rest of the game (H5: stays all game).
  useEffect(() => {
    const sameOrder = order.length === layout.order.length && order.every((id, i) => id === layout.order[i]);
    const sameLoose = Object.keys(loose).length === Object.keys(layout.loose).length;
    if (!sameOrder || !sameLoose) setLayout({ order, loose });
  }, [order, loose, layout]);
  useEffect(() => {
    if (mode !== 'play') return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(layout)); } catch { /* ignore */ }
  }, [layout, storageKey, mode]);

  // Measure the table and your hand zone so the fan can be laid out in table coordinates.
  const measure = useCallback(() => {
    const root = rootRef.current;
    const z = zoneRef.current;
    if (!root || !z) return;
    const r = root.getBoundingClientRect();
    const zr = z.getBoundingClientRect();
    const next = { left: zr.left - r.left, top: zr.top - r.top, width: zr.width, height: zr.height };
    // Compare with the last value we set (not React's queued state) so an unchanged size never schedules a render.
    const rs = rootSizeRef.current;
    if (rs.w !== r.width || rs.h !== r.height) { rootSizeRef.current = { w: r.width, h: r.height }; setRootSize(rootSizeRef.current); }
    const pz = zoneStateRef.current;
    if (!pz || Math.abs(pz.left - next.left) >= 0.5 || Math.abs(pz.top - next.top) >= 0.5 || Math.abs(pz.width - next.width) >= 0.5 || Math.abs(pz.height - next.height) >= 0.5) {
      zoneStateRef.current = next; setZone(next);
    }
    if (setupSlotAnchors?.length) {
      const pts: Record<string, { x: number; y: number }> = {};
      for (const a of setupSlotAnchors) {
        const el = anchorEl(root, a);
        if (!el) continue;
        const er = el.getBoundingClientRect();
        pts[a] = { x: er.left - r.left + er.width / 2, y: er.top - r.top + er.height / 2 };
      }
      const key = JSON.stringify(pts);
      if (key !== slotKeyRef.current) { slotKeyRef.current = key; setSlotPoints(pts); }
    }
  }, [rootRef, zoneRef, setupSlotAnchors]);

  useLayoutEffect(() => { measure(); });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(root);
    if (zoneRef.current) ro.observe(zoneRef.current);
    window.addEventListener('resize', measure);
    const late = window.setTimeout(measure, 450);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); window.clearTimeout(late); };
  }, [measure, rootRef, zoneRef]);

  // Fan geometry (H1, H7).
  const selectedInSetup = mode === 'setup' ? selectedIds.filter(id => cardById.has(id)) : [];
  const fanIds = order.filter(id => !loose[id] && !selectedInSetup.includes(id));
  const n = fanIds.length;
  const availW = zone ? Math.max(cw, zone.width - 24) : 0;
  const natural = cw * 0.64;
  const minSpacing = Math.max(18, cw * 0.3);
  let spacing = n > 1 ? Math.min(natural, (availW - cw) / (n - 1)) : 0;
  if (n > 1 && spacing < minSpacing) spacing = minSpacing;
  const totalW = n > 0 ? cw + (n - 1) * spacing : 0;
  const overflow = zone ? totalW > availW + 1 : false;
  const maxScroll = overflow ? totalW - availW : 0;
  const sx = clamp(scrollX, 0, maxScroll);
  const spread = n > 1 ? Math.min(34, n * 4.5) * (overflow ? Math.max(0.35, availW / totalW) : 1) : 0;
  const arc = Math.min(16, n * 2.2);

  const targets = new Map<string, Target>();
  if (zone) {
    const startX = overflow ? zone.left + 12 - sx : zone.left + (zone.width - totalW) / 2;
    const baseY = zone.top + zone.height - ch - 6;
    fanIds.forEach((id, i) => {
      const t = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
      targets.set(id, { x: startX + i * spacing, y: baseY + t * t * arc, rot: (t * spread) / 2, scale: 1, z: 10 + i });
    });
    Object.entries(loose).forEach(([id, l], i) => {
      targets.set(id, {
        x: l.fx * rootSize.w - cw / 2,
        y: l.fy * rootSize.h - ch / 2,
        rot: l.rot,
        scale: 1,
        z: 200 + i,
      });
    });
    selectedInSetup.forEach((id, i) => {
      const anchor = setupSlotAnchors?.[i];
      const p = anchor ? slotPoints[anchor] : undefined;
      const palaceCw = 52;
      if (p) targets.set(id, { x: p.x - cw / 2, y: p.y - ch / 2, rot: seededTilt(id, 4), scale: palaceCw / cw, z: 300 + i });
    });
  }

  // Cards that just arrived slide in from the deck or the pile (M1, M4).
  const spawnPoint = (() => {
    const root = rootRef.current;
    const el = anchorEl(root, spawnFrom === 'pile' ? 'pile' : 'deck');
    if (!root || !el) return null;
    const r = root.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    return { x: er.left - r.left + er.width / 2 - cw / 2, y: er.top - r.top + er.height / 2 - ch / 2 };
  })();
  const prevIds = prevIdsRef.current;
  const freshIds = prevIds ? order.filter(id => !prevIds.has(id)) : order;
  useEffect(() => {
    if (zone) prevIdsRef.current = new Set(order);
  });
  const lastSoundRef = useRef(0);
  useEffect(() => {
    if (freshIds.length > 0 && zone && Date.now() - lastSoundRef.current > 300) {
      lastSoundRef.current = Date.now();
      sound(freshIds.length > 3 ? 'shuffle' : 'slide');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freshIds.join(',')]);

  // Drop targets: the pile (generous radius), the palace while setting up, the fan, or open table.
  const whereIs = useCallback((clientX: number, clientY: number) => {
    const root = rootRef.current;
    const pile = anchorEl(root, 'pile-drop');
    if (pile) {
      const pr = pile.getBoundingClientRect();
      const pad = 26;
      if (clientX > pr.left - pad && clientX < pr.right + pad && clientY > pr.top - pad && clientY < pr.bottom + pad) return 'pile';
    }
    const stack = document.elementsFromPoint(clientX, clientY);
    for (const el of stack) {
      if (el.closest('.fan-card')) continue;
      const d = el.closest('[data-drop]')?.getAttribute('data-drop');
      if (d) return d;
    }
    return 'table';
  }, [rootRef]);

  const dragOverRef = useRef<string>('idle');
  const reportDrag = (state: 'idle' | 'dragging' | 'over-pile' | 'over-palace') => {
    if (dragOverRef.current === state) return;
    dragOverRef.current = state;
    onDragState(state);
  };

  /** Drag start: with several cards selected, the others join the one you picked up. Returns its lift tilt. */
  const startDrag = (id: string): number | undefined => {
    setDraggingId(id);
    reportDrag('dragging');
    sound('slide');
    const others = mode === 'play' && selectedIds.includes(id)
      ? order.filter(o => o !== id && selectedIds.includes(o))
      : [];
    if (others.length === 0) { setStack(null); return undefined; }
    const rand = (a: number, b: number) => a + Math.random() * (b - a);
    const members = others.map((o, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      return { id: o, dx: rand(-7, 7), dy: rand(-5, 6), rot: side * rand(6, 15) };
    });
    const leadRot = rand(-4, 4);
    setStack({ lead: id, leadRot, members });
    sound('shuffle');
    return leadRot;
  };

  const follows = useMemo(() => {
    const m = new Map<string, Follow>();
    if (!stack) return m;
    stack.members.forEach((mem, i) => m.set(mem.id, { mx: dragX, my: dragY, dx: mem.dx, dy: mem.dy, rot: mem.rot, z: 990 - i }));
    return m;
  }, [stack, dragX, dragY]);

  const handleDragMove = (clientX: number, clientY: number) => {
    const w = whereIs(clientX, clientY);
    reportDrag(w === 'pile' ? 'over-pile' : w === 'palace' && mode === 'setup' ? 'over-palace' : 'dragging');
  };

  const handleDrop = (id: string, clientX: number, clientY: number, center: { x: number; y: number }): 'stay' | 'back' | 'invalid' => {
    reportDrag('idle');
    setDraggingId(null);
    const group = stack && stack.lead === id ? stack : null;
    setStack(null);
    const where = whereIs(clientX, clientY);
    if (mode === 'setup') {
      const isSel = selectedIds.includes(id);
      if (where === 'palace' && !isSel && canSelect) { onToggle(id); sound('snap'); return 'stay'; }
      if (where !== 'palace' && isSel) { onToggle(id); sound('slide'); return 'stay'; }
      return 'back';
    }
    if (where === 'pile') {
      const ids = selectedIds.includes(id) ? selectedIds : [id];
      const res = onPlay(ids);
      if (res === 'played') { sound('snap'); return 'stay'; }
      setInvalidId(id);
      window.setTimeout(() => setInvalidId(cur => (cur === id ? null : cur)), 420);
      return 'invalid';
    }
    if (where === 'hand' && zone) {
      // Reorder inside the fan: find the slot nearest the drop point.
      const moving = group ? [id, ...group.members.map(m => m.id)] : [id];
      const others = fanIds.filter(f => !moving.includes(f));
      const startX = overflow ? zone.left + 12 - sx : zone.left + (zone.width - (cw + others.length * spacing)) / 2;
      const idx = clamp(Math.round((center.x - cw / 2 - startX) / Math.max(1, spacing)), 0, others.length);
      const nextFan = [...others.slice(0, idx), ...moving, ...others.slice(idx)];
      setLayout(prev => {
        const nextLoose = { ...prev.loose };
        for (const m of moving) delete nextLoose[m];
        const looseIds = order.filter(o => nextLoose[o]);
        return { order: [...nextFan, ...looseIds.filter(l => !nextFan.includes(l))], loose: nextLoose };
      });
      sound('slide');
      return 'stay';
    }
    // Leave it on the table where you dropped it (H5).
    if (rootSize.w > 0) {
      const cx = clamp(center.x, 28, rootSize.w - 28);
      const cy = clamp(center.y, 36, rootSize.h - 36);
      const fx = cx / rootSize.w;
      const fy = cy / rootSize.h;
      if (group) {
        // The stack settles together where you let go, keeping its tilts (H5: stays all game).
        setLayout(prev => {
          const nextLoose = { ...prev.loose };
          delete nextLoose[id];
          group.members.forEach(m => { delete nextLoose[m.id]; });
          // Bottom of the stack first, so the card you held stays on top.
          [...group.members].reverse().forEach(m => {
            nextLoose[m.id] = { fx: (cx + m.dx) / rootSize.w, fy: (cy + m.dy) / rootSize.h, rot: m.rot };
          });
          nextLoose[id] = { fx, fy, rot: group.leadRot };
          return { order: prev.order, loose: nextLoose };
        });
        sound('snap');
        return 'stay';
      }
      setLayout(prev => ({ order: prev.order, loose: { ...prev.loose, [id]: { fx, fy, rot: seededTilt(`${id}-${Math.round(fx * 1000)}`, 9) } } }));
      sound('snap');
      return 'stay';
    }
    return 'back';
  };

  const tidy = () => { setLayout(prev => ({ order: prev.order, loose: {} })); sound('shuffle'); };
  // Sort only shows when the cards in your fan are out of rank order.
  const needsSort = !faceDown && order.length > 1 && order.some((id, i) => {
    if (i === 0) return false;
    const a = cardById.get(order[i - 1]); const b = cardById.get(id);
    return !!a && !!b && byRank(a, b) > 0;
  });
  const sortHand = () => {
    setLayout(prev => ({ order: [...order].sort((a, b) => byRank(cardById.get(a)!, cardById.get(b)!)), loose: prev.loose }));
    sound('shuffle');
  };

  // Keyboard (H11): arrows move focus, Shift+arrows move the card, Enter/Space selects, P plays.
  const onCardKey = (id: string, e: ReactKeyboardEvent) => {
    const list = order;
    const i = list.indexOf(id);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      if (e.shiftKey && mode === 'play') {
        const j = clamp(i + dir, 0, list.length - 1);
        if (j !== i) {
          const next = [...list];
          [next[i], next[j]] = [next[j], next[i]];
          setLayout(prev => ({ order: next, loose: prev.loose }));
        }
        requestAnimationFrame(() => cardRefs.current.get(id)?.focus());
      } else {
        const j = clamp(i + dir, 0, list.length - 1);
        cardRefs.current.get(list[j])?.focus();
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (canSelect) { onToggle(id); sound('pop'); }
    } else if ((e.key === 'p' || e.key === 'P') && mode === 'play') {
      e.preventDefault();
      const ids = selectedIds.length ? selectedIds : [id];
      if (onPlay(ids) !== 'played') {
        setInvalidId(id);
        window.setTimeout(() => setInvalidId(null), 420);
      }
    } else if ((e.key === 't' || e.key === 'T') && mode === 'play') {
      tidy();
    }
  };

  // Scroll a big hand sideways (H7): wheel or the edge buttons.
  useEffect(() => {
    const z = zoneRef.current;
    if (!z || !overflow) return;
    const onWheel = (e: WheelEvent) => {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      if (!d) return;
      e.preventDefault();
      setScrollX(v => clamp(v + d, 0, maxScroll));
    };
    let startX = 0;
    let startScroll = 0;
    let active = false;
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element).closest('.fan-card')) return;
      active = true; startX = e.clientX; startScroll = sx;
    };
    const onMove = (e: PointerEvent) => { if (active) setScrollX(clamp(startScroll - (e.clientX - startX), 0, maxScroll)); };
    const onUp = () => { active = false; };
    z.addEventListener('wheel', onWheel, { passive: false });
    z.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      z.removeEventListener('wheel', onWheel);
      z.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [zoneRef, overflow, maxScroll, sx]);

  const freshIndex = new Map(freshIds.map((id, i) => [id, i]));
  const staggerMs = mode === 'setup' ? 45 : 70;
  const looseCount = Object.keys(loose).length;
  const selectedCount = selectedIds.length;

  return (
    <div className="hand-layer" style={{ ['--hand-cw' as string]: `${cw}px` }} aria-hidden={cards.length === 0}>
      {zone && order.map(id => {
        const card = cardById.get(id);
        const target = targets.get(id);
        if (!card || !target) return null;
        const fi = freshIndex.get(id);
        const isSel = selectedIds.includes(id);
        const dim = !!playableIds && !playableIds.includes(id);
        return (
          <FanCard
            key={id}
            id={id}
            card={card}
            faceDown={!!faceDown}
            cw={cw}
            target={target}
            spawn={fi !== undefined && spawnPoint ? { ...spawnPoint, delay: fi * staggerMs } : null}
            selected={isSel}
            dimmed={dim}
            loose={!!loose[id]}
            dragging={draggingId === id}
            invalid={invalidId === id}
            badge={draggingId === id && isSel && selectedCount > 1 ? selectedCount : 0}
            label={faceDown ? `Hidden card ${order.indexOf(id) + 1}` : cardName(card)}
            registerRef={el => { if (el) cardRefs.current.set(id, el); else cardRefs.current.delete(id); }}
            onTap={() => { if (canSelect) { onToggle(id); sound('pop'); } }}
            onDragStart={() => startDrag(id)}
            onDragPos={(px, py) => { dragX.set(px); dragY.set(py); }}
            follow={follows.get(id) ?? null}
            onDragMove={handleDragMove}
            onDrop={(x, y, center) => handleDrop(id, x, y, center)}
            onKey={e => onCardKey(id, e)}
          />
        );
      })}
      {zone && overflow && sx > 0 && (
        <button
          type="button"
          className="hand-scroll hand-scroll--left pointer-events-auto"
          style={{ top: zone.top + zone.height * 0.35 }}
          onClick={() => setScrollX(v => clamp(v - availW * 0.6, 0, maxScroll))}
          aria-label="Show earlier cards"
        >
          <ChevronLeft size={18} />
        </button>
      )}
      {zone && overflow && sx < maxScroll && (
        <button
          type="button"
          className="hand-scroll hand-scroll--right pointer-events-auto"
          style={{ top: zone.top + zone.height * 0.35 }}
          onClick={() => setScrollX(v => clamp(v + availW * 0.6, 0, maxScroll))}
          aria-label="Show later cards"
        >
          <ChevronRight size={18} />
        </button>
      )}
      {toolsEl && mode === 'play' && (needsSort || looseCount > 0) && createPortal(
        <div className="hand-tools">
          {needsSort && (
            <button type="button" className="hand-tool" onClick={sortHand} title="Sort by rank">
              <ArrowDownWideNarrow size={13} /> Sort
            </button>
          )}
          {looseCount > 0 && (
            <button type="button" className="hand-tool" onClick={tidy} title="Bring loose cards back to your hand (T)">
              <Hand size={13} /> Tidy up ({looseCount})
            </button>
          )}
        </div>,
        toolsEl,
      )}
    </div>
  );
}

interface FanCardProps {
  id: string;
  card: Card;
  faceDown: boolean;
  cw: number;
  target: Target;
  spawn: { x: number; y: number; delay: number } | null;
  selected: boolean;
  dimmed: boolean;
  loose: boolean;
  dragging: boolean;
  invalid: boolean;
  badge: number;
  label: string;
  registerRef: (el: HTMLDivElement | null) => void;
  onTap: () => void;
  onDragStart: () => number | undefined;
  onDragPos: (x: number, y: number) => void;
  /** Set while this card rides in a stack under another card you're dragging. */
  follow: Follow | null;
  onDragMove: (clientX: number, clientY: number) => void;
  onDrop: (clientX: number, clientY: number, center: { x: number; y: number }) => 'stay' | 'back' | 'invalid';
  onKey: (e: ReactKeyboardEvent) => void;
}

function FanCard({
  id, card, faceDown, cw, target, spawn, selected, dimmed, loose, dragging, invalid, badge, label,
  registerRef, onTap, onDragStart, onDragPos, follow, onDragMove, onDrop, onKey,
}: FanCardProps) {
  const ch = cw * 1.4;
  const x = useMotionValue(spawn ? spawn.x : target.x);
  const y = useMotionValue(spawn ? spawn.y : target.y);
  const rotate = useMotionValue(spawn ? 0 : target.rot);
  const scale = useMotionValue(target.scale);
  const flip = useMotionValue(1);
  const [shownFaceDown, setShownFaceDown] = useState(faceDown);
  const targetRef = useRef(target);
  targetRef.current = target;
  const dragRef = useRef<{ pid: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const reduced = prefersReducedMotion();
  const wasFollowing = useRef(false);

  const remember = () => handPositions.set(id, { x: x.get() + cw / 2, y: y.get() + ch / 2, t: Date.now() });

  const glide = useCallback((t: Target, delay = 0) => {
    if (reduced) {
      x.set(t.x); y.set(t.y); rotate.set(t.rot); scale.set(t.scale);
      remember();
      return;
    }
    const opts = { ...SPRING, delay: delay / 1000 };
    animate(x, t.x, opts);
    animate(y, t.y, { ...opts, onComplete: remember });
    animate(rotate, t.rot, opts);
    animate(scale, t.scale, opts);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y, rotate, scale, reduced]);

  // Arrive from the deck or pile on first mount (M1, M4); afterwards follow the layout.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      if (spawn) glide(target, spawn.delay); else remember();
      return;
    }
    if (!dragRef.current?.moved && !wasFollowing.current) glide(target);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.x, target.y, target.rot, target.scale]);

  // Ride in the stack under the card you're dragging, then go wherever the drop puts it.
  useEffect(() => {
    if (!follow) {
      if (wasFollowing.current) {
        wasFollowing.current = false;
        requestAnimationFrame(() => glide(targetRef.current));
      }
      return;
    }
    wasFollowing.current = true;
    const chase = { type: 'spring' as const, stiffness: 520, damping: 34, mass: 0.7 };
    const go = () => {
      const tx = follow.mx.get() + follow.dx;
      const ty = follow.my.get() + follow.dy;
      if (reduced) { x.set(tx); y.set(ty); remember(); return; }
      animate(x, tx, chase);
      animate(y, ty, chase);
    };
    if (reduced) { rotate.set(follow.rot); scale.set(1.07); }
    else {
      animate(rotate, follow.rot, { duration: 0.22 });
      animate(scale, 1.07, { duration: 0.22 });
    }
    go();
    const offX = follow.mx.on('change', go);
    const offY = follow.my.on('change', go);
    const offPos = x.on('change', remember);
    return () => { offX(); offY(); offPos(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [follow]);

  // Flip over when the card changes face (M3).
  useEffect(() => {
    if (faceDown === shownFaceDown) return;
    if (reduced) { setShownFaceDown(faceDown); return; }
    const a = animate(flip, 0, { duration: 0.14, ease: 'easeIn', onComplete: () => {
      setShownFaceDown(faceDown);
      animate(flip, 1, { duration: 0.18, ease: 'easeOut' });
    } });
    return () => a.stop();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faceDown]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { pid: e.pointerId, sx: e.clientX, sy: e.clientY, ox: x.get(), oy: y.get(), moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pid !== e.pointerId) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 6) return;
      d.moved = true;
      const lift = onDragStart();
      animate(rotate, lift ?? targetRef.current.rot * 0.4 + 3, { duration: 0.15 });
      animate(scale, 1.07, { duration: 0.15 });
    }
    x.set(d.ox + dx);
    y.set(d.oy + dy);
    onDragPos(x.get(), y.get());
    onDragMove(e.clientX, e.clientY);
  };
  const finish = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d || d.pid !== e.pointerId) return;
    dragRef.current = null;
    if (!d.moved) {
      if (!cancelled) onTap();
      return;
    }
    const center = { x: x.get() + cw / 2, y: y.get() + ch / 2 };
    remember();
    const res = cancelled ? 'back' : onDrop(e.clientX, e.clientY, center);
    // The layout may have changed from the drop; glide to wherever the card now belongs.
    requestAnimationFrame(() => glide(targetRef.current, res === 'invalid' ? 120 : 0));
  };

  return (
    <motion.div
      ref={registerRef}
      className={`fan-card${selected ? ' is-selected' : ''}${dragging ? ' is-dragging' : ''}${follow ? ' is-stacked' : ''}${loose ? ' is-loose' : ''}${invalid ? ' is-invalid' : ''}`}
      style={{ x, y, rotate, scale, zIndex: dragging ? 999 : follow ? follow.z : target.z }}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={e => finish(e, false)}
      onPointerCancel={e => finish(e, true)}
      onKeyDown={onKey}
    >
      <div className="fan-card-inner">
        <motion.div style={{ scaleX: flip }}>
          <PlayingCard card={card} faceDown={shownFaceDown} size="hand" selected={selected} dimmed={dimmed && !selected} asDiv ariaLabel={label} />
        </motion.div>
        {badge > 1 && <span className="fan-count-badge">{badge}</span>}
      </div>
    </motion.div>
  );
}
