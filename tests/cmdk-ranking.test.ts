/**
 * V5.8 §1.7 — Ctrl+K navigation-first ranking.
 *
 * The contract: while typing, Pages & Navigation (页面导航) is ALWAYS the
 * first rendered group and the best page match sits at overall index 0,
 * above any vocabulary / grammar / note result. These tests pin the pure
 * ranking module the palette renders from.
 */
import { describe, it, expect } from 'vitest';
import { rankNavResults, navGroupItems, normalizeSearchText } from '@/lib/nav/paletteSearch';
import { ALL_ROUTES, ROUTE_BY_ID } from '@/lib/nav/wings';

describe('rankNavResults — pages match first', () => {
  it('typing "rev" ranks the Review page at index 0 (above vocabulary results)', () => {
    const ranked = rankNavResults('rev');
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].route.href).toBe('/review');
    expect(ranked[0].route.label).toBe('Review');
  });

  it('typing "dic" ranks the Dictionary page at index 0', () => {
    const ranked = rankNavResults('dic');
    expect(ranked[0].route.href).toBe('/dictionary');
  });

  it('matches pinyin (spaces and diacritics insensitive): "zihai" → Dictionary, "wenggu" → Review', () => {
    expect(rankNavResults('zihai')[0].route.href).toBe('/dictionary');
    expect(rankNavResults('wēn gù')[0].route.href).toBe('/review');
  });

  it('matches the Chinese title: "字海" → Dictionary, "书法台" → Handwriting', () => {
    expect(rankNavResults('字海')[0].route.href).toBe('/dictionary');
    expect(rankNavResults('书法台')[0].route.href).toBe('/handwriting');
  });

  it('matches route aliases: "srs" → Review, "cedict" → Dictionary', () => {
    expect(rankNavResults('srs')[0].route.href).toBe('/review');
    expect(rankNavResults('cedict')[0].route.href).toBe('/dictionary');
  });

  it('exact label beats prefix beats substring (score ordering)', () => {
    const ranked = rankNavResults('progress');
    expect(ranked[0].route.href).toBe('/progress');
    // every hit is actually relevant (no junk above the exact match)
    for (const hit of ranked) {
      const r = hit.route;
      const relevant =
        r.label.toLowerCase().includes('progress') ||
        normalizeSearchText(r.py).includes('progress') ||
        r.aliases.some((a) => a.includes('progress'));
      expect(relevant).toBe(true);
    }
  });

  it('blank / whitespace queries return EVERY route in canonical order (palette never strands navigation)', () => {
    expect(rankNavResults('')).toHaveLength(ALL_ROUTES.length);
    expect(rankNavResults('   ')[0].route.href).toBe('/');
    // canonical order matches the wing/route declaration order
    const blank = rankNavResults('').map((h) => h.route.href);
    expect(blank).toEqual(ALL_ROUTES.map((r) => r.href));
  });

  it('a nonsense query returns zero pages (the palette then falls back to the full list)', () => {
    expect(rankNavResults('zzzzqqq')).toHaveLength(0);
    // navGroupItems is the renderer contract: never empty
    expect(navGroupItems('zzzzqqq')).toHaveLength(ALL_ROUTES.length);
  });

  it('every route is findable by its own English label', () => {
    for (const route of ALL_ROUTES) {
      const first = rankNavResults(route.label.toLowerCase())[0];
      expect(first?.route.href).toBe(route.href);
    }
  });
});

describe('navGroupItems — the pages group is always renderable', () => {
  it('returns the ranked matches while typing', () => {
    const items = navGroupItems('read');
    expect(items.map((r) => r.href)).toContain('/reader');
    expect(items[0].href).toBe('/reader'); // "read" prefix-matches Reader first
  });

  it('exposes zh + pinyin + aliases for cmdk item values (keyboard-first)', () => {
    const review = ROUTE_BY_ID.get('/review');
    expect(review?.zh).toBe('温故');
    expect(review?.py).toContain('wēn');
    expect(review?.aliases.length).toBeGreaterThan(0);
  });
});
