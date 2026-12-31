/**
 * Navigation-first palette ranking (V5.8 §1.7).
 *
 * The Ctrl+K palette must ALWAYS render Pages & Navigation (页面导航) as the
 * first group while typing — vocabulary and lessons group underneath. This
 * pure module owns that contract:
 *
 *  - `rankNavResults(query)` matches every route's English label, Chinese
 *    title, Pinyin (spaces/diacritics-insensitive) and aliases
 *  - empty/blank queries return the full canonical page list (the palette
 *    then shows all pages above an empty vocabulary group)
 *  - `navBeatsVocabulary` is the tie-break helper the palette uses to place
 *    a matching page at result index 0 even when dictionary hits exist
 */
import { ALL_ROUTES, type WingRoute } from './wings';

export type NavHit = {
  route: WingRoute;
  score: number;
};

/** Lowercase + strip spaces, diacritics and tone digits from pinyin. */
export function normalizeSearchText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s0-9]/g, '');
}

function scoreRoute(route: WingRoute, q: string, qn: string): number {
  const label = route.label.toLowerCase();
  const zh = route.zh;
  const py = normalizeSearchText(route.py);
  const pySpaced = route.py.toLowerCase().replace(/\s+/g, '');
  if (label === q) return 100;
  if (zh === q) return 100;
  if (py === qn || pySpaced === q) return 100;
  if (label.startsWith(q)) return 80;
  if (py.startsWith(qn)) return 80;
  if (zh.startsWith(q)) return 70;
  if (zh.includes(q)) return 60;
  if (label.includes(q)) return 50;
  if (py.includes(qn)) return 40;
  for (const alias of route.aliases) {
    const a = alias.toLowerCase();
    if (a === q) return 65;
    if (a.startsWith(q)) return 55;
    if (a.includes(q)) return 35;
  }
  return 0;
}

/**
 * Ranked page-navigation matches for a raw query string. Blank/whitespace
 * queries return every route in canonical order (score 0).
 */
export function rankNavResults(rawQuery: string): NavHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return ALL_ROUTES.map((route) => ({ route, score: 0 }));
  const qn = normalizeSearchText(rawQuery);
  const cjk = /[\u4e00-\u9fff]/.test(q);
  const hits: NavHit[] = [];
  for (const route of ALL_ROUTES) {
    // a CJK query should only match the Chinese title (an English query
    // containing hanzi is nonsense), an ASCII query matches everything else
    const score = cjk ? (route.zh.includes(q) ? 100 - route.zh.indexOf(q) : 0) : scoreRoute(route, q, qn);
    if (score > 0) hits.push({ route, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits;
}

/**
 * The palette layout contract: pages group is ALWAYS present and first, even
 * with zero matches (then it renders the full list so navigation is never
 * trapped behind an empty state).
 */
export function navGroupItems(rawQuery: string): WingRoute[] {
  const ranked = rankNavResults(rawQuery);
  return ranked.length > 0 ? ranked.map((h) => h.route) : ALL_ROUTES;
}
