/**
 * Stream G — targeted-practice behavioral tests.
 *
 * Seeds a small but real-shaped world (CC-CEDICT-style dictionary rows, Tatoeba
 * examples, learner items weak/known, wrong attempts of every kind, a due
 * handwriting card, reader passages, a tone-confusion matrix) and asserts:
 *  - every queue builds from the right SOURCE and its exercises parse against
 *    exerciseSchema (validateQueue — handwriting pseudo-exercises exempt)
 *  - results stay concept-linked through the full session lifecycle
 *  - applyAttemptEvidence fires (state climbs / attempt rows exist) while FSRS
 *    cards are deliberately NOT rated
 *  - queue caps, focus keys, deep-link validation and empty-db honesty
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { ulid } from 'ulid';
import { db, setMeta } from '@/lib/db/db';
import { ensureItem } from '@/lib/learner/model';
import { ensureReviewCard } from '@/lib/fsrs/fsrs';
import {
  buildPractice,
  validateQueue,
  type PracticeItem,
} from '@/lib/practice/builder';
import {
  finishPractice,
  practiceFromSearchParams,
  recordPracticeResult,
  startPractice,
} from '@/lib/practice/session';
import type { AttemptRow, Dimension, LearnerItem, LearnerState } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

async function seedDict(s: string, p: string, d: string[], hsk?: number, freq?: number) {
  await db.dictionaryWords.put({ s, r: [{ p, d }], h: hsk, f: freq });
}

async function seedExamples(word: string, pairs: [string, string][]) {
  await db.examples.put({ word, pairs });
}

/** Create a learner item with explicit dimension states (no audit noise). */
async function makeItem(
  type: 'word' | 'character' | 'grammar',
  key: string,
  dims: Partial<Record<Dimension, string>>,
): Promise<LearnerItem> {
  const item = await ensureItem(type, key, { hsk: 1 });
  const dimensions: LearnerItem['dimensions'] = {};
  for (const [dim, state] of Object.entries(dims)) {
    dimensions[dim as Dimension] = {
      state: state as LearnerState,
      updatedAt: Date.now(),
      updatedBy: 'attempt',
    };
  }
  const row = { ...item, dimensions };
  await db.learnerItems.put(row);
  return row;
}

async function wrongAttempt(partial: Partial<AttemptRow> & { itemId?: string }): Promise<void> {
  const row: AttemptRow = {
    id: ulid(),
    ts: Date.now(),
    dimension: 'recognition',
    kind: 'review',
    correct: false,
    response: '',
    expected: '',
    ...partial,
  };
  await db.attempts.put(row);
}

let weakStudy: LearnerItem;
let weakExam: LearnerItem;
let charXue: LearnerItem;

/** The standard small world: dictionary, examples, weak/known items. */
async function seedWorld(): Promise<void> {
  await seedDict('学习', 'xue2 xi2', ['to study'], 1, 500);
  await seedDict('考试', 'kao3 shi4', ['exam; test'], 1, 400);
  await seedDict('北京', 'bei3 jing1', ['Beijing'], 1, 300);
  await seedDict('电话', 'dian4 hua4', ['telephone'], 1, 200);
  await seedDict('没有', 'mei2 you3', ['to not have'], 1, 900);
  await seedDict('你好', 'ni3 hao3', ['hello'], 1, 800);
  await seedDict('一个', 'yi1 ge4', ['one; a'], 1, 700);
  await seedDict('不是', 'bu4 shi4', ['to not be'], 1, 600);
  await seedDict('妈妈', 'ma1 ma5', ['mother'], 1, 100);
  await seedDict('中文', 'zhong1 wen2', ['Chinese language'], 1, 150);
  await seedDict('天气', 'tian1 qi4', ['weather'], 1, 180);
  await seedDict('学生', 'xue2 sheng1', ['student'], 1, 260);
  await seedDict('学', 'xue2', ['to study'], 1, 320);

  await seedExamples('学习', [
    ['我在学习汉语。', 'I am studying Chinese.'],
    ['学习很难。', 'Studying is hard.'],
  ]);
  await seedExamples('考试', [['明天有考试。', 'There is an exam tomorrow.']]);
  await seedExamples('北京', [['北京很大。', 'Beijing is big.']]);
  await seedExamples('电话', [['请接电话。', 'Please answer the phone.']]);
  await seedExamples('天气', [['今天天气很好。', 'The weather is nice today.']]);
  await seedExamples('学生', [['他是学生。', 'He is a student.']]);
  await seedExamples('中文', [['中文很难。', 'Chinese is hard.']]);

  await db.hskWords.bulkPut([
    { word: '北京', band: 1, pinyin: 'bei3 jing1' },
    { word: '电话', band: 1, pinyin: 'dian4 hua4' },
    { word: '学生', band: 1, pinyin: 'xue2 sheng1' },
    { word: '天气', band: 1, pinyin: 'tian1 qi4' },
  ]);

  weakStudy = await makeItem('word', '学习', { recognition: 'learning' });
  weakExam = await makeItem('word', '考试', { recognition: 'dormant' });
  await makeItem('word', '北京', { meaning: 'learning' });
  await makeItem('word', '电话', { pinyin: 'dormant' });
  await makeItem('word', '天气', { overall: 'learning' });
  await makeItem('word', '学生', { recognition: 'learning' });
  // known-only items are NOT weak — must never appear in weak-vocab drills
  await makeItem('word', '中文', { overall: 'mastered' });
  await makeItem('word', '妈妈', { overall: 'mastered' });
  charXue = await makeItem('character', '学', {});
}

beforeEach(async () => {
  await Promise.all([
    db.dictionaryWords.clear(),
    db.examples.clear(),
    db.hskWords.clear(),
    db.learnerItems.clear(),
    db.reviewCards.clear(),
    db.reviewLogs.clear(),
    db.attempts.clear(),
    db.auditEvents.clear(),
    db.events.clear(),
    db.passages.clear(),
    db.practiceSessions.clear(),
    db.meta.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// weak-vocab
// ---------------------------------------------------------------------------

describe('weak-vocab queue', () => {
  it('builds from weak learner items only, exercises pass exerciseSchema', async () => {
    await seedWorld();
    const q = await buildPractice('weak-vocab', { length: 12, seed: 42 });
    expect(q.kind).toBe('weak-vocab');
    expect(q.items.length).toBeGreaterThan(0);
    expect(q.items.length).toBeLessThanOrEqual(12);

    const kinds = new Set(q.items.map((i) => i.exercise.kind));
    // rotation 0..2 is guaranteed for dictionary-backed weak words
    expect(kinds).toContain('mcq');
    expect(kinds).toContain('cloze');
    expect(kinds).toContain('translation');

    for (const it of q.items) {
      expect(it.key.startsWith('word:')).toBe(true);
      expect(it.itemId).toBeTruthy();
    }
    // known (mastered-only) items are never drilled
    expect(q.items.some((i) => i.key === 'word:中文' || i.key === 'word:妈妈')).toBe(false);

    // every generated exercise parses against the lesson exercise schema
    expect(validateQueue(q)).toEqual([]);

    const mcq = q.items.find((i) => i.exercise.kind === 'mcq');
    if (mcq && mcq.exercise.kind === 'mcq') {
      expect(mcq.exercise.options.length).toBeGreaterThanOrEqual(3);
      expect(mcq.exercise.options[mcq.exercise.answerIndex]).toBeTruthy();
      // meaning options come from real dictionary definitions, not fabrications
      expect(mcq.exercise.options[mcq.exercise.answerIndex]).toMatch(/study|exam|Beijing|telephone|weather|student|not have|hello|one|not be|mother|Chinese/);
    }
  });

  it('focus keys restrict the queue to the requested concept', async () => {
    await seedWorld();
    const q = await buildPractice('weak-vocab', { focusKeys: ['学习'], length: 4, seed: 1 });
    expect(q.items.length).toBe(1);
    expect(q.items[0]?.key).toBe('word:学习');
    expect(q.items[0]?.exercise.kind).toBe('mcq'); // rotation 0 with HSK-pool distractors

    const q2 = await buildPractice('weak-vocab', { focusKeys: ['word:考试'], length: 4, seed: 1 });
    expect(q2.items.map((i) => i.key)).toEqual(['word:考试']);
  });

  it('caps the queue at opts.length and at the hard 40 maximum', async () => {
    await seedWorld();
    const q2 = await buildPractice('weak-vocab', { length: 2, seed: 3 });
    expect(q2.items.length).toBe(2);

    // 45 weak dictionary-backed words → the 40 cap bites
    for (let i = 0; i < 45; i++) {
      await seedDict(`测${i}词`, `ce4 ${i === 0 ? 'yi1' : 'er2'}`, [`probe meaning ${i}`], 1, 50 + i);
      await makeItem('word', `测${i}词`, { recognition: 'learning' });
    }
    const q40 = await buildPractice('weak-vocab', { length: 100, seed: 5 });
    expect(q40.items.length).toBe(40);
    expect(validateQueue(q40)).toEqual([]);
  });

  it('empty db: no weak items → honest empty queue, no crash', async () => {
    const q = await buildPractice('weak-vocab');
    expect(q.items).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// mistakes
// ---------------------------------------------------------------------------

describe('mistakes queue', () => {
  it('rebuilds the failed exercise kind per attempt.kind and targets the failed concepts', async () => {
    await seedWorld();
    await wrongAttempt({ itemId: weakStudy.id, dimension: 'recognition', kind: 'review' });
    await wrongAttempt({ itemId: weakExam.id, dimension: 'pinyin', kind: 'lesson-exercise' });
    await wrongAttempt({ itemId: charXue.id, dimension: 'handwriting', kind: 'handwriting-quiz' });
    await wrongAttempt({
      itemId: undefined,
      dimension: 'tones',
      kind: 'tone-drill',
      response: '2',
      expected: '3',
    });
    const dianhua = await db.learnerItems.where('[type+key]').equals(['word', '电话']).first();
    expect(dianhua).toBeTruthy();
    await wrongAttempt({
      itemId: dianhua!.id,
      dimension: 'pronunciation',
      kind: 'speaking-practice',
    });

    const q = await buildPractice('mistakes', { length: 12, seed: 11 });
    expect(q.items.length).toBe(5);
    const keys = q.items.map((i) => i.key);

    // review mistake → rebuilt recognition MCQ for the word item
    expect(keys).toContain('word:学习');
    const rebuilt = q.items.find((i) => i.key === 'word:学习');
    expect(rebuilt?.exercise.kind).toBe('mcq');
    // pinyin lesson-exercise mistake → pinyin cloze
    const pinyinItem = q.items.find((i) => i.key === 'word:考试');
    expect(pinyinItem?.exercise.kind).toBe('cloze');
    expect(pinyinItem?.grader).toBe('pinyin');
    // handwriting-quiz mistake → handwriting pseudo-exercise for the char
    const hw = q.items.find((i) => i.key === 'character:学');
    expect(hw?.exercise.kind).toBe('handwriting');
    if (hw?.exercise.kind === 'handwriting') expect(hw.exercise.char).toBe('学');
    // tone-drill mistake without itemId → the confusion cell concept
    const tone = q.items.find((i) => i.key === 'tone:2-3');
    expect(tone?.exercise.kind).toBe('mcq');
    // speaking-practice mistake → speaking self-assessment
    const speaking = q.items.find((i) => i.key === 'word:电话');
    expect(speaking?.exercise.kind).toBe('speaking');

    // zod-valid except the handwriting pseudo-exercise
    expect(validateQueue(q)).toEqual([]);
  });

  it('lessonId deep link prefers that lesson’s mistakes', async () => {
    await seedWorld();
    await wrongAttempt({ itemId: weakStudy.id, kind: 'review', lessonId: 'lesson-a' });
    await wrongAttempt({ itemId: weakExam.id, kind: 'review', lessonId: 'lesson-b' });
    const q = await buildPractice('mistakes', { lessonId: 'lesson-a', length: 12, seed: 2 });
    expect(q.items.map((i) => i.key)).toEqual(['word:学习']);
  });
});

// ---------------------------------------------------------------------------
// tones
// ---------------------------------------------------------------------------

describe('tones queue', () => {
  it('builds tone-discrimination MCQs from the seeded confusion matrix + sandhi drills', async () => {
    await seedWorld();
    await setMeta('toneConfusion', { 2: { 3: 4 } }); // heard 2 where actual was 3

    const q = await buildPractice('tones', { length: 12, seed: 7 });
    expect(q.items.length).toBeGreaterThan(0);

    const confusion = q.items.find((i) => i.key === 'tone:2-3');
    expect(confusion).toBeTruthy();
    expect(confusion?.dimension).toBe('tones');
    if (confusion?.exercise.kind === 'mcq') {
      expect(confusion.exercise.options.length).toBe(4);
      expect(confusion.exercise.answerIndex).toBeGreaterThanOrEqual(0);
      expect(confusion.exercise.answerIndex).toBeLessThan(4);
    }

    // sandhi drills via wordsForSandhi (一个 / 不是 / 你好 all seeded)
    const keys = q.items.map((i) => i.key);
    expect(keys).toContain('tone:sandhi-yi');
    expect(keys).toContain('tone:sandhi-bu');
    expect(keys).toContain('tone:sandhi-33');

    expect(validateQueue(q)).toEqual([]);
  });

  it('sandhi MCQ answer is the realized (post-sandhi) tone', async () => {
    await seedWorld();
    const q = await buildPractice('tones', { length: 12, seed: 7 });
    const yi = q.items.find((i) => i.key === 'tone:sandhi-yi');
    expect(yi).toBeTruthy();
    if (yi?.exercise.kind === 'mcq') {
      // 一 in 一个 (yi1 ge4): before tone 4 → spoken tone 2 → option index 1
      expect(yi.exercise.answerIndex).toBe(1);
      expect(yi.exercise.prompt).toContain('一');
    }
  });

  it('empty db: no confusion, no dictionary → empty queue, no crash', async () => {
    const q = await buildPractice('tones', { length: 8, seed: 9 });
    expect(q.items).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// grammar
// ---------------------------------------------------------------------------

describe('grammar queue', () => {
  it('builds grammar-correction or formula-MCQ exercises referencing pattern keys', async () => {
    const q = await buildPractice('grammar', { length: 12, seed: 13 });
    expect(q.items.length).toBeGreaterThan(0);
    for (const it of q.items) {
      expect(it.key.startsWith('grammar:G-')).toBe(true);
      expect(['grammar-correction', 'mcq']).toContain(it.exercise.kind);
      expect(it.dimension).toBe('grammar');
    }
    expect(validateQueue(q)).toEqual([]);

    // a correction exercise pairs a documented near-miss with a real example
    const corr = q.items.find((i) => i.exercise.kind === 'grammar-correction');
    if (corr && corr.exercise.kind === 'grammar-correction') {
      expect(corr.exercise.wrong).not.toContain('*');
      expect(corr.exercise.correct.length).toBeGreaterThan(corr.exercise.wrong.length - 2);
      expect(corr.exercise.explanation.length).toBeGreaterThan(0);
    }
  });

  it('weak grammar learner items and focus keys drive the selection', async () => {
    await makeItem('grammar', 'G-dui-laishuo', { grammar: 'learning' });
    const q = await buildPractice('grammar', { length: 4, seed: 13 });
    expect(q.items.map((i) => i.key)).toContain('grammar:G-dui-laishuo');

    const q2 = await buildPractice('grammar', { focusKeys: ['G-geng'], length: 4, seed: 13 });
    expect(q2.items.map((i) => i.key)).toEqual(['grammar:G-geng']);
  });
});

// ---------------------------------------------------------------------------
// listening / reading / production / handwriting
// ---------------------------------------------------------------------------

describe('listening queue', () => {
  it('audio is a real example sentence; options contain the correct translation', async () => {
    await seedWorld();
    const q = await buildPractice('listening', { length: 12, seed: 17 });
    expect(q.items.length).toBeGreaterThan(0);
    const allEn = new Set<string>();
    for (const row of await db.examples.toArray()) {
      for (const [, en] of row.pairs) allEn.add(en);
    }
    for (const it of q.items) {
      expect(it.exercise.kind).toBe('listening');
      expect(it.dimension).toBe('listening');
      if (it.exercise.kind !== 'listening') continue;
      expect(it.exercise.question).toBe('What did you hear?');
      expect(allEn.has(it.exercise.options[it.exercise.answerIndex] ?? '')).toBe(true);
      expect(new Set(it.exercise.options).size).toBe(it.exercise.options.length); // distinct
    }
    expect(validateQueue(q)).toEqual([]);
  });
});

describe('reading queue', () => {
  it('comprehension MCQs reference recent passages and their real sentences', async () => {
    await seedWorld();
    const mk = (id: string, sents: string[]) => ({
      id,
      title: `Passage ${id}`,
      text: sents.join(''),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sentences: sents.map((text, i) => ({
        i,
        text,
        segments: [{ i, text, isPunct: false }],
      })),
    });
    await db.passages.bulkPut([
      mk('p1', ['我今天去北京看朋友。', '天气非常好，我们很开心。', '晚上我们一起吃饭。']),
      mk('p2', ['他在学校学中文。', '考试以后他想休息。']),
    ]);

    const q = await buildPractice('reading', { length: 3, seed: 19 });
    expect(q.items.length).toBe(3);
    const allSentences = new Set(
      (await db.passages.toArray()).flatMap((p) => p.sentences.map((s) => s.text)),
    );
    for (const it of q.items) {
      expect(it.key.startsWith('passage:')).toBe(true);
      expect(it.exercise.kind).toBe('mcq');
      expect(it.dimension).toBe('reading');
      if (it.exercise.kind !== 'mcq') continue;
      expect(allSentences.has(it.exercise.options[it.exercise.answerIndex] ?? '')).toBe(true);
    }
    expect(validateQueue(q)).toEqual([]);
  });

  it('falls back to example-sentence comprehension when passages run out', async () => {
    await seedWorld(); // no passages seeded — only the weak-word fallback remains
    const q = await buildPractice('reading', { length: 4, seed: 19 });
    expect(q.items.length).toBeGreaterThan(0);
    for (const it of q.items) {
      expect(it.exercise.kind).toBe('mcq');
      expect(it.dimension).toBe('reading');
    }
    expect(validateQueue(q)).toEqual([]);
  });
});

describe('production queue', () => {
  it('pairs weak words into free-writing prompts (minChars 30, sample from real examples)', async () => {
    await seedWorld();
    const q = await buildPractice('production', { length: 8, seed: 23 });
    expect(q.items.length).toBeGreaterThan(0);
    for (const it of q.items) {
      expect(it.exercise.kind).toBe('free-writing');
      expect(it.grader).toBe('self');
      expect(it.dimension).toBe('production');
      if (it.exercise.kind !== 'free-writing') continue;
      expect(it.exercise.minChars).toBe(30);
      expect(it.exercise.sampleAnswer.length).toBeGreaterThan(0);
      expect(it.exercise.prompt).toMatch(/Write 2 short sentences/);
    }
    expect(validateQueue(q)).toEqual([]);
  });
});

describe('handwriting queue', () => {
  it('builds per-character writing quizzes from due handwriting-track cards', async () => {
    await seedWorld();
    await ensureReviewCard(charXue.id, 'handwriting');
    const q = await buildPractice('handwriting', { length: 8, seed: 29 });
    expect(q.items.length).toBe(1);
    const it = q.items[0] as PracticeItem;
    expect(it.exercise.kind).toBe('handwriting');
    if (it.exercise.kind === 'handwriting') expect(it.exercise.char).toBe('学');
    expect(it.dimension).toBe('handwriting');
    expect(it.itemId).toBe(charXue.id);
    expect(it.key).toBe('character:学');
    // handwriting pseudo-exercises are exempt from zod — validator stays quiet
    expect(validateQueue(q)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// mixed-review
// ---------------------------------------------------------------------------

describe('mixed-review queue', () => {
  it('interleaves multiple kinds, capped at the requested length', async () => {
    await seedWorld();
    await setMeta('toneConfusion', { 2: { 3: 4 } });
    await ensureReviewCard(charXue.id, 'handwriting');
    await wrongAttempt({ itemId: weakStudy.id, kind: 'review' });

    const q = await buildPractice('mixed-review', { length: 12, seed: 99 });
    expect(q.items.length).toBeGreaterThan(0);
    expect(q.items.length).toBeLessThanOrEqual(12);

    const dims = new Set(q.items.map((i) => i.dimension));
    expect(dims.size).toBeGreaterThanOrEqual(3); // real interleave, not one kind
    const keyPrefixes = new Set(q.items.map((i) => i.key.split(':')[0]));
    expect(keyPrefixes.size).toBeGreaterThanOrEqual(2);
    expect(validateQueue(q)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

describe('practice session lifecycle', () => {
  it('startPractice → record×2 → finishPractice: summary, attempts, concept linkage, evidence', async () => {
    await seedWorld();
    const session = await startPractice(
      'weak-vocab',
      { length: 8, focusKeys: ['学习', '考试'] },
      { kind: 'tutor', key: 'test-launch' },
    );
    expect(session.kind).toBe('weak-vocab');
    expect(session.title).toContain('Weak vocabulary');
    expect(session.title).toContain('学习');
    expect(session.config.length).toBe(8);
    expect(session.config.focusKeys).toEqual(['学习', '考试']);
    expect(session.completed).toBe(false);
    expect(await db.practiceSessions.get(session.id)).toBeTruthy();

    const q = await buildPractice('weak-vocab', { focusKeys: ['学习', '考试'], length: 8, seed: 31 });
    expect(q.items.length).toBe(2);
    const studyItem = q.items.find((i) => i.key === 'word:学习') as PracticeItem;
    const examItem = q.items.find((i) => i.key === 'word:考试') as PracticeItem;
    expect(studyItem).toBeTruthy();
    expect(examItem).toBeTruthy();

    const before = await db.learnerItems.get(weakStudy.id);
    expect(before?.dimensions.recognition?.state).toBe('learning');
    const beforeExam = await db.learnerItems.get(weakExam.id);

    await recordPracticeResult(session.id, studyItem, true, { response: 'ok', expected: 'x' });
    await recordPracticeResult(session.id, examItem, false, { response: 'no', expected: 'y' });

    // session row appended both results, concept-linked
    const mid = await db.practiceSessions.get(session.id);
    expect(mid?.results.length).toBe(2);
    expect(mid?.results[0]).toMatchObject({ key: 'word:学习', correct: true });
    expect(mid?.results[1]).toMatchObject({ key: 'word:考试', correct: false });

    // attempt ledger rows written (the projection source)
    const attempts = await db.attempts.toArray();
    expect(attempts.length).toBe(2);
    const studyAttempt = attempts.find((a) => a.itemId === studyItem.itemId);
    const examAttempt = attempts.find((a) => a.itemId === examItem.itemId);
    expect(studyAttempt?.correct).toBe(true);
    expect(examAttempt?.correct).toBe(false);
    expect(studyAttempt?.kind).toBe('review');

    // applyAttemptEvidence fired on the EXERCISED dimension — replicate the
    // ladder semantics (correct: one step up; wrong: one step down, floor
    // 'encountered'; unseen→encountered) so the assertion holds whichever
    // builder the rotation picked for each word
    const LADDER = ['unseen', 'encountered', 'learning', 'familiar', 'mastered'] as const;
    const expectedAfter = (before: string | undefined, correct: boolean): string => {
      const current = (LADDER as readonly string[]).includes(before ?? '') ? (before as (typeof LADDER)[number]) : 'unseen';
      const idx = LADDER.indexOf(current);
      return correct ? LADDER[Math.min(idx + 1, LADDER.length - 1)] : idx > 0 ? LADDER[Math.max(idx - 1, 1)] : 'encountered';
    };
    const afterStudy = await db.learnerItems.get(weakStudy.id);
    expect(afterStudy?.dimensions[studyItem.dimension]?.state).toBe(
      expectedAfter(before?.dimensions[studyItem.dimension]?.state, true),
    );
    const afterExam = await db.learnerItems.get(weakExam.id);
    expect(afterExam?.dimensions[examItem.dimension]?.state).toBe(
      expectedAfter(beforeExam?.dimensions[examItem.dimension]?.state, false),
    );

    const summary = await finishPractice(session.id);
    expect(summary.total).toBe(2);
    expect(summary.correct).toBe(1);
    expect(summary.byConcept.length).toBe(2);
    expect(summary.byConcept.find((c) => c.key === 'word:学习')).toMatchObject({ correct: 1, total: 1 });
    expect(summary.weakKeys).toEqual(['word:考试']); // <50% → still weak

    const done = await db.practiceSessions.get(session.id);
    expect(done?.completed).toBe(true);
    expect(done?.endedAt).toBeGreaterThan(0);
  });

  it('recording after finish is rejected honestly; unknown session throws', async () => {
    await seedWorld();
    const q = await buildPractice('weak-vocab', { focusKeys: ['学习'], length: 2, seed: 31 });
    const session = await startPractice('weak-vocab', { focusKeys: ['学习'] });
    const item = q.items[0] as PracticeItem;
    await recordPracticeResult(session.id, item, true);
    await finishPractice(session.id);
    await expect(recordPracticeResult(session.id, item, true)).rejects.toThrow(/completed/);
    await expect(recordPracticeResult('missing-id', item, true)).rejects.toThrow(/not found/);
  });

  it('FSRS cards are deliberately NOT rated by practice results', async () => {
    await seedWorld();
    // give 学习 a real review card; a practice pass must not reschedule it
    const card = await ensureReviewCard(weakStudy.id, 'recognition-listening');
    const q = await buildPractice('weak-vocab', { focusKeys: ['学习'], length: 2, seed: 31 });
    const session = await startPractice('weak-vocab', { focusKeys: ['学习'] });
    const item = q.items[0] as PracticeItem;
    await recordPracticeResult(session.id, item, true);
    const after = await db.reviewCards.get(card.id);
    expect(after?.card.due).toEqual(card.card.due); // identical FSRS state
    expect(after?.lastResult).toBeUndefined(); // never rated
    expect(await db.reviewLogs.count()).toBe(0); // no review log written
  });
});

// ---------------------------------------------------------------------------
// Deep links
// ---------------------------------------------------------------------------

describe('deep-link parser', () => {
  it('parses valid links (URLSearchParams and raw string)', () => {
    const sp = new URLSearchParams('kind=weak-vocab&keys=学习,考试&lessonId=l1&origin=tutor&length=8');
    const link = practiceFromSearchParams(sp);
    expect(link).toEqual({
      kind: 'weak-vocab',
      focusKeys: ['学习', '考试'],
      lessonId: 'l1',
      origin: { kind: 'tutor' },
      length: 8,
    });
    const fromString = practiceFromSearchParams('kind=grammar&keys=G-geng');
    expect(fromString).toMatchObject({ kind: 'grammar', focusKeys: ['G-geng'] });
  });

  it('dedupes and filters keys; tolerates whitespace separators', () => {
    const link = practiceFromSearchParams(new URLSearchParams('kind=mistakes&keys=学习, 学习 ，考试'));
    expect(link?.focusKeys).toEqual(['学习', '考试']);
  });

  it('rejects invalid params', () => {
    expect(practiceFromSearchParams('')).toBeNull();
    expect(practiceFromSearchParams(new URLSearchParams('kind=unknown-kind'))).toBeNull();
    expect(practiceFromSearchParams(new URLSearchParams('kind=tones&length=999'))).toBeNull();
    expect(practiceFromSearchParams(new URLSearchParams('kind=tones&length=abc'))).toBeNull();
    expect(practiceFromSearchParams(new URLSearchParams('kind=tones&origin=nonsense'))).toBeNull();
    expect(practiceFromSearchParams(new URLSearchParams('keys=学习'))).toBeNull(); // no kind
  });
});

// ---------------------------------------------------------------------------
// kinds coverage sanity — every PracticeKind builds without throwing on an
// empty database (honest empty states, no crashes)
// ---------------------------------------------------------------------------

describe('all kinds on an empty database', () => {
  const kinds = [
    'weak-vocab',
    'mistakes',
    'tones',
    'grammar',
    'mixed-review',
    'production',
    'listening',
    'reading',
    'handwriting',
  ] as const;
  it.each(kinds)('%s → no throw, bounded valid items', async (kind) => {
    const q = await buildPractice(kind, { seed: 3 });
    expect(q.kind).toBe(kind);
    expect(Array.isArray(q.items)).toBe(true);
    expect(q.items.length).toBeLessThanOrEqual(40);
    expect(validateQueue(q)).toEqual([]);
  });
});
