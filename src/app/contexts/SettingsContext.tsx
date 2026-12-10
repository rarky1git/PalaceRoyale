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
  /** The hint plate above your name; when off, a glowing dot marks whose turn it is. */
  hintBar: boolean;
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

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<GameSettings>(() => {
    try {
      const stored = localStorage.getItem(SETTINGS_KEY);
      if (stored) return { ...defaultSettings, ...JSON.parse(stored) };
    } catch { /* ignore */ }
    return defaultSettings;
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
    } else {
      setSettings(prev => ({ ...prev, [key]: !prev[key] }));
    }
  }, []);

  const setSetting = useCallback(<K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  }, []);

  return (
    <SettingsContext.Provider value={{ settings, toggleSetting, setSetting }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  return useContext(SettingsContext);
}
