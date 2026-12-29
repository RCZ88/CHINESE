'use client';

/**
 * Theme provider — v5.5 Pan-Chinese Sanctuary polarity model.
 *
 *  theme: 'day' (宣纸素笺, default) | 'night' (漆夜华灯) | 'system'
 *
 * Applies onto <html>:
 *  · data-theme="day"|"night"          — drives the v5.5 token blocks in globals.css
 *  · the legacy `.dark` class          — kept mirrored for every pre-existing
 *                                        `.dark …` tuning rule in the codebase
 *  · data-ui="sanctuary"|"classic"     — skin switch (v5.5 palette vs the
 *                                        original Stone-Paper studio, managed by
 *                                        ChromeProvider but mirrored here for the
 *                                        no-flash bootstrap script)
 *  · data-pinyin="micro"|"hover"       — micro-pinyin visibility (ChromeProvider)
 *
 * Legacy values 'light' | 'dark' stored by older builds migrate transparently
 * (light → day, dark → night). 'system' follows prefers-color-scheme.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Theme = 'day' | 'night' | 'system';

const STORAGE_KEY = 'hanzi-lab-theme';

function migrateLegacy(raw: string | null): Theme {
  if (raw === 'light') return 'day';
  if (raw === 'dark') return 'night';
  if (raw === 'day' || raw === 'night' || raw === 'system') return raw;
  return 'day'; // v5.5 default: Day (宣纸素笺)
}

function resolve(t: Theme): 'day' | 'night' {
  if (t === 'system') {
    if (typeof window === 'undefined') return 'day';
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day';
  }
  return t;
}

/** Paint the three chrome attributes. Exported for the bootstrap script parity. */
export function applyChromeAttributes(theme: Theme, uiSkin: string, pinyinMode: string) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const polarity = resolve(theme);
  root.setAttribute('data-theme', polarity);
  root.classList.toggle('dark', polarity === 'night'); // legacy mirror
  root.setAttribute('data-ui', uiSkin === 'classic' ? 'classic' : 'sanctuary');
  root.setAttribute('data-pinyin', pinyinMode === 'hover' ? 'hover' : 'micro');
}

type ThemeContext = {
  theme: Theme;
  setTheme: (t: Theme) => void;
  /** concrete polarity after resolving 'system' */
  resolved: 'day' | 'night';
};

const Ctx = createContext<ThemeContext>({ theme: 'day', setTheme: () => {}, resolved: 'day' });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('day');
  const [resolved, setResolved] = useState<'day' | 'night'>('day');

  const apply = useCallback((t: Theme) => {
    const polarity = resolve(t);
    setResolved(polarity);
    // data-theme / .dark / data-ui / data-pinyin — ui/pinyin attributes may
    // already be managed by ChromeProvider; only touch what theme owns, but
    // keep the skin/pinyin attrs correct on very first paint.
    const root = document.documentElement;
    root.setAttribute('data-theme', polarity);
    root.classList.toggle('dark', polarity === 'night');
    if (!root.hasAttribute('data-ui')) root.setAttribute('data-ui', 'sanctuary');
    if (!root.hasAttribute('data-pinyin')) root.setAttribute('data-pinyin', 'micro');
  }, []);

  useEffect(() => {
    const stored = migrateLegacy(localStorage.getItem(STORAGE_KEY));
    setThemeState(stored);
    apply(stored);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const cur = migrateLegacy(localStorage.getItem(STORAGE_KEY));
      if (cur === 'system') apply('system');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [apply]);

  const setTheme = useCallback(
    (t: Theme) => {
      localStorage.setItem(STORAGE_KEY, t);
      setThemeState(t);
      apply(t);
    },
    [apply],
  );

  return <Ctx.Provider value={{ theme, setTheme, resolved }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  return useContext(Ctx);
}

/** Cycle day → night → system. Used by the top-bar toggle. */
export function useThemeCycle() {
  const { theme, setTheme } = useTheme();
  return () => setTheme(theme === 'day' ? 'night' : theme === 'night' ? 'system' : 'day');
}
