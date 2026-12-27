/**
 * HANZI LAB — deterministic graph pre-clustering (curriculum expansion §4.1).
 *
 * The application owns clustering; AI only proposes the grouping. This module
 * pre-clusters learner items into teachable families using three signals:
 *   (a) shared first/last constituent hanzi — morphological families,
 *   (b) HSK band proximity — same band ± 1 (bands come from the hskTracks pack
 *       or the item's own hsk band),
 *   (c) state similarity — items in the same learner state study together.
 *
 * Deterministic by construction: items are processed in sorted natural-key
 * order, unions are capped (no cluster exceeds 8 items), and output ordering
 * is weak-first. No randomness, no Date, no network — identical input always
 * yields identical clusters.
 */
import type { HskTrackRow, LearnerItem, LearnerState } from '@/lib/domain/types';
import { runViaApi } from '@/lib/aibridge/bridge';
import type { StagedChangeset, TaskRequest } from '@/lib/aibridge/types';

export type ClusterItem = {
  type: 'word' | 'character';
  key: string;
  hsk?: number;
  state: LearnerState;
};

export type ClusterSummary = {
  key: string;
  items: ClusterItem[];
  signals: string[];
};

/** Hard cap so one family never swallows the whole syllabus band. */
const MAX_CLUSTER = 8;

const STRONG_STATES: ReadonlySet<LearnerState> = new Set(['mastered', 'familiar', 'dormant']);

function isWeak(state: LearnerState): boolean {
  return !STRONG_STATES.has(state);
}

function naturalKey(type: string, key: string): string {
  return `${type}:${key}`;
}

// ---------------------------------------------------------------------------
// Union-find with a size cap
// ---------------------------------------------------------------------------
class UnionFind {
  private parent = new Map<string, string>();
  private size = new Map<string, number>();

  find(x: string): string {
    const p = this.parent.get(x);
    if (p === undefined || p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }

  /** Union two keys; returns false when the cap would be exceeded. */
  union(a: string, b: string, cap: number): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return true; // already one family — the signal still holds
    const sa = this.size.get(ra) ?? 1;
    const sb = this.size.get(rb) ?? 1;
    if (sa + sb > cap) return false;
    // deterministically attach the smaller root under the larger; ties by key
    if (sa > sb || (sa === sb && ra < rb)) {
      this.parent.set(rb, ra);
      this.size.set(ra, sa + sb);
    } else {
      this.parent.set(ra, rb);
      this.size.set(rb, sa + sb);
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// preCluster — the deterministic pre-clustering pass
// ---------------------------------------------------------------------------
export function preCluster(learnerItems: LearnerItem[], hskTracks: HskTrackRow[]): ClusterSummary[] {
  // Only words and characters cluster: grammar pattern keys are not hanzi
  // strings, so morphological/band signals do not apply to them.
  const clusterable = learnerItems
    .filter((it) => (it.type === 'word' || it.type === 'character') && it.key.length > 0)
    .map<ClusterItem>((it) => ({
      // the filter above guarantees word/character; grammar cannot appear here
      type: it.type === 'character' ? 'character' : 'word',
      key: it.key,
      hsk: it.hsk,
      state: it.dimensions.overall?.state ?? 'unseen',
    }))
    // deterministic processing order (code-unit compare is stable)
    .sort((a, b) => (a.key === b.key ? (a.type === b.type ? 0 : a.type < b.type ? -1 : 1) : a.key < b.key ? -1 : 1));

  if (clusterable.length === 0) return [];

  // HSK band lookup: item.hsk wins, hskTracks rows fill the gaps.
  const bandByWord = new Map<string, number>();
  for (const row of hskTracks) {
    if (!bandByWord.has(row.word)) bandByWord.set(row.word, row.band);
  }
  const bandOf = (it: ClusterItem): number | undefined => it.hsk ?? bandByWord.get(it.key);

  const uf = new UnionFind();
  const ids = clusterable.map((it) => naturalKey(it.type, it.key));
  for (const id of ids) uf.find(id);

  // ---- (a) morphological families: shared first / last constituent hanzi ----
  const byFirst = new Map<string, ClusterItem[]>();
  const byLast = new Map<string, ClusterItem[]>();
  for (const it of clusterable) {
    const chars = Array.from(it.key);
    const first = chars[0];
    const last = chars[chars.length - 1];
    if (first !== undefined) {
      const g = byFirst.get(first) ?? [];
      g.push(it);
      byFirst.set(first, g);
    }
    if (last !== undefined && last !== first) {
      const g = byLast.get(last) ?? [];
      g.push(it);
      byLast.set(last, g);
    }
  }
  const chainUnion = (group: ClusterItem[]) => {
    for (let i = 1; i < group.length; i++) {
      uf.union(naturalKey(group[0].type, group[0].key), naturalKey(group[i].type, group[i].key), MAX_CLUSTER);
    }
  };
  for (const group of [...byFirst.values(), ...byLast.values()]) chainUnion(group);

  // ---- (b) HSK band proximity: same band ± 1 ----
  const byBand = new Map<number, ClusterItem[]>();
  for (const it of clusterable) {
    const band = bandOf(it);
    if (band === undefined) continue;
    const g = byBand.get(band) ?? [];
    g.push(it);
    byBand.set(band, g);
  }
  const bands = [...byBand.keys()].sort((a, b) => a - b);
  for (const band of bands) {
    const same = byBand.get(band) ?? [];
    // same band items study together
    for (let i = 1; i < same.length; i++) {
      uf.union(naturalKey(same[0].type, same[0].key), naturalKey(same[i].type, same[i].key), MAX_CLUSTER);
    }
    // adjacent band (±1) items cluster when there is room
    const next = byBand.get(band + 1) ?? [];
    if (next.length) {
      const pair = Math.min(same.length, next.length, 4);
      for (let i = 0; i < pair; i++) {
        uf.union(naturalKey(same[i].type, same[i].key), naturalKey(next[i].type, next[i].key), MAX_CLUSTER);
      }
    }
  }

  // ---- (c) state similarity: learning items together ----
  const byState = new Map<LearnerState, ClusterItem[]>();
  for (const it of clusterable) {
    const g = byState.get(it.state) ?? [];
    g.push(it);
    byState.set(it.state, g);
  }
  for (const state of ['learning', 'encountered'] as const) {
    const group = byState.get(state);
    if (!group) continue;
    for (let i = 1; i < group.length; i++) {
      uf.union(naturalKey(group[0].type, group[0].key), naturalKey(group[i].type, group[i].key), MAX_CLUSTER);
    }
  }

  // ---- collect clusters + derive signals from actual membership ----
  const groups = new Map<string, ClusterItem[]>();
  for (const it of clusterable) {
    const root = uf.find(naturalKey(it.type, it.key));
    const g = groups.get(root) ?? [];
    g.push(it);
    groups.set(root, g);
  }
  const summaries: ClusterSummary[] = [];
  for (const items of groups.values()) {
    // signals: (a) shared constituent hanzi
    const charCount = new Map<string, number>();
    for (const it of items) {
      const chars = Array.from(it.key);
      for (const c of new Set([chars[0], chars[chars.length - 1]])) {
        if (c !== undefined) charCount.set(c, (charCount.get(c) ?? 0) + 1);
      }
    }
    const familyChars = [...charCount.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => (a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : b[1] - a[1]))
      .slice(0, 3)
      .map(([c, n]) => `${c} (${n} items share it)`);

    // signals: (b) HSK band proximity
    const bandsOf = items.map((it) => bandOf(it)).filter((b): b is number => b !== undefined);
    let bandSignal: string;
    if (bandsOf.length === 0) {
      bandSignal = 'no HSK band data';
    } else {
      const lo = Math.min(...bandsOf);
      const hi = Math.max(...bandsOf);
      bandSignal = lo === hi ? `HSK band ${lo} — same band` : hi - lo <= 1 ? `HSK bands ${lo}–${hi} — band ±1 proximity` : `HSK bands ${lo}–${hi} (spread)`;
    }

    // signals: (c) state similarity
    const stateCounts = new Map<LearnerState, number>();
    for (const it of items) stateCounts.set(it.state, (stateCounts.get(it.state) ?? 0) + 1);
    const stateParts = [...stateCounts.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([s, n]) => `${n} ${s}`);

    const signals: string[] = [];
    if (familyChars.length) signals.push(`morphological family: ${familyChars.join(', ')}`);
    signals.push(bandSignal);
    signals.push(`states: ${stateParts.join(' · ')}`);

    // deterministic cluster key: smallest member natural key
    const memberIds = items.map((it) => naturalKey(it.type, it.key)).sort();
    const minId = `cluster:${memberIds[0] ?? 'none'}`;

    summaries.push({ key: minId, items, signals });
  }

  // weak-first ordering: clusters containing learning/encountered/unseen items
  // rank above all-strong clusters; then bigger families first; then key asc.
  const rank = (c: ClusterSummary): [number, number, string] => [
    -c.items.filter((i) => isWeak(i.state)).length,
    -c.items.length,
    c.key,
  ];
  return summaries.sort((a, b) => {
    const [wa, sa, ka] = rank(a);
    const [wb, sb, kb] = rank(b);
    return wa !== wb ? wa - wb : sa !== sb ? sa - sb : ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

// ---------------------------------------------------------------------------
// requestGroupingFromAI — Mode B first, Mode A fallback
// ---------------------------------------------------------------------------

export type GroupingRequestResult = {
  /** 'api-staged' — the server adapter returned + Zod-validated + STAGED an artifact. */
  mode: 'api-staged' | 'manual-fallback';
  /** The full request — hand to the Bridge drawer (Mode A) when fallback. */
  request: TaskRequest;
  changeset?: StagedChangeset;
  issues: string[];
};

/**
 * Build the curriculum-grouping TaskRequest from the deterministic clusters
 * and try Mode B (server adapter). On 503 / no key / any failure the request
 * comes back untouched for the caller to open the manual Bridge drawer —
 * Mode A is always available.
 */
export async function requestGroupingFromAI(
  clusters: ClusterSummary[],
  opts: { spendCapUsd?: number; intent?: string } = {},
): Promise<GroupingRequestResult> {
  const weakItems = clusters
    .flatMap((c) => c.items)
    .filter((i) => isWeak(i.state))
    .slice(0, 24)
    .map((i) => ({ word: i.key, dimension: 'overall', state: i.state }));

  const request: TaskRequest = {
    task: 'curriculum-grouping',
    intent: opts.intent ?? 'Group my weak and related items into teachable curriculum modules',
    context: {
      version: 1,
      weakItems,
    },
    params: {
      clusterSummary: clusters.slice(0, 12).map((c) => ({
        key: c.key,
        items: c.items.map((i) => i.key),
        signals: c.signals,
      })),
    },
  };

  const api = await runViaApi(request, { spendCapUsd: opts.spendCapUsd });
  if (api.ok && api.changeset) {
    return { mode: 'api-staged', request, changeset: api.changeset, issues: api.issues };
  }
  // 503 (provider_not_configured) / network / validation — Mode A fallback.
  return { mode: 'manual-fallback', request, issues: api.issues };
}
