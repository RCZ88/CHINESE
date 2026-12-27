'use client';

/**
 * Review exercise generator + graders — deterministic content derived ONLY
 * from real card + dictionary data (CC-CEDICT readings, Tatoeba examples,
 * HSK word list). No fake content, no mocks.
 *
 * Exercises are keyed by the FSRS track:
 *   recognition-listening → recognition-mc (4 English options)
 *   recall-pinyin-tones   → pinyin-recall (typed pinyin, numbered or marked,
 *                           or tone-button input)
 *   production-cloze      → contextual-cloze (Tatoeba example, word blanked)
 *   handwriting           → writing (Tian-Zi-Ge plate + self-assessment)
 *   fallback (no dictionary entry) → meaning-recall self-reveal
 */
import { db } from '@/lib/db/db';
import { getExamples, lookupWord, toSimplified } from '@/lib/dictionary/dictionary';
import { numberedToMarked, pinyinForText, toneSequence } from '@/lib/pinyin/pinyin';
import type { DueCard } from '@/lib/fsrs/fsrs';
import type { HskWord, ReviewExerciseKind } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Exercise data contracts
// ---------------------------------------------------------------------------

type ExerciseBase = {
  hanzi: string;
  english: string;
  /** first-reading numbered pinyin ("zhu4 yi4") — empty string when unknown */
  numbered: string;
  /** tone-marked pinyin ("zhù yì") — empty string when unknown */
  marked: string;
  /** up to 4 dictionary senses for reveal panels */
  senses: string[];
  hint: string;
};

export type ReviewExercise =
  | (ExerciseBase & { kind: 'recognition-mc'; options: string[]; answerIndex: number })
  | (ExerciseBase & { kind: 'pinyin-recall'; syllables: string[]; tones: number[] })
  | (ExerciseBase & { kind: 'contextual-cloze'; sentenceZh: string; sentenceEn: string; accepted: string[] })
  | (ExerciseBase & { kind: 'writing' })
  | (ExerciseBase & { kind: 'meaning-recall' });

export type ExerciseKind = ReviewExercise['kind'];

export function isExerciseKind(k: ReviewExerciseKind): k is ExerciseKind {
  return ['recognition-mc', 'pinyin-recall', 'contextual-cloze', 'writing', 'meaning-recall'].includes(k);
}

// ---------------------------------------------------------------------------
// HSK distractor pool (module-level cache — client-only module)
// ---------------------------------------------------------------------------

let hskPool: HskWord[] | null = null;

async function getHskPool(): Promise<HskWord[]> {
  if (!hskPool) hskPool = (await db.hskWords.toArray()) ?? [];
  return hskPool;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 3 distinct first-definitions from other real dictionary words. */
async function sampleDistractors(key: string, band: number | undefined, correctDef: string): Promise<string[]> {
  const pool = await getHskPool();
  if (!pool.length) return [];
  const near = band
    ? pool.filter((w) => w.band && Math.abs(w.band - band) <= 1)
    : pool;
  const candidates = shuffle(near.length >= 20 ? near : pool);
  const defs: string[] = [];
  const seen = new Set<string>([correctDef]);
  for (const cand of candidates) {
    if (defs.length >= 3) break;
    if (cand.word === key) continue;
    const entry = await lookupWord(cand.word);
    const def = entry?.r[0]?.d[0];
    if (!def || def.length > 90 || seen.has(def)) continue;
    seen.add(def);
    defs.push(def);
  }
  return defs;
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export async function buildExercise(card: DueCard): Promise<ReviewExercise> {
  const hanzi = card.itemKey;
  const entry = await lookupWord(hanzi);
  const reading = entry?.r[0];
  const english = reading?.d[0] ?? '';
  // normalize "u:" ü-notation (CC-CEDICT) → "ü" for pinyin utilities
  const numbered = (reading?.p ?? pinyinForText(hanzi, 'num').join(' ')).replace(/u:/g, 'ü');
  const marked = reading ? numberedToMarked(numbered) : pinyinForText(hanzi, 'tone').join(' ');
  const senses = entry ? entry.r.flatMap((r) => r.d).slice(0, 4) : [];
  const firstSyllable = numbered.split(/\s+/)[0] ?? '';
  const base: ExerciseBase = { hanzi, english, numbered, marked, senses, hint: '' };

  const fallback = (): ReviewExercise => ({
    ...base,
    kind: 'meaning-recall',
    hint: firstSyllable
      ? `First syllable: ${firstSyllable} — say the word aloud, then reveal.`
      : 'No dictionary entry — reveal and self-assess honestly.',
  });

  switch (card.track) {
    case 'recognition-listening': {
      const correctDef = reading?.d[0];
      if (!correctDef) return fallback();
      const distractors = await sampleDistractors(hanzi, entry?.h, correctDef);
      if (distractors.length < 2) return fallback();
      const options = shuffle([correctDef, ...distractors.slice(0, 3)]);
      return {
        ...base,
        kind: 'recognition-mc',
        options,
        answerIndex: options.indexOf(correctDef),
        hint: firstSyllable
          ? `First syllable: ${firstSyllable} — sound it out before choosing.`
          : 'Read the hanzi aloud before choosing.',
      };
    }
    case 'recall-pinyin-tones': {
      if (!reading) return fallback();
      const syllables = numbered.split(/\s+/).filter(Boolean);
      return {
        ...base,
        kind: 'pinyin-recall',
        syllables,
        tones: toneSequence(numbered),
        hint: english
          ? `It means: ${english}`
          : senses[0]
            ? `It means: ${senses[0]}`
            : 'Recall the syllables and their tones.',
      };
    }
    case 'production-cloze': {
      const examples = await getExamples(hanzi);
      const hit = examples.find((p) => p[0].includes(hanzi)) ?? examples[0];
      if (!hit) return fallback();
      const sentenceZh = hit[0].replace(hanzi, '____');
      return {
        ...base,
        kind: 'contextual-cloze',
        sentenceZh,
        sentenceEn: hit[1],
        accepted: [hanzi],
        hint: senses[0]
          ? `Definition: ${senses[0]} — what fits the blank?`
          : english
            ? `Meaning: ${english} — what fits the blank?`
            : 'Type the word that fills the blank.',
      };
    }
    case 'handwriting': {
      if (!reading) return fallback();
      return {
        ...base,
        kind: 'writing',
        hint: firstSyllable
          ? `First syllable: ${firstSyllable} — trace it mentally before revealing.`
          : 'Visualize the strokes before revealing.',
      };
    }
    default:
      return fallback();
  }
}

// ---------------------------------------------------------------------------
// Pinyin grading — accepts numbered ("zhu4 yi4"), marked ("zhù yì") or toneless
// input; tones are optional but, when specified, must be right.
// ---------------------------------------------------------------------------

const TONE_CHAR_MAP: Record<string, [string, number]> = {
  ā: ['a', 1], á: ['a', 2], ǎ: ['a', 3], à: ['a', 4],
  ē: ['e', 1], é: ['e', 2], ě: ['e', 3], è: ['e', 4],
  ī: ['i', 1], í: ['i', 2], ǐ: ['i', 3], ì: ['i', 4],
  ō: ['o', 1], ó: ['o', 2], ǒ: ['o', 3], ò: ['o', 4],
  ū: ['u', 1], ú: ['u', 2], ǔ: ['u', 3], ù: ['u', 4],
  ǖ: ['v', 1], ǘ: ['v', 2], ǚ: ['v', 3], ǜ: ['v', 4],
  Ā: ['a', 1], Á: ['a', 2], Ǎ: ['a', 3], À: ['a', 4],
  Ē: ['e', 1], É: ['e', 2], Ě: ['e', 3], È: ['e', 4],
  Ī: ['i', 1], Í: ['i', 2], Ǐ: ['i', 3], Ì: ['i', 4],
  Ō: ['o', 1], Ó: ['o', 2], Ǒ: ['o', 3], Ò: ['o', 4],
  Ū: ['u', 1], Ú: ['u', 2], Ǔ: ['u', 3], Ù: ['u', 4],
};

/** Lowercase, de-accented to base+digit, whitespace/apostrophe-free, ü/u:/v → v. */
function toComparableNumbered(input: string): { numbered: string; hasToneInfo: boolean } {
  let hasToneInfo = false;
  let out = '';
  const lower = input.toLowerCase().replace(/u:/g, 'v');
  for (const ch of lower) {
    const m = TONE_CHAR_MAP[ch];
    if (m) {
      out += m[0] + String(m[1]);
      hasToneInfo = true;
    } else if (ch === 'ü' || ch === 'v') {
      out += 'v';
    } else if (/\s|'|:|-/.test(ch)) {
      continue;
    } else {
      out += ch;
    }
  }
  return { numbered: out, hasToneInfo };
}

export type PinyinGrade = {
  correct: boolean;
  syllablesOk: boolean;
  /** true/false when the user specified tones; null when unspecified */
  tonesOk: boolean | null;
};

export function gradePinyinTyped(typed: string, expectedNumbered: string): PinyinGrade {
  const user = toComparableNumbered(typed);
  const exp = toComparableNumbered(expectedNumbered);
  const userBase = user.numbered.replace(/[1-5]/g, '');
  const expBase = exp.numbered.replace(/[1-5]/g, '');
  const syllablesOk = userBase === expBase;
  // tone-5 digits denote neutral tone, which is unwritten in CC-CEDICT — treat as absent
  const userToned = user.numbered.replace(/5/g, '');
  const expToned = exp.numbered.replace(/5/g, '');
  const tonesOk = user.hasToneInfo ? userToned === expToned : null;
  return { correct: syllablesOk && tonesOk !== false, syllablesOk, tonesOk };
}

/** Tone-button grading: exact tone sequence match. */
export function gradeTones(given: number[], expected: number[]): boolean {
  return given.length === expected.length && given.every((t, i) => t === expected[i]);
}

// ---------------------------------------------------------------------------
// Cloze grading — accept the word, tolerating whitespace/punctuation and
// traditional characters (normalized through the CC-CEDICT-derived map).
// ---------------------------------------------------------------------------

const CLOZE_TRIM = /^[。！？，、；：,.!?;:\s]+|[。！？，、；：,.!?;:\s]+$/g;

export async function gradeClozeAnswer(input: string, accepted: string[]): Promise<boolean> {
  const clean = input.trim().replace(CLOZE_TRIM, '');
  if (!clean) return false;
  if (accepted.includes(clean)) return true;
  const simplified = await toSimplified(clean);
  return accepted.includes(simplified);
}

// ---------------------------------------------------------------------------
// Audio replay (R key) — mirrors SpeakerButton's speechSynthesis behavior.
// SpeakerButton itself exposes no imperative API, so the R key uses this helper.
// ---------------------------------------------------------------------------

export function speakChinese(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 0.85;
  window.speechSynthesis.speak(u);
}
