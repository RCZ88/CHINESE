/**
 * NAV_WINGS — the V5/V5.9 single source of truth for app navigation.
 *
 * ONE config drives EVERY navigation surface:
 *   · /atlas  书院行图 — the V2/V3 Courtyard Atlas 2×2 wing cards
 *   · the classic desktop Sidebar rail (wing-grouped sections)
 *   · the mobile bottom nav + "More" drawer
 *   · the Ctrl+K palette page pool (src/lib/nav/paletteSearch)
 *   · the top-bar Pinned Shortcuts row (V5.8 §1.6 — persisted pin ids)
 *
 * Wing = one pan-Chinese architectural landmark housing a category of halls;
 * routes = the actual App Router page segments under src/app/(app). Every
 * non-dynamic page route must appear EXACTLY ONCE in the flattened path list
 * (guarded by tests/nav-wings.test.ts + tests/wings-nav.test.ts). Dynamic
 * sub-pages (e.g. /learn/[id], /exams/run/[id]) intentionally live outside
 * the nav tree.
 *
 * `drawerAction: 'bridge'` marks a drawer entry (no path — it opens the AI
 * Bridge relay drawer instead of navigating). Route ids equal paths — that is
 * the stable key pinned shortcuts persist.
 */
import {
  BookOpenText,
  BookMarked,
  NotebookText,
  PenLine,
  Speech,
  TrendingUp,
  Settings2,
  DatabaseZap,
  LayoutGrid,
  FileCheck2,
  Sparkles,
  Dumbbell,
  Landmark,
  type LucideIcon,
} from 'lucide-react';

export type WingTone = 'cinnabar' | 'jade' | 'ochre' | 'indigo';

/** The four kinetic landmark elevations (SVG kinds in chrome/WingLandmarks.tsx). */
export type WingLandmarkKind = 'beijing' | 'suzhou' | 'huizhou' | 'xian';

export type NavWingRoute = {
  /** stable route id — same as path; the persisted pin key */
  id?: string;
  /** App Router path; omitted for drawer-only entries (drawerAction). */
  path?: string;
  zh: string;
  en: string;
  /** romanization for the palette's pinyin-insensitive matching */
  py?: string;
  /** palette aliases (english synonyms) */
  aliases?: string[];
  /** dense multi-pane route → the rail auto-collapses <1440px */
  dense?: boolean;
  /** 'bridge' → the AI Bridge relay drawer (灵枢), not a route. */
  drawerAction?: 'bridge';
  icon?: LucideIcon;
};

export type NavWing = {
  id: 'daily' | 'study' | 'practice' | 'system';
  zh: string;
  en: string;
  /** wing romanization (pinned-shortcut chips + palette) */
  py?: string;
  /** Bilingual regional plaque, e.g. 北京 · 四合院门楼 */
  city: string;
  tone: WingTone;
  landmark: WingLandmarkKind;
  routes: NavWingRoute[];
};

export const NAV_WINGS: readonly NavWing[] = [
  {
    id: 'daily',
    zh: '日常庭院',
    en: 'Daily Courtyard',
    py: 'rì cháng tíng yuàn',
    city: '北京 · 四合院门楼',
    tone: 'cinnabar',
    landmark: 'beijing',
    routes: [
      { path: '/', id: '/', zh: '书院总览', en: 'Dashboard', py: 'shū yuàn zǒng lǎn', icon: LayoutGrid, aliases: ['home', 'start', 'overview'] },
      { path: '/review', id: '/review', zh: '温故', en: 'Review', py: 'wēn gù', icon: BookMarked, aliases: ['srs', 'fsrs', 'flashcards', 'due', 'cards'], dense: true },
      { path: '/tutor', id: '/tutor', zh: '问师', en: 'AI Tutor', py: 'wèn shī', icon: Sparkles, aliases: ['ask', 'teach', 'chat', 'plan'] },
    ],
  },
  {
    id: 'study',
    zh: '经史阅览',
    en: 'Study & Reading',
    py: 'jīng shǐ yuè lǎn',
    city: '苏州 · 苏州亭园',
    tone: 'jade',
    landmark: 'suzhou',
    routes: [
      { path: '/learn', id: '/learn', zh: '经络课图', en: 'Learn Network', py: 'jīng luò kè tú', icon: BookOpenText, aliases: ['lessons', 'curriculum', 'network', 'studio'], dense: true },
      { path: '/reader', id: '/reader', zh: '阅卷', en: 'Reader', py: 'yuè juàn', icon: BookOpenText, aliases: ['passages', 'reading', 'text'], dense: true },
      { path: '/dictionary', id: '/dictionary', zh: '字海', en: 'Dictionary', py: 'zì hǎi', icon: BookOpenText, aliases: ['words', 'search', 'cedict', 'vocab'], dense: true },
      { path: '/notes', id: '/notes', zh: '藏书阁', en: 'Notes', py: 'cáng shū gé', icon: NotebookText, aliases: ['knowledge', 'clips', 'groups'], dense: true },
      { path: '/context', id: '/context', zh: '语境库', en: 'Context Studio', py: 'yǔ jìng kù', icon: DatabaseZap, aliases: ['import', 'export', 'history', 'pack', 'context'] },
    ],
  },
  {
    id: 'practice',
    zh: '演武修习',
    en: 'Practice & Studio',
    py: 'yǎn wǔ xiū xí',
    city: '徽州 · 徽派马头墙',
    tone: 'ochre',
    landmark: 'huizhou',
    routes: [
      { path: '/practice', id: '/practice', zh: '演练', en: 'Practice', py: 'yǎn liàn', icon: Dumbbell, aliases: ['drills', 'targeted', 'training'] },
      { path: '/handwriting', id: '/handwriting', zh: '书法台', en: 'Handwriting', py: 'shū fǎ tái', icon: PenLine, aliases: ['write', 'strokes', 'draw', 'lab'], dense: true },
      { path: '/handwriting/ocr', id: '/handwriting/ocr', zh: '拓印', en: 'Photo OCR', py: 'tà yìn', icon: PenLine, aliases: ['ocr', 'photo', 'scan'], dense: true },
      { path: '/speaking', id: '/speaking', zh: '音律', en: 'Speaking', py: 'yīn lǜ', icon: Speech, aliases: ['tones', 'pronounce', 'audio'] },
      { path: '/exams', id: '/exams', zh: '考场', en: 'Exams', py: 'kǎo chǎng', icon: FileCheck2, aliases: ['test', 'mock', 'certificate'] },
    ],
  },
  {
    id: 'system',
    zh: '器物枢纽',
    en: 'Progress & System',
    py: 'qì wù shū niǔ',
    city: '西安 · 长安阁楼',
    tone: 'indigo',
    landmark: 'xian',
    routes: [
      { path: '/progress', id: '/progress', zh: '考工记', en: 'Progress', py: 'kǎo gōng jì', icon: TrendingUp, aliases: ['stats', 'model', 'analytics'] },
      { zh: '灵枢', en: 'AI Bridge', drawerAction: 'bridge', icon: Sparkles },
      { path: '/settings', id: '/settings', zh: '工坊', en: 'Settings', py: 'gōng fāng', icon: Settings2, aliases: ['preferences', 'providers', 'data', 'workshop'] },
      { path: '/atlas', id: '/atlas', zh: '书院行图', en: 'Atlas', py: 'shū yuàn xíng tú', icon: Landmark, aliases: ['wings', 'buildings', 'map', 'courtyard'] },
    ],
  },
];

// ---------------------------------------------------------------------------
// Flattened pools + lookups (v5.5 heritage — used by atlas, rail, mobile nav)
// ---------------------------------------------------------------------------

/** All routes that navigate (drawer entries excluded), in wing order. */
export function wingRouteList(): { wing: NavWing; route: NavWingRoute }[] {
  return NAV_WINGS.flatMap((wing) =>
    wing.routes.filter((r) => r.path !== undefined).map((route) => ({ wing, route })),
  );
}

/** Flattened, de-duplicated path list (drawer entries excluded). */
export function wingPaths(): string[] {
  return NAV_WINGS.flatMap((w) => w.routes.flatMap((r) => (r.path ? [r.path] : [])));
}

/** Look up a route entry (and its wing) by exact path. */
export function findWingRoute(path: string): { wing: NavWing; route: NavWingRoute } | undefined {
  return wingRouteList().find(({ route }) => route.path === path);
}

// ---------------------------------------------------------------------------
// Pin palette pool (V5.8 §1.6/§1.7 — palette + pinned shortcuts)
// ---------------------------------------------------------------------------

/** Pin/palette route view — every navigable route with its icon resolved. */
export type WingRoute = {
  id: string;
  href: string;
  label: string;
  zh: string;
  py: string;
  icon: LucideIcon;
  aliases: string[];
  dense?: boolean;
};

/** Flat route pool in canonical order (rail, atlas, palette all share it). */
export const ALL_ROUTES: WingRoute[] = wingRouteList().map(({ route }) => ({
  id: route.id ?? (route.path as string),
  href: route.path as string,
  label: route.en,
  zh: route.zh,
  py: route.py ?? '',
  icon: route.icon ?? Sparkles,
  aliases: route.aliases ?? [],
  dense: route.dense,
}));

export const ROUTE_BY_ID: Map<string, WingRoute> = new Map(ALL_ROUTES.map((r) => [r.id, r]));

export function wingOf(routeId: string): NavWing | undefined {
  return NAV_WINGS.find((w) => w.routes.some((r) => r.id === routeId));
}

// ---------------------------------------------------------------------------
// Pinned shortcuts (V5.8 §1.6 — persisted in Dexie settings.pinnedRoutes)
// ---------------------------------------------------------------------------

/** Fresh-install defaults: the three highest-frequency workspaces. */
export const DEFAULT_PINNED: string[] = ['/review', '/reader', '/dictionary'];

/** Hard cap — the top-bar bar must stay one compact row. */
export const PINNED_MAX = 6;

/**
 * Validate + normalize a stored pinned list against the live route pool:
 * unknown ids dropped, duplicates removed, order canonicalized to the wing
 * order, capped at PINNED_MAX. An empty/undefined list falls back to defaults.
 */
export function normalizePinned(ids: string[] | undefined | null): string[] {
  if (!ids || ids.length === 0) return [...DEFAULT_PINNED];
  const known = new Set(ids.filter((id) => ROUTE_BY_ID.has(id)));
  const ordered = ALL_ROUTES.filter((r) => known.has(r.id)).map((r) => r.id);
  if (ordered.length === 0) return [...DEFAULT_PINNED];
  return ordered.slice(0, PINNED_MAX);
}

/**
 * Toggle one route's pin state. Returns the new list (already normalized):
 * pinned → unpinned (never below zero — unpinning everything is allowed and
 * renders the bar's empty hint), unpinned → pinned (unless at cap).
 */
export function togglePinned(pinned: string[], id: string): string[] {
  if (!ROUTE_BY_ID.has(id)) return normalizePinned(pinned);
  if (pinned.includes(id)) return normalizePinned(pinned.filter((p) => p !== id));
  if (pinned.length >= PINNED_MAX) return normalizePinned(pinned);
  return normalizePinned([...pinned, id]);
}
