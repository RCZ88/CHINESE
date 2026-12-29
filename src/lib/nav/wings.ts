/**
 * NAV_WINGS — the V5 single source of truth for app navigation.
 *
 * ONE config drives ALL THREE navigation surfaces:
 *   · /atlas  书院行图 — the V2/V3 Courtyard Atlas 2×2 wing cards
 *   · the classic desktop Sidebar rail (wing-grouped sections)
 *   · the mobile bottom nav + "More" drawer
 *
 * Wing = one pan-Chinese architectural landmark housing a category of halls;
 * routes = the actual App Router page segments under src/app/(app). Every
 * non-dynamic page route must appear EXACTLY ONCE in the flattened path list
 * (guarded by tests/nav-wings.test.ts). Dynamic sub-pages (e.g. /learn/[id],
 * /exams/run/[id]) intentionally live outside the nav tree.
 *
 * `drawerAction: 'bridge'` marks a drawer entry (no path — it opens the AI
 * Bridge relay drawer instead of navigating).
 */

export type WingTone = 'cinnabar' | 'jade' | 'ochre' | 'indigo';

/** The four kinetic landmark elevations (SVG kinds in WingLandmarks.tsx). */
export type WingLandmarkKind = 'beijing' | 'suzhou' | 'huizhou' | 'xian';

export type NavWingRoute = {
  /** App Router path; omitted for drawer-only entries (drawerAction). */
  path?: string;
  zh: string;
  en: string;
  /** 'bridge' → the AI Bridge relay drawer (灵枢), not a route. */
  drawerAction?: 'bridge';
};

export type NavWing = {
  id: 'daily' | 'study' | 'practice' | 'system';
  zh: string;
  en: string;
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
    city: '北京 · 四合院门楼',
    tone: 'cinnabar',
    landmark: 'beijing',
    routes: [
      { path: '/', zh: '书院总览', en: 'Dashboard' },
      { path: '/review', zh: '温故', en: 'Review' },
      { path: '/tutor', zh: '问师', en: 'AI Tutor' },
    ],
  },
  {
    id: 'study',
    zh: '经史阅览',
    en: 'Study & Reading',
    city: '苏州 · 苏州亭园',
    tone: 'jade',
    landmark: 'suzhou',
    routes: [
      { path: '/learn', zh: '经络课图', en: 'Learn Network' },
      { path: '/reader', zh: '阅卷', en: 'Reader' },
      { path: '/dictionary', zh: '字海', en: 'Dictionary' },
      { path: '/notes', zh: '藏书阁', en: 'Notes' },
      { path: '/context', zh: '语境库', en: 'Context Studio' },
    ],
  },
  {
    id: 'practice',
    zh: '演武修习',
    en: 'Practice & Studio',
    city: '徽州 · 徽派马头墙',
    tone: 'ochre',
    landmark: 'huizhou',
    routes: [
      { path: '/practice', zh: '演练', en: 'Practice' },
      { path: '/handwriting', zh: '书法台', en: 'Handwriting' },
      { path: '/handwriting/ocr', zh: '拓印', en: 'Photo OCR' },
      { path: '/speaking', zh: '音律', en: 'Speaking' },
      { path: '/exams', zh: '考场', en: 'Exams' },
    ],
  },
  {
    id: 'system',
    zh: '器物枢纽',
    en: 'Progress & System',
    city: '西安 · 长安阁楼',
    tone: 'indigo',
    landmark: 'xian',
    routes: [
      { path: '/progress', zh: '考工记', en: 'Progress' },
      { zh: '灵枢', en: 'AI Bridge', drawerAction: 'bridge' },
      { path: '/settings', zh: '工坊', en: 'Settings' },
      { path: '/atlas', zh: '书院行图', en: 'Atlas' },
    ],
  },
];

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
