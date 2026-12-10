import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';

export interface GameSettings {
  soundEnabled: boolean;
  musicEnabled: boolean;
  fullscreenMode: boolean;
  particleEffects: boolean;
  vsyncEnabled: boolean;
  debugMode: boolean;
  beginnerMode: boolean;
  turnHighlight: boolean;
  /** Tilts the felt a little so the table reads as 3D (T2). */
  tableTilt: boolean;
  /** Lighter table effects: fewer particles and no table jolt (A6). */
  lightEffects: boolean;
  /**
   * The hint plate above your name. Until you choose, it's on for your first round and
   * off once you've finished a game (see effectiveSettings).
   */
  hintBar: boolean;
  /** True once you've switched the hint bar yourself, so your choice wins over the default. */
  hintBarChosen: boolean;
  /** True once you've finished at least one game. */
  roundPlayed: boolean;
  /** A glowing dot on the name of whoever's turn it is. Off by default. */
  turnDot: boolean;
  /** Felt colour for the table (T6). */
  feltColor: FeltColor;
}

export type FeltColor = 'green' | 'crimson' | 'navy' | 'midnight';
export const FELT_COLORS: { key: FeltColor; label: string; swatch: string }[] = [
  { key: 'green', label: 'Green', swatch: '#2f6a4d' },
  { key: 'crimson', label: 'Crimson', swatch: '#7a2430' },
  { key: 'navy', label: 'Navy', swatch: '#23406e' },
  { key: 'midnight', label: 'Midnight', swatch: '#2b2b3a' },
];

const SETTINGS_KEY = 'palace-settings';

const defaultSettings: GameSettings = {
  soundEnabled: true,
  musicEnabled: true,
  fullscreenMode: false,
  particleEffects: true,
  vsyncEnabled: true,
  debugMode: false,
  beginnerMode: false,
  turnHighlight: false,
  tableTilt: true,
  lightEffects: false,
  hintBar: true,
  hintBarChosen: false,
  roundPlayed: false,
  turnDot: false,
  feltColor: 'green',
};

interface SettingsContextValue {
  settings: GameSettings;
  toggleSetting: (key: BooleanSettingKey) => void;
  setSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
}

export type BooleanSettingKey = { [K in keyof GameSettings]: GameSettings[K] extends boolean ? K : never }[keyof GameSettings];

const SettingsContext = createContext<SettingsContextValue>({
  settings: defaultSettings,
  toggleSetting: () => {},
  setSetting: () => {},
});

/** Settings as the game should use them: the hint bar follows your choice, or else your first round. */
function effectiveSettings(s: GameSettings): GameSettings {
  return s.hintBarChosen ? s : { ...s, hintBar: !s.roundPlayed };
}

function hasFinishedAGame() {
  try {
    const raw = localStorage.getItem('palace-stats');
    return !!raw && (JSON.parse(raw)?.gamesPlayed ?? 0) > 0;
  } catch { return false; }
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<GameSettings>(() => {
    let loaded = defaultSettings;
    try {
      const stored = localStorage.getItem(SETTINGS_KEY);
      if (stored) loaded = { ...defaultSettings, ...JSON.parse(stored) };
    } catch { /* ignore */ }
    // Players who finished games before this setting existed have already played a round.
    if (!loaded.roundPlayed && hasFinishedAGame()) loaded = { ...loaded, roundPlayed: true };
    return loaded;
  });

  // Persist to localStorage whenever settings change
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch { /* ignore */ }
  }, [settings]);

  // Sync fullscreen state with the browser Fullscreen API
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFullscreen = !!document.fullscreenElement;
      setSettings(prev => {
        if (prev.fullscreenMode !== isFullscreen) {
          return { ...prev, fullscreenMode: isFullscreen };
        }
        return prev;
      });
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleSetting = useCallback((key: BooleanSettingKey) => {
    if (key === 'fullscreenMode') {
      setSettings(prev => {
        const next = { ...prev, fullscreenMode: !prev.fullscreenMode };
        if (next.fullscreenMode) {
          document.documentElement.requestFullscreen().catch(() => {
            // Fullscreen request failed; revert the toggle
            setSettings(s => ({ ...s, fullscreenMode: false }));
          });
        } else {
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          }
        }
        return next;
      });
    } else if (key === 'hintBar') {
      setSettings(prev => ({ ...prev, hintBar: !effectiveSettings(prev).hintBar, hintBarChosen: true }));
    } else {
      setSettings(prev => ({ ...prev, [key]: !prev[key] }));
    }
  }, []);

  const setSetting = useCallback(<K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  }, []);

  return (
    <SettingsContext.Provider value={{ settings: effectiveSettings(settings), toggleSetting, setSetting }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  return useContext(SettingsContext);
}
