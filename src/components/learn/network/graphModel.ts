/**
 * HANZI LAB v5 — Pure view-model for the /learn Lesson Explorer (WS-1 · S2).
 *
 * Status mapping, edge encoding, source badges, filters, topological layering
 * and the deterministic network layout. NO Dexie, NO React: every function
 * here is pure and deterministic — identical data renders an identical graph
 * (the tests assert this). Components import these; tests import these.
 */
import { LESSON_DIFFICULTY_LABELS, LESSON_RELATION_LABELS } from '@/lib/domain/types';
import type {
  CurriculumChapterRow,
  CurriculumNodeRow,
  LessonDifficulty,
  LessonProgressRow,
  LessonRelationRow,
  LessonRelationType,
  LessonRow,
} from '@/lib/domain/types';
import { completionPercent } from '@/lib/lessons/lifecycle';

// ---------------------------------------------------------------------------
// Node status (visual grammar source of truth)
// ---------------------------------------------------------------------------

export type LessonNodeStatus = 'not-started' | 'in-progress' | 'completed';

export type LessonNodeInfo = {
  lessonId: string;
  status: LessonNodeStatus;
  /** honest completion percent (interactive-block denominator) */
  percent: number;
  recommended: boolean;
};

/** Status of one lesson from its progress row (no row / untouched → not-started). */
export function lessonNodeStatus(progress?: LessonProgressRow | null): LessonNodeStatus {
  if (progress?.completed) return 'completed';
  if (progress && (progress.completedBlockIds.length > 0 || progress.lastBlockId)) return 'in-progress';
  return 'not-started';
}

/**
 * Status map for a whole view: lessons × progress rows × recommended-next ids.
 * Deterministic — the recommended ring layers on top of honest progress.
 */
export function computeNodeStatuses(
  lessons: Pick<LessonRow, 'id' | 'blocks'>[],
  progressById: Record<string, LessonProgressRow | undefined> | Map<string, LessonProgressRow | undefined>,
  recommended: string[] = [],
): Map<string, LessonNodeInfo> {
  const rec = new Set(recommended);
  const out = new Map<string, LessonNodeInfo>();
  for (const l of lessons) {
    const p = progressById instanceof Map ? progressById.get(l.id) : progressById[l.id];
    out.set(l.id, {
      lessonId: l.id,
      status: lessonNodeStatus(p),
      percent: p ? completionPercent(l, p) : 0,
      recommended: rec.has(l.id),
    });
  }
  return out;
}

/** Node circle radius: recommended-next is the hero (68px), stones are 52px. */
export function nodeRadius(status: LessonNodeStatus, recommended: boolean): number {
  if (recommended) return 34;
  return status === 'not-started' ? 26 : 30;
}

/** Deterministic truncation for node/row labels. */
export function truncateLabel(text: string, max = 18): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// ---------------------------------------------------------------------------
// Edge encoding (relationType → stroke/dash/width tokens)
// ---------------------------------------------------------------------------

export type RelationEdgeStyle = {
  /** CSS color var — resolves correctly in light AND dark mode */
  stroke: string;
  /** SVG stroke-dasharray; '' = solid */
  dash: string;
  width: number;
  label: string;
};

/**
 * Visual code per relation type: prerequisite solid cinnabar · continuation
 * solid jade · deepens dashed indigo · contrasts dotted ochre · branch thick
 * lacquer · related thin stone-gray.
 */
export const EDGE_STYLES: Record<LessonRelationType, RelationEdgeStyle> = {
  prerequisite: { stroke: 'var(--cinnabar)', dash: '', width: 2, label: LESSON_RELATION_LABELS.prerequisite },
  continuation: { stroke: 'var(--jade)', dash: '', width: 2, label: LESSON_RELATION_LABELS.continuation },
  deepens: { stroke: 'var(--indigo)', dash: '8 5', width: 2, label: LESSON_RELATION_LABELS.deepens },
  contrasts: { stroke: 'var(--ochre)', dash: '2 4', width: 2, label: LESSON_RELATION_LABELS.contrasts },
  branch: { stroke: 'var(--lacquer)', dash: '', width: 3.5, label: LESSON_RELATION_LABELS.branch },
  related: { stroke: 'var(--strong)', dash: '', width: 1.25, label: LESSON_RELATION_LABELS.related },
};

export function edgeStyleFor(relationType: LessonRelationType): RelationEdgeStyle {
  return EDGE_STYLES[relationType] ?? EDGE_STYLES.related;
}

/** Edge types that drive topological layering (the pedagogical chain). */
export const LAYER_EDGE_TYPES: readonly LessonRelationType[] = ['prerequisite', 'continuation'];

// ---------------------------------------------------------------------------
// Source badges
// ---------------------------------------------------------------------------

export type LessonSourceBadgeInfo = {
  label: 'AI' | 'AI Batch' | 'Catalogue' | 'Manual';
  tone: 'cinnabar' | 'indigo' | 'neutral';
};

/**
 * offline-curriculum → Catalogue · ai-generated + batchId → AI Batch ·
 * ai-generated → AI · manual-import → Manual.
 */
export function lessonSourceBadge(lesson: Pick<LessonRow, 'source' | 'batchId'>): LessonSourceBadgeInfo {
  if (lesson.source === 'offline-curriculum') return { label: 'Catalogue', tone: 'neutral' };
  if (lesson.source === 'manual-import') return { label: 'Manual', tone: 'indigo' };
  return lesson.batchId ? { label: 'AI Batch', tone: 'cinnabar' } : { label: 'AI', tone: 'cinnabar' };
}

/** Difficulty tier pill text: the tier when set, else the raw level string. */
export function difficultyPill(lesson: Pick<LessonRow, 'difficulty' | 'level'>): string {
  return lesson.difficulty ? LESSON_DIFFICULTY_LABELS[lesson.difficulty] : lesson.level || '—';
}

export function difficultyTone(difficulty?: LessonDifficulty): 'indigo' | 'neutral' | 'ochre' | 'cinnabar' {
  switch (difficulty) {
    case 'foundational':
      return 'indigo';
    case 'challenging':
      return 'ochre';
    case 'stretch':
      return 'cinnabar';
    default:
      return 'neutral';
  }
}

// ---------------------------------------------------------------------------
// Zones — soft Track/Chapter clustering
// ---------------------------------------------------------------------------

export type LessonZone = { key: string; label: string; track: string };

const NODE_KIND_RANK: Record<CurriculumNodeRow['kind'], number> = {
  chapter: 0,
  section: 1,
  milestone: 2,
  branch: 3,
  track: 4,
  path: 5,
};

export type ZoneContext = {
  chapters: Map<string, CurriculumChapterRow>;
  nodes: CurriculumNodeRow[];
  lessonsById?: Map<string, LessonRow>;
};

/**
 * Zone assignment (deterministic priority): an attached curriculum node wins
 * (finest kind first), then the chapterId chapter, then the variationOf root's
 * zone, else the standalone pool.
 */
export function lessonZoneOf(lesson: LessonRow, ctx: ZoneContext): LessonZone {
  const attached = ctx.nodes
    .filter((n) => (n.attachLessonIds ?? []).includes(lesson.id))
    .sort((a, b) => NODE_KIND_RANK[a.kind] - NODE_KIND_RANK[b.kind] || a.id.localeCompare(b.id))[0];
  if (attached) {
    return { key: `node:${attached.id}`, label: attached.title, track: attached.track ?? 'curriculum' };
  }
  if (lesson.chapterId) {
    const ch = ctx.chapters.get(lesson.chapterId);
    if (ch) return { key: `chapter:${ch.id}`, label: ch.title, track: ch.track };
    return { key: `chapter:${lesson.chapterId}`, label: lesson.chapterId, track: lesson.chapterId };
  }
  if (lesson.variationOf) {
    // variations join their ROOT lesson's zone (cycle-guarded, ≤4 hops)
    let rootId = lesson.variationOf;
    const seen = new Set<string>([lesson.id]);
    for (let depth = 0; depth < 4; depth++) {
      if (seen.has(rootId) || !ctx.lessonsById) break;
      seen.add(rootId);
      const root = ctx.lessonsById.get(rootId);
      if (!root) break;
      if (!root.variationOf) {
        const rootZone = lessonZoneOf({ ...root, variationOf: undefined }, ctx);
        if (rootZone.key !== 'zone:standalone') return { ...rootZone, key: `variation:${rootId}` };
        break;
      }
      rootId = root.variationOf;
    }
    return { key: `variation:${lesson.variationOf}`, label: 'Variations', track: 'variations' };
  }
  return { key: 'zone:standalone', label: 'Standalone lessons', track: 'standalone' };
}

/** hsk1..hsk6 first, other strands next, the standalone pool last. */
export function trackRank(track: string): number {
  const m = /^hsk(\d)$/.exec(track);
  if (m) return Number(m[1]);
  if (track === 'standalone') return 90;
  return 50;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export type StatusFilterValue = 'all' | LessonNodeStatus;
export type SourceFilterValue = 'all' | 'ai' | 'ai-batch' | 'catalogue' | 'manual';
export type GraphFilters = { track: string; status: StatusFilterValue; source: SourceFilterValue };

export const DEFAULT_GRAPH_FILTERS: GraphFilters = { track: 'all', status: 'all', source: 'all' };

export function matchesSourceFilter(
  lesson: Pick<LessonRow, 'source' | 'batchId'>,
  source: SourceFilterValue,
): boolean {
  switch (source) {
    case 'ai':
      return lesson.source === 'ai-generated' && !lesson.batchId;
    case 'ai-batch':
      return lesson.source === 'ai-generated' && Boolean(lesson.batchId);
    case 'catalogue':
      return lesson.source === 'offline-curriculum';
    case 'manual':
      return lesson.source === 'manual-import';
    default:
      return true;
  }
}

/** One predicate to rule the Network / SkillTree / Database filters. */
export function matchesGraphFilters(
  lesson: LessonRow,
  progress: LessonProgressRow | undefined,
  zoneTrack: string,
  filters: GraphFilters,
): boolean {
  if (filters.track !== 'all' && filters.track !== zoneTrack) return false;
  if (!matchesSourceFilter(lesson, filters.source)) return false;
  if (filters.status !== 'all' && lessonNodeStatus(progress) !== filters.status) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Topological layering (deterministic Kahn)
// ---------------------------------------------------------------------------

/**
 * Longest-path layering over the given edge types. Deterministic: the ready
 * queue always processes the smallest (createdAt, id) first. Cycles are
 * broken honestly — cycle members land AFTER the layered graph and their
 * back-edges simply don't drive layering (they still render).
 */
export function topoLayers(
  lessons: LessonRow[],
  relations: LessonRelationRow[],
  edgeTypes: readonly LessonRelationType[] = LAYER_EDGE_TYPES,
): { layers: Map<string, number>; connected: Set<string> } {
  const ids = new Set(lessons.map((l) => l.id));
  const typeSet = new Set<string>(edgeTypes);
  const edges = relations.filter(
    (r) => typeSet.has(r.relationType) && ids.has(r.fromLessonId) && ids.has(r.toLessonId),
  );

  const lessonsById = new Map(lessons.map((l) => [l.id, l]));
  // deterministic sort key: createdAt, then a stable id hash tiebreak
  const order = new Map<string, number>();
  for (const l of lessons) order.set(l.id, l.createdAt * 1e9 + hashId(l.id));

  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const l of lessons) {
    preds.set(l.id, []);
    succs.set(l.id, []);
    indeg.set(l.id, 0);
  }
  for (const e of edges) {
    preds.get(e.toLessonId)?.push(e.fromLessonId);
    succs.get(e.fromLessonId)?.push(e.toLessonId);
    indeg.set(e.toLessonId, (indeg.get(e.toLessonId) ?? 0) + 1);
  }

  const layers = new Map<string, number>();
  const ready: string[] = [];
  for (const l of lessons) if ((indeg.get(l.id) ?? 0) === 0) ready.push(l.id);
  const remaining = new Map(indeg);

  while (ready.length) {
    ready.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    const id = ready.shift() as string;
    const layer = Math.max(-1, ...((preds.get(id) ?? []).map((p) => layers.get(p) ?? -1))) + 1;
    layers.set(id, layer);
    for (const s of succs.get(id) ?? []) {
      const d = (remaining.get(s) ?? 0) - 1;
      remaining.set(s, d);
      if (d === 0) ready.push(s);
    }
  }

  // cycle members: appended after the layered graph in deterministic order
  let cycleLayer = layers.size ? Math.max(...layers.values()) + 1 : 0;
  for (const l of lessons) {
    if (!layers.has(l.id)) {
      layers.set(l.id, cycleLayer);
      cycleLayer += 1;
    }
  }

  const connected = new Set<string>();
  for (const e of edges) {
    connected.add(e.fromLessonId);
    connected.add(e.toLessonId);
  }
  void lessonsById;
  return { layers, connected };
}

/** Tiny deterministic id hash (FNV-1a, 31-bit) — stable tiebreak, never layout randomness. */
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Network layout — swimlanes (zones) × columns (topological layers)
// ---------------------------------------------------------------------------

export const LAYOUT_METRICS = {
  /** horizontal distance between layer columns */
  colWidth: 250,
  /** vertical distance between stones inside a lane */
  rowHeight: 116,
  /** gap between zone lanes */
  laneGap: 96,
  /** canvas padding */
  pad: 64,
  /** edgeless lessons per grid column */
  gridRows: 3,
} as const;

export type LayoutNode = {
  lessonId: string;
  x: number;
  y: number;
  col: number;
  row: number;
  zoneKey: string;
};

export type LayoutZone = {
  key: string;
  label: string;
  track: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type NetworkLayout = {
  nodes: LayoutNode[];
  zones: LayoutZone[];
  width: number;
  height: number;
};

const byCreated = (a: LessonRow, b: LessonRow) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The deterministic hero-graph layout:
 *  1. topological columns left→right from prerequisite/continuation edges;
 *  2. every lesson belongs to a zone lane (Track/Chapter cluster) — lanes are
 *     stacked vertically, ordered hsk1..hsk6 → strands → variations → standalone;
 *  3. lessons with no layer edges fill a grid at the end of their zone's lane.
 * Identical input → identical output (no Math.random anywhere).
 */
export function layoutNetworkGraph(
  lessons: LessonRow[],
  relations: LessonRelationRow[],
  zones: Map<string, LessonZone>,
): NetworkLayout {
  const { layers, connected } = topoLayers(lessons, relations);
  const { colWidth, rowHeight, laneGap, pad, gridRows } = LAYOUT_METRICS;

  const sortedLessons = [...lessons].sort(byCreated);
  const zoneOfKey = new Map<string, LessonZone>();
  const lane = new Map<string, LessonRow[]>();
  for (const l of sortedLessons) {
    const z = zones.get(l.id);
    if (!z) continue;
    zoneOfKey.set(z.key, z);
    if (!lane.has(z.key)) lane.set(z.key, []);
    lane.get(z.key)?.push(l);
  }
  const orderedZoneKeys = [...zoneOfKey.keys()].sort((a, b) => {
    const za = zoneOfKey.get(a);
    const zb = zoneOfKey.get(b);
    return (
      trackRank(za?.track ?? 'standalone') - trackRank(zb?.track ?? 'standalone') ||
      (za?.label ?? a).localeCompare(zb?.label ?? b) ||
      a.localeCompare(b)
    );
  });

  const nodes: LayoutNode[] = [];
  const layoutZones: LayoutZone[] = [];
  let zoneTop = pad;
  let maxCol = 0;

  for (const key of orderedZoneKeys) {
    const members = (lane.get(key) ?? []).slice().sort(byCreated);
    if (!members.length) continue;

    // column buckets: layered lessons by topo layer, then the edgeless grid
    const colNodes = new Map<number, LessonRow[]>();
    const ensure = (c: number) => {
      if (!colNodes.has(c)) colNodes.set(c, []);
      return colNodes.get(c) as LessonRow[];
    };
    const layeredMembers = members.filter((l) => connected.has(l.id));
    let gridStart = 0;
    for (const l of layeredMembers) {
      const layer = layers.get(l.id) ?? 0;
      ensure(layer).push(l);
      gridStart = Math.max(gridStart, layer + 1);
    }
    members
      .filter((l) => !connected.has(l.id))
      .forEach((l, i) => {
        ensure(gridStart + Math.floor(i / gridRows)).push(l);
      });

    const cols = [...colNodes.keys()].sort((a, b) => a - b);
    if (!cols.length) continue;
    const laneRows = Math.max(...cols.map((c) => (colNodes.get(c) ?? []).length));
    let zoneMinX = Infinity;
    let zoneMaxX = -Infinity;

    for (const c of cols) {
      const list = (colNodes.get(c) ?? []).slice().sort(byCreated);
      const x = pad + c * colWidth;
      zoneMinX = Math.min(zoneMinX, x);
      zoneMaxX = Math.max(zoneMaxX, x);
      maxCol = Math.max(maxCol, c);
      list.forEach((l, r) => {
        nodes.push({ lessonId: l.id, x, y: zoneTop + r * rowHeight, col: c, row: r, zoneKey: key });
      });
    }

    layoutZones.push({
      key,
      label: zoneOfKey.get(key)?.label ?? key,
      track: zoneOfKey.get(key)?.track ?? '',
      x: zoneMinX - 100,
      y: zoneTop - 46,
      w: zoneMaxX - zoneMinX + 200,
      h: (laneRows - 1) * rowHeight + 92,
    });
    zoneTop += laneRows * rowHeight + laneGap;
  }

  const width = (maxCol + 1) * colWidth + pad;
  const height = Math.max(zoneTop - laneGap + pad, 1);
  return { nodes, zones: layoutZones, width, height };
}

/** Node positions by lessonId (lookup for edges/tooltips/focus). */
export function layoutNodeMap(layout: NetworkLayout): Map<string, LayoutNode> {
  return new Map(layout.nodes.map((n) => [n.lessonId, n]));
}

// ---------------------------------------------------------------------------
// Hover highlight — upstream chain + downstream branches
// ---------------------------------------------------------------------------

/** Transitive neighborhood of a lesson over ALL relation types (both directions). */
export function connectedLessonIds(lessonId: string, relations: LessonRelationRow[]): Set<string> {
  const out = new Set<string>([lessonId]);
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  for (const r of relations) {
    if (!down.has(r.fromLessonId)) down.set(r.fromLessonId, []);
    down.get(r.fromLessonId)?.push(r.toLessonId);
    if (!up.has(r.toLessonId)) up.set(r.toLessonId, []);
    up.get(r.toLessonId)?.push(r.fromLessonId);
  }
  const walk = (start: string, adj: Map<string, string[]>) => {
    const queue = [start];
    const seen = new Set<string>([start]);
    while (queue.length) {
      const cur = queue.shift() as string;
      for (const next of adj.get(cur) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          out.add(next);
          queue.push(next);
        }
      }
    }
  };
  walk(lessonId, up);
  walk(lessonId, down);
  return out;
}

/** Connection degree per lesson id (database rows + popover counts). */
export function connectionDegrees(relations: LessonRelationRow[]): Map<string, number> {
  const deg = new Map<string, number>();
  for (const r of relations) {
    deg.set(r.fromLessonId, (deg.get(r.fromLessonId) ?? 0) + 1);
    deg.set(r.toLessonId, (deg.get(r.toLessonId) ?? 0) + 1);
  }
  return deg;
}
