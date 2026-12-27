/**
 * AGENT-PED pedagogy dataset tests (workstream 3).
 *
 * Data integrity for SEPARABLE_VERBS / GRAMMAR_PATTERNS + schema validation of
 * the two curated lessons produced by buildCuratedLessons().
 */
import { describe, expect, it } from 'vitest';
import {
  GRAMMAR_PATTERNS,
  SEPARABLE_VERBS,
  buildCuratedLessons,
  curatedCurriculumChapters,
} from '@/lib/curriculum/pedagogy';
import { lessonSchema } from '@/lib/lessons/schema';
import type { Exercise } from '@/lib/domain/types';

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Sort a token array so two arrays can be compared as multisets. */
const multiset = (xs: string[]): string[] => [...xs].sort();

describe('SEPARABLE_VERBS dataset integrity', () => {
  it('curates 18–20 entries', () => {
    expect(SEPARABLE_VERBS.length).toBeGreaterThanOrEqual(18);
    expect(SEPARABLE_VERBS.length).toBeLessThanOrEqual(20);
  });

  it('word === verb + object, and pinyin is non-empty', () => {
    for (const v of SEPARABLE_VERBS) {
      expect(v.verb + v.object).toBe(v.word);
      expect(v.pinyin.trim().length).toBeGreaterThan(0);
    }
  });

  it('has ≥3 transforms per entry; every transform contains BOTH halves (verb … object), with pinyin', () => {
    for (const v of SEPARABLE_VERBS) {
      expect(v.transforms.length, `${v.word}: transforms`).toBeGreaterThanOrEqual(3);
      const re = new RegExp(`${escapeRe(v.verb)}[\\s\\S]*${escapeRe(v.object)}`);
      for (const t of v.transforms) {
        expect(t.zh, `${v.word} → ${t.zh}`).toMatch(re);
        expect(t.pinyin.trim().length, `${v.word}: ${t.zh} pinyin`).toBeGreaterThan(0);
        expect(t.en.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('documents ≥2 constraints and ≥1 contrast per entry (the real traps)', () => {
    for (const v of SEPARABLE_VERBS) {
      expect(v.constraints.length, `${v.word}: constraints`).toBeGreaterThanOrEqual(2);
      expect(v.constraints.length).toBeLessThanOrEqual(4);
      expect(v.contrasts.length, `${v.word}: contrasts`).toBeGreaterThanOrEqual(1);
    }
  });

  it('words are unique', () => {
    const words = SEPARABLE_VERBS.map((v) => v.word);
    expect(new Set(words).size).toBe(words.length);
  });
});

describe('GRAMMAR_PATTERNS dataset integrity', () => {
  it('curates 10–12 patterns with unique ids', () => {
    expect(GRAMMAR_PATTERNS.length).toBeGreaterThanOrEqual(10);
    expect(GRAMMAR_PATTERNS.length).toBeLessThanOrEqual(12);
    const ids = GRAMMAR_PATTERNS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every pattern has ≥2 examples with non-empty zh/pinyin/en and ≥1 near-miss', () => {
    for (const p of GRAMMAR_PATTERNS) {
      expect(p.examples.length, `${p.id}: examples`).toBeGreaterThanOrEqual(2);
      for (const ex of p.examples) {
        expect(ex.zh.trim().length).toBeGreaterThan(0);
        expect(ex.pinyin.trim().length).toBeGreaterThan(0);
        expect(ex.en.trim().length).toBeGreaterThan(0);
      }
      expect(p.nearMisses.length, `${p.id}: nearMisses`).toBeGreaterThanOrEqual(1);
    }
  });

  it('对-family patterns: every example actually contains 对', () => {
    const dui = GRAMMAR_PATTERNS.filter((p) => p.id.startsWith('G-dui'));
    expect(dui.length).toBeGreaterThanOrEqual(4);
    for (const p of dui) {
      for (const ex of p.examples) {
        expect(ex.zh, `${p.id}: ${ex.zh}`).toContain('对');
      }
    }
  });

  it('related ids reference existing patterns', () => {
    const ids = new Set(GRAMMAR_PATTERNS.map((p) => p.id));
    for (const p of GRAMMAR_PATTERNS) {
      for (const r of p.related ?? []) {
        expect(ids.has(r), `${p.id} → ${r}`).toBe(true);
      }
    }
  });
});

describe('curriculum chapters ↔ curated lessons', () => {
  it('chapter ids cover the lessons built by buildCuratedLessons()', () => {
    const chapters = curatedCurriculumChapters(12345);
    const lessons = buildCuratedLessons(12345);
    const chapterIds = new Set(chapters.map((c) => c.id));
    for (const l of lessons) {
      expect(l.chapterId, `lesson ${l.id}`).toBeTruthy();
      expect(chapterIds.has(l.chapterId as string), `lesson ${l.id} chapter ${l.chapterId}`).toBe(true);
    }
    // the two mandated grammar chapters exist with curated metadata
    expect(chapterIds.has('grammar-sepverbs-01')).toBe(true);
    expect(chapterIds.has('grammar-compare-01')).toBe(true);
    const byId = new Map(chapters.map((c) => [c.id, c]));
    expect(byId.get('grammar-sepverbs-01')?.plannedLessons).toBe(2);
    expect(byId.get('grammar-compare-01')?.plannedLessons).toBe(2);
    expect(byId.get('grammar-sepverbs-01')?.curated).toBe(true);
    expect(byId.get('grammar-compare-01')?.curated).toBe(true);
    // sepverbs chapter words = the actual dataset words
    expect(byId.get('grammar-sepverbs-01')?.words).toEqual(SEPARABLE_VERBS.map((v) => v.word));
  });
});

describe('curated lessons (buildCuratedLessons)', () => {
  const lessons = buildCuratedLessons(12345);

  it('returns exactly two lessons', () => {
    expect(lessons.length).toBe(2);
    const ids = lessons.map((l) => l.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('BOTH lessons pass lessonSchema.safeParse', () => {
    for (const l of lessons) {
      const res = lessonSchema.safeParse(l);
      expect(
        res.success ? 'ok' : JSON.stringify(res.error?.issues, null, 2),
        `lesson ${l.id} must validate`,
      ).toBe('ok');
    }
  });

  it('curriculum identity fields are set as contracted', () => {
    for (const l of lessons) {
      expect(l.source).toBe('offline-curriculum');
      expect(l.kind).toBe('curriculum');
      expect(l.version).toBe(1);
      expect(l.promptVersion).toBe(1);
      expect(l.schemaVersion).toBe(1);
      expect(l.createdAt).toBe(12345);
      expect(l.updatedAt).toBe(12345);
      expect(l.prerequisites.length).toBeGreaterThan(0);
      expect(l.objectives.length).toBeGreaterThanOrEqual(3);
      expect(l.targetVocab.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('each lesson has ≥3 exercise blocks with proper dimension coverage', () => {
    for (const l of lessons) {
      const exBlocks = l.blocks.filter((b) => b.type === 'exercise');
      expect(exBlocks.length, `lesson ${l.id}`).toBeGreaterThanOrEqual(3);
      const dims = new Set(
        exBlocks.map((b) => (b.type === 'exercise' ? (b.exercise as Exercise).dimension : '')),
      );
      // active production/grammar assessment present, not just one skill
      expect(dims.size).toBeGreaterThanOrEqual(4);
      // ends with a recap and opens with a core intuition
      expect(l.blocks[l.blocks.length - 1].type).toBe('recap');
      expect(l.blocks[0].type).toBe('core-intuition');
    }
  });

  it('every sentence-order exercise: tokens and answer are the same multiset', () => {
    for (const l of lessons) {
      for (const block of l.blocks) {
        if (block.type !== 'exercise') continue;
        const ex = block.exercise;
        if (ex.kind !== 'sentence-order') continue;
        expect(multiset(ex.tokens), `${ex.id} tokens vs answer`).toEqual(multiset(ex.answer));
      }
    }
  });

  it('mcq/listening answerIndex in range; cloze has accepted answers', () => {
    for (const l of lessons) {
      for (const block of l.blocks) {
        if (block.type !== 'exercise') continue;
        const ex = block.exercise;
        if (ex.kind === 'mcq' || ex.kind === 'listening') {
          expect(ex.answerIndex).toBeLessThan(ex.options.length);
          expect(ex.answerIndex).toBeGreaterThanOrEqual(0);
        }
        if (ex.kind === 'cloze') {
          expect(ex.sentence).toContain('_');
          expect(ex.accepted.length).toBeGreaterThanOrEqual(1);
        }
        if (ex.kind === 'free-writing') {
          expect(ex.minChars).toBeGreaterThanOrEqual(1);
          expect(ex.sampleAnswer.length).toBeGreaterThanOrEqual(ex.minChars);
        }
      }
    }
  });

  it('block and exercise ids are unique within each lesson', () => {
    for (const l of lessons) {
      const blockIds = l.blocks.map((b) => b.id);
      expect(new Set(blockIds).size, `lesson ${l.id} block ids`).toBe(blockIds.length);
      const exIds = l.blocks
        .filter((b) => b.type === 'exercise')
        .map((b) => (b.type === 'exercise' ? b.exercise.id : ''));
      expect(new Set(exIds).size, `lesson ${l.id} exercise ids`).toBe(exIds.length);
    }
  });

  it('lesson 2 grammarRefs reference the G- pattern ids from GRAMMAR_PATTERNS', () => {
    const ids = new Set(GRAMMAR_PATTERNS.map((p) => p.id));
    const cmp = lessons.find((l) => l.chapterId === 'grammar-compare-01');
    expect(cmp).toBeTruthy();
    for (const ref of cmp!.grammarRefs) {
      expect(ids.has(ref), `grammarRef ${ref}`).toBe(true);
    }
    const sv = lessons.find((l) => l.chapterId === 'grammar-sepverbs-01');
    expect(sv).toBeTruthy();
    expect(sv!.grammarRefs).toContain('separable-verbs');
  });

  it('timestamps follow the now argument deterministically', () => {
    const ls = buildCuratedLessons(987654321);
    for (const l of ls) {
      expect(l.createdAt).toBe(987654321);
      expect(l.updatedAt).toBe(987654321);
    }
  });
});
