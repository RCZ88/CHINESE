/**
 * NAV_WINGS guard — the navigation single source of truth must stay honest.
 *
 *  1. Zero duplicate paths across the flattened wing route list.
 *  2. Every non-dynamic page route under src/app/(app) is covered exactly
 *     once (expected list hardcoded from the directory listing; dynamic
 *     segments like /learn/[id] and /exams/run/[id] are sub-pages and are
 *     excluded). Drawer-only entries (drawerAction: 'bridge') carry no path
 *     and are excluded from path checks.
 *  3. Bilingual labels carry no internal spec jargon.
 */
import { describe, expect, it } from 'vitest';
import { NAV_WINGS, wingPaths } from '@/lib/nav/wings';

/** App Router page routes under src/app/(app), read from the directory
 *  (page.tsx files; dynamic [id] segments excluded). */
const EXPECTED_APP_ROUTES = [
  '/',
  '/atlas',
  '/context',
  '/dictionary',
  '/exams',
  '/handwriting',
  '/handwriting/ocr',
  '/learn',
  '/notes',
  '/practice',
  '/progress',
  '/reader',
  '/review',
  '/settings',
  '/speaking',
  '/tutor',
] as const;

describe('NAV_WINGS single source of truth', () => {
  it('has zero duplicate paths across all wings', () => {
    const paths = wingPaths();
    const dupes = paths.filter((p, i) => paths.indexOf(p) !== i);
    expect(dupes, `duplicate nav paths: ${dupes.join(', ')}`).toEqual([]);
  });

  it('covers every non-dynamic (app) page route exactly once', () => {
    const paths = wingPaths();
    const missing = EXPECTED_APP_ROUTES.filter((r) => !paths.includes(r));
    const extra = paths.filter((p) => !EXPECTED_APP_ROUTES.includes(p as (typeof EXPECTED_APP_ROUTES)[number]));
    expect(missing, `routes missing from NAV_WINGS: ${missing.join(', ')}`).toEqual([]);
    expect(extra, `routes in NAV_WINGS but not real pages: ${extra.join(', ')}`).toEqual([]);
    expect(paths).toHaveLength(EXPECTED_APP_ROUTES.length);
  });

  it('excludes drawer entries from the path list but keeps them queryable', () => {
    // the AI Bridge drawer entry has no path — it must never leak into paths
    const bridgeEntries = NAV_WINGS.flatMap((w) => w.routes).filter((r) => r.drawerAction === 'bridge');
    expect(bridgeEntries.length).toBe(1);
    expect(bridgeEntries[0].path).toBeUndefined();
    expect(wingPaths().includes(undefined as unknown as string)).toBe(false);
  });

  it('contains four wings — one landmark per wing, one tone per wing', () => {
    expect(NAV_WINGS.map((w) => w.id)).toEqual(['daily', 'study', 'practice', 'system']);
    const landmarks = NAV_WINGS.map((w) => w.landmark);
    expect(new Set(landmarks).size).toBe(4);
    expect(new Set(NAV_WINGS.map((w) => w.tone)).size).toBe(4);
  });
});

describe('NAV_WINGS labels carry no internal spec jargon', () => {
  const FORBIDDEN = /TIER|FOCUS|SCHEMA|CHANGESET|tier |focus |schema /i;

  const labels: { where: string; label: string }[] = NAV_WINGS.flatMap((w) => [
    { where: `wing ${w.id} zh`, label: w.zh },
    { where: `wing ${w.id} en`, label: w.en },
    { where: `wing ${w.id} city`, label: w.city },
    ...w.routes.map((r) => [
      { where: `wing ${w.id} route ${r.en} zh`, label: r.zh },
      { where: `wing ${w.id} route ${r.en} en`, label: r.en },
    ]),
  ]).flat();

  it('never leaks TIER/FOCUS/SCHEMA/CHANGESET into zh/en/city labels', () => {
    const offenders = labels.filter((l) => FORBIDDEN.test(l.label));
    expect(
      offenders.map((o) => `${o.where}: "${o.label}"`),
      'internal spec jargon found in labels',
    ).toEqual([]);
  });
});
