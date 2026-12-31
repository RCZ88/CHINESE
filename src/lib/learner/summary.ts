/**
 * HANZI LAB — lesson completion summaries (V4 continuity, Stream D).
 *
 * A structured, compact record of what a completed lesson actually DID:
 * concepts introduced, target words encountered vs. demonstrated (exercised
 * correctly), structures practised, per-dimension exercise stats, the concrete
 * errors made, the words still unresolved, and deterministic next-step
 * recommendations — one upserted row per lesson (db.completionSummaries, pk
 * lessonId) that future AI packets consume without re-reading raw attempts.
 *
 * Honesty rules (same as every packet surface):
 * - Only recorded evidence counts: db.attempts for the lesson, supplemented
 *   by lessonProgress.exerciseResults when an exercise has no attempt row.
 * - "Demonstrated" means an exercise that mentions the word was answered
 *   correctly at least once (heuristic prompt/vocab match — never a mastery
 *   claim; the learner model remains the only mastery authority).
 * - "Unresolved" means a word was answered wrong and no later correct attempt
 *   of the same exercise redeemed it.
 */
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import { DIMENSION_LABELS } from '../domain/types';
import type {
  AttemptRow,
  Dimension,
  LessonBlock,
  LessonCompletionSummaryRow,
  LessonRow,
  LessonSectionNode,
} from '../domain/types';
import type { Exercise } from '../lessons/schema';

// bounded constants — the summary is a COMPACT continuity record
const MAX_ERRORS = 20;
const MAX_ATTEMPTS_READ = 600;
const MAX_STEPS = 5;
const MAX_STEP_WORDS = 6;
const SUMMARY_SCAN_LIMIT = 200;

// ---------------------------------------------------------------------------
// Local exercise helpers (re-implemented from the runner page — never imported
// from a route file; packets.ts helpers stay untouched)
// ---------------------------------------------------------------------------

/** The learner-facing prompt of an exercise (runner's promptOfExercise). */
function promptOfExercise(ex: Exercise): string {
  switch (ex.kind) {
    case 'mcq':
      return ex.prompt;
    case 'cloze':
      return ex.sentence;
    case 'sentence-order':
      return ex.english;
    case 'translation':
      return ex.prompt;
    case 'grammar-correction':
      return ex.wrong;
    case 'free-writing':
      return ex.prompt;
    case 'listening':
      return ex.question;
    case 'speaking':
      return ex.phrase;
  }
}

/** Every learner-visible string of an exercise — the word-matching pool. */
function exerciseSearchText(ex: Exercise): string {
  const parts: string[] = [promptOfExercise(ex)];
  switch (ex.kind) {
    case 'mcq':
      parts.push(ex.promptHanzi ?? '', ...ex.options);
      break;
    case 'cloze':
      parts.push(...ex.accepted, ex.translation ?? '');
      break;
    case 'sentence-order':
      parts.push(...ex.tokens, ...ex.answer);
      break;
    case 'translation':
      parts.push(...ex.accepted, ex.exampleAnswer);
      break;
    case 'grammar-correction':
      parts.push(ex.correct);
      break;
    case 'listening':
      parts.push(ex.audioText, ...ex.options);
      break;
    case 'speaking':
      parts.push(ex.phrase, ex.pinyin);
      break;
    case 'free-writing':
      parts.push(ex.sampleAnswer);
      break;
  }
  return parts.filter(Boolean).join('\n');
}

/** The canonical expected answer of an exercise (progress-only fallback). */
function expectedOfExercise(ex: Exercise): string {
  switch (ex.kind) {
    case 'mcq':
      return ex.options[ex.answerIndex] ?? '';
    case 'cloze':
      return ex.accepted[0] ?? '';
    case 'sentence-order':
      return ex.answer.join('');
    case 'translation':
      return ex.accepted[0] ?? '';
    case 'grammar-correction':
      return ex.correct;
    case 'free-writing':
      return ex.sampleAnswer;
    case 'listening':
      return ex.options[ex.answerIndex] ?? '';
    case 'speaking':
      return ex.phrase;
  }
}

// ---------------------------------------------------------------------------
// Lesson block walking
// ---------------------------------------------------------------------------

/** Depth-first block walk: the flattened `blocks` first (V2 lessons store BOTH
 *  sections and flattened blocks), then section-nested blocks when `blocks`
 *  came up empty (tolerant — the storage contract always keeps them in sync). */
function allBlocks(lesson: LessonRow): LessonBlock[] {
  if (lesson.blocks.length) return lesson.blocks;
  const out: LessonBlock[] = [];
  const walk = (nodes: LessonSectionNode[] | undefined) => {
    if (!nodes) return;
    for (const n of nodes) {
      out.push(...n.blocks);
      walk(n.sections);
    }
  };
  walk(lesson.sections);
  return out;
}

/** Exercise blocks of a lesson keyed by exercise id. */
function exercisesOf(blocks: LessonBlock[]): Map<string, Exercise> {
  const out = new Map<string, Exercise>();
  for (const b of blocks) {
    if (b.type === 'exercise') out.set(b.exercise.id, b.exercise);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Evidence assembly (attempts first, progress exerciseResults as fallback)
// ---------------------------------------------------------------------------

type Evidence = {
  exerciseId: string;
  dimension: string;
  kind: string;
  correct: boolean;
  response: string;
  expected: string;
  ts: number;
};

async function evidenceForLesson(lessonId: string, exercises: Map<string, Exercise>): Promise<Evidence[]> {
  const rows: AttemptRow[] = [];
  try {
    rows.push(...(await db.attempts.where('lessonId').equals(lessonId).limit(MAX_ATTEMPTS_READ).toArray()));
  } catch {
    // attempts unavailable — fall through to progress-derived evidence
  }
  const covered = new Set(rows.map((r) => r.exerciseId ?? ''));
  const derived: Evidence[] = [];
  for (const r of rows) {
    derived.push({
      exerciseId: r.exerciseId ?? '',
      dimension: r.dimension,
      kind: r.kind,
      correct: r.correct,
      response: r.response || '(blank)',
      expected: r.expected || '—',
      ts: r.ts,
    });
  }
  let progress: { exerciseResults?: Record<string, { correct: boolean; response: string; at: number }> } | undefined;
  try {
    progress = await db.lessonProgress.get(lessonId);
  } catch {
    progress = undefined;
  }
  const results = progress?.exerciseResults ?? {};
  for (const [exerciseId, rec] of Object.entries(results)) {
    if (covered.has(exerciseId)) continue; // the attempt row is the ledger
    const ex = exercises.get(exerciseId);
    derived.push({
      exerciseId,
      dimension: ex?.dimension ?? 'overall',
      kind: 'lesson-exercise',
      correct: rec.correct,
      response: rec.response || '(blank)',
      expected: ex ? expectedOfExercise(ex) : '—',
      ts: rec.at,
    });
  }
  return derived.sort((a, b) => a.ts - b.ts);
}

// ---------------------------------------------------------------------------
// Word/exercise matching (deterministic heuristic)
// ---------------------------------------------------------------------------

/** Which target words an exercise plausibly exercises: the word appears in any
 *  learner-visible string of the exercise (prompt, options, accepted…). */
function wordsOfExercise(ex: Exercise, targetWords: string[]): string[] {
  const text = exerciseSearchText(ex);
  return targetWords.filter((w) => w && text.includes(w));
}

// ---------------------------------------------------------------------------
// buildCompletionSummary
// ---------------------------------------------------------------------------

/**
 * Build (WITHOUT writing) the completion summary of a stored lesson from its
 * lessonProgress + attempts. Returns null when the lesson row is missing —
 * never fabricates a summary for an unknown lesson.
 */
export async function buildCompletionSummary(lessonId: string): Promise<LessonCompletionSummaryRow | null> {
  const lesson = await db.lessons.get(lessonId);
  if (!lesson) return null;

  const blocks = allBlocks(lesson);
  const exercises = exercisesOf(blocks);
  const targetWords = lesson.targetVocab.map((v) => v.word);
  const evidence = await evidenceForLesson(lessonId, exercises);

  // concepts: objectives + word-order-formula / contrast-table block titles
  const concepts: string[] = [...lesson.objectives];
  for (const b of blocks) {
    if (b.type === 'word-order-formula' || b.type === 'contrast-table') {
      if (b.title && !concepts.includes(b.title)) concepts.push(b.title);
    }
  }

  // per-word attempt tracking (match exerciseId → exercise text heuristically)
  const wordEvidence = new Map<string, { correctTs: number[]; wrongTs: number[] }>();
  for (const [exerciseId, ex] of exercises) {
    const words = wordsOfExercise(ex, targetWords);
    if (!words.length) continue;
    const attempts = evidence.filter((e) => e.exerciseId === exerciseId);
    if (!attempts.length) continue;
    for (const w of words) {
      const rec = wordEvidence.get(w) ?? { correctTs: [], wrongTs: [] };
      for (const a of attempts) (a.correct ? rec.correctTs : rec.wrongTs).push(a.ts);
      wordEvidence.set(w, rec);
    }
  }

  const wordsDemonstrated = targetWords.filter((w) => {
    const rec = wordEvidence.get(w);
    return Boolean(rec && rec.correctTs.length > 0);
  });
  // a word answered wrong with NO later-or-equal correct attempt of its
  // exercise = not yet redeemed
  const unresolved = targetWords.filter((w) => {
    const rec = wordEvidence.get(w);
    if (!rec || !rec.wrongTs.length) return false;
    return rec.wrongTs.some((t) => !rec.correctTs.some((c) => c >= t));
  });

  // exercise stats
  const byDimension: Record<string, { total: number; correct: number }> = {};
  let total = 0;
  let correct = 0;
  for (const e of evidence) {
    byDimension[e.dimension] ??= { total: 0, correct: 0 };
    byDimension[e.dimension].total++;
    if (e.correct) {
      byDimension[e.dimension].correct++;
      correct++;
    }
    total++;
  }

  // errors (wrong attempts, chronological, bounded)
  const errors: LessonCompletionSummaryRow['errors'] = evidence
    .filter((e) => !e.correct)
    .slice(0, MAX_ERRORS)
    .map((e) => {
      const ex = e.exerciseId ? exercises.get(e.exerciseId) : undefined;
      return {
        exerciseId: e.exerciseId || '(unknown)',
        prompt: ex ? promptOfExercise(ex) : `${e.kind} · ${e.exerciseId || e.dimension}`,
        response: e.response,
        expected: e.expected,
        kind: e.kind,
      };
    });

  // deterministic next steps: chapter continuation first (when the catalogue
  // has one), then dimension/unresolved heuristics, bounded to MAX_STEPS
  const chapterStep = await chapterContinuationStep(lesson, targetWords);
  const recommendedNextSteps = [
    chapterStep,
    ...nextSteps({
      byDimension,
      unresolved,
      total,
    }),
  ]
    .filter((s): s is string => s !== null)
    .slice(0, MAX_STEPS);

  const summary: LessonCompletionSummaryRow = {
    lessonId,
    lessonTitle: lesson.title,
    generatedAt: Date.now(),
    conceptsIntroduced: concepts,
    wordsEncountered: targetWords,
    wordsDemonstrated,
    structuresPractised: [...lesson.grammarRefs],
    exerciseStats: { total, correct, byDimension },
    errors,
    ...(unresolved.length ? { unresolved } : {}),
    recommendedNextSteps,
    narrative: narrative(lesson, {
      total,
      correct,
      demonstrated: wordsDemonstrated.length,
      targetCount: targetWords.length,
      unresolved,
      grammarRefs: lesson.grammarRefs,
    }),
  };
  return summary;
}

// ---------------------------------------------------------------------------
// Deterministic heuristics (next steps + narrative)
// ---------------------------------------------------------------------------

function nextSteps(
  s: {
    byDimension: Record<string, { total: number; correct: number }>;
    unresolved: string[];
    total: number;
  },
): string[] {
  const steps: string[] = [];

  // 1. wrong-dimension practice suggestions (most-missed first, ≤ 3)
  const weakDims = Object.entries(s.byDimension)
    .map(([dim, c]) => ({ dim, missed: c.total - c.correct, total: c.total }))
    .filter((d) => d.missed > 0)
    .sort((a, b) => b.missed - a.missed || a.dim.localeCompare(b.dim))
    .slice(0, 3);
  for (const d of weakDims) {
    const label = DIMENSION_LABELS[d.dim as Dimension] ?? d.dim;
    steps.push(`Practise ${label.toLowerCase()} — missed ${d.missed} of ${d.total} exercise(s) in this lesson (targeted practice: ${d.dim === 'grammar' ? 'grammar' : d.dim === 'tones' ? 'tones' : 'weak-vocab'}).`);
  }

  // 2. still-unresolved words
  if (s.unresolved.length) {
    const words = s.unresolved.slice(0, MAX_STEP_WORDS).join('、');
    const more = s.unresolved.length > MAX_STEP_WORDS ? ` (+${s.unresolved.length - MAX_STEP_WORDS} more)` : '';
    steps.push(`Re-test the still-unresolved word(s): ${words}${more} (targeted practice: mistakes).`);
  }

  // 4. no evidence at all
  if (s.total === 0) {
    steps.push('No exercises were attempted — run the lesson exercises to generate evidence before the next lesson.');
  } else if (steps.length === 0) {
    steps.push('All exercises correct — continue with the next lesson of the track.');
  }
  return steps;
}

/** Chapter-continuation step derived from the catalogue wordlist (bounded,
 *  best-effort — skipped silently when the chapter is not in the catalogue). */
async function chapterContinuationStep(lesson: LessonRow, wordsEncountered: string[]): Promise<string | null> {
  if (!lesson.chapterId) return null;
  try {
    const chapter = await db.curriculumChapters.get(lesson.chapterId);
    if (!chapter) return null;
    const seen = new Set(wordsEncountered);
    const next = chapter.words.filter((w) => !seen.has(w)).slice(0, MAX_STEP_WORDS);
    if (!next.length) return null;
    const more = chapter.words.filter((w) => !seen.has(w)).length - next.length;
    return `Continue chapter “${chapter.title}”: next wordlist entries ${next.join('、')}${more > 0 ? ` (+${more} more)` : ''}.`;
  } catch {
    return null; // catalogue unavailable — no fabricated continuation
  }
}

function narrative(
  lesson: LessonRow,
  s: { total: number; correct: number; demonstrated: number; targetCount: number; unresolved: string[]; grammarRefs: string[] },
): string {
  const parts: string[] = [];
  if (s.total > 0) {
    parts.push(
      `Completed “${lesson.title}” (${lesson.level}): ${s.correct} of ${s.total} exercise(s) answered correctly.`,
    );
    const grammar = s.grammarRefs.length ? `; structures practised: ${s.grammarRefs.slice(0, 3).join('、')}` : '';
    parts.push(`Target vocabulary: ${s.demonstrated} of ${s.targetCount} word(s) exercised correctly${grammar}.`);
    if (s.unresolved.length) {
      parts.push(`Still unresolved: ${s.unresolved.slice(0, 4).join('、')} — these need re-testing before moving on.`);
    } else {
      parts.push('Nothing left unresolved from this lesson.');
    }
  } else {
    parts.push(`Lesson “${lesson.title}” (${lesson.level}) has no recorded exercise attempts yet.`);
    parts.push(
      `It covers ${s.targetCount} target word(s)${s.grammarRefs.length ? ` and the structure(s) ${s.grammarRefs.slice(0, 3).join('、')}` : ''}; exercise evidence is still missing.`,
    );
  }
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// Persistence + bounded retrieval
// ---------------------------------------------------------------------------

/** Build + upsert the summary of one lesson (pk lessonId, generatedAt now).
 *  Returns the stored row, or null when the lesson does not exist. */
export async function saveCompletionSummary(lessonId: string): Promise<LessonCompletionSummaryRow | null> {
  const summary = await buildCompletionSummary(lessonId);
  if (!summary) return null;
  await db.completionSummaries.put(summary);
  await recordAudit({
    actor: 'system',
    category: 'learner-state',
    action: 'completion-summary-saved',
    subject: lessonId,
    detail: `Completion summary upserted for “${summary.lessonTitle}” — ${summary.exerciseStats.correct}/${summary.exerciseStats.total} exercises, ${summary.wordsDemonstrated.length}/${summary.wordsEncountered.length} words demonstrated.`,
    payload: {
      lessonId,
      generatedAt: summary.generatedAt,
      correct: summary.exerciseStats.correct,
      total: summary.exerciseStats.total,
    },
  });
  return summary;
}

/** Does a summary overlap the given keys (topic/grammar concepts or words)? */
function summaryMatches(
  row: LessonCompletionSummaryRow,
  keys: string[],
): boolean {
  const norm = (s: string) => s.trim().toLowerCase();
  const ks = keys.map(norm).filter(Boolean);
  if (!ks.length) return true;
  const concepts = [...row.conceptsIntroduced, ...row.structuresPractised].map(norm);
  const words = [...row.wordsEncountered, ...row.wordsDemonstrated].map(norm);
  return ks.some((k) =>
    concepts.some((c) => c === k || c.includes(k) || k.includes(c)) || words.includes(k),
  );
}

export type CompletionSummaryQuery = {
  /** topic keys / grammar structure ids to match against concepts */
  topicKeys?: string[];
  /** vocabulary words to match against encountered/demonstrated words */
  vocab?: string[];
  /** restrict to these lessons (continuation lookups) */
  lessonIds?: string[];
};

/**
 * Bounded retrieval for AI packets: most recent first, filtered by
 * vocab/topic overlap (and/or explicit lesson ids) when given. Older
 * summaries outside the 200-row recency window are never scanned.
 */
export async function completionSummariesFor(
  query: CompletionSummaryQuery = {},
  limit = 6,
): Promise<LessonCompletionSummaryRow[]> {
  let rows: LessonCompletionSummaryRow[] = [];
  try {
    rows = await db.completionSummaries.orderBy('generatedAt').reverse().limit(SUMMARY_SCAN_LIMIT).toArray();
  } catch {
    return []; // table unavailable — nothing to offer, never fabricated
  }
  if (query.lessonIds?.length) {
    const ids = new Set(query.lessonIds);
    rows = rows.filter((r) => ids.has(r.lessonId));
  }
  const keys = [...(query.topicKeys ?? []), ...(query.vocab ?? [])];
  if (keys.length) rows = rows.filter((r) => summaryMatches(r, keys));
  return rows.slice(0, Math.max(0, limit));
}

/** The most recent completion summaries (most recent first), bounded. */
export async function recentCompletionSummaries(limit = 6): Promise<LessonCompletionSummaryRow[]> {
  return completionSummariesFor({}, limit);
}
