'use client';

/**
 * ChromeProvider — V5 live design variant system.
 *
 * Owns the four V5 UI preferences and persists them BOTH to localStorage
 * (instant, no first-paint flash) and into the Dexie `settings` row via
 * useSettings (cross-session, offline sovereign):
 *
 *   variant:      'v1' | 'v2' | 'v3'  — V1 Classic Scholar (clean toggleable
 *                  sidebar, crisp hairlines, zero ambient overhead) /
 *                  V2 Courtyard Atlas (2×2 architectural wings + parity
 *                  sidebar, subtle static ink-wash backdrop) / V3 Living
 *                  Sanctuary (default: living handscroll wings + full 60fps
 *                  living-world canvas). Legacy stored values 'classic' (→v1)
 *                  and 'sanctuary' (→v3) migrate transparently on read.
 *   navMode:       'atlas' | 'sidebar' — Architectural Atlas (行图) vs the
 *                  Classic Neo-Chinese Sidebar (侧栏)
 *   pinyinMode:    'micro' | 'hover'   — micro-pinyin above every
 *                  <HanziChrome /> always, or reveal on hover only
 *   reducedMotion: boolean — one-click global pause of every rAF loop and
 *                  CSS/SVG animation (also honors prefers-reduced-motion)
 *
 * The provider paints `data-variant`, `data-ui` (classic|sanctuary — kept as a
 * compatibility mirror for the classic-skin CSS block), `data-pinyin` and
 * `data-motion` on <html>; ThemeProvider owns `data-theme`. All attributes
 * stay in lockstep with the no-flash bootstrap script in the root layout.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useSettings } from '@/lib/settings/store';

export type UiVariant = 'v1' | 'v2' | 'v3';
export type NavMode = 'atlas' | 'sidebar';
export type PinyinMode = 'micro' | 'hover';

const KEYS = {
  skin: 'hanzi-lab-ui-skin',
  nav: 'hanzi-lab-nav-mode',
  pinyin: 'hanzi-lab-pinyin-mode',
  motion: 'hanzi-lab-reduced-motion',
} as const;

/** Legacy stored skin values migrate to the V1/V2/V3 variant ladder. */
export function normalizeVariant(raw: string | null | undefined): UiVariant {
  if (raw === 'v1' || raw === 'classic') return 'v1';
  if (raw === 'v2') return 'v2';
  if (raw === 'v3' || raw === 'sanctuary') return 'v3';
  return 'v3';
}

/** v1 renders through the classic Stone-Paper chrome; v2/v3 through sanctuary. */
export function skinForVariant(v: UiVariant): 'classic' | 'sanctuary' {
  return v === 'v1' ? 'classic' : 'sanctuary';
}

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  const raw = localStorage.getItem(key);
  return (allowed as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
}

type ChromeCtx = {
  variant: UiVariant;
  /** Derived compatibility mirror: 'classic' for v1, 'sanctuary' for v2/v3. */
  uiSkin: 'classic' | 'sanctuary';
  navMode: NavMode;
  pinyinMode: PinyinMode;
  reducedMotion: boolean;
  setVariant: (v: UiVariant) => void;
  setNavMode: (v: NavMode) => void;
  setPinyinMode: (v: PinyinMode) => void;
  setReducedMotion: (v: boolean) => void;
};

const Ctx = createContext<ChromeCtx>({
  variant: 'v3',
  uiSkin: 'sanctuary',
  navMode: 'atlas',
  pinyinMode: 'micro',
  reducedMotion: false,
  setVariant: () => {},
  setNavMode: () => {},
  setPinyinMode: () => {},
  setReducedMotion: () => {},
});

/** Paint every chrome attribute for a variant in one place. */
function paintChromeAttributes(variant: UiVariant, pinyin: PinyinMode, reduced: boolean) {
  if (typeof document === 'undefined') return;
  const d = document.documentElement;
  d.setAttribute('data-variant', variant);
  d.setAttribute('data-ui', skinForVariant(variant));
  d.setAttribute('data-pinyin', pinyin);
  if (reduced) d.setAttribute('data-motion', 'reduced');
  else d.removeAttribute('data-motion');
}

export function ChromeProvider({ children }: { children: React.ReactNode }) {
  const [variant, setVariantState] = useState<UiVariant>('v3');
  const [navMode, setNavModeState] = useState<NavMode>('atlas');
  const [pinyinMode, setPinyinModeState] = useState<PinyinMode>('micro');
  const [reducedMotion, setReducedMotionState] = useState(false);
  const updateSettings = useSettings((s) => s.update);

  // hydrate once; localStorage wins for instant-apply, Dexie row as fallback.
  // prefers-reduced-motion is honored automatically unless the user has made
  // an explicit choice (localStorage key present).
  useEffect(() => {
    const v = normalizeVariant(localStorage.getItem(KEYS.skin));
    const nav = readPref<NavMode>(KEYS.nav, ['atlas', 'sidebar'], 'atlas');
    const py = readPref<PinyinMode>(KEYS.pinyin, ['micro', 'hover'], 'micro');
    const explicit = localStorage.getItem(KEYS.motion);
    const reduced =
      explicit === '1' || explicit === '0'
        ? explicit === '1'
        : typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setVariantState(v);
    setNavModeState(nav);
    setPinyinModeState(py);
    setReducedMotionState(reduced);
    paintChromeAttributes(v, py, reduced);
  }, []);

  const persist = useCallback(
    (patch: {
      uiSkin?: UiVariant;
      navMode?: NavMode;
      chromePinyinMode?: PinyinMode;
      reducedMotion?: boolean;
    }) => {
      // localStorage first (instant), Dexie mirror second (sovereign archive)
      if (patch.uiSkin) localStorage.setItem(KEYS.skin, patch.uiSkin);
      if (patch.navMode) localStorage.setItem(KEYS.nav, patch.navMode);
      if (patch.chromePinyinMode) localStorage.setItem(KEYS.pinyin, patch.chromePinyinMode);
      if (patch.reducedMotion !== undefined)
        localStorage.setItem(KEYS.motion, patch.reducedMotion ? '1' : '0');
      void updateSettings(patch).catch(() => {
        /* Dexie unavailable (tests / private mode) — localStorage still holds */
      });
    },
    [updateSettings],
  );

  const setVariant = useCallback(
    (v: UiVariant) => {
      setVariantState(v);
      paintChromeAttributes(v, pinyinMode, reducedMotion);
      persist({ uiSkin: v });
    },
    [persist, pinyinMode, reducedMotion],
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
      paintChromeAttributes(variant, v, reducedMotion);
      persist({ chromePinyinMode: v });
    },
    [persist, variant, reducedMotion],
  );

  const setReducedMotion = useCallback(
    (v: boolean) => {
      setReducedMotionState(v);
      paintChromeAttributes(variant, pinyinMode, v);
      persist({ reducedMotion: v });
    },
    [persist, variant, pinyinMode],
  );

  return (
    <Ctx.Provider
      value={{
        variant,
        uiSkin: skinForVariant(variant),
        navMode,
        pinyinMode,
        reducedMotion,
        setVariant,
        setNavMode,
        setPinyinMode,
        setReducedMotion,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useChrome() {
  return useContext(Ctx);
}
