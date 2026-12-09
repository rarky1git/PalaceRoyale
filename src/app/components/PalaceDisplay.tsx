import { PalaceSlot, Card } from '../game-engine';
import { PlayingCard, type CardSize } from './PlayingCard';
import { seededTilt } from './table/tableKit';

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
}: PalaceDisplayProps) {
  const sz: CardSize = size ?? (mini ? 'mini' : small ? 'small' : 'default');
  const cw = PX[sz];
  const ch = cw * 1.4;
  const drop = Math.round(cw * 0.42);
  const allFaceUpGone = palace.every(slot => !slot.faceUp);
  const showFaceUpRow = showEmptySlots || !allFaceUpGone;
  const slotH = showFaceUpRow ? ch + drop : ch;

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
                  <PlayingCard
                    faceDown
                    size={sz}
                    onClick={fdPlayable ? () => onFaceDownClick?.(i) : undefined}
                    highlight={fdPlayable}
                    ariaLabel={fdPlayable ? `Play face-down palace card ${i + 1}` : `Face-down palace card ${i + 1}`}
                  />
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
                    <PlayingCard
                      card={slot.faceUp}
                      size={sz}
                      selected={selectedCards.includes(slot.faceUp.id)}
                      onClick={fuPlayable ? () => onCardClick?.(slot.faceUp!) : undefined}
                      highlight={fuPlayable}
                      dimmed={!!(canPlayFaceUp && isCurrentPlayer && !isFaceUpPlayable)}
                    />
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
