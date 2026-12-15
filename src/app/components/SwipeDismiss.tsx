import { useRef, useState } from 'react';
import { X } from 'lucide-react';

const REVEAL = 64;       // px the row slides left to show the X
const OPEN_AT = 32;      // let go past this and the row stays open
const DRAG_SLOP = 6;     // movement before a press counts as a drag

/**
 * Wraps a tappable row. Swipe it left to reveal a round X on the right that
 * dismisses it. With a mouse or trackpad a small X shows on hover, and on
 * keyboard focus, so it can be dismissed without swiping (Delete works too).
 *
 * Only `onDismiss` hides anything; tapping the row still calls `onOpen`.
 */
export function SwipeDismiss({ onOpen, onDismiss, label, className = '', children }: {
  onOpen: () => void;
  onDismiss: () => void;
  /** What is being dismissed, for screen readers ("Rejoin game"). */
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [mouse, setMouse] = useState(false); // a real mouse is over the row
  const start = useRef<{ x: number; y: number; base: number; id: number } | null>(null);
  const moved = useRef(false);
  const horizontal = useRef<boolean | null>(null);
  const open = x <= -REVEAL / 2;

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    start.current = { x: e.clientX, y: e.clientY, base: x, id: e.pointerId };
    moved.current = false;
    horizontal.current = null;
  };

  const move = (e: React.PointerEvent<HTMLButtonElement>) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (horizontal.current === null) {
      if (Math.abs(dx) < DRAG_SLOP && Math.abs(dy) < DRAG_SLOP) return;
      horizontal.current = Math.abs(dx) > Math.abs(dy);
      if (!horizontal.current) { start.current = null; return; } // a scroll, let it be
      moved.current = true;
      setDragging(true);
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    // Left only; a little give past the X so it feels like a drag, not a wall.
    const next = s.base + dx;
    setX(Math.max(-REVEAL - 24, Math.min(0, next)));
  };

  const up = (e: React.PointerEvent<HTMLButtonElement>) => {
    const s = start.current;
    start.current = null;
    if (!s || s.id !== e.pointerId) return;
    if (!moved.current) return;
    setDragging(false);
    setX(x <= -OPEN_AT ? -REVEAL : 0);
  };

  const cancel = () => {
    start.current = null;
    setDragging(false);
    setX(x <= -OPEN_AT ? -REVEAL : 0);
  };

  const click = () => {
    // A drag that ends on the row fires a click; ignore it.
    if (moved.current) { moved.current = false; return; }
    if (x !== 0) { setX(0); return; } // tap while open closes it
    onOpen();
  };

  return (
    <div
      className={`group relative w-full overflow-hidden rounded-xl ${className}`}
      data-swipe-dismiss
      onPointerOver={e => { if (e.pointerType === 'mouse') setMouse(true); }}
      onPointerLeave={() => setMouse(false)}
    >
      {/* Behind the row: the X a swipe uncovers */}
      <div className="absolute inset-y-0 right-0 flex items-center justify-center" style={{ width: REVEAL }}>
        <button
          type="button"
          onClick={onDismiss}
          tabIndex={open ? 0 : -1}
          aria-hidden={!open}
          aria-label={`Dismiss ${label}`}
          data-swipe-x
          className="w-10 h-10 rounded-full bg-red-500/85 flex items-center justify-center text-white shadow-lg hover:bg-red-400 active:scale-90 transition-[transform,opacity]"
          style={{ opacity: Math.min(1, -x / REVEAL), transform: `scale(${0.6 + 0.4 * Math.min(1, -x / REVEAL)})` }}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* The row itself slides */}
      <button
        type="button"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onClick={click}
        onKeyDown={e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onDismiss(); } }}
        className="relative block w-full text-left touch-pan-y select-none [-webkit-touch-callout:none]"
        style={{ transform: `translateX(${x}px)`, transition: dragging ? 'none' : 'transform 0.22s ease' }}
        data-swipe-row
      >
        {children}
      </button>

      {/* Computers: a small X when a mouse hovers the row, or on keyboard focus */}
      {x === 0 && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss ${label}`}
          title="Dismiss"
          data-hover-x
          className={`absolute top-1/2 -translate-y-1/2 right-2 w-7 h-7 rounded-full flex items-center justify-center bg-black/40 text-white/80 hover:bg-red-500/85 hover:text-white transition-opacity focus-visible:opacity-100 focus-visible:pointer-events-auto ${
            mouse ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
