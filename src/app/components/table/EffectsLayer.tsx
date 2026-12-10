// One effects layer for the whole table (E1–E13): a particle canvas for sparks, embers,
// glints, card shards, dust and emoji confetti, plus short DOM moments (shock rings,
// a wax seal, the 2's loop arrow, light streaks, emoji stickers, captions).
// "Table Effects" off removes the flourishes; "Lighter Effects" thins them out;
// reduced motion keeps only captions.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { prefersReducedMotion } from './tableKit';

type Pt = { x: number; y: number };
type Kind = 'spark' | 'ember' | 'glint' | 'shard' | 'dust' | 'emoji';

interface Particle {
  kind: Kind;
  x: number; y: number; vx: number; vy: number;
  life: number; max: number;
  size: number; rot: number; vr: number;
  color: string; g: number; drag: number;
  text?: string;
}

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type DomFx =
  | { id: number; type: 'ring'; at: Pt; tone: 'gold' | 'blue' }
  | { id: number; type: 'seal'; at: Pt; emoji: string }
  | { id: number; type: 'emoji'; at: Pt; emoji: string; style: 'spin' | 'hop' | 'pop' | 'tilt'; dx?: number; rot?: number }
  | { id: number; type: 'caption'; at: Pt; text: string; tone: 'gold' | 'red' | 'blue' | 'green' }
  | { id: number; type: 'loop'; at: Pt }
  | { id: number; type: 'streak'; from: Pt; to: Pt }
  | { id: number; type: 'sticker'; from: Pt; to: Pt; emoji: string; rot: number }
  | { id: number; type: 'spot'; at: Pt };

export interface EffectsApi {
  sparks: (at: Pt, n: number, colors?: string[], speed?: number) => void;
  embers: (at: Pt, n: number) => void;
  glints: (at: Pt, n: number, radius?: number) => void;
  shards: (at: Pt, n: number) => void;
  dust: (at: Pt, n: number) => void;
  emojiConfetti: (at: Pt, emoji: string, n: number) => void;
  ring: (at: Pt, tone?: 'gold' | 'blue') => void;
  seal: (at: Pt, emoji: string) => void;
  emoji: (at: Pt, emoji: string, style: 'spin' | 'hop' | 'pop' | 'tilt', opts?: { dx?: number; rot?: number }) => void;
  caption: (at: Pt, text: string, tone?: 'gold' | 'red' | 'blue' | 'green') => void;
  loop: (at: Pt) => void;
  streak: (from: Pt, to: Pt) => void;
  sticker: (from: Pt, to: Pt, emoji: string) => void;
  spotlight: (at: Pt | null) => void;
}

interface Props {
  /** Table Effects setting: particles and flourishes on or off. */
  enabled: boolean;
  /** Lighter Effects setting: fewer particles. */
  light: boolean;
}

const LIFETIMES: Record<DomFx['type'], number> = {
  ring: 900, seal: 2300, emoji: 1900, caption: 2100, loop: 1300, streak: 700, sticker: 6500, spot: 999999,
};

export const EffectsLayer = forwardRef<EffectsApi, Props>(function EffectsLayer({ enabled, light }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const particles = useRef<Particle[]>([]);
  const raf = useRef<number | null>(null);
  const [dom, setDom] = useState<DomFx[]>([]);
  const nextId = useRef(1);
  const reduced = prefersReducedMotion();
  const flourish = enabled && !reduced;
  const scale = light ? 0.35 : 1;
  const cap = light ? 90 : 260;

  const step = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) { raf.current = null; return; }
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const list = particles.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.life += 1;
      if (p.life >= p.max) { list.splice(i, 1); continue; }
      p.vx *= p.drag; p.vy = p.vy * p.drag + p.g;
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      const t = p.life / p.max;
      const a = 1 - t;
      ctx.save();
      switch (p.kind) {
        case 'spark': {
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = p.color;
          ctx.globalAlpha = a;
          ctx.lineWidth = p.size;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x - p.vx * 3, p.y - p.vy * 3);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          break;
        }
        case 'ember': {
          ctx.globalCompositeOperation = 'lighter';
          const r = p.size * (1 - t * 0.5);
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3);
          g.addColorStop(0, `rgba(255,220,150,${0.9 * a})`);
          g.addColorStop(0.35, `rgba(255,140,40,${0.55 * a})`);
          g.addColorStop(1, 'rgba(255,90,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x + Math.sin(p.life * 0.15 + p.rot) * 2, p.y, r * 3, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'glint': {
          ctx.globalCompositeOperation = 'lighter';
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          const s = p.size * Math.sin(Math.PI * t);
          ctx.fillStyle = p.color;
          ctx.globalAlpha = 0.95;
          ctx.beginPath();
          for (let k = 0; k < 4; k++) {
            ctx.rotate(Math.PI / 2);
            ctx.moveTo(0, 0);
            ctx.lineTo(s * 0.22, s * 0.22);
            ctx.lineTo(0, s);
            ctx.lineTo(-s * 0.22, s * 0.22);
          }
          ctx.fill();
          break;
        }
        case 'shard': {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = Math.min(1, a * 1.6);
          ctx.fillStyle = p.color;
          ctx.strokeStyle = 'rgba(120,90,50,0.6)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(-p.size, -p.size * 0.6);
          ctx.lineTo(p.size * 0.9, -p.size * 0.2);
          ctx.lineTo(p.size * 0.2, p.size);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          break;
        }
        case 'dust': {
          ctx.globalAlpha = 0.32 * a;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.6 + t * 1.4), 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'emoji': {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = t > 0.75 ? (1 - t) / 0.25 : 1;
          ctx.font = `${p.size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(p.text ?? '', 0, 0);
          break;
        }
      }
      ctx.restore();
    }
    raf.current = list.length ? requestAnimationFrame(step) : null;
  }, []);

  const push = useCallback((ps: Particle[]) => {
    if (!flourish || document.hidden) return;
    const room = Math.max(0, cap - particles.current.length);
    particles.current.push(...ps.slice(0, room));
    if (raf.current == null) raf.current = requestAnimationFrame(step);
  }, [flourish, cap, step]);

  useEffect(() => () => { if (raf.current != null) cancelAnimationFrame(raf.current); }, []);
  // Pause when the tab is hidden (A3).
  useEffect(() => {
    const onVis = () => { if (document.hidden) particles.current = []; };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const addDom = useCallback((fx: DistOmit<DomFx, 'id'>, always = false) => {
    if (!always && !flourish) return;
    const id = nextId.current++;
    const item = { ...fx, id } as DomFx;
    setDom(d => [...d.filter(x => !(x.type === 'spot' && item.type === 'spot')), item]);
    const life = LIFETIMES[item.type];
    if (life < 100000) window.setTimeout(() => setDom(d => d.filter(x => x.id !== id)), life);
  }, [flourish]);

  const n = (count: number) => Math.max(1, Math.round(count * scale));
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);

  useImperativeHandle(ref, () => ({
    sparks(at, count, colors = ['#ffd27a', '#ffb347', '#ffefc2', '#ff7a2f'], speed = 7) {
      push(Array.from({ length: n(count) }, () => {
        const a = rnd(0, Math.PI * 2);
        const v = rnd(speed * 0.4, speed);
        return { kind: 'spark' as Kind, x: at.x, y: at.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.5, life: 0, max: rnd(26, 46), size: rnd(1.2, 2.4), rot: 0, vr: 0, color: colors[Math.floor(Math.random() * colors.length)], g: 0.18, drag: 0.95 };
      }));
    },
    embers(at, count) {
      push(Array.from({ length: n(count) }, () => ({
        kind: 'ember' as Kind, x: at.x + rnd(-40, 40), y: at.y + rnd(-10, 20), vx: rnd(-0.4, 0.4), vy: rnd(-1.6, -0.6),
        life: 0, max: rnd(60, 110), size: rnd(1.4, 3), rot: rnd(0, 6), vr: 0, color: '', g: -0.005, drag: 0.99,
      })));
    },
    glints(at, count, radius = 60) {
      push(Array.from({ length: n(count) }, () => {
        const a = rnd(0, Math.PI * 2);
        const r = rnd(radius * 0.3, radius);
        return { kind: 'glint' as Kind, x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r, vx: 0, vy: rnd(-0.3, 0), life: 0, max: rnd(30, 55), size: rnd(7, 14), rot: rnd(0, 1), vr: rnd(-0.04, 0.04), color: Math.random() > 0.5 ? '#e8f1ff' : '#bcd6ff', g: 0, drag: 1 };
      }));
    },
    shards(at, count) {
      push(Array.from({ length: n(count) }, () => {
        const a = rnd(0, Math.PI * 2);
        const v = rnd(2, 7);
        return { kind: 'shard' as Kind, x: at.x + rnd(-20, 20), y: at.y + rnd(-25, 25), vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, life: 0, max: rnd(40, 70), size: rnd(5, 11), rot: rnd(0, 6), vr: rnd(-0.25, 0.25), color: Math.random() > 0.2 ? '#fbf6ea' : '#d9b46a', g: 0.22, drag: 0.97 };
      }));
    },
    dust(at, count) {
      push(Array.from({ length: n(count) }, () => {
        const a = rnd(0, Math.PI * 2);
        const v = rnd(0.5, 2.2);
        return { kind: 'dust' as Kind, x: at.x, y: at.y + 10, vx: Math.cos(a) * v * 1.6, vy: Math.sin(a) * v * 0.5, life: 0, max: rnd(40, 70), size: rnd(8, 16), rot: 0, vr: 0, color: '#e9dcc2', g: -0.01, drag: 0.95 };
      }));
    },
    emojiConfetti(at, emoji, count) {
      push(Array.from({ length: n(count) }, () => {
        const a = rnd(-Math.PI * 0.95, -Math.PI * 0.05);
        const v = rnd(5, 11);
        return { kind: 'emoji' as Kind, x: at.x, y: at.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: rnd(70, 110), size: rnd(16, 28), rot: rnd(-0.6, 0.6), vr: rnd(-0.08, 0.08), color: '', g: 0.22, drag: 0.985, text: emoji };
      }));
    },
    ring(at, tone = 'gold') { addDom({ type: 'ring', at, tone }); },
    seal(at, emoji) { addDom({ type: 'seal', at, emoji }); },
    emoji(at, emoji, style, opts) { addDom({ type: 'emoji', at, emoji, style, dx: opts?.dx, rot: opts?.rot }); },
    caption(at, text, tone = 'gold') {
      // Keep the plate on the table: captions near a side seat would otherwise hang off the edge.
      const w = canvasRef.current?.clientWidth ?? 0;
      const half = Math.min(110, w / 2);
      const x = w > 0 ? Math.min(Math.max(at.x, half), w - half) : at.x;
      addDom({ type: 'caption', at: { x, y: at.y }, text, tone }, true);
    },
    loop(at) { addDom({ type: 'loop', at }); },
    streak(from, to) { addDom({ type: 'streak', from, to }); },
    sticker(from, to, emoji) { addDom({ type: 'sticker', from, to, emoji, rot: rnd(-18, 18) }, true); },
    spotlight(at) {
      if (!at) { setDom(d => d.filter(x => x.type !== 'spot')); return; }
      addDom({ type: 'spot', at });
    },
  }), [push, addDom, scale]);

  return (
    <div className="fx-layer" aria-hidden="true">
      <canvas ref={canvasRef} className="fx-canvas" />
      <AnimatePresence>
        {dom.map(fx => <DomEffect key={fx.id} fx={fx} reduced={reduced} />)}
      </AnimatePresence>
    </div>
  );
});

function DomEffect({ fx, reduced }: { fx: DomFx; reduced: boolean }) {
  switch (fx.type) {
    case 'ring':
      return (
        <motion.div
          className={`fx-abs fx-ring${fx.tone === 'blue' ? ' fx-ring--blue' : ''}`}
          style={{ left: fx.at.x, top: fx.at.y }}
          initial={{ scale: 0.4, opacity: 1 }}
          animate={{ scale: 6, opacity: 0 }}
          transition={{ duration: 0.85, ease: [0.2, 0.7, 0.3, 1] }}
        />
      );
    case 'seal':
      return (
        <motion.div
          className="fx-abs fx-seal"
          style={{ left: fx.at.x, top: fx.at.y }}
          initial={{ scale: 2.6, opacity: 0, rotate: -25 }}
          animate={{ scale: [2.6, 0.92, 1], opacity: [0, 1, 1], rotate: [-25, -8, -10] }}
          exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.3 } }}
          transition={{ duration: 0.42, times: [0, 0.7, 1], ease: 'easeIn' }}
        >
          <span style={{ position: 'relative' }}>{fx.emoji}</span>
        </motion.div>
      );
    case 'emoji': {
      const anim = fx.style === 'spin'
        ? { scale: [0, 1.5, 1.2], rotate: [0, 540, 720], y: [0, -40, -60], opacity: [0, 1, 0] }
        : fx.style === 'hop'
          ? { y: [0, -34, 0, -18, 0, -6, 0], scale: [0.6, 1.2, 1, 1.1, 1, 1, 1], opacity: [0, 1, 1, 1, 1, 1, 0] }
          : fx.style === 'tilt'
            ? { scale: [0, 1.25, 1], rotate: [0, (fx.rot ?? 0) * 1.4, fx.rot ?? 0], x: [0, fx.dx ?? 0], opacity: [0, 1, 1, 0] }
            : { scale: [0, 1.6, 1.1], y: [0, -46, -70], opacity: [0, 1, 0] };
      return (
        <motion.div
          className="fx-abs fx-emoji"
          style={{ left: fx.at.x, top: fx.at.y }}
          initial={{ opacity: 0 }}
          animate={reduced ? { opacity: [0, 1, 0] } : anim}
          transition={{ duration: 1.7, ease: 'easeOut' }}
        >
          {fx.emoji}
        </motion.div>
      );
    }
    case 'caption':
      return (
        <motion.div
          className="fx-abs fx-caption"
          data-tone={fx.tone}
          style={{ left: fx.at.x, top: fx.at.y, x: '-50%' }}
          initial={{ opacity: 0, y: 12, scale: 0.85 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, transition: { duration: 0.3 } }}
          transition={{ type: 'spring', stiffness: 420, damping: 22 }}
          role="status"
        >
          {fx.text}
        </motion.div>
      );
    case 'loop':
      return (
        <motion.svg
          className="fx-abs"
          width="150" height="150" viewBox="0 0 150 150"
          style={{ left: fx.at.x - 75, top: fx.at.y - 75 }}
          initial={{ rotate: -90, opacity: 0, scale: 0.7 }}
          animate={{ rotate: 270, opacity: [0, 1, 1, 0], scale: 1 }}
          transition={{ duration: 1.2, ease: 'easeInOut' }}
        >
          <defs>
            <linearGradient id="loop-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#e0edff" stopOpacity="0" />
              <stop offset="1" stopColor="#bfdbfe" />
            </linearGradient>
          </defs>
          <path d="M75 12 A63 63 0 1 1 22 42" fill="none" stroke="url(#loop-g)" strokeWidth="5" strokeLinecap="round" />
          <path d="M22 42 L16 24 M22 42 L38 36" fill="none" stroke="#bfdbfe" strokeWidth="5" strokeLinecap="round" />
        </motion.svg>
      );
    case 'streak': {
      const dx = fx.to.x - fx.from.x;
      const dy = fx.to.y - fx.from.y;
      const len = Math.hypot(dx, dy);
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      return (
        <motion.div
          className="fx-abs"
          style={{
            left: fx.from.x, top: fx.from.y - 3, width: len, height: 6, transformOrigin: '0 50%', rotate: ang,
            borderRadius: 6, background: 'linear-gradient(90deg, rgba(196,181,253,0), rgba(221,214,254,0.95) 70%, #fff)',
            boxShadow: '0 0 18px 4px rgba(167,139,250,0.6)',
          }}
          initial={{ scaleX: 0, opacity: 1 }}
          animate={{ scaleX: [0, 1, 1], opacity: [1, 1, 0] }}
          transition={{ duration: 0.65, times: [0, 0.45, 1] }}
        />
      );
    }
    case 'sticker':
      return (
        <motion.div
          className="fx-abs fx-sticker"
          style={{ left: fx.from.x, top: fx.from.y }}
          initial={{ x: 0, y: 0, scale: 0.4, rotate: fx.rot - 90, opacity: 0 }}
          animate={{ x: fx.to.x - fx.from.x, y: fx.to.y - fx.from.y, scale: [0.4, 1.35, 1], rotate: fx.rot, opacity: 1 }}
          exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.5 } }}
          transition={{ duration: reduced ? 0.01 : 0.6, ease: [0.34, 1.56, 0.64, 1] }}
        >
          {fx.emoji}
        </motion.div>
      );
    case 'spot':
      return (
        <motion.div
          className="fx-spot"
          style={{ ['--spot-x' as string]: `${fx.at.x}px`, ['--spot-y' as string]: `${fx.at.y}px` }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.8 }}
        />
      );
  }
}
