/**
 * WS2 — structure-first lesson renderer tests.
 *
 * 1. fallbackSpans (src/lib/lessons/highlight.ts): deterministic derivation
 *    of frame/slot spans for lessons saved WITHOUT the structure-first
 *    fields — right indices from 对…来说 substring search, the formula
 *    "sandwich" slot rule, no-span behavior, determinism.
 * 2. Component smoke tests (renderToStaticMarkup + React.createElement —
 *    same conventions as tests/hw-parity.test.ts): the FormulaStage tiles
 *    (.hl-frame/.hl-slotA), the contrast ✗/✓ split, examples span chips,
 *    the LessonHero pattern pill + save-all button, and the
 *    linked-highlight focus states (matching span → .hl-underline,
 *    everything else → .hl-dim).
 * 3. Backward compatibility: a legacy lesson (no segments/spans/pedagogy)
 *    renders every block type through the real registry without error.
 */
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import * as ReactDOMServer from 'react-dom/server';
import { lessonSchema, type Lesson, type SlotRole } from '@/lib/lessons/schema';
import { fallbackSpans, fallbackKey, parseFormula, sliceBySpans, type FallbackSpan } from '@/lib/lessons/highlight';
import { LessonFocusProvider, type LessonFocusValue } from '@/components/learn/blocks/LessonFocus';
import { FormulaStage } from '@/components/learn/blocks/FormulaStage';
import { ContrastCompare } from '@/components/learn/blocks/ContrastCompare';
import { ExamplesBlock } from '@/components/learn/blocks/ExamplesBlock';
import { DialogueBlock } from '@/components/learn/blocks/DialogueBlock';
import { LessonHero, estimatedMinutes } from '@/components/learn/blocks/LessonHero';
import { BlockRenderer } from '@/components/learn/blocks/BlockRenderer';

const h = React.createElement;
type FormulaBlockT = Extract<Lesson['blocks'][number], { type: 'word-order-formula' }>;
type ContrastBlockT = Extract<Lesson['blocks'][number], { type: 'contrast-table' }>;
type ExamplesBlockT = Extract<Lesson['blocks'][number], { type: 'examples' }>;
type DialogueBlockT = Extract<Lesson['blocks'][number], { type: 'dialogue' }>;

function render(el: React.ReactElement): string {
  return ReactDOMServer.renderToStaticMarkup(el);
}

const focusOf = (role: SlotRole | null): LessonFocusValue => ({
  activeRole: role,
  setActiveRole: () => {},
});

/** Build a schema-valid lesson (zod parse guarantees the fixture shape). */
function mkLesson(blocks: unknown[], grammarRefs: string[] = ['对…来说']): Lesson {
  return lessonSchema.parse({
    id: 'lesson-ws2-test',
    schemaVersion: 1,
    title: '对…来说 — perspective',
    level: 'HSK 2',
    source: 'ai-generated',
    objectives: ['express perspective with 对…来说'],
    prerequisites: [],
    targetVocab: [{ word: '对', pinyin: 'duì', meaning: 'towards; for' }],
    grammarRefs,
    blocks,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  });
}

const mcqExercise = {
  kind: 'mcq' as const,
  id: 'm1',
  prompt: 'Pick the natural one',
  options: ['我可以说话', '我会说话'],
  answerIndex: 1,
  explanation: '会 marks a learned ability.',
  dimension: 'grammar' as const,
};

const asFormula = (lesson: Lesson): FormulaBlockT =>
  lesson.blocks.find((b) => b.type === 'word-order-formula') as FormulaBlockT;
const asContrast = (lesson: Lesson): ContrastBlockT =>
  lesson.blocks.find((b) => b.type === 'contrast-table') as ContrastBlockT;
const asExamples = (lesson: Lesson): ExamplesBlockT =>
  lesson.blocks.find((b) => b.type === 'examples') as ExamplesBlockT;
const asDialogue = (lesson: Lesson): DialogueBlockT =>
  lesson.blocks.find((b) => b.type === 'dialogue') as DialogueBlockT;

// ---------------------------------------------------------------------------
// 1. fallbackSpans — the deterministic fallback highlighter
// ---------------------------------------------------------------------------

describe('WS2 · fallbackSpans (deterministic fallback highlighter)', () => {
  it('derives frame spans at the right indices from grammarRefs 对…来说', () => {
    const lesson = mkLesson([
      {
        type: 'examples',
        id: 'ex1',
        title: 'Examples',
        items: [
          {
            hanzi: '对我来说，这本书很难。',
            pinyin: 'duì wǒ lái shuō, zhè běn shū hěn nán.',
            translation: 'For me, this book is hard.',
          },
        ],
      },
    ]);
    const map = fallbackSpans(lesson);
    const spans = map.get(fallbackKey('ex1', 0));
    expect(spans).toEqual([
      { start: 0, end: 1, role: 'frame', label: '对' },
      { start: 2, end: 4, role: 'frame', label: '来说' },
    ]);
  });

  it('yields no spans when nothing matches', () => {
    const lesson = mkLesson(
      [
        {
          type: 'examples',
          id: 'ex2',
          title: 'Examples',
          items: [{ hanzi: '他很高。', pinyin: 'tā hěn gāo.', translation: 'He is tall.' }],
        },
      ],
      [], // no grammarRefs, no formula → only the default marker pool (no match)
    );
    const map = fallbackSpans(lesson);
    expect(map.get(fallbackKey('ex2', 0))).toBeUndefined();
    expect(map.size).toBe(0);
  });

  it('is deterministic — the same lesson always yields the identical map', () => {
    const lesson = mkLesson([
      { type: 'word-order-formula', id: 'f1', title: 'Formula', formula: '对 [A] 来说', explanation: 'x' },
      {
        type: 'examples',
        id: 'ex3',
        title: 'Examples',
        items: [{ hanzi: '对小明来说，这本书很难。', pinyin: 'p', translation: 't' }],
      },
    ]);
    const a = fallbackSpans(lesson);
    const b = fallbackSpans(lesson);
    expect(JSON.stringify([...a.entries()])).toBe(JSON.stringify([...b.entries()]));
  });

  it('derives slotA between located frame markers (formula sandwich rule)', () => {
    const lesson = mkLesson([
      { type: 'word-order-formula', id: 'f1', title: 'Formula', formula: '对 [A] 来说', explanation: 'x' },
      {
        type: 'examples',
        id: 'ex3',
        title: 'Examples',
        items: [{ hanzi: '对小明来说，这本书很难。', pinyin: 'p', translation: 't' }],
      },
    ]);
    const spans = fallbackSpans(lesson).get(fallbackKey('ex3', 0))!;
    expect(spans).toContainEqual({ start: 0, end: 1, role: 'frame', label: '对' });
    expect(spans).toContainEqual({ start: 1, end: 3, role: 'slotA', label: 'A' });
    expect(spans).toContainEqual({ start: 3, end: 5, role: 'frame', label: '来说' });
    // ordered by position
    expect(spans.map((s) => s.start)).toEqual([...spans.map((s) => s.start)].sort((a, b) => a - b));
  });

  it('skips items that already carry authored spans (authored spans win)', () => {
    const lesson = mkLesson([
      {
        type: 'examples',
        id: 'ex4',
        title: 'Examples',
        items: [
          {
            hanzi: '对小明来说，这本书很难。',
            pinyin: 'p',
            translation: 't',
            spans: [{ start: 0, end: 1, role: 'frame' }],
          },
        ],
      },
    ]);
    expect(fallbackSpans(lesson).get(fallbackKey('ex4', 0))).toBeUndefined();
  });

  it('parseFormula: brackets → ordered slot roles, hanzi runs → frames', () => {
    expect(parseFormula('对 [Topic] 来说')).toEqual([
      { kind: 'frame', text: '对' },
      { kind: 'slot', role: 'slotA', label: 'Topic', text: '[A]' },
      { kind: 'frame', text: '来说' },
    ]);
    expect(parseFormula('[A] 比 [B] 更')).toEqual([
      { kind: 'slot', role: 'slotA', label: 'A', text: '[A]' },
      { kind: 'frame', text: '比' },
      { kind: 'slot', role: 'slotB', label: 'B', text: '[B]' },
      { kind: 'frame', text: '更' },
    ]);
  });

  it('sliceBySpans cuts code-point safe, clamps invalid ranges, first span wins overlaps', () => {
    expect(sliceBySpans('对小明来说', [{ start: 1, end: 3, role: 'slotA' }])).toEqual([
      { text: '对' },
      { text: '小明', role: 'slotA' },
      { text: '来说' },
    ]);
    // out-of-range span → neutral single piece (never throws, never truncates)
    expect(sliceBySpans('你好', [{ start: 5, end: 9, role: 'frame' }])).toEqual([{ text: '你好' }]);
    // overlapping spans — the earlier one wins
    expect(
      sliceBySpans('ABCD', [
        { start: 0, end: 3, role: 'frame' },
        { start: 2, end: 4, role: 'slotA' },
      ]),
    ).toEqual([
      { text: 'ABC', role: 'frame' },
      { text: 'D' },
    ]);
  });
});

// ---------------------------------------------------------------------------
// 2. Component smoke tests
// ---------------------------------------------------------------------------

describe('WS2 · FormulaStage (elevated structure stage)', () => {
  const lesson = mkLesson([
    {
      type: 'word-order-formula',
      id: 'f1',
      title: 'Structure formula',
      formula: '对 [Topic] 来说',
      explanation: 'Frame + slot + frame.',
      segments: [
        { text: '对', role: 'frame' },
        { text: '小明', role: 'slotA', label: 'Topic' },
        { text: '来说', role: 'frame' },
      ],
      slots: [{ role: 'slotA', label: 'Topic — whose perspective' }],
    },
  ]);
  const block = asFormula(lesson);

  it('renders color-coded tiles (.hl-frame/.hl-slotA) from segments + the slot legend', () => {
    const markup = render(h(FormulaStage, { block }));
    expect(markup).toContain('hl-frame');
    expect(markup).toContain('hl-slotA');
    expect(markup).toContain('对');
    expect(markup).toContain('小明');
    expect(markup).toContain('Topic');
    expect(markup).toContain('frame-double'); // the elevated stage
  });

  it('linked highlighting: the active role tile underlines + presses, others dim', () => {
    const markup = render(
      h(LessonFocusProvider, { value: focusOf('slotA'), children: h(FormulaStage, { block }) }),
    );
    expect(markup).toContain('hl-underline');
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain('hl-dim');
  });

  it('renders parsed tiles deterministically for a legacy formula (no segments)', () => {
    const legacy = mkLesson([
      { type: 'word-order-formula', id: 'f2', title: 'Formula', formula: '对 + A + 来说', explanation: 'x' },
    ]);
    const markup = render(h(FormulaStage, { block: asFormula(legacy) }));
    expect(markup).toContain('hl-frame');
    expect(markup).toContain('parsed');
  });
});

describe('WS2 · ContrastCompare (✗ avoid vs ✓ natural split)', () => {
  it('renders tinted sides, deterministic diff highlighting and the why line', () => {
    const lesson = mkLesson([
      {
        type: 'contrast-table',
        id: 'c1',
        title: 'Common mistake vs Natural Chinese',
        columns: ['Avoid ❌', 'Natural ✅'],
        rows: [
          { left: '我可以说话', right: '我会说中文', why: '会 marks a learned ability' },
          ['他不对', '他是错的'], // legacy tuple row — must keep rendering
        ],
      },
    ]);
    const markup = render(h(ContrastCompare, { block: asContrast(lesson) }));
    expect(markup).toContain('bg-cinnabar-soft');
    expect(markup).toContain('bg-jade-soft');
    expect(markup).toContain('✗');
    expect(markup).toContain('✓');
    // deterministic diff — the differing middles are marked
    expect(markup).toContain('<strong');
    expect(markup).toContain('可以说话');
    expect(markup).toContain('会说中文');
    // the why explanation line
    expect(markup).toContain('learned ability');
    // legacy tuple row content survived (split by the diff marking: 他 + <strong>不对</strong>)
    expect(markup).toContain('他');
    expect(markup).toContain('<strong');
    expect(markup).toContain('不对');
    expect(markup).toContain('是错的');
  });
});

describe('WS2 · ExamplesBlock / DialogueBlock (span chips + pin)', () => {
  const lesson = mkLesson([
    {
      type: 'examples',
      id: 'ex5',
      title: 'Examples',
      items: [
        {
          hanzi: '对小明来说，这本书很难。',
          pinyin: 'duì xiǎomíng lái shuō',
          translation: 'For Xiaoming, this book is hard.',
          note: 'perspective frame',
          spans: [
            { start: 0, end: 1, role: 'frame', label: '对' },
            { start: 1, end: 3, role: 'slotA', label: '小明' },
            { start: 3, end: 5, role: 'frame', label: '来说' },
          ],
          pinyinSpans: [{ start: 0, end: 3, role: 'frame' }],
          enSpans: [{ start: 0, end: 3, role: 'slotA' }],
        },
      ],
    },
    {
      type: 'dialogue',
      id: 'd1',
      title: 'Dialogue',
      lines: [
        {
          speaker: '小美',
          hanzi: '对小明来说，这本书很难。',
          pinyin: 'p',
          translation: 'For Xiaoming, this book is hard.',
          spans: [{ start: 1, end: 3, role: 'slotB', label: '小明' }],
        },
      ],
    },
  ]);

  it('renders role chips from authored spans with .zh-example typography + Pin to Notes', () => {
    const markup = render(h(ExamplesBlock, { block: asExamples(lesson) }));
    expect(markup).toContain('hl-frame');
    expect(markup).toContain('hl-slotA');
    expect(markup).toContain('zh-example');
    expect(markup).toContain('Pin to Notes');
    expect(markup).toContain('小明');
  });

  it('linked highlighting: matching span underlines, non-matching text dims', () => {
    const markup = render(
      h(LessonFocusProvider, { value: focusOf('slotA'), children: h(ExamplesBlock, { block: asExamples(lesson) }) }),
    );
    expect(markup).toContain('hl-underline');
    expect(markup).toContain('hl-dim');
  });

  it('renders pinyin/en span chips and the translation toggle', () => {
    const markup = render(h(ExamplesBlock, { block: asExamples(lesson) }));
    // pinyin is span-chipped (duì | xiǎomíng lái shuō) — assert the pieces
    expect(markup).toContain('duì');
    expect(markup).toContain('xiǎomíng lái shuō');
    // english is span-chipped too (For | Xiaoming, …)
    expect(markup).toContain('Xiaoming, this book is hard.');
    expect(markup).toContain('Hide EN');
  });

  it('renders legacy examples via fallbackSpans when no authored spans exist', () => {
    const legacy = mkLesson([
      {
        type: 'examples',
        id: 'ex6',
        title: 'Examples',
        items: [{ hanzi: '对我来说，这本书很难。', pinyin: 'p', translation: 't' }],
      },
    ]);
    const fallback: Map<string, FallbackSpan[]> = fallbackSpans(legacy);
    expect(fallback.get(fallbackKey('ex6', 0))?.length).toBeGreaterThan(0);
    const markup = render(h(ExamplesBlock, { block: asExamples(legacy), fallback }));
    expect(markup).toContain('hl-frame');
  });

  it('dialogue renders span chips, speaker badge and the pin affordance', () => {
    const markup = render(h(DialogueBlock, { block: asDialogue(lesson) }));
    expect(markup).toContain('hl-slotB');
    expect(markup).toContain('小美');
    expect(markup).toContain('Pin to Notes');
  });
});

describe('WS2 · LessonHero (masthead banner)', () => {
  const lesson = mkLesson([
    { type: 'word-order-formula', id: 'f1', title: 'Formula', formula: '对 [A] 来说', explanation: 'x' },
    {
      type: 'examples',
      id: 'ex7',
      title: 'Examples',
      items: [{ hanzi: '对小明来说，这本书很难。', pinyin: 'p', translation: 't' }],
    },
    { type: 'exercise', id: 'e1', exercise: mcqExercise },
    { type: 'recap', id: 'r1', title: 'Recap', body: 'done' },
  ]);

  it('renders the pattern pill (color-coded), est time and the save-all button', () => {
    const markup = render(
      h(LessonHero, {
        lesson,
        completed: false,
        correctCount: 0,
        exercisesTotal: 1,
        onSaveAll: () => {},
      }),
    );
    expect(markup).toContain('pattern');
    expect(markup).toContain('hl-frame'); // color-coded pill pieces
    expect(markup).toContain('[A]'); // the compressed formula slot
    expect(markup).toContain('~5 min'); // deterministic estimate (3×1 + 1×2)
    expect(markup).toContain('Save all key structures');
    // structure tags from block types
    expect(markup).toContain('word-order-formula');
    expect(markup).toContain('exercise');
  });

  it('hides the save-all button when the lesson has no structures (no dead buttons)', () => {
    const plain = mkLesson([
      { type: 'vocab-cards', id: 'v1', title: 'Vocab', items: [{ word: '对', pinyin: 'duì', meaning: 'for' }] },
    ]);
    const markup = render(
      h(LessonHero, { lesson: plain, completed: false, correctCount: 0, exercisesTotal: 0, onSaveAll: undefined }),
    );
    expect(markup).not.toContain('Save all key structures');
    expect(markup).not.toContain('pattern'); // no formula → no pill
  });

  it('shows the mastery chip only from lessonProgress facts (completed + score)', () => {
    const markup = render(
      h(LessonHero, { lesson, completed: true, correctCount: 1, exercisesTotal: 1, onSaveAll: () => {} }),
    );
    expect(markup).toContain('✓ completed · 1/1');
    const notDone = render(
      h(LessonHero, { lesson, completed: false, correctCount: 0, exercisesTotal: 1, onSaveAll: () => {} }),
    );
    expect(notDone).not.toContain('✓ completed');
  });

  it('estimatedMinutes follows the documented deterministic formula', () => {
    expect(estimatedMinutes(lesson.blocks)).toBe(5); // 3 reading + 1 exercise×2
    expect(estimatedMinutes([])).toBe(3); // floor
  });
});

// ---------------------------------------------------------------------------
// 3. Backward compatibility — a legacy lesson through the real registry
// ---------------------------------------------------------------------------

describe('WS2 · backward compat (legacy lesson, no structure-first fields)', () => {
  const legacy = mkLesson([
    { type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'Think of a frame around the topic.' },
    { type: 'word-order-formula', id: 'b2', title: 'Formula', formula: '对 + A + 来说', explanation: 'frame around slot A' },
    {
      type: 'contrast-table',
      id: 'b3',
      title: 'Mistakes',
      columns: ['Avoid', 'Natural'],
      rows: [['我可以说话', '我会说话']],
    },
    { type: 'vocab-cards', id: 'b4', title: 'Vocab', items: [{ word: '对', pinyin: 'duì', meaning: 'towards' }] },
    {
      type: 'examples',
      id: 'b5',
      title: 'Examples',
      items: [{ hanzi: '对小明来说，这本书很难。', pinyin: 'duì xiǎomíng lái shuō', translation: 'For Xiaoming…' }],
    },
    {
      type: 'dialogue',
      id: 'b6',
      title: 'Dialogue',
      lines: [
        { speaker: 'A', hanzi: '你对这本书怎么看？', pinyin: 'p', translation: 'What do you think of this book?' },
      ],
    },
    { type: 'exercise', id: 'b7', exercise: mcqExercise },
    { type: 'recap', id: 'b8', title: 'Recap', body: 'Done' },
  ]);
  const fallback = fallbackSpans(legacy);

  it('every legacy block renders through the registry without error or unknown-type fallback', () => {
    for (const block of legacy.blocks) {
      const markup = render(
        h(BlockRenderer, {
          block,
          onExerciseResult: () => undefined,
          completed: false,
          fallback,
          sourceLessonId: legacy.id,
        }),
      );
      expect(markup.length).toBeGreaterThan(0);
      expect(markup).not.toContain('Unknown block type');
    }
  });

  it('legacy examples get deterministic frame chips via the fallback map', () => {
    expect(fallback.get(fallbackKey('b5', 0))?.some((s) => s.role === 'frame')).toBe(true);
    const markup = render(h(ExamplesBlock, { block: asExamples(legacy), fallback }));
    expect(markup).toContain('hl-frame');
    expect(markup).toContain('小明');
  });

  it('renders without a focus provider too (static degradation, no crash)', () => {
    const markup = render(h(ExamplesBlock, { block: asExamples(legacy), fallback }));
    expect(markup).toContain('hl-frame');
    expect(markup).not.toContain('hl-dim');
  });
});
