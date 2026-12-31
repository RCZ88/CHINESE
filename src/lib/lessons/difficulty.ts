'use client';

/**
 * Lesson difficulty model (v5 Workstream 5 — "difficulty moves into the lesson").
 *
 * Difficulty is a PER-LESSON property: the AI decides the tier when the lesson
 * is generated (`difficultySource: 'ai'`), and the learner can override it LIVE
 * inside the lesson runner — every block re-adapts immediately through pure
 * client state (zero latency, offline-safe; the choice is persisted with a
 * single Dexie write + an audit event).
 *
 * Layers in this file:
 *  1. Scaffolding model — `scaffoldingFor(tier)` maps a tier onto the concrete
 *     exercise-support flags the runners consume (word bank, free-typed cloze,
 *     ruby pinyin, glosses, hints, strict production).
 *  2. Safe parsing / legacy backfill — `normalizeDifficulty` +
 *     `effectiveDifficulty` (rows saved before v5 have no difficulty fields;
 *     they are treated as 'standard' chosen by the AI).
 *  3. Persistence — `setLessonDifficulty` (db.lessons + audit trail) and the
 *     new-lesson default preference (db.meta, NOT AppSettings — the settings
 *     type is lead-owned and stays untouched).
 *  4. Deterministic word bank — `wordBankFor` builds the foundational/standard
 *     cloze bank (accepted answers + up to 4 distractors) without randomness.
 *  5. AI re-adaptation prompt — `buildReAdaptPrompt` is a self-contained string
 *     builder (no aibridge imports — no cycles) asking an external AI for a
 *     companion variant lesson linked through the lesson network.
 *  6. React context — `LessonDifficultyProvider` / `useLessonDifficulty`
 *     carry { difficulty, setDifficulty } (plus the lesson's target vocab for
 *     word-bank distractors) from the runner page down to every block.
 */
import * as React from 'react';
import {
  LESSON_DIFFICULTIES,
  LESSON_DIFFICULTY_LABELS,
  type LessonDifficulty,
} from '../domain/types';
import type { Exercise } from './schema';
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import { updateLesson } from '@/lib/db/db';

// ---------------------------------------------------------------------------
// 1. Scaffolding model
// ---------------------------------------------------------------------------

/** The scaffolding level is the difficulty tier itself (one concept, two names). */
export type ScaffoldingLevel = LessonDifficulty;

/** The concrete adaptation flags every block renderer consumes. */
export type ScaffoldingFlags = {
  /** full pinyin support always visible (foundational only) */
  showFullRubyPinyin: boolean;
  /** cloze exercises render a clickable word bank (foundational + standard) */
  showWordBankCloze: boolean;
  /** cloze becomes free-typed Chinese input — no bank (challenging + stretch) */
  freeTypedCloze: boolean;
  /** clickable English gloss under the prompt (foundational) */
  showEnglishGlosses: boolean;
  /** pinyin rows start hidden behind per-item reveals (challenging + stretch) */
  hidePinyinByDefault: boolean;
  /** strict production: free-writing sample answer behind an explicit reveal (stretch) */
  strictProduction: boolean;
  /** structural hint buttons visible (foundational + standard) */
  showHints: boolean;
};

const SCAFFOLDING_MATRIX: Record<LessonDifficulty, ScaffoldingFlags> = {
  foundational: {
    showFullRubyPinyin: true,
    showWordBankCloze: true,
    freeTypedCloze: false,
    showEnglishGlosses: true,
    hidePinyinByDefault: false,
    strictProduction: false,
    showHints: true,
  },
  standard: {
    showFullRubyPinyin: false,
    showWordBankCloze: true,
    freeTypedCloze: false,
    showEnglishGlosses: false,
    hidePinyinByDefault: false,
    strictProduction: false,
    showHints: true,
  },
  challenging: {
    showFullRubyPinyin: false,
    showWordBankCloze: false,
    freeTypedCloze: true,
    showEnglishGlosses: false,
    hidePinyinByDefault: true,
    strictProduction: false,
    showHints: false,
  },
  stretch: {
    showFullRubyPinyin: false,
    showWordBankCloze: false,
    freeTypedCloze: true,
    showEnglishGlosses: false,
    hidePinyinByDefault: true,
    strictProduction: true,
    showHints: false,
  },
};

/** The adaptation rules for a tier (invalid tiers degrade to 'standard'). */
export function scaffoldingFor(difficulty: LessonDifficulty): ScaffoldingFlags {
  return SCAFFOLDING_MATRIX[normalizeDifficulty(difficulty)];
}

// ---------------------------------------------------------------------------
// 2. Safe parsing + legacy backfill
// ---------------------------------------------------------------------------

/** Parse anything into a valid tier — unknown/absent values become 'standard'. */
export function normalizeDifficulty(input: unknown): LessonDifficulty {
  return typeof input === 'string' && (LESSON_DIFFICULTIES as string[]).includes(input)
    ? (input as LessonDifficulty)
    : 'standard';
}

/**
 * The tier a lesson effectively runs at. Legacy rows (saved before v5) carry
 * no difficulty fields — they are treated as 'standard' chosen by the AI.
 */
export function effectiveDifficulty(
  lesson: { difficulty?: LessonDifficulty; difficultySource?: 'ai' | 'user' } | null | undefined,
): LessonDifficulty {
  if (!lesson) return 'standard';
  return normalizeDifficulty(lesson.difficulty);
}

// ---------------------------------------------------------------------------
// 3. Persistence
// ---------------------------------------------------------------------------

/**
 * Persist a lesson's difficulty tier (+ who chose it) and record an audit
 * event. Returns whether the stored row was changed — false when the lesson
 * id does not exist; true (no-op) when the row already holds exactly these
 * values. The UI adapts instantly from client state; this write makes the
 * choice durable across sessions.
 */
export async function setLessonDifficulty(
  lessonId: string,
  tier: LessonDifficulty,
  source: 'user' | 'ai',
): Promise<boolean> {
  const next = normalizeDifficulty(tier);
  const row = await db.lessons.get(lessonId);
  if (!row) return false;
  const from = effectiveDifficulty(row);
  const fromSource = row.difficultySource === 'user' ? 'user' : 'ai';
  if (from === next && fromSource === source) return true; // idempotent — no audit spam
  await updateLesson(lessonId, {
    difficulty: next,
    difficultySource: source,
    updatedAt: Date.now(),
  });
  await recordAudit({
    actor: source === 'user' ? 'user' : 'system',
    category: 'lesson',
    action: 'lesson-difficulty-changed',
    subject: `lesson:${lessonId}`,
    detail: `${LESSON_DIFFICULTY_LABELS[from]} → ${LESSON_DIFFICULTY_LABELS[next]} (${source})`,
  });
  return true;
}

/** New-lesson difficulty preference: 'auto' (AI decides — the default) or a fixed tier. */
export type DifficultyPreference = 'auto' | LessonDifficulty;

/**
 * db.meta key holding the preference. Stored as a meta key (NOT AppSettings)
 * because the settings type is lead-owned; the settings Study tab surfaces it
 * through the helpers below.
 */
export const DIFFICULTY_PREF_META_KEY = 'prefs:defaultLessonDifficulty';

/** Parse anything into a valid preference — only real tiers survive, anything else (junk, absent, 'auto') → 'auto'. */
export function normalizeDifficultyPreference(input: unknown): DifficultyPreference {
  if (typeof input === 'string' && (LESSON_DIFFICULTIES as string[]).includes(input)) {
    return input as LessonDifficulty;
  }
  return 'auto';
}

/**
 * The tier a lesson RUNNER opens at: the AppSettings default preference
 * (`difficultyDefault`, set in Settings → Study) resolved onto a concrete
 * tier — 'auto' (or absent) keeps whatever the AI designed for the lesson.
 * A per-lesson USER choice still wins over the global default (callers check
 * difficultySource before applying this).
 */
export function defaultTierFromPreference(
  pref: 'auto' | LessonDifficulty | undefined,
  aiTier: LessonDifficulty,
): LessonDifficulty {
  return pref && pref !== 'auto' ? normalizeDifficulty(pref) : normalizeDifficulty(aiTier);
}

/** The stored new-lesson difficulty preference ('auto' when never set). */
export async function getPreferredDifficultyDefault(): Promise<DifficultyPreference> {
  const row = await db.meta.get(DIFFICULTY_PREF_META_KEY);
  return normalizeDifficultyPreference(row?.value);
}

/** Persist the new-lesson difficulty preference (db.meta round trip). */
export async function setPreferredDifficultyDefault(pref: DifficultyPreference): Promise<void> {
  await db.meta.put({ key: DIFFICULTY_PREF_META_KEY, value: normalizeDifficultyPreference(pref) });
}

// ---------------------------------------------------------------------------
// 4. Deterministic cloze word bank
// ---------------------------------------------------------------------------

/** Max total buttons in the word bank (accepted answers + distractors). */
export const WORD_BANK_MAX = 6;
/** Max distractor words added around the accepted answers. */
export const WORD_BANK_DISTRACTORS = 4;

/** Runs of CJK ideographs — the candidate "words" inside a cloze sentence. */
const CJK_RUN = /[\u3400-\u9FFF\uF900-\uFAFF]+/g;

/** FNV-1a 32-bit string hash — the deterministic seed for bank ordering. */
function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * The foundational/standard cloze word bank: every accepted answer plus up to
 * `WORD_BANK_DISTRACTORS` distractors drawn from the lesson's target
 * vocabulary and the exercise's own sentence (minus the answers). Pure and
 * DETERMINISTIC — the same exercise + lesson always yields the identical
 * array (stable hash order, no duplicates). Non-cloze exercises yield [].
 */
export function wordBankFor(
  exercise: Exercise,
  lesson: { targetVocab?: { word: string; pinyin?: string; meaning?: string }[] } | null | undefined,
): string[] {
  if (exercise.kind !== 'cloze') return [];
  const accepted = [...new Set(exercise.accepted.map((a) => a.trim()).filter(Boolean))];
  const answerSet = new Set(accepted);

  // distractor pool — target vocab first (plausible in-lesson words), then the
  // CJK chunks of the sentence itself (the blank removed)
  const pool: string[] = [];
  const push = (w: string) => {
    const t = w.trim();
    if (t && !answerSet.has(t) && !pool.includes(t)) pool.push(t);
  };
  for (const v of lesson?.targetVocab ?? []) push(v.word);
  for (const chunk of exercise.sentence.replace(/_/g, '').match(CJK_RUN) ?? []) push(chunk);

  const bank = [...accepted, ...pool.slice(0, WORD_BANK_DISTRACTORS)].slice(0, WORD_BANK_MAX);
  // deterministic shuffle — stable per exercise id so the answer is not always
  // the first button, yet repeats of the same input never differ
  return [...bank].sort(
    (a, b) => hash32(`${exercise.id}:${a}`) - hash32(`${exercise.id}:${b}`) || a.localeCompare(b),
  );
}

// ---------------------------------------------------------------------------
// 5. AI re-adaptation prompt (self-contained string builder)
// ---------------------------------------------------------------------------

/**
 * Compact prompt asking an external AI to generate a genuinely easier/harder
 * companion variant of a lesson, linked into the lesson network. Mentions the
 * autonomous-bundle envelope (create_lessons + link_lessons root keys) so the
 * reply can be pasted straight back into the AI bridge. Kept free of
 * aibridge/bundle-schema imports to avoid dependency cycles.
 */
export function buildReAdaptPrompt(
  currentTier: LessonDifficulty,
  targetTier: LessonDifficulty,
  lessonTitle: string,
): string {
  const from = normalizeDifficulty(currentTier);
  const to = normalizeDifficulty(targetTier);
  const harder = LESSON_DIFFICULTIES.indexOf(to) > LESSON_DIFFICULTIES.indexOf(from);
  const relation = harder ? 'deepens' : 'contrasts';
  const target = LESSON_DIFFICULTY_LABELS[to];
  return [
    `Re-adapt the HANZI LAB lesson “${lessonTitle}” to a new difficulty tier.`,
    `It was designed at ${LESSON_DIFFICULTY_LABELS[from]} difficulty. Generate a genuinely ${harder ? 'harder' : 'easier'} companion variant at ${target} difficulty — same target vocabulary and grammar core, but adjusted scaffolding:`,
    harder
      ? '- remove word banks and English glosses, prefer free-typed Chinese production, hide pinyin by default.'
      : '- add word banks, clickable English glosses and structural hints, keep full pinyin visible.',
    'Do NOT duplicate the original lesson — the variant must stand on its own while staying recognizably related.',
    `Link the variant to the original lesson in the lesson network with the relation "${relation}" (${harder ? 'the new lesson deepens the original' : 'the new lesson contrasts the original — an easier on-ramp to the same structure'}).`,
    'Return a single ai-autonomous-bundle JSON object with the root keys "create_lessons" (the new lesson rows) and "link_lessons" (the typed edges connecting the variant to the original lesson) — no markdown fences, no prose around the JSON.',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// 6. React context — live difficulty for every block
// ---------------------------------------------------------------------------

export type LessonDifficultyValue = {
  /** the tier blocks should render at RIGHT NOW */
  difficulty: LessonDifficulty;
  /** switch the tier — persists + re-adapts every consumer instantly */
  setDifficulty: (tier: LessonDifficulty) => void;
  /** the lesson's target vocabulary — feeds the cloze word-bank distractors */
  targetVocab?: { word: string; pinyin?: string; meaning?: string }[];
};

export const LessonDifficultyContext = React.createContext<LessonDifficultyValue | null>(null);

/** Fallback for consumers mounted without a provider (legacy tests/previews). */
const FALLBACK_DIFFICULTY: LessonDifficultyValue = {
  difficulty: 'standard',
  setDifficulty: () => undefined,
};

export function LessonDifficultyProvider({
  value,
  children,
}: {
  value: LessonDifficultyValue;
  children: React.ReactNode;
}) {
  return React.createElement(LessonDifficultyContext.Provider, { value }, children);
}

/**
 * The live lesson difficulty. Without a provider (legacy tests, standalone
 * previews) it degrades to 'standard' — the pre-v5 behavior, byte for byte.
 */
export function useLessonDifficulty(): LessonDifficultyValue {
  return React.useContext(LessonDifficultyContext) ?? FALLBACK_DIFFICULTY;
}
