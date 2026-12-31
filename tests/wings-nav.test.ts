/**
 * V5.8 §1.1 / §1.4 — WingLandmarks dioramas.
 *
 * The four 2.5D dioramas must coexist on one page with ZERO DOM id
 * collisions: every SVG id (defs + rig targets) is strictly prefixed
 * bj- / sz- / hz- / xa-. Also pins the structural contract: 3 depth planes
 * per diorama, the rig target elements present (doors, moon gate, lamp,
 * bells, armillary), and the compact wing-route-row markup of the atlas
 * cards.
 */
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';

// HanziChrome calls useRouter() at render — static markup tests only need a
// stubbed router, never a mounted app router.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/',
  useParams: () => ({}),
}));
import * as ReactDOMServer from 'react-dom/server';
import { WingDiorama, WingCard } from '@/components/art/WingLandmarks';
import { NAV_WINGS } from '@/lib/nav/wings';

const h = React.createElement;

function render(el: React.ReactElement): string {
  return ReactDOMServer.renderToStaticMarkup(el);
}

/** every id="..." attribute in a static render */
function idsOf(markup: string): string[] {
  return [...markup.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
}

const PREFIXES = ['bj-', 'sz-', 'hz-', 'xa-'] as const;
const WING_IDS = ['beijing', 'suzhou', 'huizhou', 'xian'] as const;

describe('diorama SVG id discipline (zero DOM id collisions)', () => {
  const markups = WING_IDS.map((wing) => render(h(WingDiorama, { wing })));

  it('every id is strictly prefixed with its wing token', () => {
    const prefixByWing: Record<string, string> = {
      beijing: 'bj-',
      suzhou: 'sz-',
      huizhou: 'hz-',
      xian: 'xa-',
    };
    for (let i = 0; i < WING_IDS.length; i++) {
      const ids = idsOf(markups[i]);
      expect(ids.length).toBeGreaterThan(4);
      for (const id of ids) {
        expect(id.startsWith(prefixByWing[WING_IDS[i]]), `${WING_IDS[i]} has unprefixed id "${id}"`).toBe(true);
      }
    }
  });

  it('no id repeats across the four dioramas (they render side by side)', () => {
    const all = markups.flatMap(idsOf);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('diorama structure — 3 depth planes + rig targets', () => {
  it('beijing carries the 3 planes, articulated doors, beam and twin lanterns', () => {
    const m = render(h(WingDiorama, { wing: 'beijing' }));
    expect((m.match(/data-depth=/g) ?? []).length).toBe(3);
    for (const id of ['bj-door-left', 'bj-door-right', 'bj-light-beam', 'bj-lantern-l', 'bj-lantern-r', 'bj-mist']) {
      expect(m).toContain(`id="${id}"`);
    }
  });

  it('suzhou carries the counter-parallax moon gate, ripples, bamboo and lotus', () => {
    const m = render(h(WingDiorama, { wing: 'suzhou' }));
    expect((m.match(/data-depth=/g) ?? []).length).toBe(3);
    for (const id of ['sz-inner-scene', 'sz-moongate-clip', 'sz-ripple-1', 'sz-ripple-2', 'sz-bamboo', 'sz-lotus']) {
      expect(m).toContain(`id="${id}"`);
    }
  });

  it('huizhou carries the 5-step gable, scholar lamp, corner lantern and petals', () => {
    const m = render(h(WingDiorama, { wing: 'huizhou' }));
    expect((m.match(/data-depth=/g) ?? []).length).toBe(3);
    for (const id of ['hz-window-glow', 'hz-lantern', 'hz-petal-1', 'hz-petal-2', 'hz-petal-3', 'hz-petal-4']) {
      expect(m).toContain(`id="${id}"`);
    }
  });

  it("xian carries the 3-tier pagoda, 4 wind-bells and the counter-rotating armillary", () => {
    const m = render(h(WingDiorama, { wing: 'xian' }));
    expect((m.match(/data-depth=/g) ?? []).length).toBe(3);
    for (const id of ['xa-beacon-1', 'xa-beacon-2', 'xa-beacon-3', 'xa-bell-1', 'xa-bell-2', 'xa-bell-3', 'xa-bell-4', 'xa-arm-outer', 'xa-arm-inner']) {
      expect(m).toContain(`id="${id}"`);
    }
  });
});

describe('WingCard — atlas card markup', () => {
  it('renders the compact route rows with inline pin toggles for every wing route', () => {
    const wing = NAV_WINGS[0];
    const m = render(
      h(WingCard, { wing, pinned: ['/review'], onTogglePin: () => undefined, activeHref: '/review' }),
    );
    for (const route of wing.routes) {
      expect(m).toContain(route.path as string);
      expect(m).toContain(route.zh);
    }
    // pinned review shows the Pinned state; unpinned show Pin
    expect(m).toContain('Pinned');
    expect(m).toContain('aria-pressed');
    // compact rows use the wing-route-row class (the anti-spacing regression)
    expect((m.match(/wing-route-row/g) ?? []).length).toBeGreaterThanOrEqual(wing.routes.length);
  });

  it('marks the active route row', () => {
    const m = render(h(WingCard, { wing: NAV_WINGS[0], pinned: [], onTogglePin: () => undefined, activeHref: '/' }));
    expect(m).toContain('is-active');
  });
});
