/**
 * Stream B — LessonV2 renderer & registry tests (schema level).
 *
 * (a) BLOCK_V2_REGISTRY covers exactly V2_BLOCK_KINDS with well-formed meta.
 * (b) a hand-built LessonV2 artifact — 3 top-level sections, one nested —
 *     covering 8 different new block kinds passes validateLessonV2Artifact.
 * (c) semantic validation catches: out-of-bounds annotated-sentence spans,
 *     bad segmentation-view token slices, flow-diagram edges to nonexistent
 *     nodes, comprehension answerIndex out of range, draggable-order
 *     non-permutation answers, duplicate block ids, section depth 4.
 * (d) toLessonRow: flattened blocks match depth-first section order,
 *     schemaVersion 2, sections preserved.
 * (e) isV2Lesson + upgradeLessonV1ToSections round-trip (V1 blocks are
 *     valid V2 blocks; V1 rows are not V2 lessons).
 * (f) a legacy V1 lesson still validates against the untouched V1 schema —
 *     proving no regression.
 */
import { describe, it, expect } from 'vitest';
import {
  lessonSchema,
  LESSON_BLOCK_KINDS,
} from '@/lib/lessons/schema';
import type { LessonRow } from '@/lib/domain/types';
import {
  V2_BLOCK_KINDS,
  lessonV2Schema,
  lessonSectionV2Schema,
  v2BlockSchema,
  validateLessonV2Artifact,
  flattenSections,
  sectionDepth,
  toLessonRow,
  upgradeLessonV1ToSections,
  isV2Lesson,
  LESSON_V2_SCHEMA_VERSION,
  type LessonV2,
  type V2Block,
} from '@/lib/lessons/v2/schema';
import {
  BLOCK_V2_REGISTRY,
  V2_REGISTRY_CATEGORIES,
  isV2BlockKind,
  blockCategory,
} from '@/lib/lessons/v2/registry';

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

/** A schema-valid V2 artifact: 3 top-level sections, s2 nests s2-1. */
const v2Fixture = {
  id: 'lesson-v2-fixture',
  schemaVersion: 2,
  title: '当前 vs 目前 — “current” in time',
  level: 'HSK 4',
  source: 'manual-import',
  objectives: ['distinguish 当前 from 目前', 'use both in sentences'],
  prerequisites: [],
  targetVocab: [
    { word: '当前', pinyin: 'dāngqián', meaning: 'current; present (formal)' },
    { word: '目前', pinyin: 'mùqián', meaning: 'at present; for now' },
  ],
  grammarRefs: [],
  pedagogy: {
    coreIntuition: '当前 points AT the state of affairs; 目前 points AT the time now.',
  },
  sections: [
    {
      id: 's1',
      title: 'The rule',
      summary: 'The pattern and the flagship comparison.',
      blocks: [
        {
          type: 'grammar-rule',
          id: 'b1',
          title: '快要 … 了 — imminent change',
          statement: 'S + 快要 + V + 了',
          explanation: 'Marks an action that is about to happen.',
          register: 'spoken; written prefers 将要',
          exceptions: ['negatives prefer 快…了 without 要'],
        },
        {
          type: 'synonym-comparison',
          id: 'b2',
          focus: '当前 vs 目前 — which “current”?',
          words: [
            {
              word: '当前',
              pinyin: 'dāngqián',
              partOfSpeech: 'time noun / attributive',
              core: 'the current state of affairs (points at the situation)',
              syntax: '当前 + N / 当前，S + V',
              contexts: ['formal writing', 'news', 'policy'],
              examples: [{ zh: '当前的形势很好。', en: 'The current situation is good.' }],
            },
            {
              word: '目前',
              pinyin: 'mùqián',
              partOfSpeech: 'time noun',
              core: 'at present, for the time being (points at the time)',
              syntax: '目前 + S + V',
              contexts: ['neutral register', 'spoken', 'written'],
              examples: [{ zh: '他目前在国外。', en: 'He is abroad at present.' }],
            },
          ],
          ruleOfThumb: '当前 leans formal/attributive; 目前 is the everyday time adverb.',
        },
      ],
    },
    {
      id: 's2',
      title: 'Analysis',
      blocks: [
        {
          type: 'annotated-sentence',
          id: 'b3',
          sentence: '当前的形势很好。',
          pinyin: 'dāngqián de xíngshì hěn hǎo.',
          translation: 'The current situation is good.',
          annotations: [
            { start: 0, end: 2, label: '当前', note: 'attributive time noun', tone: 'frame' },
            { start: 3, end: 5, label: '形势', note: 'the topic noun', tone: 'slot' },
          ],
        },
        {
          type: 'segmentation-view',
          id: 'b4',
          sentence: '他目前在国外。',
          tokens: [
            { text: '他', start: 0, end: 1, gloss: 'he' },
            { text: '目前', start: 1, end: 3, gloss: 'at present' },
            { text: '在', start: 3, end: 4, gloss: 'at / in' },
            { text: '国外', start: 4, end: 6, gloss: 'abroad' },
            { text: '。', start: 6, end: 7, isPunct: true },
          ],
          note: 'two-character words dominate this sentence',
        },
      ],
      sections: [
        {
          id: 's2-1',
          title: 'Structure',
          blocks: [
            {
              type: 'sentence-tree',
              id: 'b5',
              sentence: '当前的形势很好。',
              translation: 'The current situation is good.',
              tree: {
                label: 'S',
                children: [
                  {
                    label: 'NP',
                    text: '当前的形势',
                    children: [
                      { label: 'Attr', text: '当前的' },
                      { label: 'N', text: '形势' },
                    ],
                  },
                  {
                    label: 'VP',
                    text: '很好',
                    children: [
                      { label: 'Adv', text: '很' },
                      { label: 'Adj', text: '好' },
                    ],
                  },
                ],
              },
            },
            {
              type: 'collocations',
              id: 'b6',
              word: '形势',
              collocations: [
                {
                  pattern: '当前 + 形势',
                  example: '当前的形势很复杂。',
                  translation: 'The current situation is complex.',
                },
                {
                  pattern: '形势 + 严峻',
                  example: '形势很严峻。',
                  translation: 'The situation is grave.',
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 's3',
      title: 'Practice',
      blocks: [
        {
          type: 'draggable-order',
          id: 'b7',
          title: 'Order the sentence',
          prompt: 'Build: “He is abroad at present.”',
          tokens: ['国外', '目前', '他', '在', '。'],
          answer: ['他', '目前', '在', '国外', '。'],
          translation: 'He is abroad at present.',
        },
        {
          type: 'comprehension-questions',
          id: 'b8',
          title: 'Check yourself',
          questions: [
            {
              prompt: 'Which word is the neutral, everyday time adverb?',
              options: ['当前', '目前'],
              answerIndex: 1,
              explanation: '目前 works as a plain time adverb in both speech and writing.',
              dimension: 'grammar',
            },
          ],
        },
      ],
    },
  ],
};

/** Deep-clone the fixture then patch it (keeps each failure case isolated). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mutated(patch: (lesson: any) => void): unknown {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const copy = JSON.parse(JSON.stringify(v2Fixture)) as any;
  patch(copy);
  return copy;
}

/** A schema-valid legacy V1 lesson (same shape the V1 tests use). */
const v1Fixture = {
  id: 'lesson-v1-fixture',
  schemaVersion: 1,
  title: '对…来说 — perspective',
  level: 'HSK 2',
  source: 'ai-generated',
  objectives: ['express perspective with 对…来说'],
  prerequisites: [],
  targetVocab: [{ word: '对', pinyin: 'duì', meaning: 'towards; for' }],
  grammarRefs: ['对…来说'],
  blocks: [
    { type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'A frame around the topic.' },
    { type: 'word-order-formula', id: 'b2', title: 'Formula', formula: '对 + A + 来说', explanation: 'frame around slot A' },
    {
      type: 'examples',
      id: 'b3',
      title: 'Examples',
      items: [{ hanzi: '对小明来说，这本书很难。', pinyin: 'duì xiǎomíng lái shuō', translation: 'For Xiaoming…' }],
    },
    {
      type: 'exercise',
      id: 'b4',
      exercise: {
        kind: 'mcq',
        id: 'm1',
        prompt: 'Pick the natural one',
        options: ['我可以说话', '我会说话'],
        answerIndex: 1,
        explanation: '会 marks a learned ability.',
        dimension: 'grammar',
      },
    },
    { type: 'recap', id: 'b5', title: 'Recap', body: 'Done' },
  ],
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
};

// ---------------------------------------------------------------------------
// (a) registry coverage
// ---------------------------------------------------------------------------

describe('Stream B · BLOCK_V2_REGISTRY coverage', () => {
  it('covers exactly V2_BLOCK_KINDS — no gaps, no extras', () => {
    expect(Object.keys(BLOCK_V2_REGISTRY).sort()).toEqual([...V2_BLOCK_KINDS].sort());
    expect(Object.keys(BLOCK_V2_REGISTRY)).toHaveLength(V2_BLOCK_KINDS.length);
  });

  it('every entry is well-formed: known category, non-empty label + prompt-facing description', () => {
    const categories = new Set<string>(V2_REGISTRY_CATEGORIES);
    for (const [kind, meta] of Object.entries(BLOCK_V2_REGISTRY)) {
      expect(categories.has(meta.category), `${kind} category ${meta.category}`).toBe(true);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(20); // a real one-liner, not a stub
    }
  });

  it('isV2BlockKind: true for new kinds, false for V1 kinds and garbage', () => {
    expect(isV2BlockKind('synonym-comparison')).toBe(true);
    expect(isV2BlockKind('tone-contour')).toBe(true);
    // V1 kinds are valid V2 blocks but NOT new registry kinds
    for (const v1Kind of LESSON_BLOCK_KINDS) {
      expect(isV2BlockKind(v1Kind)).toBe(false);
    }
    expect(isV2BlockKind('not-a-kind')).toBe(false);
  });

  it('blockCategory returns registered buckets for representative kinds', () => {
    expect(V2_REGISTRY_CATEGORIES).toHaveLength(6);
    expect(blockCategory('grammar-rule')).toBe('explanatory');
    expect(blockCategory('synonym-comparison')).toBe('analysis');
    expect(blockCategory('passage')).toBe('reading');
    expect(blockCategory('comprehension-questions')).toBe('practice');
    expect(blockCategory('flow-diagram')).toBe('visual');
    expect(blockCategory('tone-contour')).toBe('multimodal');
  });
});

// ---------------------------------------------------------------------------
// (b) the hand-built artifact validates (shape + semantics)
// ---------------------------------------------------------------------------

describe('Stream B · LessonV2 artifact validation', () => {
  const validated = validateLessonV2Artifact(v2Fixture);

  it('passes with 3 top-level sections, one nested, 8 different new block kinds', () => {
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.lesson.sections).toHaveLength(3);
    expect(validated.lesson.sections[1].sections).toHaveLength(1); // nested s2-1
    expect(sectionDepth(validated.lesson.sections)).toBe(2);
    const kinds = new Set(flattenSections(validated.lesson.sections).map((b) => b.type));
    const newKinds = [...kinds].filter((k) => isV2BlockKind(k));
    expect(newKinds.sort()).toEqual(
      [
        'annotated-sentence',
        'collocations',
        'comprehension-questions',
        'draggable-order',
        'grammar-rule',
        'segmentation-view',
        'sentence-tree',
        'synonym-comparison',
      ].sort(),
    );
    // comprehension-questions counts as the exercise-ish block → no warnings either
    expect(validated.semanticIssues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('parses through the raw zod schema too (schemaVersion pinned to 2)', () => {
    const parsed = lessonV2Schema.safeParse(v2Fixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.schemaVersion).toBe(LESSON_V2_SCHEMA_VERSION);
      expect(parsed.data.schemaVersion).toBe(2);
    }
  });
});

// ---------------------------------------------------------------------------
// (c) semantic validation catches the seven failure classes
// ---------------------------------------------------------------------------

describe('Stream B · semantic validation failures', () => {
  it('out-of-bounds annotated-sentence span', () => {
    const result = validateLessonV2Artifact(
      mutated((l) => {
        l.sections[1].blocks[0].annotations[0] = { start: 0, end: 99, label: '当前', tone: 'frame' };
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join('\n')).toContain('out of bounds');
  });

  it('bad segmentation-view token slice (token text ≠ sentence slice)', () => {
    const result = validateLessonV2Artifact(
      mutated((l) => {
        l.sections[1].blocks[1].tokens[1].text = '明日'; // slice [1,3) is 目前
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join('\n')).toContain('does not match the sentence slice');
  });

  it('flow-diagram edge to a nonexistent node', () => {
    const result = validateLessonV2Artifact(
      mutated((l) => {
        l.sections[0].blocks.push({
          type: 'flow-diagram',
          id: 'b-flow',
          nodes: [
            { id: 'n1', label: '快要 + V' },
            { id: 'n2', label: '了 (change-of-state)' },
          ],
          edges: [{ from: 'n1', to: 'ghost-node', label: 'completes' }],
        });
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join('\n')).toContain('references a node id that does not exist');
  });

  it('comprehension answerIndex out of range', () => {
    const result = validateLessonV2Artifact(
      mutated((l) => {
        l.sections[2].blocks[1].questions[0].answerIndex = 5; // only 2 options
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join('\n')).toContain('answerIndex 5 out of range');
  });

  it('draggable-order answer is not a permutation of tokens', () => {
    const result = validateLessonV2Artifact(
      mutated((l) => {
        l.sections[2].blocks[0].answer = ['他', '目前', '在', '家', '。']; // 家 ∉ tokens
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join('\n')).toContain('not a permutation');
  });

  it('duplicate block ids across sections', () => {
    const result = validateLessonV2Artifact(
      mutated((l) => {
        l.sections[0].blocks[1].id = 'b1'; // collides with the grammar-rule block
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join('\n')).toContain('Duplicate block id "b1"');
  });

  it('section depth 4 exceeds the maximum of 3', () => {
    const grammarBlock = (id: string): V2Block => ({
      type: 'grammar-rule',
      id,
      title: 't',
      statement: 'S + V',
      explanation: 'e',
    });
    const deep = {
      ...v2Fixture,
      id: 'lesson-v2-too-deep',
      sections: [
        {
          id: 'd1',
          blocks: [grammarBlock('d-b1')],
          sections: [
            {
              id: 'd2',
              blocks: [grammarBlock('d-b2')],
              sections: [
                {
                  id: 'd3',
                  blocks: [grammarBlock('d-b3')],
                  sections: [
                    {
                      id: 'd4',
                      blocks: [grammarBlock('d-b4')],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(sectionDepth((deep as { sections: unknown }).sections as Parameters<typeof sectionDepth>[0])).toBe(4);
    const result = validateLessonV2Artifact(deep);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.join('\n')).toContain('nest 4 levels deep');
  });
});

// ---------------------------------------------------------------------------
// (d) toLessonRow
// ---------------------------------------------------------------------------

describe('Stream B · toLessonRow', () => {
  const validated = validateLessonV2Artifact(v2Fixture);
  const lesson = (validated.ok ? validated.lesson : null) as LessonV2;
  const row = toLessonRow(lesson, { origin: 'manual-paste', now: 1700000000000 });

  it('starts from a valid artifact (guard)', () => {
    expect(validated.ok).toBe(true);
    expect(lesson).not.toBeNull();
  });

  it('flattened blocks follow depth-first section order', () => {
    // s1[b1,b2] → s2[b3,b4] → s2-1[b5,b6] → s3[b7,b8]
    expect((row.blocks as V2Block[]).map((b) => b.id)).toEqual([
      'b1',
      'b2',
      'b3',
      'b4',
      'b5',
      'b6',
      'b7',
      'b8',
    ]);
  });

  it('stores schemaVersion 2, preserves sections, mints deterministic timestamps', () => {
    expect(row.schemaVersion).toBe(2);
    expect(row.createdAt).toBe(1700000000000);
    expect(row.updatedAt).toBe(1700000000000);
    expect(row.provenance?.importedBy).toBe('manual-paste');
    expect(row.sections).toEqual(lesson.sections as unknown as typeof row.sections);
    expect(isV2Lesson(row)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// (e) isV2Lesson + upgradeLessonV1ToSections round-trip
// ---------------------------------------------------------------------------

describe('Stream B · V1 → V2 upgrade round-trip', () => {
  const v1 = lessonSchema.parse(v1Fixture);
  // the zod-inferred Lesson keeps the richer contrast-row union; a stored row
  // is the domain LessonRow — same data, the nominal cast bridges the types
  const v1Row = v1 as unknown as LessonRow;

  it('V1 blocks are valid V2 blocks (additive contract)', () => {
    for (const block of v1.blocks) {
      const parsed = v2BlockSchema.safeParse(block);
      expect(parsed.success, `block ${block.type} must parse as a V2 block`).toBe(true);
    }
  });

  it('a V1 row is NOT a V2 lesson; isV2Lesson handles empty input', () => {
    expect(isV2Lesson(v1Row)).toBe(false);
    expect(isV2Lesson(undefined)).toBe(false);
    expect(isV2Lesson(null)).toBe(false);
  });

  it('upgradeLessonV1ToSections wraps the flat block list in one section', () => {
    const sections = upgradeLessonV1ToSections(v1Row);
    expect(sections).toHaveLength(1);
    expect(sections[0].id).toBe(`${v1.id}-s1`);
    expect(sections[0].blocks).toEqual(v1.blocks as unknown as V2Block[]);
    // depth-first flatten of the upgrade returns the original order
    expect(flattenSections(sections).map((b) => b.id)).toEqual(v1.blocks.map((b) => b.id));
  });

  it('the upgraded section validates against the V2 section schema', () => {
    const sections = upgradeLessonV1ToSections(v1Row);
    expect(lessonSectionV2Schema.safeParse(sections[0]).success).toBe(true);
    // and the upgraded blocks re-validate as V2 blocks through the union
    for (const b of flattenSections(sections)) {
      expect(v2BlockSchema.safeParse(b).success).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// (f) legacy V1 lesson still validates against the V1 schema — no regression
// ---------------------------------------------------------------------------

describe('Stream B · V1 schema regression guard', () => {
  it('the legacy V1 fixture still validates untouched', () => {
    const parsed = lessonSchema.safeParse(v1Fixture);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.schemaVersion).toBe(1);
      expect(parsed.data.blocks).toHaveLength(5);
    }
  });

  it('V1 block kinds remain exactly the 11 legacy kinds', () => {
    expect([...LESSON_BLOCK_KINDS]).toHaveLength(11);
    expect([...LESSON_BLOCK_KINDS]).toContain('word-order-transformer');
    // none of the new kinds leaked into the V1 registry
    for (const kind of V2_BLOCK_KINDS) {
      expect((LESSON_BLOCK_KINDS as readonly string[])).not.toContain(kind);
    }
  });
});
