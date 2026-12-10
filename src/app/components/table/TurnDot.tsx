// A glowing dot just left of the name plaque of whoever's turn it is; it glides to the
// next player when the turn passes. Shown when the Turn Dot setting is on.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { anchorEl } from './tableKit';

interface Props {
  rootRef: React.RefObject<HTMLDivElement | null>;
  /** The anchor of the active player's plaque, or null to hide the dot. */
  target: string | null;
}

export function TurnDot({ rootRef, target }: Props) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const root = rootRef.current;

  // Follow the plaque: seats and your own seat shift as cards come and go, so re-measure often.
  useEffect(() => {
    if (!target) { setPos(null); return; }
    const measure = () => {
      const r = rootRef.current;
      const el = anchorEl(r, target);
      if (!r || !el) { setPos(null); return; }
      const b = el.getBoundingClientRect();
      if (b.width === 0) { setPos(null); return; }
      const rb = r.getBoundingClientRect();
      const next = { x: Math.round(b.left - rb.left - 10), y: Math.round(b.top - rb.top + b.height / 2) };
      setPos(p => (p && p.x === next.x && p.y === next.y ? p : next));
    };
    measure();
    const t = window.setInterval(measure, 200);
    window.addEventListener('resize', measure);
    return () => { window.clearInterval(t); window.removeEventListener('resize', measure); };
  }, [target, rootRef]);

  if (!root) return null;
  return createPortal(
    <div className="fx-layer" style={{ zIndex: 41 }} aria-hidden="true">
      {pos && (
        <motion.span
          className="turn-dot"
          initial={false}
          animate={{ x: pos.x, y: pos.y, opacity: 1, scale: 1 }}
          transition={{ type: 'spring', stiffness: 170, damping: 22, mass: 0.9 }}
        />
      )}
    </div>,
    root,
  );
}
