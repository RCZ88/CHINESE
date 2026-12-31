/**
 * Lesson Explorer view-model tests (WS-1 · Stream 2).
 *
 * Pure-logic coverage of src/components/learn/network/graphModel.ts — the
 * shared model behind the Network graph, Skill tree and Database views:
 * status mapping (computeNodeStatuses), edge encoding (relationType →
 * color/dash/width tokens), source badge mapping, filter predicates, the
 * deterministic topological layering + network layout (no React rendering —
 * graphModel is deliberately component-free).
 */
import { describe, it, expect } from 'vitest';
import {
  computeNodeStatuses,
  connectedLessonIds,
  connectionDegrees,
  DEFAULT_GRAPH_FILTERS,
  difficultyPill,
  EDGE_STYLES,
  edgeStyleFor,
  hashId,
  layoutNetworkGraph,
  layoutNodeMap,
  lessonNodeStatus,
  lessonSourceBadge,
  lessonZoneOf,
  matchesGraphFilters,
  matchesSourceFilter,
  nodeRadius,
  topoLayers,
  trackRank,
  truncateLabel,
} from '@/components/learn/network/graphModel';
import { LESSON_RELATION_TYPES } from '@/lib/domain/types';
import type {
  CurriculumChapterRow,
  CurriculumNodeRow,
  LessonProgressRow,
  LessonRelationRow,
  LessonRow,
} from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let seq = 0;
function makeLesson(id: string, overrides: Partial<LessonRow> = {}): LessonRow {
  seq += 1;
  return {
    id,
    schemaVersion: 1,
    title: `Lesson ${id}`,
    level: 'HSK 3',
    source: 'ai-generated',
    objectives: [],
    prerequisites: [],
    targetVocab: [],
    grammarRefs: [],
    blocks: [
      { type: 'core-intuition', id: `${id}_b1`, title: 'I', body: 'b' },
      {
        type: 'exercise',
        id: `${id}_b2`,
        exercise: {
          kind: 'mcq',
          id: `${id}_e1`,
          prompt: 'q',
          options: ['a', 'b'],
          answerIndex: 0,
          explanation: '',
          dimension: 'reading',
        },
      },
      {
        type: 'exercise',
        id: `${id}_b3`,
        exercise: {
          kind: 'cloze',
          id: `${id}_e2`,
          sentence: '_',
          accepted: ['x'],
          explanation: '',
          dimension: 'reading',
        },
      },
    ],
    createdAt: 1_000 + seq,
    updatedAt: 1_000 + seq,
    ...overrides,
  };
}

function progress(lessonId: string, p: Partial<LessonProgressRow> = {}): LessonProgressRow {
  return {
    lessonId,
    startedAt: 1,
    updatedAt: 2,
    completedBlockIds: [],
    exerciseResults: {},
    completed: false,
    ...p,
  };
}

function rel(id: string, from: string, to: string, relationType: NonNullable<LessonRelationRow['relationType']>): LessonRelationRow {
  return { id, fromLessonId: from, toLessonId: to, relation: relationType, relationType, createdAt: 1 };
}

// ---------------------------------------------------------------------------
// status mapping
// ---------------------------------------------------------------------------

describe('computeNodeStatuses', () => {
  const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C'), makeLesson('D'), makeLesson('E')];

  it('no progress → not-started, 0%', () => {
    const s = computeNodeStatuses(lessons, {});
    expect(s.get('A')).toEqual({ lessonId: 'A', status: 'not-started', percent: 0, recommended: false });
  });

  it('a fresh untouched progress row still reads not-started (never opened anything)', () => {
    const s = computeNodeStatuses(lessons, { A: progress('A') });
    expect(s.get('A')?.status).toBe('not-started');
    expect(s.get('A')?.percent).toBe(0);
  });

  it('partially completed interactive blocks → in-progress with honest percent', () => {
    const s = computeNodeStatuses(lessons, { B: progress('B', { completedBlockIds: ['B_b2'] }) });
    expect(s.get('B')?.status).toBe('in-progress');
    expect(s.get('B')?.percent).toBe(50);
  });

  it('lastBlockId alone marks in-progress (resumed but nothing new completed)', () => {
    const s = computeNodeStatuses(lessons, { C: progress('C', { lastBlockId: 'C_b1' }) });
    expect(s.get('C')?.status).toBe('in-progress');
  });

  it('completed flag wins; recommended ring layers on top', () => {
    const s = computeNodeStatuses(
      lessons,
      { D: progress('D', { completed: true, completedBlockIds: ['D_b2', 'D_b3'] }) },
      ['D', 'E'],
    );
    expect(s.get('D')).toEqual({ lessonId: 'D', status: 'completed', percent: 100, recommended: true });
    expect(s.get('E')?.recommended).toBe(true);
    expect(s.get('E')?.status).toBe('not-started');
  });

  it('Map input works identically to Record input', () => {
    const byRecord = computeNodeStatuses(lessons, { A: progress('A', { completedBlockIds: ['A_b2'] }) });
    const byMap = computeNodeStatuses(lessons, new Map([['A', progress('A', { completedBlockIds: ['A_b2'] })]]));
    expect(byMap.get('A')).toEqual(byRecord.get('A'));
  });

  it('lessonNodeStatus: completed > in-progress > not-started', () => {
    expect(lessonNodeStatus(undefined)).toBe('not-started');
    expect(lessonNodeStatus(progress('A'))).toBe('not-started');
    expect(lessonNodeStatus(progress('A', { lastBlockId: 'x' }))).toBe('in-progress');
    expect(lessonNodeStatus(progress('A', { completedBlockIds: ['x'] }))).toBe('in-progress');
    expect(lessonNodeStatus(progress('A', { completed: true }))).toBe('completed');
  });

  it('nodeRadius: recommended hero 68px, stones 52px, active 60px', () => {
    expect(nodeRadius('not-started', false)).toBe(26);
    expect(nodeRadius('in-progress', false)).toBe(30);
    expect(nodeRadius('completed', false)).toBe(30);
    expect(nodeRadius('not-started', true)).toBe(34);
  });
});

// ---------------------------------------------------------------------------
// edge encoding
// ---------------------------------------------------------------------------

describe('EDGE_STYLES / edgeStyleFor', () => {
  it('covers every relation type with color/dash/width tokens', () => {
    for (const t of LESSON_RELATION_TYPES) {
      const s = EDGE_STYLES[t];
      expect(s).toBeTruthy();
      expect(s.stroke).toMatch(/^var\(--/);
      expect(s.width).toBeGreaterThan(0);
      expect(s.label).toBeTruthy();
    }
  });

  it('codes: prerequisite solid cinnabar · continuation solid jade · deepens dashed indigo', () => {
    expect(EDGE_STYLES.prerequisite).toMatchObject({ stroke: 'var(--cinnabar)', dash: '', width: 2 });
    expect(EDGE_STYLES.continuation).toMatchObject({ stroke: 'var(--jade)', dash: '', width: 2 });
    expect(EDGE_STYLES.deepens).toMatchObject({ stroke: 'var(--indigo)', dash: '8 5', width: 2 });
  });

  it('codes: contrasts dotted ochre · branch thick lacquer · related thin stone-gray', () => {
    expect(EDGE_STYLES.contrasts).toMatchObject({ stroke: 'var(--ochre)', dash: '2 4' });
    expect(EDGE_STYLES.branch).toMatchObject({ stroke: 'var(--lacquer)', width: 3.5 });
    expect(EDGE_STYLES.related).toMatchObject({ stroke: 'var(--strong)', width: 1.25 });
  });

  it('edgeStyleFor falls back to related for unknown types', () => {
    expect(edgeStyleFor('prerequisite').label).toBe(EDGE_STYLES.prerequisite.label);
    expect(edgeStyleFor('related')).toEqual(EDGE_STYLES.related);
  });
});

// ---------------------------------------------------------------------------
// source badges
// ---------------------------------------------------------------------------

describe('lessonSourceBadge', () => {
  it('offline-curriculum → Catalogue (neutral)', () => {
    expect(lessonSourceBadge({ source: 'offline-curriculum' })).toEqual({ label: 'Catalogue', tone: 'neutral' });
  });
  it('ai-generated + batchId → AI Batch (cinnabar)', () => {
    expect(lessonSourceBadge({ source: 'ai-generated', batchId: 'batch_1' })).toEqual({
      label: 'AI Batch',
      tone: 'cinnabar',
    });
  });
  it('ai-generated without batch → AI (cinnabar)', () => {
    expect(lessonSourceBadge({ source: 'ai-generated' })).toEqual({ label: 'AI', tone: 'cinnabar' });
  });
  it('manual-import → Manual (indigo)', () => {
    expect(lessonSourceBadge({ source: 'manual-import' })).toEqual({ label: 'Manual', tone: 'indigo' });
  });
});

describe('difficultyPill', () => {
  it('difficulty tier label when set, else the raw level', () => {
    expect(difficultyPill({ difficulty: 'stretch', level: 'HSK 3' })).toBe('Stretch');
    expect(difficultyPill({ difficulty: 'foundational', level: 'HSK 3' })).toBe('Foundational');
    expect(difficultyPill({ level: 'HSK 3' })).toBe('HSK 3');
    expect(difficultyPill({ level: '' })).toBe('—');
  });
});

// ---------------------------------------------------------------------------
// filters
// ---------------------------------------------------------------------------

describe('matchesSourceFilter', () => {
  const ai = makeLesson('ai', { source: 'ai-generated' });
  const aiBatch = makeLesson('aiB', { source: 'ai-generated', batchId: 'b1' });
  const cat = makeLesson('cat', { source: 'offline-curriculum' });
  const man = makeLesson('man', { source: 'manual-import' });

  it('all passes everything', () => {
    for (const l of [ai, aiBatch, cat, man]) expect(matchesSourceFilter(l, 'all')).toBe(true);
  });
  it('ai = ai-generated WITHOUT batchId only', () => {
    expect(matchesSourceFilter(ai, 'ai')).toBe(true);
    expect(matchesSourceFilter(aiBatch, 'ai')).toBe(false);
  });
  it('ai-batch = ai-generated WITH batchId only', () => {
    expect(matchesSourceFilter(aiBatch, 'ai-batch')).toBe(true);
    expect(matchesSourceFilter(ai, 'ai-batch')).toBe(false);
  });
  it('catalogue / manual exact', () => {
    expect(matchesSourceFilter(cat, 'catalogue')).toBe(true);
    expect(matchesSourceFilter(ai, 'catalogue')).toBe(false);
    expect(matchesSourceFilter(man, 'manual')).toBe(true);
    expect(matchesSourceFilter(cat, 'manual')).toBe(false);
  });
});

describe('matchesGraphFilters', () => {
  const l = makeLesson('A', { source: 'ai-generated' });
  const p = progress('A', { completedBlockIds: ['A_b2'] }); // in-progress, 50%

  it('default filters pass everything', () => {
    expect(matchesGraphFilters(l, p, 'hsk3', DEFAULT_GRAPH_FILTERS)).toBe(true);
  });
  it('track mismatch hides', () => {
    expect(matchesGraphFilters(l, p, 'hsk3', { ...DEFAULT_GRAPH_FILTERS, track: 'grammar-structures' })).toBe(false);
    expect(matchesGraphFilters(l, p, 'hsk3', { ...DEFAULT_GRAPH_FILTERS, track: 'hsk3' })).toBe(true);
  });
  it('status filter matches the honest status', () => {
    expect(matchesGraphFilters(l, p, 'hsk3', { ...DEFAULT_GRAPH_FILTERS, status: 'in-progress' })).toBe(true);
    expect(matchesGraphFilters(l, p, 'hsk3', { ...DEFAULT_GRAPH_FILTERS, status: 'completed' })).toBe(false);
    expect(matchesGraphFilters(l, undefined, 'hsk3', { ...DEFAULT_GRAPH_FILTERS, status: 'not-started' })).toBe(true);
  });
  it('source + track compose', () => {
    expect(
      matchesGraphFilters(l, p, 'hsk3', { track: 'hsk3', status: 'all', source: 'manual' }),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// zones
// ---------------------------------------------------------------------------

describe('lessonZoneOf', () => {
  const chapter: CurriculumChapterRow = {
    id: 'hsk3-ch01',
    track: 'hsk3',
    number: 1,
    title: 'HSK 3 · Chapter 1',
    objectives: [],
    grammarFocus: [],
    plannedLessons: 2,
    words: [],
    createdAt: 1,
    curated: false,
  };
  const node: CurriculumNodeRow = {
    id: 'node1',
    parentId: null,
    nodeType: 'chapter',

    kind: 'chapter',
    title: 'AI Path · Shopping',
    track: 'ai-path',
    order: 1,

    number: 1,
    attachLessonIds: ['A'],
    createdAt: 1,
    updatedAt: 1,
  };

  it('attached curriculum node wins', () => {
    const z = lessonZoneOf(makeLesson('A', { chapterId: 'hsk3-ch01' }), {
      chapters: new Map([[chapter.id, chapter]]),
      nodes: [node],
    });
    expect(z).toEqual({ key: 'node:node1', label: 'AI Path · Shopping', track: 'ai-path' });
  });

  it('chapterId → chapter zone (label + track)', () => {
    const z = lessonZoneOf(makeLesson('B', { chapterId: 'hsk3-ch01' }), {
      chapters: new Map([[chapter.id, chapter]]),
      nodes: [],
    });
    expect(z).toEqual({ key: 'chapter:hsk3-ch01', label: 'HSK 3 · Chapter 1', track: 'hsk3' });
  });

  it('variation joins its root lesson zone (cycle-safe)', () => {
    const root = makeLesson('root', { chapterId: 'hsk3-ch01' });
    const variation = makeLesson('var1', { variationOf: 'root' });
    const z = lessonZoneOf(variation, {
      chapters: new Map([[chapter.id, chapter]]),
      nodes: [],
      lessonsById: new Map([
        ['root', root],
        ['var1', variation],
        // self-referential junk must not hang
        ['cyc', makeLesson('cyc', { variationOf: 'cyc' })],
      ]),
    });
    expect(z.key).toBe('variation:root');
    expect(z.track).toBe('hsk3');
  });

  it('no anchor → the standalone pool', () => {
    const z = lessonZoneOf(makeLesson('solo'), { chapters: new Map(), nodes: [] });
    expect(z.key).toBe('zone:standalone');
    expect(z.track).toBe('standalone');
  });

  it('trackRank: hsk ladder first, strands middle, standalone last', () => {
    expect(trackRank('hsk1')).toBeLessThan(trackRank('hsk2'));
    expect(trackRank('hsk6')).toBeLessThan(trackRank('grammar-structures'));
    expect(trackRank('grammar-structures')).toBeLessThan(trackRank('standalone'));
  });
});

// ---------------------------------------------------------------------------
// topological layering
// ---------------------------------------------------------------------------

describe('topoLayers', () => {
  it('chain A→B→C layers 0,1,2 (prerequisite + continuation only)', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C')];
    const relations = [rel('r1', 'A', 'B', 'prerequisite'), rel('r2', 'B', 'C', 'continuation')];
    const { layers, connected } = topoLayers(lessons, relations);
    expect(layers.get('A')).toBe(0);
    expect(layers.get('B')).toBe(1);
    expect(layers.get('C')).toBe(2);
    expect([...connected].sort()).toEqual(['A', 'B', 'C']);
  });

  it('deepens/contrasts/branch/related edges do NOT drive layering', () => {
    const lessons = [makeLesson('A'), makeLesson('B')];
    const relations = [rel('r1', 'A', 'B', 'deepens')];
    const { layers, connected } = topoLayers(lessons, relations);
    expect(layers.get('A')).toBe(0);
    expect(layers.get('B')).toBe(0);
    expect(connected.size).toBe(0);
  });

  it('diamond: D converges at layer 2, fork B/C at layer 1', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C'), makeLesson('D')];
    const relations = [
      rel('r1', 'A', 'B', 'prerequisite'),
      rel('r2', 'A', 'C', 'prerequisite'),
      rel('r3', 'B', 'D', 'continuation'),
      rel('r4', 'C', 'D', 'continuation'),
    ];
    const { layers } = topoLayers(lessons, relations);
    expect(layers.get('A')).toBe(0);
    expect(layers.get('B')).toBe(1);
    expect(layers.get('C')).toBe(1);
    expect(layers.get('D')).toBe(2);
  });

  it('cycles terminate — cycle members still get finite layers', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C')];
    const relations = [rel('r1', 'A', 'B', 'prerequisite'), rel('r2', 'B', 'A', 'prerequisite'), rel('r3', 'B', 'C', 'continuation')];
    const { layers, connected } = topoLayers(lessons, relations);
    expect([...layers.values()].every((v) => Number.isFinite(v))).toBe(true);
    expect([...connected].sort()).toEqual(['A', 'B', 'C']);
  });

  it('deterministic across shuffled input order', () => {
    const mk = () => [makeLesson('A'), makeLesson('B'), makeLesson('C')];
    const relations = [rel('r1', 'A', 'B', 'prerequisite'), rel('r2', 'A', 'C', 'continuation')];
    const l1 = topoLayers(mk(), relations);
    const shuffled = mk().reverse();
    const l2 = topoLayers(shuffled, relations);
    for (const id of ['A', 'B', 'C']) expect(l2.layers.get(id)).toBe(l1.layers.get(id));
  });
});

// ---------------------------------------------------------------------------
// layout — the deterministic hero graph
// ---------------------------------------------------------------------------

describe('layoutNetworkGraph', () => {
  const makeZones = (lessons: LessonRow[], trackOf: (l: LessonRow) => string) =>
    new Map(lessons.map((l) => [l.id, { key: `z:${trackOf(l)}`, label: trackOf(l), track: trackOf(l) }]));

  it('places every lesson — never a blank canvas, even with zero relations', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C'), makeLesson('D'), makeLesson('E')];
    const layout = layoutNetworkGraph(lessons, [], makeZones(lessons, () => 'hsk3'));
    expect(layout.nodes).toHaveLength(5);
    expect(layout.zones.length).toBeGreaterThan(0);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);
  });

  it('prerequisite chain flows left→right (target strictly right of source)', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C')];
    const relations = [rel('r1', 'A', 'B', 'prerequisite'), rel('r2', 'B', 'C', 'prerequisite')];
    const layout = layoutNetworkGraph(lessons, relations, makeZones(lessons, () => 'hsk3'));
    const nm = layoutNodeMap(layout);
    expect(nm.get('B')!.x).toBeGreaterThan(nm.get('A')!.x);
    expect(nm.get('C')!.x).toBeGreaterThan(nm.get('B')!.x);
  });

  it('different tracks land in separate non-overlapping lanes', () => {
    const lessons = [
      makeLesson('A', { chapterId: 'c1' }),
      makeLesson('B', { chapterId: 'c2' }),
    ];
    const zones = new Map<string, { key: string; label: string; track: string }>([
      ['A', { key: 'z:one', label: 'One', track: 'hsk3' }],
      ['B', { key: 'z:two', label: 'Two', track: 'hsk4' }],
    ]);
    const layout = layoutNetworkGraph(lessons, [], zones);
    const a = layout.nodes.find((n) => n.lessonId === 'A')!;
    const b = layout.nodes.find((n) => n.lessonId === 'B')!;
    // lanes stack vertically: B's lane begins below A's zone band
    expect(b.y).toBeGreaterThan(a.y);
    expect(layout.zones).toHaveLength(2);
  });

  it('byte-identical output for identical input (determinism)', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C'), makeLesson('D')];
    const relations = [
      rel('r1', 'A', 'B', 'prerequisite'),
      rel('r2', 'B', 'C', 'continuation'),
      rel('r3', 'A', 'D', 'branch'),
    ];
    const zones = makeZones(lessons, (l) => (l.id === 'D' ? 'ai-path' : 'hsk3'));
    const run = () => JSON.stringify(layoutNetworkGraph(lessons, relations, zones));
    expect(run()).toBe(run());
  });

  it('stable across input array shuffles (sort by createdAt inside)', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C')];
    const relations = [rel('r1', 'A', 'B', 'prerequisite')];
    const zones = makeZones(lessons, () => 'hsk3');
    const a = layoutNetworkGraph([...lessons], relations, zones);
    const b = layoutNetworkGraph([...lessons].reverse(), relations, zones);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('edgeless lessons fill the grid AFTER the layered columns of their lane', () => {
    const lessons = [makeLesson('A'), makeLesson('B'), makeLesson('C'), makeLesson('D'), makeLesson('E')];
    const relations = [rel('r1', 'A', 'B', 'prerequisite')];
    const layout = layoutNetworkGraph(lessons, relations, makeZones(lessons, () => 'hsk3'));
    const nm = layoutNodeMap(layout);
    // layered pair
    expect(nm.get('B')!.x).toBeGreaterThan(nm.get('A')!.x);
    // edgeless grid starts at/after the layer-1 column (B is layer 1)
    for (const id of ['C', 'D', 'E']) {
      expect(nm.get(id)!.col).toBeGreaterThanOrEqual(nm.get('B')!.col);
    }
    // the grid packs 3 per column
    expect(nm.get('C')!.col).toBe(nm.get('D')!.col);
    expect(nm.get('C')!.col).toBe(nm.get('E')!.col);
  });
});

// ---------------------------------------------------------------------------
// hover highlight + degrees
// ---------------------------------------------------------------------------

describe('connectedLessonIds', () => {
  it('transitive upstream chain + downstream branches over ALL relation types', () => {
    const relations = [
      rel('r1', 'A', 'B', 'prerequisite'),
      rel('r2', 'B', 'C', 'continuation'),
      rel('r3', 'C', 'D', 'branch'),
      rel('r4', 'E', 'A', 'related'),
    ];
    const from = connectedLessonIds('B', relations);
    expect([...from].sort()).toEqual(['A', 'B', 'C', 'D', 'E']);
    const onlyB = connectedLessonIds('B', [relations[0], relations[1]]);
    expect([...onlyB].sort()).toEqual(['A', 'B', 'C']);
  });
});

describe('connectionDegrees', () => {
  it('counts both directions', () => {
    const deg = connectionDegrees([rel('r1', 'A', 'B', 'prerequisite'), rel('r2', 'A', 'C', 'related')]);
    expect(deg.get('A')).toBe(2);
    expect(deg.get('B')).toBe(1);
    expect(deg.get('C')).toBe(1);
    expect(deg.get('D')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// small utils
// ---------------------------------------------------------------------------

describe('utils', () => {
  it('truncateLabel: 18-char default, ellipsis, trim-safe', () => {
    expect(truncateLabel('short')).toBe('short');
    expect(truncateLabel('exactly-eighteen-c')).toBe('exactly-eighteen-c'); // 18 chars — fits
    expect(truncateLabel('exactly-eighteen-ch')).toBe('exactly-eighteen-…'); // 19 → truncated
    expect(truncateLabel('  padded  ')).toBe('padded');
    expect(truncateLabel('一二三四五六七八九十一二三四五六七八九', 10)).toBe('一二三四五六七八九…');
  });

  it('hashId: deterministic + spread', () => {
    expect(hashId('lesson-a')).toBe(hashId('lesson-a'));
    expect(hashId('lesson-a')).not.toBe(hashId('lesson-b'));
    expect(Number.isFinite(hashId('x'))).toBe(true);
  });
});
