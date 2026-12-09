import { FELT_COLORS, useSettings } from '../../contexts/SettingsContext';

/** Felt colour swatches for Settings (T6). */
export function FeltPicker() {
  const { settings, setSetting } = useSettings();
  return (
    <div className="flex flex-col gap-2 w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10">
      <div className="text-left">
        <div className="font-semibold text-sm text-white">Felt Color</div>
        <div className="text-xs text-green-400">The cloth on the card table</div>
      </div>
      <div className="flex gap-3" role="radiogroup" aria-label="Felt color">
        {FELT_COLORS.map(f => {
          const on = settings.feltColor === f.key;
          return (
            <button
              key={f.key}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={f.label}
              title={f.label}
              onClick={() => setSetting('feltColor', f.key)}
              className={`h-9 w-9 rounded-full transition-transform active:scale-90 ${on ? 'ring-2 ring-yellow-400 ring-offset-2 ring-offset-green-950 scale-110' : 'ring-1 ring-white/30'}`}
              style={{ background: `radial-gradient(circle at 35% 30%, ${f.swatch}, color-mix(in srgb, ${f.swatch} 55%, black))` }}
            />
          );
        })}
      </div>
    </div>
  );
}
