/**
 * HANZI LAB — lesson duplicate detection (repair §3, workstream 2).
 *
 * Root cause being fixed: nothing compared a newly generated lesson against
 * what already existed, so the library filled up with materially identical
 * lessons. This module defines ONE similarity function and ONE verdict:
 *
 *   lessonSimilarity(a, b) =
 *        0.5 × Jaccard(targetVocab words)     ← WHAT the lesson teaches (dominant signal)
 *      + 0.3 × Jaccard(grammarRefs)           ← WHICH structures it drills
 *      + 0.2 × normalized title equality      ← 1 when lowercase-trimmed titles match, else 0
 *
 * Weights rationale: two lessons that share most target words are near the
 * same lesson for a learner even with fresh sentences (0.5, the single
 * strongest cue); shared grammar refs indicate the same teaching point (0.3);
 * an identical title is corroborating evidence only (0.2) — titles are often
 * template-generated, so it must never dominate.
 *
 * A candidate is a DUPLICATE when similarity > 0.75 OR the raw target
 * Jaccard alone exceeds 0.7 (a lesson that re-teaches 8/10 of another
 * lesson's words is a duplicate regardless of title/grammar dressing).
 * Callers block the save and surface an actionable message with an
 * explicit override ("store anyway") — nothing is silently dropped.
 */
import { db } from '@/lib/db/db';
import type { LessonRow } from '@/lib/domain/types';

/** Similarity above this → duplicate (see weight rationale above). */
export const DUPLICATE_SIMILARITY_THRESHOLD = 0.75;
/** Target-vocab Jaccard above this → duplicate on targets alone. */
export const TARGET_JACCARD_THRESHOLD = 0.7;

/** The fields of a lesson the similarity function needs. */
export type LessonComparand = Pick<LessonRow, 'title' | 'targetVocab' | 'grammarRefs'>;

/** One compared entity (a stored lesson, or a generation-history row). */
type Comparand = {
  lessonId: string;
  title: string;
  words: string[];
  grammarRefs: string[];
};

export type DuplicateHit = {
  lessonId: string;
  title: string;
  similarity: number;
  targetJaccard: number;
  sharedTargets: number;
  reasons: string[];
};

export type DuplicateCheckResult = {
  duplicate?: DuplicateHit;
  nearest: { lessonId: string; title: string; similarity: number }[];
};

/** Jaccard similarity of two string sets (0 when either is empty). */
export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a);
  const sb = new Set(b);
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  const union = sa.size + sb.size - inter;
  return union ? inter / union : 0;
}

/**
 * Weighted similarity between two lessons.
 * 0.5×Jaccard(targetVocab words) + 0.3×Jaccard(grammarRefs) + 0.2×(normalized
 * title equality via lowercase trim). Pure function, no I/O.
 */
export function lessonSimilarity(a: LessonComparand, b: LessonComparand): number {
  const wordsA = a.targetVocab.map((v) => v.word);
  const wordsB = b.targetVocab.map((v) => v.word);
  const titleEq =
    a.title.trim().toLowerCase() === b.title.trim().toLowerCase() ? 1 : 0;
  return 0.5 * jaccard(wordsA, wordsB) + 0.3 * jaccard(a.grammarRefs, b.grammarRefs) + 0.2 * titleEq;
}

// ---------------------------------------------------------------------------
// History comparison
// ---------------------------------------------------------------------------

function titleEq(a: string, b: string | undefined): number {
  return b !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
}

function compare(candidate: { words: string[]; grammarRefs: string[]; title: string }, other: Comparand) {
  const targetJac = jaccard(candidate.words, other.words);
  const sim = 0.5 * targetJac + 0.3 * jaccard(candidate.grammarRefs, other.grammarRefs) + 0.2 * titleEq(candidate.title, other.title);
  const shared = candidate.words.filter((w) => other.words.includes(w)).length;
  const reasons: string[] = [];
  if (shared > 0) reasons.push(`targets overlap ${shared}/${candidate.words.length} with “${other.title}”`);
  const sharedRefs = candidate.grammarRefs.filter((g) => other.grammarRefs.includes(g)).length;
  if (sharedRefs > 0) reasons.push(`${sharedRefs} shared grammar refs`);
  if (titleEq(candidate.title, other.title)) reasons.push('identical title');
  return { sim, targetJac, shared, reasons };
}

function hit(lessonId: string, title: string, c: ReturnType<typeof compare>): DuplicateHit {
  return {
    lessonId,
    title,
    similarity: c.sim,
    targetJaccard: c.targetJac,
    sharedTargets: c.shared,
    reasons: c.reasons.length ? c.reasons : ['high aggregate similarity'],
  };
}

/**
 * Compare a lesson candidate against everything that already exists:
 * the last 30 stored lessons AND the generation history (targets actually
 * taught in past generations, including lessons that were later deleted).
 *
 * `opts.excludeLessonId` skips a lesson's own row (edit/duplicate paths).
 */
export async function checkLessonAgainstHistory(
  lesson: LessonComparand,
  opts: { excludeLessonId?: string } = {},
): Promise<DuplicateCheckResult> {
  const candidate = {
    words: lesson.targetVocab.map((v) => v.word),
    grammarRefs: lesson.grammarRefs,
    title: lesson.title,
  };

  const comparands: Comparand[] = [];

  // stored lessons — last 30 (most recent first)
  const lessons = await db.lessons.orderBy('createdAt').reverse().limit(30).toArray();
  for (const l of lessons) {
    if (opts.excludeLessonId && l.id === opts.excludeLessonId) continue;
    comparands.push({
      lessonId: l.id,
      title: l.title,
      words: l.targetVocab.map((v) => v.word),
      grammarRefs: l.grammarRefs,
    });
  }

  // generation history — targets of past generations; resolve titles via the
  // stored lesson when it still exists (history outlives deletions)
  const history = await db.lessonGenHistory.orderBy('at').reverse().limit(200).toArray();
  if (history.length) {
    const titles = new Map<string, string>();
    const stored = await db.lessons.bulkGet(history.map((h) => h.lessonId));
    stored.forEach((row, i) => {
      if (row) titles.set(history[i].lessonId, row.title);
    });
    const seenLessonIds = new Set(comparands.map((c) => c.lessonId));
    for (const h of history) {
      if (opts.excludeLessonId && h.lessonId === opts.excludeLessonId) continue;
      if (seenLessonIds.has(h.lessonId)) continue; // already compared the stored row
      comparands.push({
        lessonId: h.lessonId,
        title: titles.get(h.lessonId) ?? '(past generation — lesson no longer stored)',
        words: h.targets,
        grammarRefs: h.grammarRefs,
      });
      seenLessonIds.add(h.lessonId);
    }
  }

  let duplicate: DuplicateHit | undefined;
  const scored: { lessonId: string; title: string; sim: number }[] = [];
  for (const other of comparands) {
    const c = compare(candidate, other);
    scored.push({ lessonId: other.lessonId, title: other.title, sim: c.sim });
    const isDuplicate =
      c.sim > DUPLICATE_SIMILARITY_THRESHOLD || c.targetJac > TARGET_JACCARD_THRESHOLD;
    if (isDuplicate && (!duplicate || c.sim > duplicate.similarity)) {
      duplicate = hit(other.lessonId, other.title, c);
    }
  }

  scored.sort((a, b) => b.sim - a.sim);
  return {
    duplicate,
    nearest: scored.slice(0, 3).map((s) => ({ lessonId: s.lessonId, title: s.title, similarity: s.sim })),
  };
}

export type AssertOutcome =
  | { ok: true; nearest: { lessonId: string; title: string; similarity: number }[] }
  | { ok: false; duplicate: DuplicateHit; message: string };

/**
 * Verdict used by every generation path BEFORE storing. When not ok, callers
 * block the save and surface the message — which always names the offending
 * lesson, the exact overlap, and the three legitimate ways out.
 */
export async function assertNotDuplicate(
  lesson: LessonComparand,
  opts: { excludeLessonId?: string } = {},
): Promise<AssertOutcome> {
  const result = await checkLessonAgainstHistory(lesson, opts);
  if (result.duplicate) {
    const d = result.duplicate;
    const overlap = d.sharedTargets > 0 ? ` (targets overlap ${d.sharedTargets}/${lesson.targetVocab.length})` : '';
    return {
      ok: false,
      duplicate: d,
      message:
        `materially identical to “${d.title}”${overlap} — create a variation, pick different targets, or duplicate intentionally`,
    };
  }
  return { ok: true, nearest: result.nearest };
}
