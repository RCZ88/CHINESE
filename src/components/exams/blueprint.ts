'use client';

/**
 * HANZI LAB — Local exam blueprint builders (Stream F, expansion §3).
 *
 * Every item is sourced deterministically from REAL local data only:
 * HSK track word lists, CC-CEDICT readings, Tatoeba example pairs and the
 * learner's own attempt history. No fabricated sentences, no mocks. When the
 * local packs cannot support an exam for the requested band, we return an
 * honest failure instead of faking content.
 */
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { getExamples, lookupWord } from '@/lib/dictionary/dictionary';
import { numberedToMarked, toneSequence } from '@/lib/pinyin/pinyin';
import { ensureSegmenter, segmentSentence } from '@/lib/segmentation/segment';
import { getToneConfusion, worstConfusions } from '@/lib/tone-pairs/tone-pairs';
import { trackWords, HSK_TRACK_LABELS, SYLLABUS_CUMULATIVE } from '@/lib/hsk/tracks';
import type { Dimension, ExamRunRow, ExamplePair, HskTrack } from '@/lib/domain/types';

export type ExamItem = ExamRunRow['items'][number];
export type BlueprintKind = ExamRunRow['blueprint'];
export type SectionId = ExamRunRow['items'][number]['section'];

const SECTION_LABELS: Record<SectionId, string> = {
  listening: 'Listening',
  reading: 'Reading',
  writing: 'Writing',
  tones: 'Tones',
};

export { SECTION_LABELS };

const SECTION_ORDER: SectionId[] = ['listening', 'reading', 'writing', 'tones'];

export function sectionsOf(items: ExamItem[]): SectionId[] {
  return SECTION_ORDER.filter((s) => items.some((i) => i.section === s));
}

const CJK = /[\u4e00-\u9fff]/;

function mkId(prefix: string): string {
  return `${prefix}_${ulid().toLowerCase()}`;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Pinyin exposure rule by track + level (mirrors the HSK 3.0 / 2026 design):
 *  - tracks '3' | '26': L1 full, L2 reading-only, L3 writing-blanks-only, L4+ none
 *  - track '2': L1-2 full, L3-4 reading-only, L5+ none
 */
export function pinyinRuleForLevel(track: HskTrack, level: number): ExamRunRow['pinyinRule'] {
  if (track === '2') {
    if (level <= 2) return 'full';
    if (level <= 4) return 'reading-only';
    return 'none';
  }
  if (level === 1) return 'full';
  if (level === 2) return 'reading-only';
  if (level === 3) return 'writing-blanks-only';
  return 'none';
}

export function pinyinRuleCaption(rule: ExamRunRow['pinyinRule']): string {
  switch (rule) {
    case 'full':
      return 'pinyin shown under all hanzi prompts';
    case 'reading-only':
      return 'pinyin shown on reading-section items only';
    case 'writing-blanks-only':
      return 'pinyin shown on writing-section items only';
    case 'none':
      return 'no pinyin anywhere';
  }
}

// ---------------------------------------------------------------------------
// Candidate pool (word + dictionary reading + Tatoeba examples)
// ---------------------------------------------------------------------------

export type WordCandidate = {
  word: string;
  band: number;
  numbered: string;
  marked: string;
  en: string;
  examples: ExamplePair[];
  freq: number;
};

async function buildCandidates(poolWords: { word: string; band: number }[]): Promise<WordCandidate[]> {
  const out: WordCandidate[] = [];
  for (const w of poolWords) {
    const entry = await lookupWord(w.word);
    const reading = entry?.r[0];
    if (!reading || !reading.d[0] || !reading.p) continue;
    const numbered = reading.p.replace(/u:/g, 'ü');
    if (!numbered) continue;
    const examples = await getExamples(w.word);
    out.push({
      word: w.word,
      band: w.band,
      numbered,
      marked: numberedToMarked(numbered),
      en: reading.d[0],
      examples,
      freq: entry?.f ?? 0,
    });
  }
  return out;
}

/** Pick N distinct distractor strings (8..90 chars) from a real example pool. */
function pickDistinct(pool: string[], avoid: string[], n: number): string[] {
  const out: string[] = [];
  const seen = new Set([...avoid]);
  for (const cand of shuffle(pool)) {
    if (out.length >= n) break;
    if (seen.has(cand)) continue;
    if (cand.length < 8 || cand.length > 90) continue;
    seen.add(cand);
    out.push(cand);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Item builders (one per exercise kind — REAL data in, ExamItem out)
// ---------------------------------------------------------------------------

function buildListening(cand: WordCandidate, enPool: string[]): ExamItem | null {
  const pair = cand.examples.find((p) => p[0].includes(cand.word)) ?? cand.examples[0];
  if (!pair) return null;
  const correct = pair[1];
  if (!correct || correct.length > 90) return null;
  const distractors = pickDistinct(enPool, [correct], 3);
  if (distractors.length < 3) return null;
  const options = shuffle([correct, ...distractors]);
  return {
    id: mkId('it'),
    kind: 'listening',
    section: 'listening',
    prompt: 'Listen to the spoken sentence and choose the correct English translation.',
    promptHanzi: pair[0],
    options,
    answer: correct,
    explanation: `Spoken sentence: “${pair[0]}” — “${correct}”. Target word: ${cand.word} (${cand.marked}).`,
    dimension: 'listening',
  };
}

function buildCloze(cand: WordCandidate): ExamItem | null {
  const pair = cand.examples.find((p) => p[0].includes(cand.word));
  if (!pair) return null;
  const blanked = pair[0].replace(cand.word, '____');
  if (blanked === pair[0]) return null;
  return {
    id: mkId('it'),
    kind: 'cloze',
    section: 'reading',
    prompt: blanked,
    promptHanzi: blanked,
    answer: cand.word,
    accepted: [cand.word],
    explanation: `Full sentence: “${pair[0]}” — ${pair[1]}. Blank: ${cand.word} (${cand.marked}), “${cand.en}”.`,
    dimension: 'reading',
  };
}

function buildToneMcq(cand: WordCandidate, confusionDistractor?: string): ExamItem | null {
  if (cand.word.length !== 2) return null;
  const tones = toneSequence(cand.numbered);
  if (tones.length !== 2 || tones.some((t) => t < 1 || t > 4)) return null;
  const correct = `${tones[0]}-${tones[1]}`;
  const optionSet = new Set<string>([correct]);
  if (confusionDistractor && confusionDistractor !== correct) optionSet.add(confusionDistractor);
  let guard = 0;
  while (optionSet.size < 4 && guard++ < 40) {
    const a = 1 + Math.floor(Math.random() * 4);
    const b = 1 + Math.floor(Math.random() * 4);
    optionSet.add(`${a}-${b}`);
  }
  const options = shuffle([...optionSet]);
  return {
    id: mkId('it'),
    kind: 'mcq',
    section: 'tones',
    prompt: 'Which tone pair does the word below carry?',
    promptHanzi: cand.word,
    options,
    answer: correct,
    explanation: `${cand.word} (${cand.marked}) — “${cand.en}”. Tone pair ${correct}.`,
    dimension: 'tones',
  };
}

function sentenceTokenCount(sentence: string): number {
  return segmentSentence(sentence).filter((t) => !t.isPunct).length;
}

/** 4..8 non-punctuation tokens — the sweet spot for order exercises. */
function orderOk(sentence: string): boolean {
  const cjk = [...sentence].filter((c) => CJK.test(c)).length;
  if (cjk < 4 || cjk > 12) return false;
  const n = sentenceTokenCount(sentence);
  return n >= 4 && n <= 8;
}

function buildSentenceOrder(cand: WordCandidate): ExamItem | null {
  const pair = cand.examples.find((p) => orderOk(p[0]));
  if (!pair) return null;
  const tokens = segmentSentence(pair[0])
    .filter((t) => !t.isPunct)
    .map((t) => t.text);
  if (tokens.length < 4 || tokens.length > 8) return null;
  let shuffled = shuffle(tokens);
  let guard = 0;
  while (shuffled.join(' ') === tokens.join(' ') && guard++ < 12) shuffled = shuffle(tokens);
  return {
    id: mkId('it'),
    kind: 'sentence-order',
    section: 'writing',
    prompt: `Arrange the tiles into the natural sentence — “${pair[1]}”`,
    options: shuffled,
    answer: tokens.join(' '),
    explanation: `“${pair[0]}” — ${pair[1]}.`,
    dimension: 'grammar',
  };
}

function buildGrammarCorrection(cand: WordCandidate): ExamItem | null {
  const pair = cand.examples.find((p) => orderOk(p[0]));
  if (!pair) return null;
  const tokens = segmentSentence(pair[0]);
  // Swap two adjacent non-punctuation tokens from the middle third — a genuine
  // word-order violation whose natural fix is the original real sentence.
  const idxs: number[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (!tokens[i].isPunct && !tokens[i + 1].isPunct && tokens[i].text !== tokens[i + 1].text) idxs.push(i);
  }
  if (idxs.length < 1) return null;
  const pick = idxs[Math.min(idxs.length >> 1, idxs.length - 1)];
  const swapped = [...tokens];
  [swapped[pick], swapped[pick + 1]] = [swapped[pick + 1], swapped[pick]];
  const tampered = swapped.map((t) => t.text).join('');
  if (tampered === pair[0]) return null;
  return {
    id: mkId('it'),
    kind: 'grammar-correction',
    section: 'writing',
    prompt: `Fix the word order — type the natural sentence: ${tampered}`,
    answer: pair[0],
    explanation: `Natural order: “${pair[0]}” — ${pair[1]}.`,
    dimension: 'grammar',
  };
}

function buildTranslation(cand: WordCandidate): ExamItem | null {
  const pair = cand.examples[0];
  if (!pair || !pair[1] || pair[1].length > 90) return null;
  return {
    id: mkId('it'),
    kind: 'translation',
    section: 'writing',
    prompt: pair[0],
    promptHanzi: pair[0],
    answer: pair[1],
    accepted: [pair[1]],
    explanation: `Reference translation: “${pair[1]}” (Tatoeba example for ${cand.word}).`,
    dimension: 'production',
  };
}

// ---------------------------------------------------------------------------
// Word budget: each builder pulls a fresh (not yet used) candidate
// ---------------------------------------------------------------------------

class WordBudget {
  private used = new Set<string>();
  constructor(private cands: WordCandidate[]) {}

  take(predicate: (c: WordCandidate) => boolean): WordCandidate | null {
    let c: WordCandidate | undefined = this.cands.find((x) => !this.used.has(x.word) && predicate(x));
    if (!c) {
      // pool exhausted for this predicate — allow reuse rather than fake data
      this.used.clear();
      c = this.cands.find((x) => predicate(x));
    }
    if (c) this.used.add(c.word);
    return c ?? null;
  }
}

function countOf(items: ExamItem[], kind: ExamItem['kind']): number {
  return items.filter((i) => i.kind === kind).length;
}

// ---------------------------------------------------------------------------
// Blueprint 1 — HSK mock (track + level), fully local
// ---------------------------------------------------------------------------

export type BuildResult = { ok: true; run: ExamRunRow } | { ok: false; reason: string };

export async function buildHskMockExam(track: HskTrack, level: number): Promise<BuildResult> {
  await ensureSegmenter();
  const rows = await trackWords(track);
  if (!rows.length) {
    return {
      ok: false,
      reason: 'The HSK track data pack is not ingested yet — it builds automatically on first launch. Reload once the ingestion overlay finishes.',
    };
  }
  const pool = rows
    .filter((r) => r.band <= level)
    .sort((a, b) => b.band - a.band)
    .slice(0, 160)
    .map((r) => ({ word: r.word, band: r.band }));
  const cands = (await buildCandidates(pool)).filter((c) => c.examples.length > 0);
  cands.sort((a, b) => b.freq - a.freq);
  if (cands.length < 6) {
    return {
      ok: false,
      reason: `Not enough local Tatoeba example sentences for ${HSK_TRACK_LABELS[track]} Level ${level} — try a lower level or another track.`,
    };
  }
  const enPool = cands.flatMap((c) => c.examples.map((p) => p[1]));
  const budget = new WordBudget(cands);
  const items: ExamItem[] = [];

  while (items.length < 14) {
    const before = items.length;
    if (countOf(items, 'listening') < 3) {
      const c = budget.take((x) => x.examples.length > 0);
      const item = c ? buildListening(c, enPool) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'cloze') < 3) {
      const c = budget.take((x) => x.examples.some((p) => p[0].includes(x.word)));
      const item = c ? buildCloze(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'sentence-order') < 2) {
      const c = budget.take((x) => x.examples.some((p) => orderOk(p[0])));
      const item = c ? buildSentenceOrder(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'translation') < 2) {
      const c = budget.take((x) => x.examples.length > 0);
      const item = c ? buildTranslation(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'grammar-correction') < 2) {
      const c = budget.take((x) => x.examples.some((p) => orderOk(p[0])));
      const item = c ? buildGrammarCorrection(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'mcq') < 2) {
      const c = budget.take((x) => x.word.length === 2);
      const item = c ? buildToneMcq(c) : null;
      if (item) items.push(item);
    }
    if (items.length === before) break; // no builder could consume — stop honestly
  }

  if (items.length < 8) {
    return {
      ok: false,
      reason: `Local data produced only ${items.length} usable items for this band — an honest mock needs at least 8. Try another level.`,
    };
  }
  const timeLimitMinutes = 8 + items.length;
  return {
    ok: true,
    run: {
      id: mkId('exam'),
      title: `${HSK_TRACK_LABELS[track]} Mock · Level ${level}`,
      blueprint: 'hsk-mock',
      hskTrack: track,
      level,
      pinyinRule: pinyinRuleForLevel(track, level),
      timeLimitMinutes,
      items,
      status: 'in-progress',
      createdAt: Date.now(),
      integrity: { timed: true, tabSwitches: 0, pasteEvents: 0, dictionaryDisabled: true },
    },
  };
}

// ---------------------------------------------------------------------------
// Blueprint 2 — Weakness checkpoint (from the learner's own attempt history)
// ---------------------------------------------------------------------------

export type WeaknessReport = {
  dims: { dimension: Dimension; correct: number; total: number; acc: number }[];
  attempts: number;
  confusion: { heard: number; actual: number; count: number }[];
  observations: number;
};

/** Accuracy by dimension from db.attempts + tone confusion matrix (local, honest). */
export async function computeWeaknessReport(): Promise<WeaknessReport> {
  const [attempts, matrix] = await Promise.all([db.attempts.toArray(), getToneConfusion()]);
  const byDim = new Map<Dimension, { correct: number; total: number }>();
  for (const a of attempts) {
    const cur = byDim.get(a.dimension) ?? { correct: 0, total: 0 };
    cur.total += 1;
    if (a.correct) cur.correct += 1;
    byDim.set(a.dimension, cur);
  }
  const dims = [...byDim.entries()]
    .filter(([, v]) => v.total >= 3)
    .map(([dimension, v]) => ({ dimension, correct: v.correct, total: v.total, acc: v.correct / Math.max(1, v.total) }))
    .sort((a, b) => a.acc - b.acc);
  let observations = 0;
  for (const row of Object.values(matrix)) {
    for (const c of Object.values(row)) observations += c;
  }
  const confusion = await worstConfusions(3);
  return { dims, attempts: attempts.length, confusion, observations };
}

export async function buildWeaknessExam(): Promise<BuildResult> {
  await ensureSegmenter();
  const report = await computeWeaknessReport();
  if (report.attempts < 6 || report.dims.length === 0) {
    return {
      ok: false,
      reason:
        'Not enough graded attempt history yet — take an HSK mock or run a review session first; this checkpoint then targets your real weak dimensions.',
    };
  }
  const weakDims = report.dims.slice(0, 3).map((d) => d.dimension);

  // word pool: words whose weak dimension is learning/encountered, else HSK 3 band ≤ 3
  const weakWordRows = await db.learnerItems
    .where('type')
    .equals('word')
    .and((it) =>
      weakDims.some((d) => {
        const st = it.dimensions[d]?.state;
        return st === 'learning' || st === 'encountered';
      }),
    )
    .limit(80)
    .toArray();
  const fallbackRows = (await trackWords('3')).filter((r) => r.band <= 3);
  const poolWords = (weakWordRows.length >= 6
    ? weakWordRows.map((w) => ({ word: w.key, band: w.hsk ?? 3 }))
    : fallbackRows.map((r) => ({ word: r.word, band: r.band }))
  ).slice(0, 120);
  const cands = (await buildCandidates(poolWords)).filter((c) => c.examples.length > 0);
  cands.sort((a, b) => b.freq - a.freq);
  if (cands.length < 5) {
    return {
      ok: false,
      reason: 'Not enough local example sentences for the weakness pool — import more vocabulary or take an HSK mock first.',
    };
  }

  const enPool = cands.flatMap((c) => c.examples.map((p) => p[1]));
  const budget = new WordBudget(cands);
  const items: ExamItem[] = [];
  const wantsListening = weakDims.includes('listening') || weakDims.includes('recognition');
  const wantsReading = weakDims.includes('reading') || weakDims.includes('meaning');
  const wantsTones = weakDims.includes('tones') || weakDims.includes('pinyin') || weakDims.includes('pronunciation');
  const wantsGrammar = weakDims.includes('grammar');
  const wantsProduction = weakDims.includes('production') || weakDims.includes('handwriting');

  while (items.length < 12) {
    const before = items.length;
    if ((wantsListening ? 3 : 1) > countOf(items, 'listening')) {
      const c = budget.take((x) => x.examples.length > 0);
      const item = c ? buildListening(c, enPool) : null;
      if (item) items.push(item);
    }
    if ((wantsReading ? 3 : 1) > countOf(items, 'cloze')) {
      const c = budget.take((x) => x.examples.some((p) => p[0].includes(x.word)));
      const item = c ? buildCloze(c) : null;
      if (item) items.push(item);
    }
    if ((wantsTones ? 3 : 1) > countOf(items, 'mcq')) {
      // target the learner's worst tone confusion when one exists
      const c = budget.take((x) => x.word.length === 2);
      if (c) {
        const confusion = report.confusion[0];
        const tones = toneSequence(c.numbered);
        let distractor: string | undefined;
        if (confusion && tones.length === 2) {
          const idx = tones.indexOf(confusion.actual);
          if (idx >= 0 && tones[idx] !== confusion.heard) {
            const swapped = [...tones];
            swapped[idx] = confusion.heard;
            distractor = `${swapped[0]}-${swapped[1]}`;
          }
        }
        const item = buildToneMcq(c, distractor);
        if (item) items.push(item);
      }
    }
    if (wantsGrammar && countOf(items, 'sentence-order') < 2) {
      const c = budget.take((x) => x.examples.some((p) => orderOk(p[0])));
      const item = c ? buildSentenceOrder(c) : null;
      if (item) items.push(item);
    }
    if (wantsGrammar && countOf(items, 'grammar-correction') < 1) {
      const c = budget.take((x) => x.examples.some((p) => orderOk(p[0])));
      const item = c ? buildGrammarCorrection(c) : null;
      if (item) items.push(item);
    }
    if (wantsProduction && countOf(items, 'translation') < 2) {
      const c = budget.take((x) => x.examples.length > 0);
      const item = c ? buildTranslation(c) : null;
      if (item) items.push(item);
    }
    if (items.length === before) break;
  }

  if (items.length < 8) {
    return {
      ok: false,
      reason: `Local data produced only ${items.length} targeted items — try again after more review history.`,
    };
  }
  const level = await modalLevel(cands);
  const timeLimitMinutes = 8 + items.length;
  const dimLabel = report.dims.slice(0, 3).map((d) => d.dimension).join(' · ');
  return {
    ok: true,
    run: {
      id: mkId('exam'),
      title: `Weakness Checkpoint — ${dimLabel}`,
      blueprint: 'weakness-checkpoint',
      hskTrack: '3',
      level,
      pinyinRule: pinyinRuleForLevel('3', level),
      timeLimitMinutes,
      items,
      status: 'in-progress',
      createdAt: Date.now(),
      integrity: { timed: true, tabSwitches: 0, pasteEvents: 0, dictionaryDisabled: true },
    },
  };
}

// ---------------------------------------------------------------------------
// Blueprint 3 — Module checkpoint (curriculum modules from db.meta)
// ---------------------------------------------------------------------------

export type CurriculumModuleLesson = { order: number; title: string; words: string[]; grammar: string[] };
export type CurriculumModule = { id: string; title: string; rationale: string; lessons: CurriculumModuleLesson[] };

export async function listCurriculumModules(): Promise<CurriculumModule[] | null> {
  const row = await db.meta.get('curriculumModules');
  const value = row?.value as { modules?: CurriculumModule[] } | undefined;
  return value?.modules?.length ? value.modules : null;
}

export async function buildModuleExam(module: CurriculumModule): Promise<BuildResult> {
  await ensureSegmenter();
  const words = [...new Set(module.lessons.flatMap((l) => l.words))].slice(0, 120);
  if (words.length < 5) {
    return { ok: false, reason: 'This module has too few words to build an honest checkpoint.' };
  }
  const poolWords = words.map((w) => ({ word: w, band: 3 }));
  const cands = (await buildCandidates(poolWords)).filter((c) => c.examples.length > 0);
  cands.sort((a, b) => b.freq - a.freq);
  if (cands.length < 5) {
    return { ok: false, reason: 'Not enough dictionary examples for this module’s words yet.' };
  }
  const enPool = cands.flatMap((c) => c.examples.map((p) => p[1]));
  const budget = new WordBudget(cands);
  const items: ExamItem[] = [];
  while (items.length < 12) {
    const before = items.length;
    if (countOf(items, 'listening') < 2) {
      const c = budget.take((x) => x.examples.length > 0);
      const item = c ? buildListening(c, enPool) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'cloze') < 3) {
      const c = budget.take((x) => x.examples.some((p) => p[0].includes(x.word)));
      const item = c ? buildCloze(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'sentence-order') < 2) {
      const c = budget.take((x) => x.examples.some((p) => orderOk(p[0])));
      const item = c ? buildSentenceOrder(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'translation') < 2) {
      const c = budget.take((x) => x.examples.length > 0);
      const item = c ? buildTranslation(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'grammar-correction') < 1) {
      const c = budget.take((x) => x.examples.some((p) => orderOk(p[0])));
      const item = c ? buildGrammarCorrection(c) : null;
      if (item) items.push(item);
    }
    if (countOf(items, 'mcq') < 2) {
      const c = budget.take((x) => x.word.length === 2);
      const item = c ? buildToneMcq(c) : null;
      if (item) items.push(item);
    }
    if (items.length === before) break;
  }
  if (items.length < 8) {
    return {
      ok: false,
      reason: `Only ${items.length} items could be built from this module’s words — an honest checkpoint needs at least 8.`,
    };
  }
  const level = await modalLevel(cands);
  const timeLimitMinutes = 8 + items.length;
  return {
    ok: true,
    run: {
      id: mkId('exam'),
      title: `Module Checkpoint — ${module.title}`,
      blueprint: 'module-checkpoint',
      hskTrack: '3',
      level,
      pinyinRule: pinyinRuleForLevel('3', level),
      timeLimitMinutes,
      items,
      status: 'in-progress',
      createdAt: Date.now(),
      integrity: { timed: true, tabSwitches: 0, pasteEvents: 0, dictionaryDisabled: true },
    },
  };
}

/** Median HSK band of the candidate words (honest level label for derived exams). */
async function modalLevel(cands: WordCandidate[]): Promise<number> {
  const bands: number[] = [];
  for (const c of cands.slice(0, 20)) {
    const entry = await lookupWord(c.word);
    const h = entry?.h ?? entry?.r.find((r) => r.h)?.h;
    if (h) bands.push(h);
  }
  if (!bands.length) return 3;
  bands.sort((a, b) => a - b);
  return Math.min(9, Math.max(1, bands[Math.floor(bands.length / 2)]));
}

export function syllabusWordsOf(track: HskTrack, level: number): number {
  const cumulative = SYLLABUS_CUMULATIVE[track];
  return cumulative[Math.min(level, cumulative.length) - 1] ?? 0;
}
