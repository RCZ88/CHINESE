/**
 * Meridian Neuron Network tests (v5.6, spec §3) — pure graphModel coverage.
 *
 * The categorized neuron network behind /learn: the 5-territory category
 * classifier, the 6 rich archetype derivations + staged/recommended overlay
 * predicates, the typed synaptic edge codes, the three deterministic layouts
 * (category islands · HSK bands · mastery rings) and the synapse-chain BFS.
 * Pure functions only — no React, no Dexie (node env like learn-explorer).
 */
import { describe, it, expect } from 'vitest';
import {
  ARCHETYPE_LABELS,
  ASPECT_KEYWORDS,
  CHECKPOINT_KEYWORDS,
  CONNECTORS_KEYWORDS,
  DEFAULT_GRAPH_FILTERS,
  EDGE_STYLES,
  FRAMES_KEYWORDS,
  MERIDIAN_CATEGORIES,
  SYNAPSE_CHAIN_EDGE_TYPES,
  SYNAPSE_EDGE_CODES,
  archetypeForLesson,
  classifyLessonCategory,
  computeNodeStatuses,
  difficultyDots,
  edgeStyleFor,
  focalGlyphFor,
  isStagedForLesson,
  hskBandOf,
  layoutMeridianNetwork,
  meridianCategoryOf,
  neuronOverlay,
  synapseChain,
  synapseEdgeCodeFor,
  type LessonArchetype,
} from '@/components/learn/network/graphModel';
import { LESSON_RELATION_TYPES } from '@/lib/domain/types';
import type { LessonProgressRow, LessonRelationRow, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let seq = 0;

function ex(id: string, dimension: 'reading' | 'grammar', kind: 'cloze' | 'sentence-order' = 'cloze') {
  if (kind === 'sentence-order') {
    return { type: 'exercise' as const, id, exercise: { kind: 'sentence-order' as const, id: `${id}_x`, english: 'e', tokens: ['a', 'b'], answer: ['a', 'b'], explanation: '', dimension } };
  }
  return { type: 'exercise' as const, id, exercise: { kind: 'cloze' as const, id: `${id}_x`, sentence: '_', accepted: ['x'], explanation: '', dimension } };
}

function speakingEx(id: string) {
  return {
    type: 'exercise' as const,
    id,
    exercise: {
      kind: 'speaking' as const,
      id: `${id}_x`,
      phrase: '你好',
      pinyin: 'nǐ hǎo',
      translation: 'hello',
      dimension: 'pronunciation' as const,
    },
  };
}

function lesson(id: string, overrides: Partial<LessonRow> = {}): LessonRow {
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
    blocks: [{ type: 'core-intuition', id: `${id}_b1`, title: 'I', body: 'b' }],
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
// §3.1 classifyLessonCategory — every territory + fallback + determinism
// ---------------------------------------------------------------------------

describe('classifyLessonCategory', () => {
  it('aspect: 了 / 着 / 起来 markers land in 动相与时态', () => {
    expect(classifyLessonCategory(lesson('a1', { title: 'Ongoing state 着' }))).toBe('aspect');
    expect(classifyLessonCategory(lesson('a2', { title: 'Inchoative', grammarRefs: ['趋向 起来'] }))).toBe('aspect');
    expect(classifyLessonCategory(lesson('a3', { grammarRefs: ['了 particle'] }))).toBe('aspect');
  });

  it('frames: 把字句 / 对…来说 land in 核心句式', () => {
    expect(classifyLessonCategory(lesson('f1', { title: '把字句 disposal frame' }))).toBe('frames');
    expect(classifyLessonCategory(lesson('f2', { title: '对……来说 perspective' }))).toBe('frames');
  });

  it('connectors: 虽然 / 越 land in 逻辑连词', () => {
    expect(classifyLessonCategory(lesson('c1', { title: '虽然……但是 concessive' }))).toBe('connectors');
    expect(classifyLessonCategory(lesson('c2', { grammarRefs: ['越……越 comparative'] }))).toBe('connectors');
  });

  it('applied: practice kind + reading/speaking/tutor archetypes land in 语用与演练', () => {
    expect(classifyLessonCategory(lesson('p1', { kind: 'practice', title: 'Weak words re-exposure' }))).toBe('applied');
    expect(
      classifyLessonCategory(lesson('p2', { title: 'Tech & AI 阅读 passage' })),
    ).toBe('applied');
    expect(
      classifyLessonCategory(lesson('p3', { title: 'Tone pairs drill', blocks: [{ ...speakingEx('p3_e1') }] })),
    ).toBe('applied');
    expect(classifyLessonCategory(lesson('p4', { title: '当前 vs 目前 — tutor spark' }))).toBe('applied');
  });

  it('checkpoints: exam / 考级 titles land in 考级关隘', () => {
    expect(classifyLessonCategory(lesson('k1', { title: 'HSK 3 mock exam' }))).toBe('checkpoints');
    expect(classifyLessonCategory(lesson('k2', { title: '考级关隘 L3' }))).toBe('checkpoints');
  });

  it('fallback default: unclassified lessons land in frames (sensible default)', () => {
    expect(classifyLessonCategory(lesson('d1', { title: 'Furniture and rooms', level: 'HSK 2' }))).toBe('frames');
  });

  it('deterministic: same input twice, same territory', () => {
    const l = lesson('s1', { title: '把字句 vs 被字句', grammarRefs: ['G-ba', 'G-bei'] });
    expect(classifyLessonCategory(l)).toBe(classifyLessonCategory(l));
    expect(classifyLessonCategory(l)).toBe('frames');
  });

  it('grammarRefs are scanned before the title (authoritative signal)', () => {
    // refs carry 了 → aspect wins even though the title mentions 把
    const l = lesson('r1', { title: 'Completed 把 disposal', grammarRefs: ['了 completion'] });
    expect(classifyLessonCategory(l)).toBe('aspect');
  });

  it('the five territories are bilingual + colored + ordered', () => {
    expect(MERIDIAN_CATEGORIES.map((c) => c.id)).toEqual([
      'aspect',
      'frames',
      'connectors',
      'applied',
      'checkpoints',
    ]);
    for (const c of MERIDIAN_CATEGORIES) {
      expect(c.zh.length).toBeGreaterThan(1);
      expect(c.en.length).toBeGreaterThan(3);
      expect(c.colorVar).toBeTruthy();
    }
    expect(meridianCategoryOf('checkpoints').en).toBe('HSK Checkpoints');
  });

  it('keyword tables are exported and contain the spec markers', () => {
    expect(ASPECT_KEYWORDS).toContain('了');
    expect(ASPECT_KEYWORDS).toContain('起来');
    expect(FRAMES_KEYWORDS).toContain('把字句');
    expect(FRAMES_KEYWORDS).toContain('word order');
    expect(CONNECTORS_KEYWORDS).toContain('虽然');
    expect(CONNECTORS_KEYWORDS).toContain('越');
    expect(CHECKPOINT_KEYWORDS).toContain('exam');
  });
});

// ---------------------------------------------------------------------------
// §3.2 archetypeForLesson — all six medallions + dressing helpers
// ---------------------------------------------------------------------------

describe('archetypeForLesson', () => {
  it('grammar: pattern lesson with G- refs and a grammar title', () => {
    const l = lesson('g1', { title: 'Grammar focus — 把字句', grammarRefs: ['G-ba'] });
    expect(archetypeForLesson(l)).toBe('grammar');
  });

  it('vocab: dense targetVocab, few grammar refs, no grammar title', () => {
    const l = lesson('v1', {
      title: 'HSK 3 · Chapter 1 · Lesson 01',
      grammarRefs: ['basic Chinese word order'],
      targetVocab: Array.from({ length: 8 }, (_, i) => ({ word: `词${i}`, pinyin: 'x', meaning: 'm' })),
      blocks: [{ ...ex('v1_e1', 'reading') }, { ...ex('v1_e2', 'reading') }],
    });
    expect(archetypeForLesson(l)).toBe('vocab');
  });

  it('reading: passage title (阅读/reading)', () => {
    expect(archetypeForLesson(lesson('r1', { title: 'AI & tech 阅读' }))).toBe('reading');
    expect(archetypeForLesson(lesson('r2', { title: 'Annotated reading passage' }))).toBe('reading');
  });

  it('speaking: speaking-dimension exercise or speaking title', () => {
    expect(archetypeForLesson(lesson('s1', { blocks: [{ ...speakingEx('s1_e1') }] }))).toBe('speaking');
    expect(archetypeForLesson(lesson('s2', { title: 'Tone 2–3 pairs 音律' }))).toBe('speaking');
  });

  it('tutor: tutor / conversation title', () => {
    expect(archetypeForLesson(lesson('t1', { title: '当前 vs 目前 — tutor spark' }))).toBe('tutor');
    expect(archetypeForLesson(lesson('t2', { title: 'Conversation with the 问师' }))).toBe('tutor');
  });

  it('checkpoint: exam-blueprint titles derive the imperial seal', () => {
    expect(archetypeForLesson(lesson('c1', { title: 'HSK 3 checkpoint' }))).toBe('checkpoint');
    expect(archetypeForLesson(lesson('c2', { title: '考级模拟考' }))).toBe('checkpoint');
  });

  it('deterministic + every archetype has bilingual labels', () => {
    const l = lesson('x1', { title: 'Grammar focus — 把字句' });
    expect(archetypeForLesson(l)).toBe(archetypeForLesson(l));
    for (const key of Object.keys(ARCHETYPE_LABELS) as LessonArchetype[]) {
      expect(ARCHETYPE_LABELS[key].zh).toBeTruthy();
      expect(ARCHETYPE_LABELS[key].en).toBeTruthy();
    }
  });

  it('focalGlyphFor: grammarRefs → title → vocab → 学 fallback', () => {
    expect(focalGlyphFor(lesson('fg1', { title: 'Title 标题', grammarRefs: ['G-zhe 着'] }))).toBe('着');
    expect(focalGlyphFor(lesson('fg2', { title: '把字句 frame' }))).toBe('把');
    expect(
      focalGlyphFor(lesson('fg3', { title: 'Plain title', targetVocab: [{ word: '词典', pinyin: 'x', meaning: 'm' }] })),
    ).toBe('词');
    expect(focalGlyphFor(lesson('fg4', { title: 'Plain title' }))).toBe('学');
  });

  it('difficultyDots: tier mapping + standard default', () => {
    expect(difficultyDots({ difficulty: 'foundational', level: 'HSK 3' })).toBe(1);
    expect(difficultyDots({ difficulty: 'challenging', level: 'HSK 3' })).toBe(3);
    expect(difficultyDots({ difficulty: 'stretch', level: 'HSK 3' })).toBe(4);
    expect(difficultyDots({ level: 'HSK 3' })).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// §3.2 overlay predicates — staged + recommended
// ---------------------------------------------------------------------------

describe('neuron overlays', () => {
  it('recommended flag comes from computeNodeStatuses (existing logic)', () => {
    const lessons = [lesson('A'), lesson('B')];
    const s = computeNodeStatuses(lessons, {}, ['B']);
    expect(s.get('B')).toMatchObject({ recommended: true });
    expect(s.get('A')?.recommended).toBe(false);
  });

  it('neuronOverlay precedence: mastered seal > staged ants > halo > arc > quiet', () => {
    expect(neuronOverlay({ status: 'completed', recommended: true, staged: true })).toBe('mastered');
    expect(neuronOverlay({ status: 'not-started', staged: true })).toBe('staged');
    expect(neuronOverlay({ status: 'not-started', recommended: true })).toBe('recommended');
    expect(neuronOverlay({ status: 'in-progress' })).toBe('in-progress');
    expect(neuronOverlay({ status: 'not-started' })).toBe('not-started');
  });

  it('isStagedForLesson: pending changeset text mentioning the topic fires the ants', () => {
    const l = lesson('st1', {
      title: '把字句 disposal',
      grammarRefs: ['把字句'],
      targetVocab: [{ word: '处理', pinyin: 'x', meaning: 'm' }],
    });
    expect(isStagedForLesson(l, ['Draft lesson "把字句 disposal" — 6 blocks'])).toBe(true);
    expect(isStagedForLesson(l, ['+ structure 把字句'])).toBe(true);
    expect(isStagedForLesson(l, ['+ word 处理'])).toBe(true);
    expect(isStagedForLesson(l, ['Draft lesson "无关内容 unrelated" — 4 blocks'])).toBe(false);
    expect(isStagedForLesson(l, [])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// §3.3 typed synaptic edge codes
// ---------------------------------------------------------------------------

describe('synapseEdgeCodeFor / edgeStyleFor', () => {
  it('the five typed codes: prerequisite solid ink · continuation jade · deepens thick indigo', () => {
    expect(synapseEdgeCodeFor('prerequisite')).toMatchObject({
      key: 'ink',
      dash: '',
      width: 2,
      stroke: 'var(--ink-2)',
    });
    expect(synapseEdgeCodeFor('continuation')).toMatchObject({ key: 'jade', dash: '', width: 2 });
    expect(synapseEdgeCodeFor('deepens')).toMatchObject({ key: 'indigo', dash: '', width: 2.6 });
  });

  it('contrasts dashed cinnabar · branch dotted gold', () => {
    expect(synapseEdgeCodeFor('contrasts')).toMatchObject({
      key: 'cinnabar',
      dash: '5 4',
      stroke: 'var(--cinnabar)',
    });
    expect(synapseEdgeCodeFor('branch')).toMatchObject({
      key: 'gold',
      dash: '2 4',
      stroke: 'var(--accent-gold)',
    });
  });

  it('every relation kind has a code with dash/width/color-key + arrowhead; unknown falls back', () => {
    for (const t of LESSON_RELATION_TYPES) {
      const code = synapseEdgeCodeFor(t);
      expect(SYNAPSE_EDGE_CODES[t]).toBeDefined();
      expect(code.key).toBeTruthy();
      expect(code.width).toBeGreaterThan(0);
      expect(['triangle', 'chevron', 'dot']).toContain(code.marker);
      expect(code.label).toBeTruthy();
    }
    expect(synapseEdgeCodeFor('related').key).toBe('stone');
  });

  it('legacy edgeStyleFor contract stays intact (skill tree + database views)', () => {
    // learn-explorer asserts these exact tokens — the meridian codes are an
    // ADDITION, never a rewrite of the shared record
    expect(EDGE_STYLES.prerequisite).toMatchObject({ stroke: 'var(--cinnabar)', dash: '', width: 2 });
    expect(EDGE_STYLES.contrasts).toMatchObject({ stroke: 'var(--ochre)', dash: '2 4' });
    expect(edgeStyleFor('prerequisite').label).toBe(EDGE_STYLES.prerequisite.label);
    expect(edgeStyleFor('related')).toEqual(EDGE_STYLES.related);
  });
});

// ---------------------------------------------------------------------------
// §3.3 synapse chain — upstream + downstream BFS
// ---------------------------------------------------------------------------

describe('synapseChain', () => {
  const relations = [
    rel('r1', 'A', 'B', 'prerequisite'),
    rel('r2', 'B', 'C', 'prerequisite'),
    rel('r3', 'C', 'D', 'branch'),
    rel('r4', 'C', 'E', 'deepens'),
    rel('r5', 'X', 'A', 'contrasts'),
    rel('r6', 'Y', 'A', 'related'),
  ];

  it('BFS includes the ENTIRE transitive upstream prerequisite chain', () => {
    const from = synapseChain('C', relations);
    expect(from.has('B')).toBe(true);
    expect(from.has('A')).toBe(true); // transitive: C ← B ← A
    expect(from.has('C')).toBe(true);
  });

  it('BFS includes the downstream unlock tree (branch + deepens + continuation)', () => {
    const from = synapseChain('A', relations);
    expect(from.has('B')).toBe(true);
    expect(from.has('C')).toBe(true);
    expect(from.has('D')).toBe(true); // via branch
    expect(from.has('E')).toBe(true); // via deepens
  });

  it('contrasts and related edges never fire the synapse', () => {
    const from = synapseChain('A', relations);
    expect(from.has('X')).toBe(false); // contrasts
    expect(from.has('Y')).toBe(false); // related
  });

  it('the chain edge-type allowlist excludes contrasts', () => {
    expect(SYNAPSE_CHAIN_EDGE_TYPES).not.toContain('contrasts');
    expect(SYNAPSE_CHAIN_EDGE_TYPES).not.toContain('related');
    expect(SYNAPSE_CHAIN_EDGE_TYPES).toContain('prerequisite');
  });
});

// ---------------------------------------------------------------------------
// §3.3 the three layouts — finite coords, band columns, mastery ordering
// ---------------------------------------------------------------------------

describe('layoutMeridianNetwork', () => {
  // a mixed corpus: every territory, several bands, mixed progress
  const corpus = [
    lesson('le', { title: '了 completed action', level: 'HSK 2', grammarRefs: ['了'] }),
    lesson('zhe', { title: '着 ongoing', level: 'HSK 2', grammarRefs: ['着'] }),
    lesson('ba', { title: '把字句', level: 'HSK 3', grammarRefs: ['G-ba'] }),
    lesson('bei', { title: '被字句', level: 'HSK 3', grammarRefs: ['G-bei'] }),
    lesson('suiran', { title: '虽然……但是', level: 'HSK 2' }),
    lesson('yue', { title: '越……越', level: 'HSK 3' }),
    lesson('read1', { title: 'Annotated 阅读 passage', level: 'HSK 3' }),
    lesson('exam1', { title: 'HSK 3 mock exam', level: 'HSK 3' }),
    lesson('exam2', { title: 'HSK 4 checkpoint', level: 'HSK 4' }),
  ];
  // five exercises each → 20% steps for exact percent control
  const withExercises = (l: LessonRow) => ({
    ...l,
    blocks: [
      ...l.blocks,
      { ...ex(`${l.id}_e1`, 'reading') },
      { ...ex(`${l.id}_e2`, 'reading') },
      { ...ex(`${l.id}_e3`, 'grammar') },
      { ...ex(`${l.id}_e4`, 'grammar') },
      { ...ex(`${l.id}_e5`, 'reading') },
    ],
  });
  const lessons = corpus.map(withExercises);
  const progressById: Record<string, LessonProgressRow> = {
    le: progress('le', { completed: true, completedBlockIds: ['le_e1'] }),
    zhe: progress('zhe', { completedBlockIds: ['zhe_e1'] }), // 20%
    ba: progress('ba', { completedBlockIds: ['ba_e1', 'ba_e2', 'ba_e3'] }), // 60%
    bei: progress('bei', { completedBlockIds: ['bei_e1', 'bei_e2'] }), // 40%
  };
  const statuses = computeNodeStatuses(lessons, progressById, ['suiran']);
  const modes = ['category', 'hsk', 'mastery'] as const;

  it('places EVERY lesson with finite coordinates in all three modes (100% visible)', () => {
    for (const mode of modes) {
      const layout = layoutMeridianNetwork(mode, lessons, statuses);
      expect(layout.nodes).toHaveLength(lessons.length);
      expect(new Set(layout.nodes.map((n) => n.lessonId)).size).toBe(lessons.length);
      for (const n of layout.nodes) {
        expect(Number.isFinite(n.x)).toBe(true);
        expect(Number.isFinite(n.y)).toBe(true);
      }
      expect(layout.width).toBeGreaterThan(0);
      expect(layout.height).toBeGreaterThan(0);
    }
  });

  it('category mode: every lesson sits inside its own territory, hulls bilingual-counted', () => {
    const layout = layoutMeridianNetwork('category', lessons, statuses);
    const byCategory = new Map<string, number>();
    for (const t of layout.territories) {
      expect(t.count).toBeGreaterThan(0);
      expect(t.w).toBeGreaterThan(0);
      expect(t.h).toBeGreaterThan(0);
      byCategory.set(t.category, t.count);
    }
    // every category is one of the five territories and totals cover all lessons
    for (const c of byCategory.keys()) {
      expect(['aspect', 'frames', 'connectors', 'applied', 'checkpoints']).toContain(c);
    }
    expect([...byCategory.values()].reduce((a, b) => a + b, 0)).toBe(lessons.length);
    for (const n of layout.nodes) {
      const t = layout.territories.find((x) => x.category === n.category);
      expect(t).toBeDefined();
      expect(n.x).toBeGreaterThanOrEqual(t!.x);
      expect(n.x).toBeLessThanOrEqual(t!.x + t!.w);
      expect(n.y).toBeGreaterThanOrEqual(t!.y);
      expect(n.y).toBeLessThanOrEqual(t!.y + t!.h);
      expect(n.category).toBe(classifyLessonCategory(lessons.find((l) => l.id === n.lessonId)!));
    }
  });

  it('hsk mode: distinct column x per band, ascending band order, no overlap', () => {
    const layout = layoutMeridianNetwork('hsk', lessons, statuses);
    expect(layout.bands.length).toBeGreaterThanOrEqual(3); // HSK 2, 3, 4
    const bandsAscending = layout.bands.map((b) => b.band);
    expect(bandsAscending).toEqual([...bandsAscending].sort((a, b) => a - b));
    // every band's node-x set is disjoint from every other band's
    const xByBand = new Map<number, Set<number>>();
    for (const n of layout.nodes) {
      if (!xByBand.has(n.band)) xByBand.set(n.band, new Set());
      xByBand.get(n.band)!.add(n.x);
    }
    const bandKeys = [...xByBand.keys()];
    for (let i = 0; i < bandKeys.length; i++) {
      for (let j = i + 1; j < bandKeys.length; j++) {
        const a = xByBand.get(bandKeys[i])!;
        const b = xByBand.get(bandKeys[j])!;
        for (const x of a) expect(b.has(x)).toBe(false);
      }
    }
    // band membership matches hskBandOf
    for (const n of layout.nodes) {
      expect(n.band).toBe(hskBandOf(lessons.find((l) => l.id === n.lessonId)!));
    }
  });

  it('mastery mode: completed core ring 0, in-progress ring 1, upcoming ring 2, sorted by pct', () => {
    const layout = layoutMeridianNetwork('mastery', lessons, statuses);
    const byId = new Map(layout.nodes.map((n) => [n.lessonId, n]));
    expect(byId.get('le')!.ring).toBe(0); // completed → core
    expect(byId.get('ba')!.ring).toBe(1);
    expect(byId.get('bei')!.ring).toBe(1);
    expect(byId.get('zhe')!.ring).toBe(1);
    expect(byId.get('yue')!.ring).toBe(2); // not started
    // within the in-progress ring, ringRank follows percent DESC: ba 60 > bei 40 > zhe 20
    expect(byId.get('ba')!.ringRank).toBe(0);
    expect(byId.get('bei')!.ringRank).toBe(1);
    expect(byId.get('zhe')!.ringRank).toBe(2);
    // ring guides exist for all three rings
    expect(layout.rings.map((r) => r.ring).sort()).toEqual([0, 1, 2]);
  });

  it('byte-identical output for identical input in every mode (determinism)', () => {
    for (const mode of modes) {
      const run = () => JSON.stringify(layoutMeridianNetwork(mode, lessons, statuses));
      expect(run()).toBe(run());
    }
  });

  it('handles the empty network + zero-progress network honestly', () => {
    for (const mode of modes) {
      const empty = layoutMeridianNetwork(mode, [], new Map());
      expect(empty.nodes).toHaveLength(0);
      const noProgress = layoutMeridianNetwork(mode, [lesson('solo1')], new Map());
      for (const n of noProgress.nodes) expect(Number.isFinite(n.x)).toBe(true);
    }
  });

  it('filters still work: DEFAULT_GRAPH_FILTERS unchanged for the shared views', () => {
    expect(DEFAULT_GRAPH_FILTERS).toEqual({ track: 'all', status: 'all', source: 'all' });
  });
});
