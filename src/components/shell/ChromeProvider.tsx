'use client';

/**
 * ChromeProvider — v5.5 sanctuary chrome preferences.
 *
 * Owns the three v5.5 UI preferences from the masterplan and persists them
 * BOTH to localStorage (instant, no first-paint flash) and into the Dexie
 * `settings` row via useSettings (cross-session, offline sovereign):
 *
 *   uiSkin:          'sanctuary' | 'classic'   — Pan-Chinese Sanctuary design
 *                     system vs the traditional Stone-Paper studio UI
 *   navMode:         'atlas' | 'sidebar'       — Architectural Atlas (行图) vs
 *                     the Classic Neo-Chinese Sidebar (侧栏)
 *   chromePinyinMode:'micro' | 'hover'         — micro-pinyin above every
 *                     <HanziChrome /> always, or reveal on hover only
 *
 * The provider paints `data-ui` and `data-pinyin` on <html>; ThemeProvider
 * owns `data-theme`. All three attributes stay in lockstep with the
 * no-flash bootstrap script in the root layout.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useSettings } from '@/lib/settings/store';

export type UiSkin = 'sanctuary' | 'classic';
export type NavMode = 'atlas' | 'sidebar';
export type PinyinMode = 'micro' | 'hover';

const KEYS = {
  skin: 'hanzi-lab-ui-skin',
  nav: 'hanzi-lab-nav-mode',
  pinyin: 'hanzi-lab-pinyin-mode',
} as const;

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  const raw = localStorage.getItem(key);
  return (allowed as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
}

type ChromeCtx = {
  uiSkin: UiSkin;
  navMode: NavMode;
  pinyinMode: PinyinMode;
  setUiSkin: (v: UiSkin) => void;
  setNavMode: (v: NavMode) => void;
  setPinyinMode: (v: PinyinMode) => void;
};

const Ctx = createContext<ChromeCtx>({
  uiSkin: 'sanctuary',
  navMode: 'atlas',
  pinyinMode: 'micro',
  setUiSkin: () => {},
  setNavMode: () => {},
  setPinyinMode: () => {},
});

export function ChromeProvider({ children }: { children: React.ReactNode }) {
  const [uiSkin, setUiSkinState] = useState<UiSkin>('sanctuary');
  const [navMode, setNavModeState] = useState<NavMode>('atlas');
  const [pinyinMode, setPinyinModeState] = useState<PinyinMode>('micro');
  const updateSettings = useSettings((s) => s.update);

  // hydrate once; localStorage wins for instant-apply, Dexie row as fallback
  useEffect(() => {
    const skin = readPref<UiSkin>(KEYS.skin, ['sanctuary', 'classic'], 'sanctuary');
    const nav = readPref<NavMode>(KEYS.nav, ['atlas', 'sidebar'], 'atlas');
    const py = readPref<PinyinMode>(KEYS.pinyin, ['micro', 'hover'], 'micro');
    setUiSkinState(skin);
    setNavModeState(nav);
    setPinyinModeState(py);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-ui', skin);
      document.documentElement.setAttribute('data-pinyin', py);
    }
  }, []);

  const persist = useCallback(
    (patch: { uiSkin?: UiSkin; navMode?: NavMode; chromePinyinMode?: PinyinMode }) => {
      // localStorage first (instant), Dexie mirror second (sovereign archive)
      if (patch.uiSkin) localStorage.setItem(KEYS.skin, patch.uiSkin);
      if (patch.navMode) localStorage.setItem(KEYS.nav, patch.navMode);
      if (patch.chromePinyinMode) localStorage.setItem(KEYS.pinyin, patch.chromePinyinMode);
      void updateSettings(patch).catch(() => {
        /* Dexie unavailable (tests / private mode) — localStorage still holds */
      });
    },
    [updateSettings],
  );

  const setUiSkin = useCallback(
    (v: UiSkin) => {
      setUiSkinState(v);
      document.documentElement.setAttribute('data-ui', v);
      persist({ uiSkin: v });
    },
    [persist],
  );

  const setNavMode = useCallback(
    (v: NavMode) => {
      setNavModeState(v);
      persist({ navMode: v });
    },
    [persist],
  );

  const setPinyinMode = useCallback(
    (v: PinyinMode) => {
      setPinyinModeState(v);
      document.documentElement.setAttribute('data-pinyin', v);
      persist({ chromePinyinMode: v });
    },
    [persist],
  );

  return (
    <Ctx.Provider value={{ uiSkin, navMode, pinyinMode, setUiSkin, setNavMode, setPinyinMode }}>
      {children}
    </Ctx.Provider>
  );
}

export function useChrome() {
  return useContext(Ctx);
}
