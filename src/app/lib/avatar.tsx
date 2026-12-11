import { useState } from 'react';

/** Only pictures served by our own avatar route are drawn, so a seat can't point anywhere else. */
export const safeImage = (value: unknown): string | null =>
  typeof value === 'string' && /^\/api\/avatar\/[a-z][a-z0-9_]{2,19}\?v=\d{1,9}$/.test(value) ? value : null;

/** A player's seat face: their picture when they have one, otherwise their emoji or initial. */
export function SeatFace({ image, emoji, className = '' }: { image?: unknown; emoji: string; className?: string }) {
  const src = safeImage(image);
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || broken === src) return <>{emoji}</>;
  return <img src={src} alt="" width={160} height={160} loading="lazy" decoding="async" draggable={false}
    referrerPolicy="no-referrer" className={'h-full w-full rounded-full object-cover ' + className}
    onError={() => setBroken(src)} />;
}
