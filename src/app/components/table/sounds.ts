// Table sounds (F3), made in the browser with Web Audio so there is nothing to download.
// Every sound is short and quiet; the Sound Effects setting turns them all off.

export type TableSound =
  | 'slide' | 'snap' | 'shuffle' | 'flip' | 'whoosh' | 'thud' | 'chime' | 'tick' | 'slam' | 'shatter' | 'quack' | 'pop';

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function noiseBuffer(c: AudioContext) {
  if (noise && noise.sampleRate === c.sampleRate) return noise;
  const len = Math.floor(c.sampleRate * 1.2);
  noise = c.createBuffer(1, len, c.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return noise;
}

/** A burst of filtered noise: card slides, whooshes, thuds. */
function hiss(c: AudioContext, at: number, dur: number, opts: { type: BiquadFilterType; freq: number; endFreq?: number; q?: number; gain: number }) {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const filter = c.createBiquadFilter();
  filter.type = opts.type;
  filter.frequency.setValueAtTime(opts.freq, at);
  if (opts.endFreq) filter.frequency.exponentialRampToValueAtTime(opts.endFreq, at + dur);
  filter.Q.value = opts.q ?? 0.8;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(opts.gain, at + Math.min(0.02, dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(filter).connect(g).connect(c.destination);
  src.start(at, Math.random() * 0.5, dur + 0.05);
}

function tone(c: AudioContext, at: number, dur: number, opts: { type: OscillatorType; freq: number; endFreq?: number; gain: number }) {
  const o = c.createOscillator();
  o.type = opts.type;
  o.frequency.setValueAtTime(opts.freq, at);
  if (opts.endFreq) o.frequency.exponentialRampToValueAtTime(opts.endFreq, at + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(opts.gain, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.05);
}

export function playTableSound(name: TableSound) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.005;
  try {
    switch (name) {
      case 'slide':
        hiss(c, t, 0.16, { type: 'bandpass', freq: 2600, endFreq: 1400, q: 0.7, gain: 0.07 });
        break;
      case 'snap':
        hiss(c, t, 0.05, { type: 'highpass', freq: 2200, gain: 0.12 });
        tone(c, t, 0.06, { type: 'triangle', freq: 220, endFreq: 120, gain: 0.08 });
        break;
      case 'shuffle':
        for (let i = 0; i < 9; i++) hiss(c, t + i * 0.055, 0.05, { type: 'bandpass', freq: 3000 + Math.random() * 900, q: 1.2, gain: 0.05 });
        break;
      case 'flip':
        hiss(c, t, 0.09, { type: 'bandpass', freq: 1800, endFreq: 4200, q: 1.1, gain: 0.08 });
        break;
      case 'whoosh':
        hiss(c, t, 0.45, { type: 'bandpass', freq: 400, endFreq: 3200, q: 0.9, gain: 0.12 });
        break;
      case 'thud':
        tone(c, t, 0.22, { type: 'sine', freq: 130, endFreq: 55, gain: 0.28 });
        hiss(c, t, 0.12, { type: 'lowpass', freq: 900, gain: 0.08 });
        break;
      case 'slam':
        tone(c, t, 0.35, { type: 'sine', freq: 95, endFreq: 38, gain: 0.4 });
        hiss(c, t, 0.25, { type: 'lowpass', freq: 1400, endFreq: 300, gain: 0.18 });
        hiss(c, t + 0.12, 0.5, { type: 'bandpass', freq: 600, endFreq: 3000, gain: 0.08 });
        break;
      case 'shatter':
        for (let i = 0; i < 6; i++) tone(c, t + i * 0.03, 0.2, { type: 'triangle', freq: 1800 + Math.random() * 2400, gain: 0.035 });
        hiss(c, t, 0.3, { type: 'highpass', freq: 3500, gain: 0.07 });
        break;
      case 'chime':
        [880, 1318.5, 1760].forEach((f, i) => tone(c, t + i * 0.07, 0.5, { type: 'sine', freq: f, gain: 0.07 }));
        break;
      case 'tick':
        tone(c, t, 0.12, { type: 'sine', freq: 1046.5, gain: 0.05 });
        tone(c, t + 0.09, 0.18, { type: 'sine', freq: 1568, gain: 0.04 });
        break;
      case 'pop':
        tone(c, t, 0.09, { type: 'sine', freq: 600, endFreq: 1100, gain: 0.07 });
        break;
      case 'quack': {
        const o = c.createOscillator();
        const g = c.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(480, t);
        o.frequency.exponentialRampToValueAtTime(200, t + 0.08);
        o.frequency.setValueAtTime(420, t + 0.11);
        o.frequency.exponentialRampToValueAtTime(180, t + 0.22);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.28, t + 0.01);
        g.gain.setValueAtTime(0.28, t + 0.07);
        g.gain.linearRampToValueAtTime(0, t + 0.09);
        g.gain.linearRampToValueAtTime(0.18, t + 0.12);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
        o.connect(g).connect(c.destination);
        o.start(t);
        o.stop(t + 0.3);
        break;
      }
    }
  } catch { /* sound is never worth an error */ }
}
