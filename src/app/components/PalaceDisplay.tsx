import { useRef, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { PalaceSlot, Card } from '../game-engine';
import { PlayingCard, type CardSize } from './PlayingCard';
import { seededTilt } from './table/tableKit';

/** Which palace card is being dragged: a face-up card, or the face-down card in a slot. */
export type PalaceDragTarget = { kind: 'faceup'; card: Card } | { kind: 'facedown'; slot: number; card: Card };

export interface PalaceDragHandlers {
  onStart?: (target: PalaceDragTarget) => void;
  onMove?: (clientX: number, clientY: number) => void;
  /** Return true when the drop played the card, so it doesn't spring back. */
  onDrop?: (target: PalaceDragTarget, clientX: number, clientY: number, cardRect: DOMRect) => boolean;
}

interface PalaceDisplayProps {
  palace: PalaceSlot[];
  isCurrentPlayer?: boolean;
  canPlayFaceUp?: boolean;
  canPlayFaceDown?: boolean;
  selectedCards?: string[];
  onCardClick?: (card: Card) => void;
  onFaceDownClick?: (slotIndex: number) => void;
  small?: boolean;
  mini?: boolean;
  size?: CardSize;
  playerName?: string;
  statsText?: string;
  centered?: boolean;
  showRotation?: boolean;
  playableCardIds?: string[];
  isGameOver?: boolean;
  /** Keep empty slots visible (setup), and give each slot a DOM anchor for cards to fly to. */
  showEmptySlots?: boolean;
  /** Prefix for slot anchors, e.g. "my-palace" gives my-palace-fd-0 / my-palace-fu-0. */
  anchorPrefix?: string;
  /** Lets playable palace cards be dragged onto the pile, as well as tapped. */
  drag?: PalaceDragHandlers;
}

/** A palace card that can be dragged to the pile; a tap still works, and a drag never counts as a tap. */
function DraggablePalaceCard({ target, drag, children }: { target: PalaceDragTarget; drag: PalaceDragHandlers; children: ReactNode }) {
  const dragged = useRef(false);
  const elRef = useRef<HTMLDivElement>(null);
  return (
    <motion.div
      ref={elRef}
      className="palace-drag"
      drag
      dragSnapToOrigin
      dragMomentum={false}
      dragElastic={1}
      whileDrag={{ scale: 1.1, zIndex: 60, cursor: 'grabbing' }}
      style={{ touchAction: 'none', position: 'relative' }}
      onDragStart={() => {
        dragged.current = true;
        // Lift the card's slot layer too, so the card passes over the other palace cards.
        const layer = elRef.current?.parentElement;
        if (layer) { layer.dataset.z = layer.style.zIndex; layer.style.zIndex = '60'; }
        drag.onStart?.(target);
      }}
      onDrag={(_, info) => drag.onMove?.(info.point.x - window.scrollX, info.point.y - window.scrollY)}
      onDragEnd={(e, info) => {
        const ev = e as PointerEvent;
        const x = typeof ev.clientX === 'number' ? ev.clientX : info.point.x - window.scrollX;
        const y = typeof ev.clientY === 'number' ? ev.clientY : info.point.y - window.scrollY;
        const rect = elRef.current?.getBoundingClientRect() ?? new DOMRect(x, y, 0, 0);
        const layer = elRef.current?.parentElement;
        if (layer) layer.style.zIndex = layer.dataset.z ?? '';
        drag.onDrop?.(target, x, y, rect);
        window.setTimeout(() => { dragged.current = false; }, 0);
      }}
      onClickCapture={(e) => {
        if (dragged.current) { e.stopPropagation(); e.preventDefault(); }
      }}
    >
      {children}
    </motion.div>
  );
}

const PX: Record<CardSize, number> = { mini: 26, small: 52, default: 48, table: 64, hand: 76 };

/**
 * A player's palace on the felt (H9, O3): three slots, each a face-down card with
 * its face-up card laid across the lower half, slightly askew like real cards.
 */
export function PalaceDisplay({
  palace,
  isCurrentPlayer,
  canPlayFaceUp,
  canPlayFaceDown,
  selectedCards = [],
  onCardClick,
  onFaceDownClick,
  small,
  mini,
  size,
  playerName,
  statsText,
  centered,
  showRotation,
  playableCardIds,
  isGameOver,
  showEmptySlots,
  anchorPrefix,
  drag,
}: PalaceDisplayProps) {
  const sz: CardSize = size ?? (mini ? 'mini' : small ? 'small' : 'default');
  const cw = PX[sz];
  const ch = cw * 1.4;
  const drop = Math.round(cw * 0.42);
  const allFaceUpGone = palace.every(slot => !slot.faceUp);
  const showFaceUpRow = showEmptySlots || !allFaceUpGone;
  const slotH = showFaceUpRow ? ch + drop : ch;
  const wrap = (target: PalaceDragTarget | null, card: ReactNode) =>
    drag && target ? <DraggablePalaceCard target={target} drag={drag}>{card}</DraggablePalaceCard> : card;

  return (
    <div className={`flex flex-col gap-2 ${centered ? 'items-center' : 'items-start'}`}>
      {playerName && (
        <div className="flex items-center gap-1">
          <span className={`${sz === 'mini' ? 'text-[10px]' : 'text-xs'} font-bold text-amber-100/90 truncate max-w-40`}>
            {playerName}
          </span>
          {statsText && <span className="text-xs text-yellow-300 shrink-0">{statsText}</span>}
        </div>
      )}
      <div className="flex" style={{ gap: Math.round(cw * 0.22) }}>
        {palace.map((slot, i) => {
          const upRot = showRotation && slot.faceUp ? seededTilt(slot.faceUp.id, 5) : 0;
          const downRot = showRotation ? seededTilt(`fd-${i}-${anchorPrefix ?? ''}`, 4) : 0;
          const isFaceUpPlayable = !slot.faceUp || !playableCardIds || playableCardIds.includes(slot.faceUp.id);
          const faceDownOnTop = !!isGameOver && !!slot.faceDown && !!slot.faceUp;
          const fdPlayable = !!(isCurrentPlayer && canPlayFaceDown && !slot.faceUp && slot.faceDown);
          const fuPlayable = !!(isCurrentPlayer && canPlayFaceUp && slot.faceUp && isFaceUpPlayable);
          const placeholder = (key: string, anchor?: string) => (
            <div
              key={key}
              className="pc pc--empty palace-slot-target"
              data-anchor={anchor}
              style={{ ['--cw' as string]: `${cw}px`, width: cw, height: ch }}
            />
          );
          return (
            <div key={i} className="relative" style={{ width: cw, height: slotH }}>
              {/* Face-down card */}
              <div
                className="absolute left-0 top-0"
                style={{ transform: `rotate(${downRot}deg)`, zIndex: faceDownOnTop || !showFaceUpRow ? 3 : 1 }}
                data-anchor={anchorPrefix ? `${anchorPrefix}-fd-${i}` : undefined}
              >
                {slot.faceDown ? (
                  wrap(fdPlayable && slot.faceDown ? { kind: 'facedown', slot: i, card: slot.faceDown } : null,
                    <PlayingCard
                      faceDown
                      size={sz}
                      onClick={fdPlayable ? () => onFaceDownClick?.(i) : undefined}
                      highlight={fdPlayable}
                      ariaLabel={fdPlayable ? `Play face-down palace card ${i + 1}` : `Face-down palace card ${i + 1}`}
                    />)
                ) : (
                  (showEmptySlots || !slot.faceUp) && placeholder('fd')
                )}
              </div>
              {/* Face-up card */}
              {showFaceUpRow && (
                <div
                  className="absolute left-0"
                  style={{ top: drop, transform: `rotate(${upRot}deg)`, zIndex: 2 }}
                  data-anchor={anchorPrefix ? `${anchorPrefix}-fu-${i}` : undefined}
                >
                  {slot.faceUp ? (
                    wrap(fuPlayable ? { kind: 'faceup', card: slot.faceUp } : null,
                      <PlayingCard
                        card={slot.faceUp}
                        size={sz}
                        selected={selectedCards.includes(slot.faceUp.id)}
                        onClick={fuPlayable ? () => onCardClick?.(slot.faceUp!) : undefined}
                        highlight={fuPlayable}
                        dimmed={!!(canPlayFaceUp && isCurrentPlayer && !isFaceUpPlayable)}
                      />)
                  ) : (
                    placeholder('fu')
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
