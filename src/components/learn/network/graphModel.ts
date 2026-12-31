/**
 * HANZI LAB v5 — Pure view-model for the /learn Lesson Explorer (WS-1 · S2).
 *
 * Status mapping, edge encoding, source badges, filters, topological layering
 * and the deterministic network layout. NO Dexie, NO React: every function
 * here is pure and deterministic — identical data renders an identical graph
 * (the tests assert this). Components import these; tests import these.
 */
import { LESSON_DIFFICULTY_LABELS, LESSON_RELATION_LABELS, type CurriculumNodeKind } from '@/lib/domain/types';
import { relType, nodeKindOf } from '@/lib/curriculum/compat';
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
  // V4/V5.8 relay + knowledge vocabulary — inherits the related-edge grammar
  'builds-on': { stroke: 'var(--accent-jade)', dash: '', width: 1.6, label: 'Builds on' },
  continues: { stroke: 'var(--accent-jade)', dash: '', width: 1.3, label: 'Continues' },
  'contrasts-with': { stroke: 'var(--accent-cinnabar)', dash: '4 3', width: 1.3, label: 'Contrasts with' },
  explains: { stroke: 'var(--accent-indigo)', dash: '2 3', width: 1.3, label: 'Explains' },
  'uses-vocabulary': { stroke: 'var(--accent-ochre)', dash: '', width: 1.3, label: 'Uses vocabulary' },
  'teaches-grammar': { stroke: 'var(--accent-indigo)', dash: '', width: 1.3, label: 'Teaches grammar' },
  'example-of': { stroke: 'var(--accent-gold)', dash: '1 2', width: 1.1, label: 'Example of' },
  'related-to': { stroke: 'var(--text-muted)', dash: '3 4', width: 1, label: 'Related to' },
  'review-of': { stroke: 'var(--accent-gold)', dash: '4 4', width: 1.2, label: 'Review of' },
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

const NODE_KIND_RANK: Record<CurriculumNodeKind, number> = {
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
    .sort((a, b) => NODE_KIND_RANK[nodeKindOf(a)] - NODE_KIND_RANK[nodeKindOf(b)] || a.id.localeCompare(b.id))[0];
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
    (r) => typeSet.has(relType(r)) && ids.has(r.fromLessonId) && ids.has(r.toLessonId),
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

// ---------------------------------------------------------------------------
// MERIDIAN v5.6 — categorized neuron network (spec §3): 5 category
// territories, 6 rich neuron archetypes, typed synaptic edges, 3 layout
// modes, synapse-chain BFS and staged-changeset overlays. Everything here is
// pure + deterministic like the rest of this module.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// §3.1 Categories — the five territories
// ---------------------------------------------------------------------------

export type CategoryId = 'aspect' | 'frames' | 'connectors' | 'applied' | 'checkpoints';

export type MeridianCategory = {
  id: CategoryId;
  /** bilingual header */
  zh: string;
  en: string;
  /** CSS var stem: territory fill/stroke + filter pill tint */
  colorVar: 'jade' | 'cinnabar' | 'indigo' | 'plum' | 'gold';
};

/** Territory order on canvas + in the filter pill bar. */
export const MERIDIAN_CATEGORIES: readonly MeridianCategory[] = [
  { id: 'aspect', zh: '动相与时态', en: 'Aspect & Time', colorVar: 'jade' },
  { id: 'frames', zh: '核心句式', en: 'Core Frames', colorVar: 'cinnabar' },
  { id: 'connectors', zh: '逻辑连词', en: 'Connectors & Flow', colorVar: 'indigo' },
  { id: 'applied', zh: '语用与演练', en: 'Applied Practice', colorVar: 'plum' },
  { id: 'checkpoints', zh: '考级关隘', en: 'HSK Checkpoints', colorVar: 'gold' },
];

export const CATEGORY_IDS: readonly CategoryId[] = MERIDIAN_CATEGORIES.map((c) => c.id);

/** Resolves CSS variable names for a category (stroke + soft fill). */
export function categoryColorVars(colorVar: MeridianCategory['colorVar']): { stroke: string; soft: string } {
  switch (colorVar) {
    case 'plum':
      return { stroke: 'var(--accent-plum)', soft: 'var(--accent-plum-soft)' };
    case 'gold':
      return { stroke: 'var(--accent-gold)', soft: 'var(--accent-gold-soft)' };
    default:
      return { stroke: `var(${colorVar})`, soft: `var(--${colorVar}-soft)` };
  }
}

// --- classifier keyword tables (exported for tests) ------------------------

/** 了 | 过 | 着 | 起来 | 下去 | 持续 | 动态 → aspect */
export const ASPECT_KEYWORDS: readonly string[] = [
  '起来', '下去', '持续', '动态', '时态', '经历体', 'aspect', 'tense', 'progressive',
  '了', '过', '着',
];

/** 把 | 被 | 对…来说 | 当…时候 | 句式 | 把字句 | 被字句 → frames */
export const FRAMES_KEYWORDS: readonly string[] = [
  '把字句', '被字句', '对…来说', '对……来说', '当…时候', '当……的时候', '句式', '字句',
  'frame', 'word order', 'formula',
  '把', '被',
];

/** 虽然 | 既然 | 越 | 更 | 因为 | 所以 | 如果 | 连词 | connectors → connectors */
export const CONNECTORS_KEYWORDS: readonly string[] = [
  '虽然', '既然', '因为', '所以', '如果', '连词', '即使', '尽管', '只要', '无论',
  '而且', '并且', 'connector', 'concessive', 'conditional',
  '越', '更',
];

/** exam / HSK checkpoint titles → checkpoints territory */
export const CHECKPOINT_KEYWORDS: readonly string[] = [
  '考级', '考试', '模拟考', '考场', '测验', '试卷', '关隘', '备考',
  'checkpoint', 'exam', 'mock', 'final test',
];

/** longest-first keyword scan (multi-char markers beat single-char noise). */
function matchKeywords(text: string, keywords: readonly string[]): string | null {
  if (!text) return null;
  for (const kw of keywords) {
    if (kw.length >= 2 && text.includes(kw)) return kw;
  }
  for (const kw of keywords) {
    if (kw.length < 2 && text.includes(kw)) return kw;
  }
  return null;
}

function firstCJK(text: string): string | undefined {
  const m = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.exec(text);
  return m?.[0];
}

// ---------------------------------------------------------------------------
// §3.2 Archetypes — six rich neuron medallions
// ---------------------------------------------------------------------------

export type LessonArchetype = 'grammar' | 'vocab' | 'reading' | 'speaking' | 'tutor' | 'checkpoint';

export const ARCHETYPE_LABELS: Record<LessonArchetype, { zh: string; en: string }> = {
  grammar: { zh: '语法', en: 'Grammar' },
  vocab: { zh: '词汇', en: 'Vocabulary' },
  reading: { zh: '阅读', en: 'Reading' },
  speaking: { zh: '口语', en: 'Speaking' },
  tutor: { zh: '问师', en: 'Tutor' },
  checkpoint: { zh: '考级', en: 'Checkpoint' },
};

/** The lesson slice every archetype/category derivation needs. */
export type MeridianLessonShape = Pick<
  LessonRow,
  'title' | 'level' | 'grammarRefs' | 'targetVocab' | 'blocks' | 'kind' | 'source'
>;

function exerciseDimensions(lesson: MeridianLessonShape): { reading: number; speaking: number } {
  let reading = 0;
  let speaking = 0;
  for (const b of lesson.blocks ?? []) {
    if (b.type !== 'exercise') continue;
    if (b.exercise.dimension === 'reading') reading += 1;
    if (
      b.exercise.kind === 'speaking' ||
      b.exercise.dimension === 'pronunciation' ||
      b.exercise.dimension === 'tones'
    ) {
      speaking += 1;
    }
  }
  return { reading, speaking };
}

const READING_TITLE_RE = /阅读|读物|读本|reading|passage/i;
const SPEAKING_TITLE_RE = /口语|发音|声调|朗读|音律|speaking|tone/i;
const TUTOR_TITLE_RE = /问师|导师|会话|问答|tutor|conversation/i;
const EXAM_TITLE_RE = /考级|考试|模拟考|考场|测验|试卷|关隘|备考|checkpoint|exam|mock|final test/i;
const GRAMMAR_TITLE_RE = /语法|grammar|pattern|句式|字句/i;

/**
 * Deterministic archetype derivation (spec §3.2):
 *   exam signature → checkpoint · speaking exercises/title → speaking ·
 *   tutor title → tutor · reading material (title or a dialogue block) →
 *   reading · vocab-dense (targetVocab ≥ 6, few grammar refs, no grammar
 *   title) → vocab · else grammar. Pure — same input, same output, every call.
 */
export function archetypeForLesson(lesson: MeridianLessonShape): LessonArchetype {
  const title = lesson.title ?? '';
  if (EXAM_TITLE_RE.test(title)) return 'checkpoint';
  const dims = exerciseDimensions(lesson);
  if (dims.speaking > 0 || SPEAKING_TITLE_RE.test(title)) return 'speaking';
  if (TUTOR_TITLE_RE.test(title)) return 'tutor';
  const hasDialogue = (lesson.blocks ?? []).some((b) => b.type === 'dialogue' && b.lines.length >= 4);
  if (READING_TITLE_RE.test(title) || hasDialogue) return 'reading';
  const grammarRefs = lesson.grammarRefs ?? [];
  const vocabDense =
    (lesson.targetVocab ?? []).length >= 6 &&
    grammarRefs.length <= 2 &&
    !grammarRefs.some((r) => /^G-/.test(r)) &&
    !GRAMMAR_TITLE_RE.test(title);
  if (vocabDense) return 'vocab';
  return 'grammar';
}

/**
 * Deterministic 5-territory classifier (spec §3.1):
 *   1. exam/HSK checkpoint signature (or checkpoint archetype) → checkpoints;
 *   2. practice kind, or reading/speaking/tutor archetypes → applied;
 *   3. keyword scan (grammarRefs first — they are the authoritative signal —
 *      then title+level), tables in priority aspect → frames → connectors;
 *   4. sensible default: frames.
 */
export function classifyLessonCategory(lesson: MeridianLessonShape): CategoryId {
  const title = lesson.title ?? '';
  const level = lesson.level ?? '';
  const archetype = archetypeForLesson(lesson);
  if (archetype === 'checkpoint' || matchKeywords(`${title} ${level}`, CHECKPOINT_KEYWORDS)) {
    return 'checkpoints';
  }
  if (lesson.kind === 'practice' || archetype === 'reading' || archetype === 'speaking' || archetype === 'tutor') {
    return 'applied';
  }
  const refsText = (lesson.grammarRefs ?? []).join(' · ');
  const titleText = `${title} ${level}`;
  const tables: readonly [readonly string[], CategoryId][] = [
    [ASPECT_KEYWORDS, 'aspect'],
    [FRAMES_KEYWORDS, 'frames'],
    [CONNECTORS_KEYWORDS, 'connectors'],
  ];
  if (matchKeywords(refsText, CHECKPOINT_KEYWORDS)) return 'checkpoints';
  for (const [keywords, category] of tables) {
    if (matchKeywords(refsText, keywords)) return category;
  }
  for (const [keywords, category] of tables) {
    if (matchKeywords(titleText, keywords)) return category;
  }
  return 'frames';
}

/** Category metadata lookup (bilingual header + color). */
export function meridianCategoryOf(id: CategoryId): MeridianCategory {
  return MERIDIAN_CATEGORIES.find((c) => c.id === id) ?? MERIDIAN_CATEGORIES[1];
}

// --- node dressing: focal glyph, bilingual micro-labels, difficulty dots ---

/** The single Hanzi at the medallion center: first CJK of grammarRefs → title → vocab → 学. */
export function focalGlyphFor(lesson: MeridianLessonShape): string {
  for (const ref of lesson.grammarRefs ?? []) {
    const c = firstCJK(ref);
    if (c) return c;
  }
  const fromTitle = firstCJK(lesson.title ?? '');
  if (fromTitle) return fromTitle;
  for (const v of lesson.targetVocab ?? []) {
    const c = firstCJK(v.word);
    if (c) return c;
  }
  return '学';
}

/** Bilingual micro-label under every medallion: zh short title + en level. */
export function nodeMicroLabels(lesson: Pick<LessonRow, 'title' | 'level'>): { zh: string; en: string } {
  return { zh: truncateLabel(lesson.title ?? '', 18), en: truncateLabel(lesson.level || '—', 14) };
}

/** 1–4 difficulty dots from the v5 tier (default standard = 2 dots). */
export function difficultyDots(lesson: Pick<LessonRow, 'difficulty' | 'level'>): number {
  switch (lesson.difficulty) {
    case 'foundational':
      return 1;
    case 'standard':
      return 2;
    case 'challenging':
      return 3;
    case 'stretch':
      return 4;
    default:
      return 2;
  }
}

// --- status overlays: staged + recommended ----------------------------------

/**
 * Staged overlay predicate: does any pending AI changeset text mention this
 * lesson's topic (title / grammar refs / target words)? Pure — the component
 * feeds the pending changeset summaries + addition lines in.
 */
export function isStagedForLesson(
  lesson: Pick<LessonRow, 'title' | 'grammarRefs' | 'targetVocab'>,
  stagedTexts: readonly string[],
): boolean {
  if (!stagedTexts.length) return false;
  const tokens = new Set<string>();
  const title = (lesson.title ?? '').trim();
  if (title.length >= 3) tokens.add(title);
  for (const ref of lesson.grammarRefs ?? []) {
    const r = ref.trim();
    if (r) tokens.add(r);
  }
  for (const v of (lesson.targetVocab ?? []).slice(0, 12)) {
    const w = v.word.trim();
    if (w.length >= 2) tokens.add(w);
  }
  for (const text of stagedTexts) {
    if (!text) continue;
    for (const token of tokens) {
      if (text.includes(token)) return true;
    }
  }
  return false;
}

/** Visual overlay precedence: mastered seal > staged ants > halo > arc > quiet. */
export type NeuronOverlay = 'mastered' | 'staged' | 'recommended' | 'in-progress' | 'not-started';

export function neuronOverlay(info: {
  status: LessonNodeStatus;
  recommended?: boolean;
  staged?: boolean;
}): NeuronOverlay {
  if (info.status === 'completed') return 'mastered';
  if (info.staged) return 'staged';
  if (info.recommended) return 'recommended';
  if (info.status === 'in-progress') return 'in-progress';
  return 'not-started';
}

// ---------------------------------------------------------------------------
// §3.3 Typed synaptic edge codes — the meridian visual grammar
// (EDGE_STYLES above stays the legacy token table for the skill tree +
//  database views; these five codes + stone drive the network canvas)
// ---------------------------------------------------------------------------

export type SynapseEdgeCode = {
  /** color family key (legend + arrowhead color) */
  key: 'ink' | 'jade' | 'indigo' | 'cinnabar' | 'gold' | 'stone';
  stroke: string;
  /** '' = solid */
  dash: string;
  width: number;
  label: string;
  /** arrowhead shape per type */
  marker: 'triangle' | 'chevron' | 'dot';
};

/** prerequisite solid ink · continuation jade · deepens thick indigo · contrasts dashed cinnabar · branch dotted gold. */
export const SYNAPSE_EDGE_CODES: Record<LessonRelationType, SynapseEdgeCode> = {
  prerequisite: { key: 'ink', stroke: 'var(--ink-2)', dash: '', width: 2, label: 'Prerequisite 先修', marker: 'triangle' },
  continuation: { key: 'jade', stroke: 'var(--jade)', dash: '', width: 2, label: 'Continuation 承续', marker: 'triangle' },
  deepens: { key: 'indigo', stroke: 'var(--indigo)', dash: '', width: 2.6, label: 'Deepens 深究', marker: 'triangle' },
  contrasts: { key: 'cinnabar', stroke: 'var(--cinnabar)', dash: '5 4', width: 2, label: 'Contrasts 对照', marker: 'chevron' },
  branch: { key: 'gold', stroke: 'var(--accent-gold)', dash: '2 4', width: 2, label: 'Branch 分流', marker: 'dot' },
  related: { key: 'stone', stroke: 'var(--ink-3)', dash: '', width: 1.25, label: 'Related 关联', marker: 'triangle' },
  'builds-on': { key: 'jade', stroke: 'var(--accent-jade)', dash: '', width: 1.6, label: 'Builds on', marker: 'triangle' },
  continues: { key: 'jade', stroke: 'var(--accent-jade)', dash: '', width: 1.3, label: 'Continues', marker: 'triangle' },
  'contrasts-with': { key: 'ink', stroke: 'var(--accent-cinnabar)', dash: '4 3', width: 1.3, label: 'Contrasts with', marker: 'triangle' },
  explains: { key: 'ink', stroke: 'var(--accent-indigo)', dash: '2 3', width: 1.3, label: 'Explains', marker: 'triangle' },
  'uses-vocabulary': { key: 'ink', stroke: 'var(--accent-ochre)', dash: '', width: 1.3, label: 'Uses vocabulary', marker: 'triangle' },
  'teaches-grammar': { key: 'ink', stroke: 'var(--accent-indigo)', dash: '', width: 1.3, label: 'Teaches grammar', marker: 'triangle' },
  'example-of': { key: 'gold', stroke: 'var(--accent-gold)', dash: '1 2', width: 1.1, label: 'Example of', marker: 'triangle' },
  'related-to': { key: 'ink', stroke: 'var(--text-muted)', dash: '3 4', width: 1, label: 'Related to', marker: 'triangle' },
  'review-of': { key: 'gold', stroke: 'var(--accent-gold)', dash: '4 4', width: 1.2, label: 'Review of', marker: 'triangle' },
};

export function synapseEdgeCodeFor(relationType: LessonRelationType): SynapseEdgeCode {
  return SYNAPSE_EDGE_CODES[relationType] ?? SYNAPSE_EDGE_CODES.related;
}

// ---------------------------------------------------------------------------
// §3.3 Synapse chain — upstream prerequisite chain + downstream unlock tree
// ---------------------------------------------------------------------------

/** Edge types that carry pedagogical flow (contrasts/related never fire). */
export const SYNAPSE_CHAIN_EDGE_TYPES: readonly LessonRelationType[] = [
  'prerequisite',
  'continuation',
  'deepens',
  'branch',
];

/**
 * Transitive upstream + downstream neighborhood of a lesson over the chain
 * edge types (BFS both directions). `contrasts` and `related` edges are
 * deliberately excluded — a contrast does not unlock anything.
 */
export function synapseChain(lessonId: string, relations: LessonRelationRow[]): Set<string> {
  const types = new Set<string>(SYNAPSE_CHAIN_EDGE_TYPES);
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  for (const r of relations) {
    if (!types.has(relType(r))) continue;
    if (!down.has(r.fromLessonId)) down.set(r.fromLessonId, []);
    down.get(r.fromLessonId)?.push(r.toLessonId);
    if (!up.has(r.toLessonId)) up.set(r.toLessonId, []);
    up.get(r.toLessonId)?.push(r.fromLessonId);
  }
  const out = new Set<string>([lessonId]);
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

// ---------------------------------------------------------------------------
// §3.3 Three deterministic layouts — category islands · HSK bands · mastery rings
// ---------------------------------------------------------------------------

export type MeridianLayoutMode = 'category' | 'hsk' | 'mastery';

export type MeridianLayoutNode = {
  lessonId: string;
  x: number;
  y: number;
  category: CategoryId;
  archetype: LessonArchetype;
  /** HSK band (0 = general / unlabelled) */
  band: number;
  /** mastery ring: 0 = mastered core · 1 = in progress · 2 = upcoming (mastery mode) */
  ring: number;
  /** rank inside the mastery ring — sorted by percent DESC (mastery mode) */
  ringRank: number;
};

export type MeridianTerritory = {
  category: CategoryId;
  x: number;
  y: number;
  w: number;
  h: number;
  count: number;
};

export type MeridianBand = { band: number; x: number; label: string; count: number };

export type MeridianRingGuide = { ring: number; rx: number; ry: number; label: string };

export type MeridianLayout = {
  mode: MeridianLayoutMode;
  nodes: MeridianLayoutNode[];
  territories: MeridianTerritory[];
  bands: MeridianBand[];
  rings: MeridianRingGuide[];
  width: number;
  height: number;
};

const MERIDIAN_METRICS = {
  pad: 56,
  /** node spacing inside a territory island */
  cellW: 196,
  cellH: 150,
  /** territory padding: label headroom + side breathing */
  territoryPadX: 44,
  territoryHead: 66,
  territoryFoot: 26,
  /** island flow gap */
  islandGapX: 64,
  islandGapY: 72,
  /** HSK band column width (sub-columns sit at +150) */
  bandColW: 300,
  bandSubColW: 150,
  bandCellH: 138,
  bandMaxRows: 9,
  /** mastery ring radii (elliptical, squashed vertically) + label allowance */
  ringRx: [170, 330, 490] as const,
  ringRy: [135, 280, 425] as const,
  /** room for the micro-labels + difficulty dots below the bottom medallions */
  ringLabelPad: 96,
} as const;

/** "HSK 3" / "hsk-3" → 3 · anything else → 0 (general). */
export function hskBandOf(lesson: Pick<LessonRow, 'level' | 'title'>): number {
  const m = /hsk\s*(\d)/i.exec(`${lesson.level ?? ''} ${lesson.title ?? ''}`);
  return m ? Number(m[1]) : 0;
}

function masteryRingOf(info: Pick<LessonNodeInfo, 'status' | 'percent'> | undefined): number {
  if (!info) return 2;
  if (info.status === 'completed') return 0;
  if (info.status === 'in-progress') return 1;
  return 2;
}

const byCreatedStable = (a: LessonRow, b: LessonRow) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The three deterministic meridian layouts. No physics, no Math.random —
 * identical inputs render byte-identical positions (tests assert this).
 *   'category' — five territory islands, 2 per row, nodes on an inside grid;
 *   'hsk'      — one column per HSK band (ascending, general last), members
 *                stacked by (createdAt, id), wrapping into sub-columns;
 *   'mastery'  — three concentric elliptical rings: mastered core,
 *                in-progress, upcoming; members sorted by percent DESC.
 */
export function layoutMeridianNetwork(
  mode: MeridianLayoutMode,
  lessons: LessonRow[],
  statuses: Map<string, Pick<LessonNodeInfo, 'status' | 'percent'>>,
): MeridianLayout {
  const sorted = [...lessons].sort(byCreatedStable);
  const base = sorted.map((l) => {
    const info = statuses.get(l.id);
    return {
      lesson: l,
      category: classifyLessonCategory(l),
      archetype: archetypeForLesson(l),
      band: hskBandOf(l),
      ring: masteryRingOf(info),
      percent: info?.percent ?? 0,
    };
  });

  if (mode === 'hsk') return layoutByHsk(base);
  if (mode === 'mastery') return layoutByMastery(base);
  return layoutByCategory(base);
}

type BaseNode = {
  lesson: LessonRow;
  category: CategoryId;
  archetype: LessonArchetype;
  band: number;
  ring: number;
  percent: number;
};

function layoutByCategory(base: BaseNode[]): MeridianLayout {
  const { pad, cellW, cellH, territoryPadX, territoryHead, territoryFoot, islandGapX, islandGapY } =
    MERIDIAN_METRICS;
  const territories: MeridianTerritory[] = [];
  const nodes: MeridianLayoutNode[] = [];

  const occupied = MERIDIAN_CATEGORIES.filter((c) => base.some((b) => b.category === c.id));
  const sized = occupied.map((cat) => {
    const members = base.filter((b) => b.category === cat.id);
    const cols = Math.min(3, members.length);
    const rows = Math.max(1, Math.ceil(members.length / cols));
    return {
      cat,
      members,
      cols,
      rows,
      w: territoryPadX * 2 + cols * cellW,
      h: territoryHead + rows * cellH + territoryFoot,
    };
  });

  const placeNodes = (t: (typeof sized)[number], territory: MeridianTerritory) => {
    t.members.forEach((m, i) => {
      const col = i % t.cols;
      const row = Math.floor(i / t.cols);
      nodes.push({
        lessonId: m.lesson.id,
        x: territory.x + territoryPadX + cellW / 2 + col * cellW,
        y: territory.y + territoryHead + cellH / 2 + row * cellH,
        category: m.category,
        archetype: m.archetype,
        band: m.band,
        ring: m.ring,
        ringRank: i,
      });
    });
  };

  if (sized.length === 5) {
    // the prototype arrangement: 2×2 islands + the gold checkpoint column
    // stretched along the right edge (no empty bottom-right quadrant)
    const [t0, t1, t2, t3, t4] = sized;
    const row1H = Math.max(t0.h, t1.h);
    const row2H = Math.max(t2.h, t3.h);
    const x0 = pad;
    const x1 = pad + t0.w + islandGapX;
    const x2 = pad;
    const y2 = pad + row1H + islandGapY;
    const x4 = Math.max(x1 + t1.w, x2 + t3.w) + islandGapX;
    const spanH = row1H + islandGapY + row2H;
    const plan: [typeof t0, MeridianTerritory][] = [
      [t0, { category: t0.cat.id, x: x0, y: pad, w: t0.w, h: t0.h, count: t0.members.length }],
      [t1, { category: t1.cat.id, x: x1, y: pad, w: t1.w, h: t1.h, count: t1.members.length }],
      [t2, { category: t2.cat.id, x: x2, y: y2, w: t2.w, h: t2.h, count: t2.members.length }],
      [t3, { category: t3.cat.id, x: x2 + t2.w + islandGapX, y: y2, w: t3.w, h: t3.h, count: t3.members.length }],
      [t4, { category: t4.cat.id, x: x4, y: pad, w: t4.w, h: Math.max(t4.h, spanH), count: t4.members.length }],
    ];
    for (const [t, territory] of plan) {
      placeNodes(t, territory);
      territories.push(territory);
    }
  } else {
    // island flow: 2 per row
    let x = pad;
    let y = pad;
    let rowMaxH = 0;
    sized.forEach((t, index) => {
      const territory: MeridianTerritory = { category: t.cat.id, x, y, w: t.w, h: t.h, count: t.members.length };
      placeNodes(t, territory);
      territories.push(territory);
      rowMaxH = Math.max(rowMaxH, t.h);
      const rowSlot = index % 2;
      if (rowSlot === 0 && index + 1 < sized.length) {
        x += t.w + islandGapX;
      } else {
        x = pad;
        y += rowMaxH + islandGapY;
        rowMaxH = 0;
      }
    });
  }

  const width = Math.max(
    pad * 2,
    ...territories.map((t) => t.x + t.w),
  );
  const height = Math.max(pad * 2, ...territories.map((t) => t.y + t.h));
  return { mode: 'category', nodes, territories, bands: [], rings: [], width, height };
}

function layoutByHsk(base: BaseNode[]): MeridianLayout {
  const { pad, bandColW, bandSubColW, bandCellH, bandMaxRows } = MERIDIAN_METRICS;
  const bandsPresent = [...new Set(base.map((b) => b.band))]
    .filter((b) => b !== 0)
    .sort((a, b) => a - b);
  if (base.some((b) => b.band === 0)) bandsPresent.push(0);
  const bands: MeridianBand[] = [];
  const nodes: MeridianLayoutNode[] = [];

  let maxRowsUsed = 1;
  bandsPresent.forEach((band, colIndex) => {
    const members = base.filter((b) => b.band === band);
    const x = pad + colIndex * bandColW;
    const rowsUsed = Math.max(1, Math.min(members.length, bandMaxRows));
    maxRowsUsed = Math.max(maxRowsUsed, rowsUsed);
    bands.push({
      band,
      x,
      label: band === 0 ? 'General 综合' : `HSK ${band}`,
      count: members.length,
    });
    members.forEach((m, i) => {
      const subCol = Math.floor(i / bandMaxRows);
      nodes.push({
        lessonId: m.lesson.id,
        x: x + subCol * bandSubColW,
        y: pad + 44 + (i % bandMaxRows) * bandCellH + bandCellH / 2,
        category: m.category,
        archetype: m.archetype,
        band: m.band,
        ring: m.ring,
        ringRank: i,
      });
    });
  });

  const subCols = bands.map(
    (b) => Math.max(1, Math.ceil(b.count / bandMaxRows)) * bandSubColW,
  );
  const width =
    pad * 2 + Math.max(0, bandsPresent.length - 1) * bandColW + Math.max(bandSubColW, ...subCols);
  // + 44 header + label/dot allowance below the last medallions
  const height = pad + 44 + maxRowsUsed * bandCellH + 82;
  return { mode: 'hsk', nodes, territories: [], bands, rings: [], width, height };
}

function layoutByMastery(base: BaseNode[]): MeridianLayout {
  const { ringRx, ringRy, ringLabelPad } = MERIDIAN_METRICS;
  const rings: MeridianRingGuide[] = [
    { ring: 0, rx: ringRx[0], ry: ringRy[0], label: 'Mastered core 已臻' },
    { ring: 1, rx: ringRx[1], ry: ringRy[1], label: 'In progress 修习' },
    { ring: 2, rx: ringRx[2], ry: ringRy[2], label: 'Upcoming 未启' },
  ];
  const nodes: MeridianLayoutNode[] = [];
  const cx = ringRx[2] + ringLabelPad;
  const cy = ringRy[2] + ringLabelPad;

  for (const ring of [0, 1, 2] as const) {
    const members = base
      .filter((b) => b.ring === ring)
      .sort((a, b) => b.percent - a.percent || byCreatedStable(a.lesson, b.lesson));
    const n = Math.max(1, members.length);
    members.forEach((m, i) => {
      // half-step rotation per ring keeps neighbouring rings from aligning
      // radially — labels never stack through the same spoke
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2 + (ring * Math.PI) / n;
      nodes.push({
        lessonId: m.lesson.id,
        x: cx + Math.cos(angle) * ringRx[ring],
        y: cy + Math.sin(angle) * ringRy[ring],
        category: m.category,
        archetype: m.archetype,
        band: m.band,
        ring,
        ringRank: i,
      });
    });
  }

  return {
    mode: 'mastery',
    nodes,
    territories: [],
    bands: [],
    rings,
    width: (ringRx[2] + ringLabelPad) * 2,
    height: (ringRy[2] + ringLabelPad) * 2,
  };
}

/** Meridian positions by lessonId (edge endpoints + focus lookups). */
export function meridianNodeMap(layout: MeridianLayout): Map<string, MeridianLayoutNode> {
  return new Map(layout.nodes.map((n) => [n.lessonId, n]));
}
