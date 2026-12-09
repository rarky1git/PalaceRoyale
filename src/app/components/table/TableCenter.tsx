// The middle of the table (P1–P6, M2, M5, M6): the deck with real thickness, a scattered
// pile that cards fly onto from wherever they were played, and a burn pile that 10s and
// four-of-a-kinds sweep into.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import type { Card, GameState } from '../../game-engine';
import { CardStack, PlayingCard } from '../PlayingCard';
import { anchorCenterIn, FLIGHT_EASE, handPositions, prefersReducedMotion, seeded, seededTilt } from './tableKit';
import type { TableSound } from './sounds';

type Pt = { x: number; y: number };
/** How a newly played card reaches the pile. flip: it was hidden in an opponent's hand, so it turns face up in flight. */
type Entry = { from: Pt; delay: number; flip: boolean };

function palaceSlots(state: GameState) {
  const m = new Map<string, number>();
  for (const p of state.players) p.palace.forEach((slot, i) => { if (slot.faceUp) m.set(slot.faceUp.id, i); });
  return m;
}

export interface TableHint {
  text: string;
  tone: 'turn' | 'wait' | 'bad' | 'good' | 'warn';
}

interface Ghost {
  key: number;
  kind: 'burn' | 'pickup';
  cards: Card[];
  played: Card[];
  playedFrom: Pt | null;
  pile: Pt;
  to: Pt;
}

interface Props {
  rootRef: React.RefObject<HTMLDivElement | null>;
  state: GameState;
  myPlayerId: string;
  dropState: 'idle' | 'dragging' | 'over-pile' | 'over-palace';
  shakeToken: number;
  hint: TableHint | null;
  canDrop: boolean;
  reveal: { card: Card; ok: boolean; nearMiss: boolean; key: number } | null;
  sound: (name: TableSound) => void;
}

function scatter(id: string, isTop: boolean) {
  const r = seeded(id);
  const rx = r() * 2 - 1;
  const ry = r() * 2 - 1;
  const rr = r() * 2 - 1;
  return isTop
    ? { x: rx * 3, y: ry * 2, rot: rr * 5 }
    : { x: rx * 9, y: ry * 6, rot: rr * 16 };
}

export function TableCenter({ rootRef, state, myPlayerId, dropState, shakeToken, hint, canDrop, reveal, sound }: Props) {
  const pile = state.pickupPile;
  const shownPile = pile.slice(-6);
  const top = pile[pile.length - 1];
  const pileRef = useRef<HTMLDivElement>(null);
  const [shake, setShake] = useState(false);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const prevPileRef = useRef<Card[]>(pile);
  const prevVersionRef = useRef(state.version);
  const entryRef = useRef(new Map<string, Entry>());
  // Where each opponent's face-up palace cards sat, so a card played from there flies from its slot.
  const prevPalaceRef = useRef(palaceSlots(state));
  const reduced = prefersReducedMotion();
  const ghostKey = useRef(0);

  // Shake the pile when a card is refused (H4).
  useEffect(() => {
    if (!shakeToken) return;
    setShake(true);
    const t = window.setTimeout(() => setShake(false), 430);
    return () => window.clearTimeout(t);
  }, [shakeToken]);

  const sourcePoint = (cardId: string, actorId: string | undefined, palace: Map<string, number>): Pt | null => {
    const root = rootRef.current;
    if (actorId === myPlayerId) {
      const h = handPositions.get(cardId);
      if (h && Date.now() - h.t < 15000) return h;
      return anchorCenterIn(root, 'hand') ?? anchorCenterIn(root, 'my-palace');
    }
    if (actorId) {
      const slot = palace.get(cardId);
      if (slot !== undefined) {
        return anchorCenterIn(root, `seat-${actorId}-fu-${slot}`) ?? anchorCenterIn(root, `seat-${actorId}-fd-${slot}`) ?? anchorCenterIn(root, `seat:${actorId}`);
      }
      return anchorCenterIn(root, `seat-${actorId}-fan`) ?? anchorCenterIn(root, `seat:${actorId}`);
    }
    return anchorCenterIn(root, 'deck');
  };

  // Work out where newly played cards came from (M2). This runs during render, before the new
  // pile cards mount, so their starting point is ready when the flight begins. It reads the table
  // as it was before this move (the opponent's fan still holds the card) and changes no state.
  const entryVersionRef = useRef(state.version);
  if (entryVersionRef.current !== state.version) {
    entryVersionRef.current = state.version;
    entryRef.current = new Map();
    const action = state.lastAction;
    const pileCenter = anchorCenterIn(rootRef.current, 'pile');
    if (action && pileCenter && (action.type === 'play' || action.type === 'sparkle' || action.type === 'one-card-palace')) {
      const actor = action.playerId;
      const prevIds = new Set(prevPileRef.current.map(c => c.id));
      const fresh = pile.filter(c => !prevIds.has(c.id));
      // A blind palace card flips over on the pile instead of flying in.
      const p = state.players.find(pl => pl.id === actor);
      const blind = !!p && p.hand.length === 0 && state.drawPile.length === 0 && p.palace.every(sl => !sl.faceUp)
        && fresh.length === 1;
      if (!blind) {
        fresh.forEach((c, i) => {
          const from = sourcePoint(c.id, actor, prevPalaceRef.current);
          // Opponents' hand cards are hidden, so they turn face up on the way to the pile.
          const flip = actor !== myPlayerId && !prevPalaceRef.current.has(c.id);
          if (from) entryRef.current.set(c.id, { from: { x: from.x - pileCenter.x, y: from.y - pileCenter.y }, delay: i * 0.09, flip });
        });
      }
    }
  }

  // After the move renders: sounds for cards landing, and ghosts for burns and pick-ups.
  useLayoutEffect(() => {
    if (state.version === prevVersionRef.current) return;
    const prevPile = prevPileRef.current;
    prevVersionRef.current = state.version;
    prevPileRef.current = pile;
    const prevPalace = prevPalaceRef.current;
    prevPalaceRef.current = palaceSlots(state);
    const action = state.lastAction;
    const root = rootRef.current;
    const pileCenter = anchorCenterIn(root, 'pile');
    if (!action || !pileCenter) return;
    const actor = action.playerId;

    if (action.type === 'play' || action.type === 'sparkle' || action.type === 'one-card-palace') {
      const entries = [...entryRef.current.values()];
      const prevIds = new Set(prevPile.map(c => c.id));
      const freshCount = pile.filter(c => !prevIds.has(c.id)).length;
      if (freshCount) {
        const flips = entries.some(e => e.flip);
        if (flips && !reduced) window.setTimeout(() => sound('flip'), 260);
        window.setTimeout(() => sound('snap'), reduced ? 0 : flips ? 560 : 380);
      }
      return;
    }

    if (action.type === 'slam' || action.type === 'wipeout') {
      const burn = anchorCenterIn(root, 'burn');
      if (!burn) return;
      const played = (action.cards ?? []).filter(c => !prevPile.some(p => p.id === c.id));
      const first = played[0];
      setGhost({
        key: ++ghostKey.current,
        kind: 'burn',
        cards: prevPile.slice(-5),
        played,
        playedFrom: first ? sourcePoint(first.id, actor, prevPalace) : null,
        pile: pileCenter,
        to: burn,
      });
      return;
    }

    if ((action.type === 'pickup' || action.type === 'palace-invalid') && prevPile.length > 0) {
      const to = actor === myPlayerId ? anchorCenterIn(root, 'hand') : anchorCenterIn(root, `seat:${actor}`);
      if (!to) return;
      setGhost({
        key: ++ghostKey.current,
        kind: 'pickup',
        cards: [...prevPile.slice(-5), ...(action.type === 'palace-invalid' ? action.cards ?? [] : [])],
        played: [],
        playedFrom: null,
        pile: pileCenter,
        to,
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.version]);

  useEffect(() => {
    if (!ghost) return;
    const total = ghost.kind === 'burn' ? 1500 : ghost.cards.length * 60 + (state.lastAction?.type === 'palace-invalid' ? 1700 : 900);
    const t = window.setTimeout(() => setGhost(g => (g?.key === ghost.key ? null : g)), total);
    return () => window.clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ghost?.key]);

  const isSeven = top?.rank === 7;
  const zoneClass = [
    'table-pile-zone',
    dropState !== 'idle' && dropState !== 'over-palace' && canDrop ? 'is-drop-ready' : '',
    dropState === 'over-pile' ? 'is-drop-over' : '',
    shake ? 'is-shake' : '',
    isSeven ? 'is-seven' : '',
  ].filter(Boolean).join(' ');

  const root = rootRef.current;
  const invalidDelay = state.lastAction?.type === 'palace-invalid' ? 1.1 : 0;

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="table-center-plane">
        <div className="table-center">
          <CardStack count={state.drawPile.length} label="Deck" anchor="deck" />

          <div className="table-pile">
            <div className="flex h-5 items-center gap-1.5">
              {pile.length > 0 && <span className="table-chip" aria-label={`${pile.length} cards in the pile`}>{pile.length} in pile</span>}
              {isSeven && (
                <span className="table-chip table-chip--blue" aria-label="Seven on top: play 7 or lower">
                  <ChevronDown size={12} strokeWidth={3} /> 7 or lower
                </span>
              )}
            </div>
            <div ref={pileRef} className={zoneClass} data-anchor="pile" data-drop="pile">
              <span className="absolute inset-[-26px]" data-anchor="pile-drop" aria-hidden="true" />
              {shownPile.length === 0 && !reveal && (
                <div className="pc pc--table pc--empty"><span>Pile</span></div>
              )}
              {shownPile.map((card, i) => {
                const isTop = i === shownPile.length - 1;
                const s = scatter(card.id, isTop);
                const entry = entryRef.current.get(card.id);
                return (
                  <motion.div
                    key={card.id}
                    className="table-pile-card"
                    style={{ zIndex: i }}
                    initial={entry && !reduced ? { x: entry.from.x, y: entry.from.y, rotate: s.rot - 25, scale: entry.flip ? 0.55 : 1.12 } : false}
                    animate={{ x: s.x, y: s.y, rotate: s.rot, scale: 1 }}
                    transition={entry ? { duration: entry.flip ? 0.62 : 0.48, ease: FLIGHT_EASE, delay: entry.delay } : { type: 'spring', stiffness: 300, damping: 26 }}
                  >
                    {entry?.flip && !reduced
                      ? <FlipInCard card={card} delay={entry.delay} />
                      : <PlayingCard card={card} size="table" />}
                  </motion.div>
                );
              })}
              {reveal && <RevealCard key={reveal.key} reveal={reveal} />}
            </div>
            {hint ? (
              <div className="table-hint" data-tone={hint.tone} aria-live="polite">{hint.text}</div>
            ) : <div className="h-8" />}
          </div>

          <CardStack count={state.discardPile.length} label="Burned" anchor="burn" emptyLabel="Burn" />
        </div>
      </div>

      {ghost && root && createPortal(
        <div className="fx-layer" style={{ zIndex: 35 }} aria-hidden="true">
          {ghost.cards.map((card, i) => {
            const s = scatter(card.id, i === ghost.cards.length - 1);
            const wait = ghost.kind === 'burn' ? 0.55 : invalidDelay;
            const dx = ghost.to.x - ghost.pile.x;
            const dy = ghost.to.y - ghost.pile.y;
            return (
              <motion.div
                key={`${ghost.key}-${card.id}`}
                className="fx-abs fx-ghost"
                style={{ left: ghost.pile.x, top: ghost.pile.y, zIndex: i }}
                initial={{ x: s.x, y: s.y, rotate: s.rot, opacity: 1, scale: 1 }}
                animate={{
                  x: dx + (ghost.kind === 'pickup' ? (i - ghost.cards.length / 2) * 4 : 0),
                  y: dy,
                  rotate: s.rot + (ghost.kind === 'burn' ? 40 : -20),
                  scale: ghost.kind === 'burn' ? 0.9 : 0.5,
                  opacity: ghost.kind === 'burn' ? [1, 1, 0.9] : [1, 1, 0],
                }}
                transition={{ duration: reduced ? 0.01 : 0.55, ease: FLIGHT_EASE, delay: reduced ? 0 : wait + i * 0.06 }}
                onAnimationStart={() => { if (i === 0) window.setTimeout(() => sound(ghost.kind === 'burn' ? 'whoosh' : 'slide'), (wait * 1000)); }}
              >
                <PlayingCard card={card} size="table" />
              </motion.div>
            );
          })}
          {ghost.played.map((card, i) => {
            const from = ghost.playedFrom;
            const dx = ghost.to.x - ghost.pile.x;
            const dy = ghost.to.y - ghost.pile.y;
            const tilt = seededTilt(card.id, 8);
            return (
              <motion.div
                key={`${ghost.key}-played-${card.id}`}
                className="fx-abs fx-ghost"
                style={{ left: ghost.pile.x, top: ghost.pile.y, zIndex: 20 + i }}
                initial={from ? { x: from.x - ghost.pile.x, y: from.y - ghost.pile.y, rotate: tilt - 30, scale: 1.15 } : { x: 0, y: -60, scale: 1.4, opacity: 0 }}
                animate={{
                  x: [null, (i - (ghost.played.length - 1) / 2) * 14, dx],
                  y: [null, 0, dy],
                  rotate: [null, tilt, tilt + 50],
                  scale: [null, 1, 0.9],
                  opacity: 1,
                }}
                transition={{ duration: reduced ? 0.01 : 1.15, times: [0, 0.35, 1], ease: 'easeInOut', delay: i * 0.05 }}
              >
                <PlayingCard card={card} size="table" />
              </motion.div>
            );
          })}
        </div>,
        root,
      )}
    </div>
  );
}

/** A face-down palace card flipping over on the pile (M3, E6, E7). */
/** A card that leaves an opponent's hand face down and turns face up mid-flight (M2). */
function FlipInCard({ card, delay }: { card: Card; delay: number }) {
  const [face, setFace] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setFace(true), (delay + 0.3) * 1000);
    return () => window.clearTimeout(t);
  }, [delay]);
  return (
    <motion.div
      initial={{ scaleX: 1, y: 0 }}
      animate={{ scaleX: [1, 1, 0, 1], y: [0, -10, -14, 0] }}
      transition={{ duration: 0.62, delay, times: [0, 0.3, 0.48, 1], ease: 'easeInOut' }}
    >
      <PlayingCard card={card} faceDown={!face} size="table" />
    </motion.div>
  );
}

function RevealCard({ reveal }: { reveal: { card: Card; ok: boolean; nearMiss: boolean } }) {
  const reduced = prefersReducedMotion();
  const [face, setFace] = useState(reduced);
  useEffect(() => {
    if (reduced) return;
    const t = window.setTimeout(() => setFace(true), 260);
    return () => window.clearTimeout(t);
  }, [reduced]);
  return (
    <motion.div
      className="table-pile-card"
      style={{ zIndex: 50 }}
      initial={{ scaleX: 1, y: -30, scale: 1.2 }}
      animate={{ scaleX: reduced ? 1 : [1, 0, 1], y: 0, scale: 1, x: reveal.ok ? 0 : [0, 0, -9, 9, -7, 6, -3, 0] }}
      transition={{ duration: reveal.ok ? 0.55 : 1.0, times: reveal.ok ? undefined : [0, 0.3, 0.45, 0.55, 0.65, 0.75, 0.85, 1] }}
    >
      <div className="relative">
        <PlayingCard card={reveal.card} faceDown={!face} size="table" />
        {face && (
          <motion.div
            className="absolute inset-0 rounded-[6px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 1, 0.9] }}
            transition={{ duration: 0.6 }}
            style={{
              boxShadow: reveal.ok
                ? '0 0 0 2px rgba(134,239,172,0.95), 0 0 22px 6px rgba(34,197,94,0.55)'
                : '0 0 0 2px rgba(248,113,113,0.95), 0 0 22px 6px rgba(220,38,38,0.6)',
            }}
          >
            {!reveal.ok && (
              <svg className="fx-crack" viewBox="0 0 64 90" preserveAspectRatio="none" aria-hidden="true">
                <motion.path
                  d="M30 0 L34 18 L26 30 L37 44 L29 58 L38 72 L33 90 M34 18 L48 24 M26 30 L12 36 M37 44 L54 50 M29 58 L14 66"
                  fill="none"
                  stroke="rgba(185,28,28,0.95)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.45, delay: 0.1 }}
                />
              </svg>
            )}
          </motion.div>
        )}
        <AnimatePresence>
          {face && !reveal.ok && reveal.nearMiss && (
            <motion.span
              className="absolute -right-5 -top-6 text-3xl"
              initial={{ scale: 0, rotate: -30 }}
              animate={{ scale: [0, 1.35, 1], rotate: [-30, 10, 0] }}
              transition={{ duration: 0.5 }}
              aria-label="So close"
            >
              🙈
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
