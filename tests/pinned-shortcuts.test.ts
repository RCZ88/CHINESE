/**
 * V5.8 §1.6 — NAV_WINGS single source + Pinned Shortcuts persistence.
 *
 *  - every navigable route exists exactly once across the four wings
 *    (the rail, the Atlas cards and the Ctrl+K pool all derive from it)
 *  - pinned routes: validate / dedupe / cap / canonical order
 *  - persistence round-trips through the real Dexie settings table
 *    (fake-indexeddb) — the exact path the Atlas pin buttons use
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db, getSetting, saveSetting } from '@/lib/db/db';
import {
  ALL_ROUTES,
  DEFAULT_PINNED,
  NAV_WINGS,
  PINNED_MAX,
  ROUTE_BY_ID,
  normalizePinned,
  togglePinned,
  wingOf,
} from '@/lib/nav/wings';

describe('NAV_WINGS — single source of navigation', () => {
  it('has exactly four regional wings with the studio ids', () => {
    expect(NAV_WINGS.map((w) => w.id)).toEqual(['daily', 'study', 'practice', 'system']);
    for (const wing of NAV_WINGS) {
      expect(wing.zh.length).toBeGreaterThan(0);
      expect(wing.en.length).toBeGreaterThan(0);
      expect(wing.en.length).toBeGreaterThan(0);
      expect(wing.routes.length).toBeGreaterThanOrEqual(2);
      expect((wing.py ?? '').length).toBeGreaterThan(0);
    }
  });

  it('every route id equals its href (the stable persisted pin key)', () => {
    for (const route of ALL_ROUTES) {
      expect(route.id).toBe(route.href);
      expect(ROUTE_BY_ID.get(route.id)).toBeDefined();
    }
  });

  it('route ids are unique — no page appears in two wings (no duplicate nav)', () => {
    const ids = ALL_ROUTES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every expected page is covered exactly once', () => {
    const hrefs = new Set(ALL_ROUTES.map((r) => r.href));
    for (const expected of [
      '/',
      '/atlas',
      '/review',
      '/tutor',
      '/learn',
      '/reader',
      '/dictionary',
      '/notes',
      '/context',
      '/practice',
      '/handwriting',
      '/handwriting/ocr',
      '/speaking',
      '/exams',
      '/progress',
      '/settings',
    ]) {
      expect(hrefs.has(expected), `missing route ${expected}`).toBe(true);
    }
  });

  it('wingOf resolves the owning wing for a route id', () => {
    expect(wingOf('/review')?.id).toBe('daily');
    expect(wingOf('/dictionary')?.id).toBe('study');
    expect(wingOf('/exams')?.id).toBe('practice');
    expect(wingOf('/settings')?.id).toBe('system');
    expect(wingOf('/nope')).toBeUndefined();
  });
});

describe('normalizePinned / togglePinned — the pin algebra', () => {
  it('undefined / empty falls back to the defaults', () => {
    expect(normalizePinned(undefined)).toEqual(DEFAULT_PINNED);
    expect(normalizePinned(null)).toEqual(DEFAULT_PINNED);
    expect(normalizePinned([])).toEqual(DEFAULT_PINNED);
  });

  it('drops unknown route ids and canonicalizes order', () => {
    expect(normalizePinned(['/dictionary', '/not-a-page', '/review'])).toEqual(['/review', '/dictionary']);
  });

  it('togglePinned adds then removes a route (round-trip)', () => {
    const start = ['/review', '/reader'];
    const withPin = togglePinned(start, '/tutor');
    expect(withPin).toContain('/tutor');
    const withoutPin = togglePinned(withPin, '/tutor');
    expect(withoutPin).not.toContain('/tutor');
    expect(withoutPin).toEqual(normalizePinned(start));
  });

  it('never duplicates and never exceeds the cap', () => {
    let pinned: string[] = [];
    for (const route of ALL_ROUTES) {
      pinned = togglePinned(pinned, route.id);
    }
    expect(new Set(pinned).size).toBe(pinned.length);
    expect(pinned.length).toBeLessThanOrEqual(PINNED_MAX);
    // and unpinning everything yields the empty state (bar shows its hint)
    let emptied = [...pinned];
    for (const id of [...pinned]) emptied = togglePinned(emptied, id);
    expect(emptied).toEqual(DEFAULT_PINNED); // empty → defaults per normalizePinned
  });

  it('ignores toggles for unknown routes', () => {
    expect(togglePinned(['/review'], '/nope')).toEqual(['/review']);
  });
});

describe('pinned shortcuts persistence (Dexie settings)', () => {
  beforeEach(async () => {
    await db.settings.clear();
  });

  it('round-trips a pinned list through saveSetting/getSetting unchanged', async () => {
    await saveSetting({ pinnedRoutes: ['/review', '/reader', '/dictionary'] });
    const settings = await getSetting();
    expect(settings.pinnedRoutes).toEqual(['/review', '/reader', '/dictionary']);
  });

  it('unpinning removes exactly one entry and persists', async () => {
    await saveSetting({ pinnedRoutes: ['/review', '/reader'] });
    const before = await getSetting();
    const next = togglePinned(before.pinnedRoutes ?? [], '/reader');
    await saveSetting({ pinnedRoutes: next });
    const after = await getSetting();
    expect(after.pinnedRoutes).toEqual(['/review']);
  });

  it('pinning persists a new entry the way the Atlas wing button does', async () => {
    await saveSetting({ pinnedRoutes: DEFAULT_PINNED });
    const before = await getSetting();
    await saveSetting({ pinnedRoutes: togglePinned(before.pinnedRoutes ?? [], '/atlas') });
    const after = await getSetting();
    expect(after.pinnedRoutes).toContain('/atlas');
  });

  it('motion/frontPinyin/autoSideDict settings fields persist too (additive V5.8 prefs)', async () => {
    await saveSetting({ motionOn: false, frontPinyin: true, autoSideDict: true, tourDone: true });
    const settings = await getSetting();
    expect(settings.motionOn).toBe(false);
    expect(settings.frontPinyin).toBe(true);
    expect(settings.autoSideDict).toBe(true);
    expect(settings.tourDone).toBe(true);
  });
});
