import type { CSSProperties, ReactNode } from 'react';

export type FeltSeat = {
  key: string;
  face: ReactNode;
  /** Short name shown under the seat on wider screens. */
  label: string;
  /** Full description for screen readers. */
  spoken: string;
  tone: 'here' | 'coming' | 'open';
};

const felt: CSSProperties = {
  background: 'radial-gradient(ellipse at 50% 40%, #3f7458 0%, #173c2c 72%)',
  border: '14px solid #4a2a17',
  boxShadow: 'inset 0 0 0 2px #d9b46a, inset 0 0 40px rgba(0,0,0,0.5), 0 22px 34px -10px rgba(0,0,0,0.6)',
};
const colors = { here: '#d9b46a', coming: '#c084fc', open: 'rgba(246,224,166,0.35)' };

/** Where seat i of n sits around the oval, starting at the bottom and going clockwise. */
export function seatSpot(i: number, n: number): [number, number] {
  const angle = Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, n);
  return [50 + 44 * Math.cos(angle), 50 + 38 * Math.sin(angle)];
}

/** The oval card table used on the profile page and in game lobbies. The first seat is the viewer's, at the bottom. */
export function FeltTable({ seats, title, subtitle, label }: { seats: FeltSeat[]; title: ReactNode; subtitle?: ReactNode; label: string }) {
  return <div role="group" aria-label={label} className="relative w-full rounded-[999px] aspect-[4/3] sm:aspect-[16/9]" style={felt}>
    <div className="absolute left-1/2 top-1/2 flex w-1/2 -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 text-center">
      <span className="font-[Georgia,serif] text-base text-[#f6e0a6]">{title}</span>
      {subtitle && <span className="hidden text-xs text-[#fbf6ea] sm:block">{subtitle}</span>}
    </div>
    <ul className="contents">
      {seats.map((seat, i) => {
        const [x, y] = seatSpot(i, seats.length);
        const color = colors[seat.tone];
        return <li key={seat.key} className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1" style={{ left: x + '%', top: y + '%' }}>
          <span className={'grid h-10 w-10 place-items-center overflow-hidden rounded-full text-xl font-extrabold text-[#f6e0a6] sm:h-[52px] sm:w-[52px] sm:text-[26px] ' + (seat.tone === 'coming' ? 'opacity-75' : '')}
            style={{ background: seat.tone === 'open' ? 'rgba(0,0,0,0.25)' : '#0f1713', border: `2px ${seat.tone === 'here' ? 'solid' : 'dashed'} ${color}` }}
            aria-hidden="true">{seat.face}</span>
          <span className="sr-only">{seat.spoken}</span>
          <span aria-hidden="true" className={'max-w-[6rem] truncate rounded-full px-2 py-0.5 text-xs font-bold sm:block sm:max-w-[9rem] ' + (seats.length > 4 ? 'hidden' : 'block')}
            style={{ background: 'rgba(15,23,19,0.85)', border: `1px solid ${color}` }}>{seat.label}</span>
        </li>;
      })}
    </ul>
  </div>;
}
