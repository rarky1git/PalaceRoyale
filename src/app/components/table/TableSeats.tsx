// Opponents seated around the top of the table (O1–O8): each seat turns toward the
// centre, holds a real face-down fan, a brass name plaque and their palace in perspective.

import { useEffect, useRef, useState } from 'react';
import { SeatFace } from '../../lib/avatar';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Player, PlayerStats } from '../../game-engine';
import { PlayingCard } from '../PlayingCard';
import { PalaceDisplay } from '../PalaceDisplay';
import { ChatBubble } from '../ChatBubble';

const DEFAULT_EMOJI = '🦆';
const MEDALS = ['🥇', '🥈', '🥉'];

export type SeatFx = 'dip' | 'shake' | 'amber' | undefined;

export interface SeatChat {
  text: string;
  msgId: number;
}

export function statsLine(stats: PlayerStats | undefined) {
  if (!stats) return undefined;
  const parts = [
    stats.gold > 0 ? `🥇${stats.gold}` : '',
    stats.silver > 0 ? `🥈${stats.silver}` : '',
    stats.bronze > 0 ? `🥉${stats.bronze}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

export function medalFor(playerId: string, eliminated: string[]) {
  const i = eliminated.indexOf(playerId);
  if (i < 0) return null;
  return MEDALS[i] ?? '✅';
}

interface ArcProps {
  opponents: Player[];
  currentPlayerId?: string;
  thinkingId?: string;
  isSetup: boolean;
  eliminated?: string[];
  deferredSetup?: boolean;
  chatMessages?: Record<string, SeatChat>;
  seatFx: Record<string, SeatFx>;
}

export function OpponentArc({ opponents, currentPlayerId, thinkingId, isSetup, eliminated = [], deferredSetup, chatMessages, seatFx }: ArcProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [canPan, setCanPan] = useState(false);
  const count = opponents.length;
  // Crowded tables shrink a little, then scroll (O7).
  const seatScale = count > 7 ? 0.78 : count > 5 ? 0.86 : 1;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    // Compare layout widths (transforms like the active seat's lift don't count), against the content box.
    const measure = () => {
      const seats = viewport.firstElementChild as HTMLElement | null;
      if (!seats) return;
      const cs = getComputedStyle(viewport);
      const inner = viewport.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      setCanPan(seats.offsetWidth > inner + 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, [count]);

  const pan = (direction: number) => {
    const viewport = viewportRef.current;
    if (viewport) viewport.scrollBy({ left: direction * (viewport.clientWidth - 124), behavior: 'smooth' });
  };

  return (
    <div className="opponent-arc shrink-0" style={{ ['--seat-scale' as string]: seatScale }}>
      <div
        ref={viewportRef}
        className="opponent-arc-viewport"
        data-pan={canPan ? 'true' : undefined}
        role="region"
        aria-label="Opponents around the table, in turn order"
        tabIndex={canPan ? 0 : undefined}
      >
        <ol className="opponent-arc-seats" style={{ minWidth: `${count * 7 * seatScale + 0.5}rem`, maxWidth: `${count * 13}rem` }}>
          {opponents.map((player, index) => {
            // Seats sit on an ellipse across the top and turn to face the middle (O1).
            const x = count === 1 ? 0 : 0.9 * (2 * index / (count - 1) - 1);
            const drop = 58 * (1 - Math.sqrt(1 - x * x));
            const turn = x * 13;
            return (
              <li key={player.id} className="opponent-arc-position" style={{ marginTop: drop }}>
                <OpponentSeat
                  player={player}
                  turn={turn}
                  isCurrentTurn={player.id === currentPlayerId}
                  isThinking={player.id === thinkingId}
                  isSetup={isSetup}
                  eliminated={eliminated}
                  deferredSetup={deferredSetup}
                  chatEntry={chatMessages?.[player.id]}
                  fx={seatFx[player.id]}
                />
              </li>
            );
          })}
        </ol>
      </div>
      {canPan && (
        <div className="opponent-arc-controls">
          <button type="button" onClick={() => pan(-1)} aria-label="Pan to earlier opponents">
            <ChevronLeft size={18} />
          </button>
          <span>More seats</span>
          <button type="button" onClick={() => pan(1)} aria-label="Pan to later opponents">
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

function OpponentSeat({ player, turn, isCurrentTurn, isThinking, isSetup, eliminated, deferredSetup, chatEntry, fx }: {
  player: Player;
  turn: number;
  isCurrentTurn: boolean;
  isThinking: boolean;
  isSetup: boolean;
  eliminated: string[];
  deferredSetup?: boolean;
  chatEntry?: SeatChat;
  fx: SeatFx;
}) {
  const isEliminated = eliminated.includes(player.id);
  const handCount = player.hand.length;
  const shown = Math.min(handCount, 12);
  const stats = statsLine(player.stats);
  const medal = medalFor(player.id, eliminated);
  const fanSpread = Math.min(56, shown * 7);
  const fanStep = shown > 1 ? Math.min(9, 86 / shown) : 0;
  const hasPalace = player.palace.some(slot => slot.faceUp || slot.faceDown);
  const status = isSetup
    ? (deferredSetup ? 'Choosing…' : player.setupPhase === 'done' ? 'Ready' : 'Setting up')
    : null;

  return (
    <div
      className={`opponent-seat${isCurrentTurn ? ' is-active' : ''}${isThinking ? ' is-thinking' : ''}${isEliminated ? ' is-eliminated' : ''}`}
      style={{ rotate: `${turn}deg` }}
      data-seat={player.id}
      data-fx={fx}
      aria-current={isCurrentTurn ? 'true' : undefined}
      aria-label={`${player.name}${isCurrentTurn ? ', their turn' : ''}${isEliminated ? ', finished' : `, ${handCount} cards in hand`}`}
      role="group"
    >
      {isCurrentTurn && <span className="seat-spotlight" aria-hidden="true" />}
      {medal && <span className="seat-medal" aria-label="Finished">{medal}</span>}

      {!isSetup && (
        <div className="seat-fan" aria-hidden="true" data-anchor={`seat-${player.id}-fan`}>
          {Array.from({ length: shown }, (_, i) => {
            const offset = i - (shown - 1) / 2;
            const angle = shown > 1 ? (offset / ((shown - 1) / 2)) * (fanSpread / 2) : 0;
            return (
              <motion.div
                key={i}
                className={`seat-fan-card${i === Math.floor(shown / 2) ? ' is-peek' : ''}`}
                initial={{ opacity: 0, y: -10, scale: 0.6 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 380, damping: 26, delay: Math.min(i, 8) * 0.02 }}
                style={{ x: offset * fanStep - 15, rotate: angle, translate: `0 ${Math.abs(offset) * 1.2}px` }}
              >
                <PlayingCard faceDown size="mini" className="!shadow-[0_2px_3px_rgba(0,0,0,0.5)]" style={{ ['--cw' as string]: '30px' }} />
              </motion.div>
            );
          })}
          {handCount > 0 && (
            <AnimatePresence mode="popLayout">
              <motion.span
                key={handCount}
                className="table-chip seat-count"
                initial={{ scale: 1.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.6, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 24 }}
              >
                {handCount}
              </motion.span>
            </AnimatePresence>
          )}
        </div>
      )}

      <div className="seat-plaque" title={player.name} data-anchor={`seat-${player.id}-plaque`}>
        {chatEntry && <ChatBubble text={chatEntry.text} msgId={chatEntry.msgId} />}
        <span className="seat-plaque-emoji" aria-hidden="true"><SeatFace image={player.image} emoji={player.emoji || DEFAULT_EMOJI} /></span>
        <span className="truncate">{player.name}</span>
      </div>
      {status && <span className="seat-status">{status}</span>}
      {!status && stats && <span className="seat-stats">{stats}</span>}

      {!isSetup && hasPalace && (
        <div className="opponent-palace" aria-label={`${player.name}'s palace`} role="group">
          <PalaceDisplay palace={player.palace} mini showRotation anchorPrefix={`seat-${player.id}`} />
        </div>
      )}
    </div>
  );
}
