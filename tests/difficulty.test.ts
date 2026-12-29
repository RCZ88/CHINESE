/**
 * WS5 (difficulty moves into the lesson) — difficulty model tests.
 *
 * Covers the pure model + the Dexie-backed persistence in
 * src/lib/lessons/difficulty.ts:
 *  - scaffoldingFor: the exact flag matrix for all four tiers (word bank,
 *    free-typed cloze, ruby pinyin, glosses, hints, strict production).
 *  - normalizeDifficulty / effectiveDifficulty: pass-through, invalid →
 *    'standard', legacy rows (no fields) → 'standard' chosen by the AI.
 *  - setLessonDifficulty: row update + 'lesson-difficulty-changed' audit.
 *  - wordBankFor: contains the accepted answer + distractors, deterministic,
 *    no duplicates, capped at 6.
 *  - buildReAdaptPrompt: embeds both tiers, the title and the bundle contract
 *    (ai-autonomous-bundle / create_lessons / link_lessons / contrasts).
 *  - get/setPreferredDifficultyDefault: db.meta round trip + junk tolerance.
 *
 * Component-level adaptation (in-flight answer preservation, reveal buttons)
 * is intentionally NOT tested here — no jsdom. The logic-level contract is:
 * scaffoldingFor('challenging').freeTypedCloze === true switches the runner
 * to free-typed input.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  scaffoldingFor,
  normalizeDifficulty,
  effectiveDifficulty,
  setLessonDifficulty,
  wordBankFor,
  buildReAdaptPrompt,
  getPreferredDifficultyDefault,
  setPreferredDifficultyDefault,
  DIFFICULTY_PREF_META_KEY,
} from '@/lib/lessons/difficulty';
import type { Exercise, LessonRow } from '@/lib/domain/types';

const NOW = 1_700_000_000_000;

/** The cloze exercise shared by the lesson fixture + word-bank tests.
 * (domain Exercise — assignable to the schema-side Exercise used by wordBankFor.) */
const clozeFixture: Extract<Exercise, { kind: 'cloze' }> = {
  kind: 'cloze',
  id: 'e1',
  sentence: '我明天要_学校。',
  accepted: ['去'],
  explanation: '去 marks motion towards a destination.',
  dimension: 'reading',
};

/** Minimal valid lesson row (fixture adapted from tests/lesson-save.test.ts). */
function seedLesson(overrides: Partial<LessonRow> = {}): LessonRow {
  return {
    id: 'lesson_ws5_1',
    schemaVersion: 1,
    title: '对…来说 — from whose standpoint',
    level: 'HSK 3',
    source: 'ai-generated',
    objectives: ['Use the 对…来说 perspective frame'],
    prerequisites: [],
    targetVocab: [
      { word: '学校', pinyin: 'xuéxiào', meaning: 'school' },
      { word: '旅行', pinyin: 'lǚxíng', meaning: 'to travel' },
    ],
    grammarRefs: ['对…来说 frame'],
    blocks: [
      { type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'Marks WHOSE standpoint a judgement holds from.' },
      { type: 'exercise', id: 'b3', exercise: clozeFixture },
    ],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

beforeEach(async () => {
  await db.lessons.clear();
  await db.auditEvents.clear();
  await db.meta.clear();
});

// ---------------------------------------------------------------------------
// 1. scaffoldingFor — the exact flag matrix
// ---------------------------------------------------------------------------

describe('scaffoldingFor', () => {
  it('foundational: full ruby pinyin + word bank + glosses + hints, no strict production', () => {
    const f = scaffoldingFor('foundational');
    expect(f.showFullRubyPinyin).toBe(true);
    expect(f.showWordBankCloze).toBe(true);
    expect(f.freeTypedCloze).toBe(false);
    expect(f.showEnglishGlosses).toBe(true);
    expect(f.hidePinyinByDefault).toBe(false);
    expect(f.strictProduction).toBe(false);
    expect(f.showHints).toBe(true);
  });

  it('standard: word bank + hints, no ruby, no glosses, nothing hidden', () => {
    const f = scaffoldingFor('standard');
    expect(f.showFullRubyPinyin).toBe(false);
    expect(f.showWordBankCloze).toBe(true);
    expect(f.freeTypedCloze).toBe(false);
    expect(f.showEnglishGlosses).toBe(false);
    expect(f.hidePinyinByDefault).toBe(false);
    expect(f.strictProduction).toBe(false);
    expect(f.showHints).toBe(true);
  });

  it('challenging: free-typed cloze + pinyin hidden by default + hints behind reveal', () => {
    const f = scaffoldingFor('challenging');
    expect(f.showFullRubyPinyin).toBe(false);
    expect(f.showWordBankCloze).toBe(false);
    expect(f.freeTypedCloze).toBe(true);
    expect(f.showEnglishGlosses).toBe(false);
    expect(f.hidePinyinByDefault).toBe(true);
    expect(f.strictProduction).toBe(false);
    expect(f.showHints).toBe(false);
  });

  it('stretch: strict production, no hints, no sample answer, no word bank', () => {
    const f = scaffoldingFor('stretch');
    expect(f.showFullRubyPinyin).toBe(false);
    expect(f.showWordBankCloze).toBe(false);
    expect(f.freeTypedCloze).toBe(true);
    expect(f.showEnglishGlosses).toBe(false);
    expect(f.hidePinyinByDefault).toBe(true);
    expect(f.strictProduction).toBe(true);
    expect(f.showHints).toBe(false);
  });

  it('degrades invalid tiers to the standard matrix (never throws)', () => {
    // scaffoldingFor is typed to LessonDifficulty — cast the junk on purpose
    expect(scaffoldingFor('nonsense' as never)).toEqual(scaffoldingFor('standard'));
  });

  it('logic-level runner contract: challenging switches the cloze input mode', () => {
    expect(scaffoldingFor('challenging').freeTypedCloze).toBe(true);
    expect(scaffoldingFor('standard').freeTypedCloze).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. normalizeDifficulty / effectiveDifficulty
// ---------------------------------------------------------------------------

describe('normalizeDifficulty', () => {
  it('passes every valid tier through unchanged', () => {
    for (const tier of ['foundational', 'standard', 'challenging', 'stretch'] as const) {
      expect(normalizeDifficulty(tier)).toBe(tier);
    }
  });

  it('falls back to standard on invalid input', () => {
    expect(normalizeDifficulty('impossible')).toBe('standard');
    expect(normalizeDifficulty(42)).toBe('standard');
    expect(normalizeDifficulty({ tier: 'stretch' })).toBe('standard');
  });

  it('falls back to standard on undefined', () => {
    expect(normalizeDifficulty(undefined)).toBe('standard');
    expect(normalizeDifficulty(null)).toBe('standard');
  });
});

describe('effectiveDifficulty', () => {
  it('treats a lesson without difficulty fields as standard (legacy backfill)', () => {
    expect(effectiveDifficulty({})).toBe('standard');
    expect(effectiveDifficulty({ difficulty: undefined, difficultySource: undefined })).toBe('standard');
    expect(effectiveDifficulty(null)).toBe('standard');
  });

  it('returns the stored tier when present', () => {
    expect(effectiveDifficulty({ difficulty: 'stretch' })).toBe('stretch');
    expect(effectiveDifficulty({ difficulty: 'challenging', difficultySource: 'user' })).toBe('challenging');
    expect(effectiveDifficulty({ difficulty: 'bogus' as never })).toBe('standard');
  });
});

// ---------------------------------------------------------------------------
// 3. setLessonDifficulty — persistence + audit
// ---------------------------------------------------------------------------

describe('setLessonDifficulty', () => {
  it('updates the row and records a lesson-difficulty-changed audit event', async () => {
    const row = seedLesson();
    await db.lessons.put(row);

    const changed = await setLessonDifficulty(row.id, 'challenging', 'user');
    expect(changed).toBe(true);

    const after = await db.lessons.get(row.id);
    expect(after?.difficulty).toBe('challenging');
    expect(after?.difficultySource).toBe('user');
    expect(after?.updatedAt).toBeGreaterThan(NOW);

    const events = await db.auditEvents.toArray();
    const evt = events.find((e) => e.action === 'lesson-difficulty-changed');
    expect(evt).toBeTruthy();
    expect(evt?.actor).toBe('user');
    expect(evt?.category).toBe('lesson');
    expect(evt?.subject).toBe(`lesson:${row.id}`);
    expect(evt?.detail).toBe('Standard → Challenging (user)');
  });

  it('records the ai actor when the AI sets the tier', async () => {
    const row = seedLesson();
    await db.lessons.put(row);
    await setLessonDifficulty(row.id, 'foundational', 'ai');
    const evt = (await db.auditEvents.toArray()).find((e) => e.action === 'lesson-difficulty-changed');
    expect(evt?.actor).toBe('system');
    expect(evt?.detail).toBe('Standard → Foundational (ai)');
  });

  it('is idempotent — the same tier + source writes no second audit event', async () => {
    const row = seedLesson();
    await db.lessons.put(row);
    await setLessonDifficulty(row.id, 'challenging', 'user');
    await setLessonDifficulty(row.id, 'challenging', 'user');
    const events = (await db.auditEvents.toArray()).filter((e) => e.action === 'lesson-difficulty-changed');
    expect(events.length).toBe(1);
  });

  it('returns false for a missing lesson id and writes nothing', async () => {
    expect(await setLessonDifficulty('nope', 'stretch', 'user')).toBe(false);
    expect((await db.auditEvents.toArray()).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. wordBankFor — deterministic cloze word bank
// ---------------------------------------------------------------------------

describe('wordBankFor', () => {
  it('contains the accepted answer plus distractors from target vocab', () => {
    const bank = wordBankFor(clozeFixture, { targetVocab: [{ word: '学校' }, { word: '旅行' }] });
    expect(bank).toContain('去');
    expect(bank.length).toBeGreaterThan(1);
    expect(bank).toContain('学校');
    expect(bank).toContain('旅行');
  });

  it('is deterministic — the same input always yields the identical array', () => {
    const lesson = { targetVocab: [{ word: '学校' }, { word: '旅行' }] };
    const a = wordBankFor(clozeFixture, lesson);
    const b = wordBankFor(clozeFixture, lesson);
    expect(a).toEqual(b);
    // and the raw serialization is identical (order-stable, not just set-equal)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('has no duplicates and never exceeds 6 buttons', () => {
    const lesson = {
      targetVocab: [
        { word: '学校' },
        { word: '旅行' },
        { word: '朋友' },
        { word: '医院' },
        { word: '电影' },
        { word: '饭店' },
      ],
    };
    const bank = wordBankFor(clozeFixture, lesson);
    expect(new Set(bank).size).toBe(bank.length);
    expect(bank.length).toBeLessThanOrEqual(6);
    expect(bank).toContain('去');
  });

  it('never leaks an accepted answer as a distractor and ignores non-cloze kinds', () => {
    const bank = wordBankFor(clozeFixture, { targetVocab: [{ word: '去' }] });
    expect(bank.filter((w) => w === '去').length).toBe(1);
    const mcq: Exercise = {
      kind: 'mcq',
      id: 'm1',
      prompt: 'Pick the natural one',
      options: ['我可以说话', '我会说话'],
      answerIndex: 1,
      explanation: '会 marks a learned ability.',
      dimension: 'grammar',
    };
    expect(wordBankFor(mcq, { targetVocab: [{ word: '学校' }] })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5. buildReAdaptPrompt — the AI re-adaptation request
// ---------------------------------------------------------------------------

describe('buildReAdaptPrompt', () => {
  it('embeds both tier names, the lesson title and the network relation', () => {
    const prompt = buildReAdaptPrompt('foundational', 'challenging', '对…来说 — perspective');
    expect(prompt).toContain('Foundational');
    expect(prompt).toContain('Challenging');
    expect(prompt).toContain('对…来说 — perspective');
    expect(prompt).toContain('deepens'); // harder variant → deepens the original
    expect(prompt).toContain('genuinely harder');
  });

  it('uses the contrasts relation for an easier variant', () => {
    const prompt = buildReAdaptPrompt('stretch', 'foundational', 'Shop-talk lesson');
    expect(prompt).toContain('contrasts');
    expect(prompt).toContain('genuinely easier');
  });

  it('spells out the autonomous-bundle envelope (create_lessons + link_lessons)', () => {
    const prompt = buildReAdaptPrompt('standard', 'stretch', 'Any lesson');
    expect(prompt).toContain('ai-autonomous-bundle');
    expect(prompt).toContain('create_lessons');
    expect(prompt).toContain('link_lessons');
    expect(prompt).toContain('no markdown fences');
  });
});

// ---------------------------------------------------------------------------
// 6. New-lesson difficulty preference (db.meta)
// ---------------------------------------------------------------------------

describe('get/setPreferredDifficultyDefault', () => {
  it('defaults to auto (AI decides) when never set', async () => {
    expect(await getPreferredDifficultyDefault()).toBe('auto');
  });

  it('round-trips a fixed tier through db.meta', async () => {
    await setPreferredDifficultyDefault('challenging');
    expect(await getPreferredDifficultyDefault()).toBe('challenging');
    const raw = await db.meta.get(DIFFICULTY_PREF_META_KEY);
    expect(raw?.value).toBe('challenging');

    await setPreferredDifficultyDefault('auto');
    expect(await getPreferredDifficultyDefault()).toBe('auto');
  });

  it('tolerates junk stored directly in db.meta (falls back to auto)', async () => {
    await db.meta.put({ key: DIFFICULTY_PREF_META_KEY, value: 'banana' });
    expect(await getPreferredDifficultyDefault()).toBe('auto');
  });
});
