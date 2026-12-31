/**
 * HANZI LAB — Targeted-practice queue builder (Stream G, V4).
 *
 * Builds exercise queues for the 9 independent practice kinds, OUTSIDE the
 * curriculum path. Every queue item carries the concept key it exercises
 * (learner-item key / grammar pattern id / tone-pair id / passage id) so
 * recorded results stay linked to the concept through `recordPracticeResult`
 * (src/lib/practice/session.ts).
 *
 * Content policy (mirrors @/components/review/exercise-data): exercises are
 * derived ONLY from real data — CC-CEDICT readings (via lookupWord), Tatoeba
 * examples (getExamples), the learner model (weak items / wrong attempts /
 * confusion matrix), GRAMMAR_PATTERNS pedagogy data, reader passages and
 * handwriting-track FSRS cards. No fabricated content. Every generated
 * exercise parses against `exerciseSchema` (@/lib/lessons/schema) — verified
 * by `validateQueue` (used in dev + tests) — EXCEPT handwriting items, which
 * are `{ char }` pseudo-exercises rendered directly by the writing quiz.
 *
 * All randomness is seeded (optional `seed` opt) and bounded (candidate pools
 * are capped; the final queue is capped at `length`, default 12, max 40).
 */
import { exerciseSchema, type Exercise } from '@/lib/lessons/schema';
import { db } from '@/lib/db/db';
import { getExamples, lookupWord } from '@/lib/dictionary/dictionary';
import { applyToneSandhi, numberedToMarked, retoneSyllable } from '@/lib/pinyin/pinyin';
import { dueCards, dueByTrack } from '@/lib/fsrs/fsrs';
import {
  wordsForPair,
  wordsForSandhi,
  worstConfusions,
  confusionTotal,
  SANDHI_DRILLS,
  type DrillWord,
} from '@/lib/tone-pairs/tone-pairs';
import { GRAMMAR_PATTERNS } from '@/lib/curriculum/pedagogy';
import { ensureSegmenter, segmentSentence } from '@/lib/segmentation/segment';
import { learnerItemKey } from '@/lib/learner/model';
import type {
  AttemptRow,
  Dimension,
  GrammarPatternInfo,
  LearnerItem,
  PracticeKind,
  TonePair,
} from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Public contracts
// ---------------------------------------------------------------------------

/** The 9 independent practice kinds (mirrors domain PracticeKind). */
export const PRACTICE_KINDS = [
  'weak-vocab',
  'mistakes',
  'tones',
  'grammar',
  'mixed-review',
  'production',
  'listening',
  'reading',
  'handwriting',
] as const satisfies readonly PracticeKind[];

/** Human labels used for session titles and launcher cards. */
export const PRACTICE_LABELS: Record<PracticeKind, string> = {
  'weak-vocab': 'Weak vocabulary',
  mistakes: 'Recent mistakes',
  tones: 'Tone pairs',
  grammar: 'Grammar patterns',
  'mixed-review': 'Mixed review',
  production: 'Production',
  listening: 'Listening',
  reading: 'Reading',
  handwriting: 'Handwriting',
};

/** Handwriting items are pseudo-exercises — the runner renders the writing
 * quiz directly (hanzi-writer), so they deliberately skip exerciseSchema. */
export type HandwritingExercise = { kind: 'handwriting'; char: string };

export type PracticeExercise = Exercise | HandwritingExercise;

/** How the runner grades the answer (kept OUTSIDE the zod exercise object). */
export type GraderKind =
  | 'auto' // grade from the exercise shape (mcq / listening / sentence-order)
  | 'pinyin' // cloze holding pinyin — gradePinyinTyped vs meta.pinyin
  | 'zh-answer' // translation en-zh — accepted list + "contains the word"
  | 'accepted' // accepted list via gradeClozeAnswer normalization
  | 'self'; // self-assessed (free-writing / speaking / handwriting quiz)

export type PracticeItem = {
  /** concept key this item exercises: "word:学习" / "character:学" /
   * "grammar:G-geng" / "tone:2-3" / "tone:sandhi-yi" / "passage:<id>" */
  key: string;
  dimension: Dimension;
  exercise: PracticeExercise;
  /** learner-item ULID — present when the concept has a tracked learner item
   *  (recordPracticeResult applies attempt evidence through it). */
  itemId?: string;
  grader: GraderKind;
  meta?: {
    hanzi?: string;
    pinyin?: string;
    meaning?: string;
    translation?: string;
  };
};

export type PracticeQueue = { kind: PracticeKind; items: PracticeItem[] };

export type BuildOpts = {
  /** queue cap — default 12, max 40 */
  length?: number;
  /** restrict to these concept keys (deep links from inspector/tutor/curriculum);
   *  raw keys ("学习") and prefixed keys ("word:学习" / pattern ids) both work. */
  focusKeys?: string[];
  dimension?: string;
  track?: string;
  /** restrict mistake drills to attempts from this lesson (curriculum deep links) */
  lessonId?: string;
  /** deterministic RNG seed (tests + reproducibility) */
  seed?: number;
};

export const MAX_QUEUE = 40;
export const DEFAULT_QUEUE = 12;

function clampLength(length?: number): number {
  const n = Math.round(length ?? DEFAULT_QUEUE);
  if (!Number.isFinite(n)) return DEFAULT_QUEUE;
  return Math.max(1, Math.min(MAX_QUEUE, n));
}

// ---------------------------------------------------------------------------
// Seeded RNG (mulberry32) — all shuffles are deterministic given a seed
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;

function shuffle<T>(arr: readonly T[], rng: Rng): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const CJK_RE = /[\u4e00-\u9fff]/;

// ---------------------------------------------------------------------------
// Validation — every non-handwriting exercise must parse against exerciseSchema
// ---------------------------------------------------------------------------

/** safeParse every generated exercise; returns human-readable issue strings
 *  (empty array = fully valid). Handwriting pseudo-exercises are skipped. */
export function validateQueue(queue: PracticeQueue): string[] {
  const issues: string[] = [];
  queue.items.forEach((item, i) => {
    if (item.exercise.kind === 'handwriting') return;
    const parsed = exerciseSchema.safeParse(item.exercise);
    if (!parsed.success) {
      for (const iss of parsed.error.issues) {
        issues.push(`items[${i}] (${item.key}) ${iss.path.join('.')}: ${iss.message}`);
      }
    }
    if (item.exercise.kind === 'mcq' || item.exercise.kind === 'listening') {
      if (item.exercise.answerIndex >= item.exercise.options.length) {
        issues.push(`items[${i}] (${item.key}) answerIndex out of range`);
      }
    }
  });
  return issues;
}

// ---------------------------------------------------------------------------
// Shared dictionary helpers
// ---------------------------------------------------------------------------

type WordInfo = {
  hanzi: string;
  numbered: string;
  marked: string;
  english: string;
  senses: string[];
};

/** First CC-CEDICT reading of a headword (marked + numbered pinyin + senses). */
async function wordInfo(word: string): Promise<WordInfo | undefined> {
  const entry = await lookupWord(word);
  const reading = entry?.r[0];
  if (!entry || !reading || !reading.d[0] || !reading.p) return undefined;
  const numbered = reading.p.replace(/u:/g, 'ü');
  return {
    hanzi: entry.s,
    numbered,
    marked: numberedToMarked(numbered),
    english: reading.d[0],
    senses: entry.r.flatMap((r) => r.d).slice(0, 4),
  };
}

/** Focus-key normalization: accept "学习", "word:学习", "character:学",
 *  "grammar:G-geng" — returns { type, key } pairs to match learner items. */
function focusPairs(focusKeys: string[]): { type: string; key: string }[] {
  const out: { type: string; key: string }[] = [];
  for (const raw of focusKeys) {
    const m = raw.match(/^(word|character|grammar):(.+)$/);
    if (m) out.push({ type: m[1], key: m[2] });
    else if (raw) out.push({ type: '*', key: raw });
  }
  return out;
}

function matchesFocus(item: LearnerItem, pairs: { type: string; key: string }[]): boolean {
  return pairs.some((p) => (p.type === '*' || p.type === item.type) && p.key === item.key);
}

/** An item is "weak" when ANY dimension sits in learning/dormant. */
function isWeak(item: LearnerItem): boolean {
  return Object.values(item.dimensions).some((r) => r.state === 'learning' || r.state === 'dormant');
}

/** Weak learner items, stale-first (same honest rationale as the catalogue's
 *  weakWordPool — which is not exported, so bounded re-implementation). */
async function weakLearnerItems(
  focusKeys?: string[],
  dimension?: string,
): Promise<LearnerItem[]> {
  const all = await db.learnerItems.toArray();
  let weak = all.filter(isWeak);
  if (dimension) {
    const dimmed = weak.filter((it) => it.dimensions[dimension as Dimension]?.state);
    if (dimmed.length) weak = dimmed;
  }
  if (focusKeys?.length) {
    const pairs = focusPairs(focusKeys);
    const focused = weak.filter((it) => matchesFocus(it, pairs));
    if (focused.length) weak = focused;
    else {
      // focus keys may point at items that are NOT currently weak — drilling
      // them is still legitimate (deep links from inspector/tutor)
      weak = all.filter((it) => matchesFocus(it, pairs));
    }
  }
  // updatedAt ascending, id as the deterministic tie-break: same-millisecond
  // rows must order identically across runs, or the seeded exercise rotation
  // becomes nondeterministic (flaky sessions)
  return weak.sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, 60);
}

/** Meaning distractors from OTHER real items (weak pool first, then HSK band
 *  neighbours — mirrors review's sampleDistractors pattern, bounded). */
async function meaningDistractors(
  excludeWord: string,
  correctDef: string,
  band: number | undefined,
  poolWords: string[],
  rng: Rng,
): Promise<string[]> {
  const defs: string[] = [];
  const seen = new Set<string>([correctDef.toLowerCase()]);
  // 1) other learner items' first definitions (spec: "meaning options from
  //    other items' meanings")
  for (const w of shuffle(poolWords.filter((w) => w !== excludeWord), rng)) {
    if (defs.length >= 3) break;
    const info = await wordInfo(w);
    const def = info?.english;
    if (!def || def.length > 90 || seen.has(def.toLowerCase())) continue;
    seen.add(def.toLowerCase());
    defs.push(def);
  }
  // 2) HSK-pool fallback (near band first, like review exercise-data)
  if (defs.length < 3) {
    const hsk = await db.hskWords.toArray();
    const near = band ? hsk.filter((w) => w.band && Math.abs(w.band - band) <= 1) : hsk;
    for (const w of shuffle(near.length >= 20 ? near : hsk, rng)) {
      if (defs.length >= 3) break;
      if (w.word === excludeWord) continue;
      const info = await wordInfo(w.word);
      const def = info?.english;
      if (!def || def.length > 90 || seen.has(def.toLowerCase())) continue;
      seen.add(def.toLowerCase());
      defs.push(def);
    }
  }
  return defs;
}

function exId(kind: PracticeKind, i: number, key: string): string {
  return `prq-${kind}-${i}-${key.replace(/[^\w-]+/g, '_').slice(0, 40) || 'item'}`;
}

// ---------------------------------------------------------------------------
// weak-vocab — rotating exercise kinds: recognition MCQ → pinyin cloze →
//              en-zh translation → sentence-order (from a real Tatoeba example)
// ---------------------------------------------------------------------------

/** per-word exercise builders — each returns undefined when its data is absent */
async function weakMeaningMcq(
  it: LearnerItem,
  info: WordInfo,
  id: string,
  poolWords: string[],
  rng: Rng,
): Promise<PracticeItem | undefined> {
  const entry = await lookupWord(it.key);
  const band = entry?.h ?? entry?.r.find((r) => r.h)?.h;
  const distractors = await meaningDistractors(it.key, info.english, band, poolWords, rng);
  if (distractors.length < 2) return undefined; // caller falls through to the next kind
  const options = shuffle([info.english, ...distractors.slice(0, 3)], rng);
  const key = learnerItemKey(it.type, it.key);
  return {
    key,
    itemId: it.id,
    dimension: 'recognition',
    grader: 'auto',
    exercise: {
      kind: 'mcq',
      id,
      prompt: `Which English definition matches ${info.hanzi}?`,
      promptHanzi: info.hanzi,
      options,
      answerIndex: options.indexOf(info.english),
      explanation: `${info.hanzi} (${info.marked || info.numbered}) — ${info.senses[0] ?? info.english}`,
      dimension: 'recognition',
    },
    meta: { hanzi: info.hanzi, pinyin: info.numbered, meaning: info.english },
  };
}

function weakPinyinCloze(it: LearnerItem, info: WordInfo, id: string): PracticeItem {
  return {
    key: learnerItemKey(it.type, it.key),
    itemId: it.id,
    dimension: 'pinyin',
    grader: 'pinyin',
    exercise: {
      kind: 'cloze',
      id,
      sentence: `____ is the pinyin for ${info.hanzi}（${info.english}）.`,
      accepted: [info.numbered, info.marked],
      translation: info.english,
      explanation: `${info.hanzi} — ${info.marked} (numbered: ${info.numbered})`,
      dimension: 'pinyin',
    },
    meta: { hanzi: info.hanzi, pinyin: info.numbered, meaning: info.english },
  };
}

async function weakTranslate(
  it: LearnerItem,
  info: WordInfo,
  id: string,
): Promise<PracticeItem> {
  const examples = await getExamples(it.key);
  const example = examples.find(([zh]) => zh.includes(it.key));
  return {
    key: learnerItemKey(it.type, it.key),
    itemId: it.id,
    dimension: 'production',
    grader: 'zh-answer',
    exercise: {
      kind: 'translation',
      id,
      direction: 'en-zh',
      prompt: `Write it in Chinese: “${info.english}”`,
      accepted: [info.hanzi],
      exampleAnswer: example ? example[0] : info.hanzi,
      explanation: `${info.english} — ${info.hanzi} (${info.marked || info.numbered})`,
      dimension: 'production',
    },
    meta: { hanzi: info.hanzi, pinyin: info.numbered, meaning: info.english },
  };
}

async function weakSentenceOrder(
  it: LearnerItem,
  id: string,
  rng: Rng,
): Promise<PracticeItem | undefined> {
  const examples = await getExamples(it.key);
  const hit = examples.find(([zh]) => zh.includes(it.key) && zh.length <= 30);
  if (!hit) return undefined;
  await ensureSegmenter();
  const tokens = segmentSentence(hit[0])
    .filter((t) => !t.isPunct)
    .map((t) => t.text);
  if (tokens.length < 2 || tokens.length > 8 || new Set(tokens).size < 2) return undefined;
  return {
    key: learnerItemKey(it.type, it.key),
    itemId: it.id,
    dimension: 'production',
    grader: 'auto',
    exercise: {
      kind: 'sentence-order',
      id,
      english: hit[1],
      tokens: shuffle(tokens, rng),
      answer: tokens,
      explanation: `${hit[0]} — ${hit[1]}`,
      dimension: 'production',
    },
    meta: { hanzi: hit[0], translation: hit[1] },
  };
}

async function buildWeakVocab(opts: BuildOpts, rng: Rng): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const weak = await weakLearnerItems(opts.focusKeys, opts.dimension);
  const words = weak.filter((it) => it.type === 'word' || it.type === 'character');
  const poolWords = words.map((w) => w.key);
  const items: PracticeItem[] = [];
  let considered = 0; // advances per word CONSIDERED — a failed build must not
  // stall the rotation for every later word (livelock guard)
  for (const it of words) {
    if (items.length >= len) break;
    const info = await wordInfo(it.key);
    if (!info) continue; // no dictionary entry — no honest exercise possible
    const id = exId('weak-vocab', items.length, it.key);
    const builders = [
      () => weakMeaningMcq(it, info, id, poolWords, rng),
      async () => weakPinyinCloze(it, info, id),
      () => weakTranslate(it, info, id),
      () => weakSentenceOrder(it, id, rng),
    ] as const;
    const rot = considered++ % builders.length;
    for (let k = 0; k < builders.length; k++) {
      const built = await builders[(rot + k) % builders.length]();
      if (built) {
        items.push(built);
        break;
      }
    }
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// mistakes — rebuild the exercise KIND that failed (attempt.kind is the guide)
// ---------------------------------------------------------------------------

/** Tone-discrimination MCQ: "Which pinyin matches the FIRST syllable of X?"
 *  options = the 4 tone variants of that syllable; correct = actual tone. */
async function toneDiscriminationItem(
  word: DrillWord,
  key: string,
  itemId: string | undefined,
  id: string,
): Promise<PracticeItem | undefined> {
  const entry = await lookupWord(word.word);
  const reading = entry?.r[0];
  if (!reading?.p) return undefined;
  const numbered = reading.p.replace(/u:/g, 'ü');
  const syls = numbered.split(/\s+/).filter(Boolean);
  if (!syls.length) return undefined;
  const first = syls[0];
  const actualTone = word.tones[0] ?? 5;
  if (actualTone < 1 || actualTone > 4) return undefined;
  const options = [1, 2, 3, 4].map((t) => numberedToMarked(retoneSyllable(first, t)));
  return {
    key,
    itemId,
    dimension: 'tones',
    grader: 'auto',
    exercise: {
      kind: 'mcq',
      id,
      prompt: `Listen: which pinyin matches the FIRST syllable of ${word.word}（${word.en}）?`,
      promptHanzi: word.word,
      options,
      answerIndex: actualTone - 1,
      explanation: `${word.word} is ${word.pinyin} — first syllable “${numberedToMarked(first)}” (tone ${actualTone}).`,
      dimension: 'tones',
    },
    meta: { hanzi: word.word, pinyin: word.pinyin },
  };
}

async function rebuildMistakeItem(
  item: LearnerItem,
  attempt: AttemptRow,
  opts: BuildOpts,
  rng: Rng,
  index: number,
  poolWords: string[],
): Promise<PracticeItem | undefined> {
  const id = exId('mistakes', index, item.key);
  const key = learnerItemKey(item.type, item.key);

  if (attempt.kind === 'handwriting-quiz') {
    const ch = [...item.key].find((c) => CJK_RE.test(c));
    if (!ch) return undefined;
    const charItem = item.type === 'character' ? item : await db.learnerItems.where('[type+key]').equals(['character', ch]).first();
    return {
      key: charItem ? learnerItemKey('character', ch) : key,
      itemId: charItem?.id ?? item.id,
      dimension: 'handwriting',
      grader: 'self',
      exercise: { kind: 'handwriting', char: ch },
      meta: { hanzi: item.key },
    };
  }

  if (attempt.kind === 'speaking-practice') {
    const info = await wordInfo(item.key);
    if (!info) return undefined;
    return {
      key,
      itemId: item.id,
      dimension: 'pronunciation',
      grader: 'self',
      exercise: {
        kind: 'speaking',
        id,
        phrase: info.hanzi,
        pinyin: info.marked || info.numbered,
        translation: info.english,
        coaching: `Say it aloud, replay the model audio, then self-assess honestly.`,
        dimension: 'pronunciation',
      },
      meta: { hanzi: info.hanzi, pinyin: info.numbered, meaning: info.english },
    };
  }

  if (attempt.kind === 'tone-drill') {
    const entry = await lookupWord(item.key);
    const reading = entry?.r[0];
    if (!entry || !reading?.p) return undefined;
    const numbered = reading.p.replace(/u:/g, 'ü');
    const tones = numbered.split(/\s+/).map((s) => Number(s.match(/(\d)$/)?.[1] ?? 5));
    return toneDiscriminationItem(
      { word: entry.s, pinyin: numberedToMarked(numbered), en: reading.d[0] ?? '', tones },
      key,
      item.id,
      id,
    );
  }

  // review / lesson-exercise / reader-quiz — rebuild by the dimension that failed
  const info = await wordInfo(item.key);
  if (!info) return undefined;
  const dim = attempt.dimension;
  if (dim === 'pinyin') {
    return {
      key,
      itemId: item.id,
      dimension: 'pinyin',
      grader: 'pinyin',
      exercise: {
        kind: 'cloze',
        id,
        sentence: `____ is the pinyin for ${info.hanzi}（${info.english}）.`,
        accepted: [info.numbered, info.marked],
        translation: info.english,
        explanation: `${info.hanzi} — ${info.marked} (numbered: ${info.numbered})`,
        dimension: 'pinyin',
      },
      meta: { hanzi: info.hanzi, pinyin: info.numbered, meaning: info.english },
    };
  }
  if (dim === 'production' || dim === 'meaning') {
    const examples = await getExamples(item.key);
    return {
      key,
      itemId: item.id,
      dimension: 'production',
      grader: 'zh-answer',
      exercise: {
        kind: 'translation',
        id,
        direction: 'en-zh',
        prompt: `Write it in Chinese: “${info.english}”`,
        accepted: [info.hanzi],
        exampleAnswer: examples[0]?.[0] ?? info.hanzi,
        explanation: `${info.english} — ${info.hanzi} (${info.marked || info.numbered})`,
        dimension: 'production',
      },
      meta: { hanzi: info.hanzi, pinyin: info.numbered, meaning: info.english },
    };
  }
  // default: recognition MCQ (attempt.dimensions recognition / overall / listening…)
  const band = (await lookupWord(item.key))?.h;
  const distractors = await meaningDistractors(item.key, info.english, band, poolWords, rng);
  if (distractors.length >= 2) {
    const options = shuffle([info.english, ...distractors.slice(0, 3)], rng);
    return {
      key,
      itemId: item.id,
      dimension: 'recognition',
      grader: 'auto',
      exercise: {
        kind: 'mcq',
        id,
        prompt: `Which English definition matches ${info.hanzi}?`,
        promptHanzi: info.hanzi,
        options,
        answerIndex: options.indexOf(info.english),
        explanation: `${info.hanzi} (${info.marked || info.numbered}) — ${info.senses[0] ?? info.english}`,
        dimension: 'recognition',
      },
      meta: { hanzi: info.hanzi, pinyin: info.numbered, meaning: info.english },
    };
  }
  return undefined;
}

async function buildMistakes(opts: BuildOpts, rng: Rng): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const recent = await db.attempts.orderBy('ts').reverse().limit(100).toArray();
  let wrong = recent.filter((a) => !a.correct);
  if (opts.lessonId) {
    // curriculum deep link: prefer this lesson's mistakes, fall back to all
    const fromLesson = wrong.filter((a) => a.lessonId === opts.lessonId);
    if (fromLesson.length) wrong = fromLesson;
  }
  if (!wrong.length) return [];

  const focus = opts.focusKeys?.length ? focusPairs(opts.focusKeys) : null;
  const items: PracticeItem[] = [];
  const seenConcepts = new Set<string>();
  // meaning-distractor pool from the other mistaken items (bounded, once)
  const poolWords = (await db.learnerItems.bulkGet(
    [...new Set(wrong.map((a) => a.itemId).filter((x): x is string => Boolean(x)))].slice(0, 24),
  ))
    .filter((x): x is LearnerItem => Boolean(x))
    .map((x) => x.key);

  // group by concept (itemId when present; tone-drill attempts carry none —
  // group those by the confusion cell they revealed)
  for (const attempt of wrong) {
    if (items.length >= len) break;
    if (attempt.kind === 'tone-drill' && !attempt.itemId) {
      const heard = Number(attempt.response) || 0;
      const actual = Number(attempt.expected) || 0;
      if (!heard || !actual) continue;
      const key = `tone:${heard}-${actual}`;
      if (seenConcepts.has(key)) continue;
      if (focus && !focus.some((p) => p.key === key || p.key === `${heard}-${actual}`)) continue;
      seenConcepts.add(key);
      const drill = await confusionDrillWord(heard, actual);
      if (!drill) continue;
      const built = await toneDiscriminationItem(drill, key, undefined, exId('mistakes', items.length, key));
      if (built) items.push(built);
      continue;
    }
    if (!attempt.itemId) continue;
    if (seenConcepts.has(attempt.itemId)) continue;
    seenConcepts.add(attempt.itemId);
    const item = await db.learnerItems.get(attempt.itemId);
    if (!item) continue;
    if (focus && !matchesFocus(item, focus)) continue;
    const built = await rebuildMistakeItem(item, attempt, opts, rng, items.length, poolWords);
    if (built) items.push(built);
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// tones — worst confusion cells + sandhi drills (tone-pairs lib)
// ---------------------------------------------------------------------------

/** A real dictionary word containing both the heard and the actual tone (in
 *  either order) — drills exactly the confusion the learner showed. */
async function confusionDrillWord(heard: number, actual: number): Promise<DrillWord | undefined> {
  const ok = (t: number) => t >= 1 && t <= 4;
  if (!ok(heard) || !ok(actual)) return undefined;
  const candidates: DrillWord[] = [];
  for (const pair of [`${actual}-${heard}`, `${heard}-${actual}`] as TonePair[]) {
    try {
      candidates.push(...(await wordsForPair(pair, 3)));
    } catch {
      // dictionary pack absent — honest empty behavior upstream
    }
  }
  const distinct = candidates.filter((w, i, arr) => arr.findIndex((x) => x.word === w.word) === i);
  return distinct[0];
}

async function buildTones(opts: BuildOpts, rng: Rng): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const items: PracticeItem[] = [];

  // 1) worst confusion cells → tone-discrimination MCQs
  let confusions = await worstConfusions(6);
  const focus = opts.focusKeys?.length
    ? opts.focusKeys.map((k) => k.replace(/^tone:/, ''))
    : null;
  if (focus) {
    confusions = confusions.filter((c) => focus.includes(`${c.heard}-${c.actual}`));
  }
  for (const c of confusions) {
    if (items.length >= len) break;
    const key = `tone:${c.heard}-${c.actual}`;
    const word = await confusionDrillWord(c.heard, c.actual);
    if (!word) continue;
    const built = await toneDiscriminationItem(word, key, undefined, exId('tones', items.length, key));
    if (built) items.push(built);
  }

  // 2) sandhi drills (一 / 不 / 3-3 / neutral) fill the remaining slots
  const sandhiKinds = SANDHI_DRILLS.map((s) => s.kind);
  const kinds = shuffle(sandhiKinds, rng);
  for (const kind of kinds) {
    if (items.length >= len) break;
    if (focus && !focus.includes(kind)) continue;
    const built = await sandhiItem(kind, items.length);
    if (built) items.push(built);
  }
  return items.slice(0, len);
}

/** One sandhi MCQ: how is the sandhi syllable ACTUALLY pronounced in the word?
 *  Realized tone computed with the codebase's own applyToneSandhi rules. */
async function sandhiItem(
  kind: 'sandhi-yi' | 'sandhi-bu' | 'sandhi-33' | 'neutral',
  index: number,
): Promise<PracticeItem | undefined> {
  const words = await wordsForSandhi(kind, 4);
  for (const w of words) {
    const entry = await lookupWord(w.word);
    const reading = entry?.r[0];
    if (!reading?.p) continue;
    const numbered = reading.p.replace(/u:/g, 'ü');
    const numSyls = numbered.split(/\s+/).filter(Boolean);
    const hanzi = [...w.word];
    if (numSyls.length !== hanzi.length || hanzi.length < 2) continue;
    const sylInfos = hanzi.map((ch, i) => ({ hanzi: ch, pinyin: numSyls[i], tone: w.tones[i] ?? 5 }));
    const sandhied = applyToneSandhi(sylInfos);
    const targetIdx = sandhied.findIndex((s) => s.rule !== 'none' && s.spokenTone >= 1 && s.spokenTone <= 4);
    if (targetIdx < 0) continue;
    const target = sandhied[targetIdx];
    const options = [1, 2, 3, 4].map((t) => numberedToMarked(retoneSyllable(target.pinyin, t)));
    const label = SANDHI_DRILLS.find((s) => s.kind === kind)?.label ?? kind;
    return {
      key: `tone:${kind}`,
      dimension: 'tones',
      grader: 'auto',
      exercise: {
        kind: 'mcq',
        id: exId('tones', index, `sandhi-${kind}`),
        prompt: `In natural speech, how is ${target.hanzi} pronounced inside ${w.word}（${w.en}）?`,
        promptHanzi: w.word,
        options,
        answerIndex: target.spokenTone - 1,
        explanation: `${label}: ${w.word} citation ${numberedToMarked(numbered)} — ${target.hanzi} is actually spoken as tone ${target.spokenTone} (${numberedToMarked(retoneSyllable(target.pinyin, target.spokenTone))}).`,
        dimension: 'tones',
      },
      meta: { hanzi: w.word, pinyin: w.pinyin, meaning: w.en },
    };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// grammar — GRAMMAR_PATTERNS: correction (near-miss ↔ matched example) or
//           formula MCQ fallback
// ---------------------------------------------------------------------------

/** Unique CJK characters of a string. */
function uniqueCjk(s: string): Set<string> {
  return new Set([...s].filter((c) => CJK_RE.test(c)));
}

/** The example sentence a near-miss was derived from, matched by character
 *  overlap (near misses are edits/permutations of a canonical sentence). */
function matchExample(nm: string, pattern: GrammarPatternInfo): string | undefined {
  const nmChars = uniqueCjk(nm);
  if (nmChars.size < 3) return undefined;
  let best: { zh: string; ratio: number } | undefined;
  for (const ex of pattern.examples) {
    const exChars = uniqueCjk(ex.zh);
    let shared = 0;
    for (const c of nmChars) if (exChars.has(c)) shared++;
    const ratio = shared / nmChars.size;
    if (ratio >= 0.6 && (!best || ratio > best.ratio)) best = { zh: ex.zh, ratio };
  }
  return best?.zh;
}

async function buildGrammar(opts: BuildOpts, rng: Rng): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const patterns = GRAMMAR_PATTERNS;

  // sources: focus keys (deep links) first, then weak grammar learner items;
  // with neither, rotate the whole bounded pattern bank so the launcher card
  // always has honest material.
  const ids: string[] = [];
  const addId = (id: string) => {
    if (patterns.some((p) => p.id === id) && !ids.includes(id)) ids.push(id);
  };
  for (const raw of opts.focusKeys ?? []) addId(raw.replace(/^grammar:/, ''));
  if (!ids.length) {
    const grammarItems = await db.learnerItems.where('type').equals('grammar').toArray();
    for (const it of grammarItems.filter(isWeak)) addId(it.key);
  }
  if (!ids.length) ids.push(...shuffle(patterns.map((p) => p.id), rng));

  const items: PracticeItem[] = [];
  for (const id of ids) {
    if (items.length >= len) break;
    const p = patterns.find((x) => x.id === id);
    if (!p) continue;
    const grammarItem = await db.learnerItems.where('[type+key]').equals(['grammar', p.id]).first();
    const key = `grammar:${p.id}`;
    const exId_ = exId('grammar', items.length, p.id);

    // (a) grammar-correction when a near-miss matches one of the pattern's
    //     real example sentences (wrong = the documented typical mistake)
    let correction: PracticeItem | undefined;
    for (const nm of p.nearMisses) {
      const wrong = nm.wrong.replace(/^\*+/, '').trim();
      const correct = matchExample(wrong, p);
      if (!correct || wrong === correct) continue;
      correction = {
        key,
        itemId: grammarItem?.id,
        dimension: 'grammar',
        grader: 'accepted',
        exercise: {
          kind: 'grammar-correction',
          id: exId_,
          wrong,
          correct,
          explanation: nm.why,
          dimension: 'grammar',
        },
        meta: { hanzi: p.pattern, meaning: p.meaning },
      };
      break;
    }
    if (correction) {
      items.push(correction);
      continue;
    }

    // (b) fallback: MCQ about the pattern formula (structure strings are
    //     real pattern data; distractors are other patterns' formulas)
    const otherStructures = shuffle(
      patterns.filter((x) => x.id !== p.id && x.structure !== p.structure).map((x) => x.structure),
      rng,
    ).slice(0, 3);
    if (otherStructures.length < 2) continue;
    const options = shuffle([p.structure, ...otherStructures], rng);
    items.push({
      key,
      itemId: grammarItem?.id,
      dimension: 'grammar',
      grader: 'auto',
      exercise: {
        kind: 'mcq',
        id: exId_,
        prompt: `Which structure formula describes ${p.pattern}?`,
        promptHanzi: p.pattern,
        options,
        answerIndex: options.indexOf(p.structure),
        explanation: `${p.pattern} — ${p.structure}. ${p.meaning}`,
        dimension: 'grammar',
      },
      meta: { hanzi: p.pattern, meaning: p.meaning },
    });
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// listening — real example sentences of weak/known words → listening MCQ
// ---------------------------------------------------------------------------

async function buildListening(opts: BuildOpts, rng: Rng): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const weak = await weakLearnerItems(opts.focusKeys, opts.dimension);
  let words = weak.filter((it) => it.type === 'word' || it.type === 'character');
  // extend with any tracked words when the weak pool is thin (bounded)
  if (words.length < len * 2) {
    const all = await db.learnerItems
      .where('type')
      .equals('word')
      .limit(80)
      .toArray();
    const seen = new Set(words.map((w) => w.key));
    words = [...words, ...all.filter((w) => !seen.has(w.key))];
  }

  const sentences: { key: string; itemId: string; zh: string; en: string }[] = [];
  for (const it of words) {
    if (sentences.length >= len * 2) break;
    const examples = await getExamples(it.key);
    const hit = examples.find(([zh, en]) => zh.length >= 4 && zh.length <= 40 && en.length >= 4);
    if (!hit) continue;
    sentences.push({ key: learnerItemKey(it.type, it.key), itemId: it.id, zh: hit[0], en: hit[1] });
  }

  const items: PracticeItem[] = [];
  for (const s of sentences) {
    if (items.length >= len) break;
    const others = shuffle(
      sentences.filter((x) => x.key !== s.key && x.en !== s.en).map((x) => x.en),
      rng,
    );
    const distractors: string[] = [];
    const seen = new Set<string>();
    for (const en of others) {
      if (distractors.length >= 3) break;
      if (en.length > 90 || seen.has(en)) continue;
      seen.add(en);
      distractors.push(en);
    }
    if (distractors.length < 2) continue; // need a meaningful choice
    const options = shuffle([s.en, ...distractors], rng);
    items.push({
      key: s.key,
      itemId: s.itemId,
      dimension: 'listening',
      grader: 'auto',
      exercise: {
        kind: 'listening',
        id: exId('listening', items.length, s.zh),
        audioText: s.zh,
        question: 'What did you hear?',
        options,
        answerIndex: options.indexOf(s.en),
        explanation: `${s.zh} — ${s.en}`,
        dimension: 'listening',
      },
      meta: { hanzi: s.zh, translation: s.en },
    });
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// reading — recent reader passages → literal comprehension MCQs; fallback:
// dictionary example sentences of weak words
// ---------------------------------------------------------------------------

async function buildReading(opts: BuildOpts, rng: Rng): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const items: PracticeItem[] = [];
  const passages = await db.passages.orderBy('createdAt').reverse().limit(3).toArray();
  const focus = opts.focusKeys?.length ? opts.focusKeys.map((k) => k.replace(/^passage:/, '')) : null;

  // pool of sentences across the recent passages (for cross-passage distractors)
  const pool = passages.map((p) => ({
    id: p.id,
    title: p.title,
    sentences: (p.sentences ?? [])
      .map((s) => s.text)
      .filter((t) => t.length >= 6 && t.length <= 30),
  }));

  for (const p of pool) {
    if (items.length >= len) break;
    if (focus && !focus.includes(p.id)) continue;
    const targets = shuffle(p.sentences, rng).slice(0, 3); // 2–3 per passage, bounded
    for (const s of targets) {
      if (items.length >= len) break;
      const distractorPool = shuffle(
        pool.filter((x) => x.id !== p.id).flatMap((x) => x.sentences.filter((t) => t !== s)),
        rng,
      );
      const distractors: string[] = [];
      for (const d of distractorPool) {
        if (distractors.length >= 3) break;
        if (!distractors.includes(d)) distractors.push(d);
      }
      if (distractors.length < 2) continue;
      const options = shuffle([s, ...distractors], rng);
      items.push({
        key: `passage:${p.id}`,
        dimension: 'reading',
        grader: 'auto',
        exercise: {
          kind: 'mcq',
          id: exId('reading', items.length, `${p.id}-${s.slice(0, 6)}`),
          prompt: `Which sentence appears in “${p.title}”?`,
          options,
          answerIndex: options.indexOf(s),
          explanation: `“${s}” is a sentence from ${p.title}.`,
          dimension: 'reading',
        },
        meta: { hanzi: s },
      });
    }
  }

  // fallback (no passages / single passage only): example-sentence
  // comprehension MCQs from weak words — English prompt, pick the Chinese.
  if (items.length < len && !(focus && focus.length)) {
    const weak = await weakLearnerItems(undefined, opts.dimension);
    const sentences: { key: string; itemId: string; zh: string; en: string }[] = [];
    for (const it of weak.filter((w) => w.type === 'word' || w.type === 'character')) {
      if (sentences.length >= len * 2) break;
      const examples = await getExamples(it.key);
      const hit = examples.find(([zh, en]) => zh.length >= 4 && zh.length <= 30 && en.length >= 4);
      if (hit) sentences.push({ key: learnerItemKey(it.type, it.key), itemId: it.id, zh: hit[0], en: hit[1] });
    }
    for (const s of sentences) {
      if (items.length >= len) break;
      const others = shuffle(
        sentences.filter((x) => x.zh !== s.zh && x.en !== s.en).map((x) => x.zh),
        rng,
      );
      const distractors: string[] = [];
      for (const zh of others) {
        if (distractors.length >= 3) break;
        if (!distractors.includes(zh)) distractors.push(zh);
      }
      if (distractors.length < 2) continue;
      const options = shuffle([s.zh, ...distractors], rng);
      items.push({
        key: s.key,
        itemId: s.itemId,
        dimension: 'reading',
        grader: 'auto',
        exercise: {
          kind: 'mcq',
          id: exId('reading', items.length, s.zh.slice(0, 8)),
          prompt: `Which Chinese sentence means: “${s.en}”?`,
          options,
          answerIndex: options.indexOf(s.zh),
          explanation: `${s.zh} — ${s.en}`,
          dimension: 'reading',
        },
        meta: { hanzi: s.zh, translation: s.en },
      });
    }
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// production — weak words paired into free-writing prompts
// ---------------------------------------------------------------------------

async function buildProduction(opts: BuildOpts): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const weak = await weakLearnerItems(opts.focusKeys, opts.dimension);
  const infos: { item: LearnerItem; info: WordInfo }[] = [];
  for (const it of weak.filter((w) => w.type === 'word' || w.type === 'character')) {
    if (infos.length >= len * 2) break;
    const info = await wordInfo(it.key);
    if (info) infos.push({ item: it, info });
  }
  const items: PracticeItem[] = [];
  for (let i = 0; i < infos.length && items.length < len; i += 2) {
    const a = infos[i];
    const b = infos[i + 1];
    const example = (await getExamples(a.item.key))[0];
    const sampleAnswer = example ? `${example[0]}（${example[1]}）` : `${a.info.hanzi}（${a.info.english}）`;
    const prompt = b
      ? `Write 2 short sentences in Chinese, one using ${a.item.key} and one using ${b.item.key} (at least 30 characters total).`
      : `Write 2 short sentences in Chinese using ${a.item.key} (at least 30 characters total).`;
    items.push({
      key: learnerItemKey(a.item.type, a.item.key),
      itemId: a.item.id,
      dimension: 'production',
      grader: 'self',
      exercise: {
        kind: 'free-writing',
        id: exId('production', items.length, a.item.key),
        prompt,
        minChars: 30,
        sampleAnswer,
        explanation: b
          ? `${a.item.key} — ${a.info.english}; ${b.item.key} — ${b.info.english}. Compare your sentences with the sample, then self-assess honestly.`
          : `${a.item.key} — ${a.info.english}. Compare your sentences with the sample, then self-assess honestly.`,
        dimension: 'production',
      },
      meta: {
        hanzi: a.info.hanzi,
        pinyin: a.info.numbered,
        meaning: b ? `${a.item.key}: ${a.info.english} · ${b.item.key}: ${b.info.english}` : a.info.english,
      },
    });
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// handwriting — due handwriting-track FSRS cards → per-character quiz items
// ---------------------------------------------------------------------------

async function buildHandwriting(opts: BuildOpts): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  // targeted practice only drills the handwriting track — anything else is a no-op
  if (opts.track && opts.track !== 'handwriting') return [];
  const cards = await dueCards('handwriting', len * 2);
  const items: PracticeItem[] = [];
  const seenChars = new Set<string>();
  for (const card of cards) {
    const chars = [...card.itemKey].filter((c) => CJK_RE.test(c));
    for (const ch of chars) {
      if (items.length >= len) break;
      if (seenChars.has(ch)) continue;
      seenChars.add(ch);
      // GuidedPractice precedent: evidence attaches to the CHARACTER item when
      // tracked; otherwise to the word's card item (its handwriting dimension).
      const charItem = await db.learnerItems.where('[type+key]').equals(['character', ch]).first();
      items.push({
        key: charItem ? learnerItemKey('character', ch) : learnerItemKey('word', card.itemKey),
        itemId: charItem?.id ?? card.itemId,
        dimension: 'handwriting',
        grader: 'self',
        exercise: { kind: 'handwriting', char: ch },
        meta: { hanzi: card.itemKey },
      });
    }
    if (items.length >= len) break;
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// mixed-review — round-robin interleave of every other kind (bounded)
// ---------------------------------------------------------------------------

async function buildMixed(opts: BuildOpts): Promise<PracticeItem[]> {
  const len = clampLength(opts.length);
  const kinds = PRACTICE_KINDS.filter((k) => k !== 'mixed-review');
  const per = Math.max(2, Math.ceil(len / kinds.length));
  const sub: PracticeItem[][] = [];
  let seedBase = opts.seed ?? Date.now() % 2147483647;
  for (const kind of kinds) {
    seedBase = (seedBase + 0x9e3779b9) >>> 0;
    const rng = mulberry32(seedBase);
    const queue = await buildKind(kind, { ...opts, length: per }, rng);
    sub.push(queue.items.slice(0, per));
  }
  const items: PracticeItem[] = [];
  for (let i = 0; items.length < len; i++) {
    let added = false;
    for (const q of sub) {
      if (items.length >= len) break;
      if (q[i]) {
        items.push(q[i]);
        added = true;
      }
    }
    if (!added) break;
  }
  return items.slice(0, len);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function buildKind(kind: PracticeKind, opts: BuildOpts, rng: Rng): Promise<PracticeQueue> {
  switch (kind) {
    case 'weak-vocab':
      return { kind, items: await buildWeakVocab(opts, rng) };
    case 'mistakes':
      return { kind, items: await buildMistakes(opts, rng) };
    case 'tones':
      return { kind, items: await buildTones(opts, rng) };
    case 'grammar':
      return { kind, items: await buildGrammar(opts, rng) };
    case 'listening':
      return { kind, items: await buildListening(opts, rng) };
    case 'reading':
      return { kind, items: await buildReading(opts, rng) };
    case 'production':
      return { kind, items: await buildProduction(opts) };
    case 'handwriting':
      return { kind, items: await buildHandwriting(opts) };
    case 'mixed-review':
      return { kind, items: await buildMixed(opts) };
    default:
      return { kind, items: [] };
  }
}

/** Build a targeted-practice queue. Deterministic given `seed`; bounded by
 *  `opts.length` (default 12, max 40). */
export async function buildPractice(kind: PracticeKind, opts: BuildOpts = {}): Promise<PracticeQueue> {
  const seed = opts.seed ?? Date.now() % 2147483647;
  const rng = mulberry32(seed);
  const queue = await buildKind(kind, opts, rng);
  queue.items = queue.items.slice(0, clampLength(opts.length));
  if (process.env.NODE_ENV !== 'production') {
    const issues = validateQueue(queue);
    if (issues.length) console.warn('[practice] generated exercises failed schema validation:', issues);
  }
  return queue;
}

/** Convenience: count of drills each kind can currently offer (for the
 *  launcher cards) — BOUNDED cheap queries only, no queue building. */
export async function practiceCounts(): Promise<Record<PracticeKind, number>> {
  const [weak, attempts, confusions, grammarWeak, passages, dueByTrackMap] = await Promise.all([
    db.learnerItems.toArray().then((all) => all.filter(isWeak).length),
    db.attempts
      .orderBy('ts')
      .reverse()
      .limit(100)
      .toArray()
      .then((rows) => new Set(rows.filter((a) => !a.correct).map((a) => a.itemId ?? `tone:${a.response}-${a.expected}`)).size),
    confusionTotal(),
    db.learnerItems.where('type').equals('grammar').toArray().then((rows) => rows.filter(isWeak).length),
    db.passages.count(),
    dueByTrack(),
  ]);
  return {
    'weak-vocab': weak,
    mistakes: attempts,
    tones: confusions,
    grammar: grammarWeak,
    'mixed-review': weak + attempts,
    production: weak,
    listening: weak,
    reading: passages,
    handwriting: dueByTrackMap['handwriting'] ?? 0,
  };
}

/** Display helper: first word-like key (for "Review these" links). */
export function wordOfKey(key: string): string | null {
  const m = key.match(/^(?:word|character):(.+)$/);
  return m ? m[1] : null;
}
