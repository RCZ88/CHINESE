'use client';

/**
 * Theme provider — Light ("Xuan Paper") / Dark ("Inkstone").
 * Class-based dark mode on <html>, persisted to localStorage + Dexie settings.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';

type Theme = 'light' | 'dark' | 'system';

const ThemeContext = createContext<{ theme: Theme; setTheme: (t: Theme) => void; resolved: 'light' | 'dark' }>({
  theme: 'system',
  setTheme: () => {},
  resolved: 'light',
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('system');
  const [resolved, setResolved] = useState<'light' | 'dark'>('light');

  const apply = useCallback((t: Theme) => {
    const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
    setResolved(dark ? 'dark' : 'light');
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem('hanzi-lab-theme') as Theme | null;
    const initial = stored ?? 'system';
    setThemeState(initial);
    apply(initial);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if ((localStorage.getItem('hanzi-lab-theme') as Theme | null) ?? 'system') {
        apply((localStorage.getItem('hanzi-lab-theme') as Theme | null) ?? 'system');
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [apply]);

  const setTheme = useCallback(
    (t: Theme) => {
      localStorage.setItem('hanzi-lab-theme', t);
      setThemeState(t);
      apply(t);
    },
    [apply],
  );

  return <ThemeContext.Provider value={{ theme, setTheme, resolved }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

/** Cycle light -> dark -> system. Used by the top-bar toggle. */
export function useThemeCycle() {
  const { theme, setTheme } = useTheme();
  return () => setTheme(theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light');
}
