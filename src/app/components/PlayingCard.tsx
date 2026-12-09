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


const GOLD = '#c9a14a';
const GOLD_DARK = '#8a6a24';
const SKIN = '#f2d3b1';
const LINE = 'rgba(40, 24, 10, 0.55)';

/** One half of a court card's portrait (T4). The card shows it twice, mirrored, like a real deck. */
function CourtHalf({ rank, ink, suit }: { rank: number; ink: string; suit: string }) {
  const robe = (
    <>
      <path d="M7 42 Q9 28.5 21 26 L39 26 Q51 28.5 53 42 Z" fill={ink} stroke={LINE} strokeWidth="0.6" />
      <path d="M27 26 L33 26 L32 42 L28 42 Z" fill={GOLD} stroke={GOLD_DARK} strokeWidth="0.4" />
      <path d="M21 26 Q30 32 39 26" fill="none" stroke="#fff8e6" strokeWidth="1.6" />
    </>
  );
  const pip = <text x="7.5" y="10" fontSize="7.5" fill={ink} textAnchor="middle" fontFamily="serif">{suit}</text>;
  if (rank === 13) {
    // King: jewelled crown, full beard, sword.
    return (
      <g>
        <line x1="47" y1="7" x2="47" y2="40" stroke="#9aa3ad" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M43.5 31 L50.5 31" stroke={GOLD_DARK} strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="47" cy="34.2" r="1.1" fill={GOLD} />
        {robe}
        <circle cx="30" cy="17" r="6.6" fill={SKIN} stroke={LINE} strokeWidth="0.5" />
        <path d="M23.4 17.5 Q24 29.5 30 30.5 Q36 29.5 36.6 17.5 Q34.5 22 30 22.4 Q25.5 22 23.4 17.5 Z" fill="#ece6d6" stroke={LINE} strokeWidth="0.5" />
        <path d="M27.2 21.4 Q30 20 32.8 21.4" fill="none" stroke={LINE} strokeWidth="0.6" />
        <circle cx="27.6" cy="16.2" r="0.7" fill="#3a2a1a" />
        <circle cx="32.4" cy="16.2" r="0.7" fill="#3a2a1a" />
        <path d="M22.6 12.2 L23.2 3.6 L26.6 8 L30 2 L33.4 8 L36.8 3.6 L37.4 12.2 Z" fill={GOLD} stroke={GOLD_DARK} strokeWidth="0.5" strokeLinejoin="round" />
        <rect x="22.4" y="10.6" width="15.2" height="2.4" rx="0.6" fill={GOLD} stroke={GOLD_DARK} strokeWidth="0.4" />
        <circle cx="30" cy="11.8" r="0.9" fill={ink} />
        <circle cx="26" cy="11.8" r="0.6" fill="#2f6a4d" />
        <circle cx="34" cy="11.8" r="0.6" fill="#2f6a4d" />
        {pip}
      </g>
    );
  }
  if (rank === 12) {
    // Queen: long hair, tiara, a flower.
    return (
      <g>
        <path d="M21 16 Q21 6.5 30 6.5 Q39 6.5 39 16 L40.5 29 Q35 27 34.6 22 L25.4 22 Q25 27 19.5 29 Z" fill="#6b3f22" stroke={LINE} strokeWidth="0.5" />
        {robe}
        <circle cx="30" cy="16.6" r="6.3" fill={SKIN} stroke={LINE} strokeWidth="0.5" />
        <path d="M23.8 14.2 Q30 8.2 36.2 14.2 Q33 11.6 30 11.6 Q27 11.6 23.8 14.2 Z" fill="#6b3f22" />
        <circle cx="27.7" cy="16.4" r="0.65" fill="#3a2a1a" />
        <circle cx="32.3" cy="16.4" r="0.65" fill="#3a2a1a" />
        <path d="M28.2 19.8 Q30 21 31.8 19.8" fill="none" stroke="#b04a4a" strokeWidth="0.8" strokeLinecap="round" />
        <path d="M23.6 10.4 Q30 2.8 36.4 10.4 L34.8 11.4 Q30 7.4 25.2 11.4 Z" fill={GOLD} stroke={GOLD_DARK} strokeWidth="0.4" />
        <circle cx="30" cy="5.6" r="1.2" fill={ink} stroke={GOLD_DARK} strokeWidth="0.3" />
        <line x1="14" y1="24" x2="17.5" y2="38" stroke="#3f7a4f" strokeWidth="1.1" strokeLinecap="round" />
        <g fill={ink} stroke={LINE} strokeWidth="0.3">
          <circle cx="14" cy="20.6" r="1.7" /><circle cx="11.4" cy="22.6" r="1.7" /><circle cx="16.6" cy="22.6" r="1.7" />
          <circle cx="12.4" cy="25.3" r="1.7" /><circle cx="15.6" cy="25.3" r="1.7" />
        </g>
        <circle cx="14" cy="23.2" r="1.3" fill={GOLD} />
        {pip}
      </g>
    );
  }
  // Jack: feathered cap, short hair, halberd.
  return (
    <g>
      <line x1="13" y1="5" x2="13" y2="40" stroke="#7a5a32" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M13 6.5 Q19.5 8 19 13.5 Q16 11.5 13 12 Z" fill="#a7b0ba" stroke={LINE} strokeWidth="0.4" />
      <path d="M13 6.5 Q7.5 7.8 8.2 12.2 Q10.5 10.8 13 11.2 Z" fill="#a7b0ba" stroke={LINE} strokeWidth="0.4" />
      {robe}
      <circle cx="30" cy="17.4" r="6.3" fill={SKIN} stroke={LINE} strokeWidth="0.5" />
      <path d="M23.8 17 Q23.4 10.6 30 10.6 Q36.6 10.6 36.2 17 Q34.6 13.8 30 13.6 Q25.4 13.8 23.8 17 Z" fill="#b5793a" />
      <circle cx="27.7" cy="17.4" r="0.65" fill="#3a2a1a" />
      <circle cx="32.3" cy="17.4" r="0.65" fill="#3a2a1a" />
      <path d="M28.4 20.8 Q30 21.8 31.6 20.8" fill="none" stroke={LINE} strokeWidth="0.6" strokeLinecap="round" />
      <path d="M21.6 12.6 Q22.4 5 31 5.2 Q39.6 5.6 39.4 11.6 Q31 9.6 21.6 12.6 Z" fill={ink} stroke={LINE} strokeWidth="0.5" />
      <path d="M21.4 12.4 Q30 9.4 39.6 11.6" fill="none" stroke={GOLD} strokeWidth="1.3" />
      <path d="M37 7.5 Q45 1.5 48 4.4 Q43.5 5 38.8 9.6 Z" fill={GOLD} stroke={GOLD_DARK} strokeWidth="0.4" />
      {pip}
    </g>
  );
}

function CourtArt({ rank, ink, suit }: { rank: number; ink: string; suit: string }) {
  return (
    <svg className="pc-court-art" viewBox="0 0 60 84" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <CourtHalf rank={rank} ink={ink} suit={suit} />
      <g transform="rotate(180 30 42)"><CourtHalf rank={rank} ink={ink} suit={suit} /></g>
      <line x1="4" y1="42" x2="56" y2="42" stroke={GOLD_DARK} strokeWidth="0.6" opacity="0.7" />
    </svg>
  );
}

function Face({ card }: { card: Card }) {
  const rank = getRankDisplay(card.rank);
  const suit = getSuitSymbol(card.suit);
  let center: ReactNode;
  if (card.rank >= 11 && card.rank <= 13) {
    center = (
      <span className="pc-court">
        <CourtArt rank={card.rank} ink={card.suit === 'hearts' || card.suit === 'diamonds' ? '#b3261e' : '#1f2a37'} suit={suit} />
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
