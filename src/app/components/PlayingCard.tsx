import type { CSSProperties, ReactNode } from 'react';
import { Card, getRankDisplay, getSuitSymbol, getSuitColor } from '../game-engine';
import { useSettings } from '../contexts/SettingsContext';

export type CardSize = 'mini' | 'small' | 'default' | 'hand' | 'table';

interface PlayingCardProps {
  card?: Card | null;
  faceDown?: boolean;
  selected?: boolean;
  onClick?: () => void;
  small?: boolean;
  mini?: boolean;
  /** Explicit size; overrides small/mini. */
  size?: CardSize;
  disabled?: boolean;
  highlight?: boolean;
  /** Dim the card without disabling it (unplayable cards in your hand, H8). */
  dimmed?: boolean;
  /** Render as a plain div (for cards inside draggable wrappers). */
  asDiv?: boolean;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
}

const RANK_NAMES: Record<number, string> = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };

export function cardName(card: Card) {
  return `${RANK_NAMES[card.rank] ?? card.rank} of ${card.suit}`;
}

/** The crest on the back of every card (T3): a gold crown inside rings, on a lattice. */
export function CardBackArt() {
  return (
    <span className="pc-back-art" aria-hidden="true">
      <svg viewBox="0 0 40 40" className="pc-crest">
        <circle cx="20" cy="20" r="15.5" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.75" />
        <circle cx="20" cy="20" r="12.5" fill="none" stroke="currentColor" strokeWidth="0.6" opacity="0.5" />
        <path d="M11.5 25.5 L10 15.5 L15.2 19.6 L20 12 L24.8 19.6 L30 15.5 L28.5 25.5 Z" fill="currentColor" />
        <rect x="11.5" y="26.6" width="17" height="2.4" rx="0.8" fill="currentColor" />
        <circle cx="10" cy="15.2" r="1.3" fill="currentColor" />
        <circle cx="20" cy="11.6" r="1.4" fill="currentColor" />
        <circle cx="30" cy="15.2" r="1.3" fill="currentColor" />
      </svg>
    </span>
  );
}

function Face({ card }: { card: Card }) {
  const rank = getRankDisplay(card.rank);
  const suit = getSuitSymbol(card.suit);
  let center: ReactNode;
  if (card.rank >= 11 && card.rank <= 13) {
    center = (
      <span className="pc-court">
        <span className="pc-court-letter">{rank}</span>
        <span className="pc-court-suit">{suit}</span>
      </span>
    );
  } else if (card.rank === 14) {
    center = <span className="pc-ace">{suit}</span>;
  } else {
    center = <span className="pc-pip">{suit}</span>;
  }
  return (
    <>
      <span className="pc-corner pc-corner--tl"><b>{rank}</b><i>{suit}</i></span>
      <span className="pc-center">{center}</span>
      <span className="pc-corner pc-corner--br"><b>{rank}</b><i>{suit}</i></span>
    </>
  );
}

export function PlayingCard({
  card, faceDown, selected, onClick, small, mini, size, disabled, highlight, dimmed, asDiv, className = '', style, ariaLabel,
}: PlayingCardProps) {
  const { settings } = useSettings();
  const sz: CardSize = size ?? (mini ? 'mini' : small ? 'small' : 'default');
  const back = !card || faceDown;
  const isRed = card && !back ? getSuitColor(card.suit) === 'red' : false;
  const tint = !back && settings.beginnerMode && card
    ? card.rank === 2 ? 'pc--tint-2' : card.rank === 10 ? 'pc--tint-10' : card.rank === 7 ? 'pc--tint-7' : ''
    : '';
  const classes = [
    'pc',
    `pc--${sz}`,
    back ? 'pc--back' : 'pc--face',
    isRed ? 'pc--red' : '',
    tint,
    selected ? 'is-selected' : '',
    highlight ? 'is-highlight' : '',
    dimmed ? 'is-dimmed' : '',
    disabled ? 'is-disabled' : '',
    onClick && !disabled ? 'is-clickable' : '',
    className,
  ].filter(Boolean).join(' ');
  const label = ariaLabel ?? (back ? 'Face-down card' : cardName(card!));
  const body = back ? <CardBackArt /> : <Face card={card!} />;

  if (asDiv || !onClick) {
    return (
      <div className={classes} style={style} role="img" aria-label={label}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={classes}
      style={style}
      aria-label={label}
      aria-pressed={selected || undefined}
    >
      {body}
    </button>
  );
}

/**
 * A stack of face-down cards with real thickness (P1): one edge per few cards,
 * so the deck visibly shrinks as it is drawn from.
 */
export function CardStack({ count, label, anchor, emptyLabel = 'Empty' }: { count: number; label: string; anchor?: string; emptyLabel?: string }) {
  const layers = Math.max(1, Math.min(10, Math.ceil(count / 5)));
  return (
    <div className="pc-stack" data-anchor={anchor}>
      <div className="pc-stack-cards" role="img" aria-label={`${label}: ${count} cards`}>
        {count === 0 ? (
          <div className="pc pc--table pc--empty"><span>{emptyLabel}</span></div>
        ) : (
          Array.from({ length: layers }).map((_, i) => (
            <div
              key={i}
              className="pc pc--table pc--back pc-stack-layer"
              style={{ transform: `translate(${-i * 0.5}px, ${-i * 1.5}px)`, zIndex: i }}
            >
              {i === layers - 1 && <CardBackArt />}
            </div>
          ))
        )}
      </div>
      <span className="pc-stack-label">{label} <b>{count}</b></span>
    </div>
  );
}
