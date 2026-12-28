/**
 * HANZI LAB — Targeted-practice session lifecycle (Stream G, V4).
 *
 * startPractice → recordPracticeResult×N → finishPractice, persisted in
 * db.practiceSessions (PracticeSessionRow, db v8). Every recorded result
 * stays linked to the concept key it exercised.
 *
 * Evidence policy (IMPORTANT): practice is NOT review —
 *  - an AttemptRow is written per graded answer (the projection ledger), and
 *  - applyAttemptEvidence advances the learner item's dimension state,
 *  - but FSRS review cards are DELIBERATELY NOT RATED here: scheduling stays
 *    owned by /review rateCard; a practice pass neither buries nor reschedules
 *    cards. Evidence still accrues through the attempt + learner model.
 */
import { ulid } from 'ulid';
import { z } from 'zod';
import { db } from '@/lib/db/db';
import { applyAttemptEvidence } from '@/lib/learner/model';
import type { AttemptRow, PracticeKind, PracticeSessionRow } from '@/lib/domain/types';
import { PRACTICE_KINDS, PRACTICE_LABELS, type PracticeItem } from './builder';

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

export type PracticeOrigin = PracticeSessionRow['origin'];

export type StartPracticeOpts = {
  length?: number;
  focusKeys?: string[];
  dimension?: string;
  track?: string;
  lessonId?: string;
};

function clampLength(length?: number): number {
  const n = Math.round(length ?? 12);
  if (!Number.isFinite(n)) return 12;
  return Math.max(1, Math.min(40, n));
}

function focusLabel(focusKeys?: string[]): string {
  if (!focusKeys?.length) return '';
  const shown = focusKeys.slice(0, 3).join(' · ');
  const more = focusKeys.length > 3 ? ` +${focusKeys.length - 3}` : '';
  return ` · focus: ${shown}${more}`;
}

/** Human session title: "Weak vocabulary · focus: 学习 · 考试". */
export function sessionTitle(kind: PracticeKind, focusKeys?: string[]): string {
  return `${PRACTICE_LABELS[kind]}${focusLabel(focusKeys)}`;
}

/** Create + persist a practice session row. */
export async function startPractice(
  kind: PracticeKind,
  opts: StartPracticeOpts = {},
  origin?: PracticeOrigin,
): Promise<PracticeSessionRow> {
  const length = clampLength(opts.length);
  const focusKeys = opts.focusKeys?.length
    ? [...new Set(opts.focusKeys.map((k) => k.trim()).filter(Boolean))].slice(0, 40)
    : undefined;
  const row: PracticeSessionRow = {
    id: ulid(),
    kind,
    title: sessionTitle(kind, focusKeys),
    config: {
      length,
      focusKeys,
      dimension: opts.dimension,
      track: opts.track,
      lessonId: opts.lessonId,
    },
    results: [],
    startedAt: Date.now(),
    completed: false,
    origin,
  };
  await db.practiceSessions.put(row);
  return row;
}

/** Map a practice item to the closest honest AttemptRow kind. */
function attemptKindFor(item: PracticeItem): AttemptRow['kind'] {
  if (item.exercise.kind === 'handwriting') return 'handwriting-quiz';
  if (item.exercise.kind === 'speaking') return 'speaking-practice';
  if (item.dimension === 'tones') return 'tone-drill';
  return 'review';
}

/** A short expected-answer string for the attempt ledger. */
function expectedOf(item: PracticeItem): string {
  const ex = item.exercise;
  switch (ex.kind) {
    case 'mcq':
      return ex.promptHanzi ?? ex.prompt;
    case 'listening':
      return ex.audioText;
    case 'cloze':
      return ex.accepted[0] ?? '';
    case 'translation':
      return ex.accepted[0] ?? '';
    case 'grammar-correction':
      return ex.correct;
    case 'sentence-order':
      return ex.answer.join(' ');
    case 'free-writing':
      return `free writing (min ${ex.minChars} chars)`;
    case 'speaking':
      return ex.phrase;
    case 'handwriting':
      return ex.char;
    default:
      return '';
  }
}

function exerciseIdOf(item: PracticeItem): string | undefined {
  const ex = item.exercise;
  return ex.kind === 'handwriting' ? undefined : ex.id;
}

export type RecordedResult = PracticeSessionRow['results'][number];

/**
 * Append one graded answer to the session, write the attempt ledger row and
 * apply dimension evidence to the learner item.
 *
 * NOTE (FSRS policy): review cards are intentionally NOT rated here — see
 * the module header. `applyAttemptEvidence` is the only learner-model write.
 */
export async function recordPracticeResult(
  sessionId: string,
  item: PracticeItem,
  correct: boolean,
  detail: { response?: string; expected?: string } = {},
): Promise<RecordedResult> {
  const session = await db.practiceSessions.get(sessionId);
  if (!session) throw new Error(`Practice session ${sessionId} not found — result NOT recorded.`);
  if (session.completed) throw new Error('Practice session already completed — result NOT recorded.');
  const at = Date.now();
  const result: RecordedResult = {
    itemId: item.itemId,
    key: item.key,
    dimension: item.dimension,
    exerciseId: exerciseIdOf(item),
    correct,
    at,
  };
  await db.practiceSessions.put({ ...session, results: [...session.results, result] });

  // attempt ledger (kind mapped honestly; tones→tone-drill, writing→handwriting-quiz…)
  const attempt: AttemptRow = {
    id: ulid(),
    ts: at,
    itemId: item.itemId,
    dimension: item.dimension,
    kind: attemptKindFor(item),
    correct,
    response: detail.response ?? '',
    expected: detail.expected ?? expectedOf(item),
  };
  await db.attempts.put(attempt);

  // learner-model evidence (dimension-appropriate). FSRS cards are NOT rated
  // here — practice ≠ review; the attempt row above is the durable evidence.
  if (item.itemId) {
    await applyAttemptEvidence(item.itemId, item.dimension, correct);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Completion + summary
// ---------------------------------------------------------------------------

export type ConceptOutcome = { key: string; correct: number; total: number };

export type PracticeSummary = {
  sessionId: string;
  kind: PracticeKind;
  title: string;
  total: number;
  correct: number;
  byConcept: ConceptOutcome[];
  /** concepts answered < 50% correct — the "still weak, review these" list */
  weakKeys: string[];
};

/** Mark the session completed (endedAt set) and return the outcome summary. */
export async function finishPractice(sessionId: string): Promise<PracticeSummary> {
  const session = await db.practiceSessions.get(sessionId);
  if (!session) throw new Error(`Practice session ${sessionId} not found.`);
  if (!session.completed) {
    await db.practiceSessions.update(sessionId, { completed: true, endedAt: Date.now() });
  }
  const byKey = new Map<string, ConceptOutcome>();
  for (const r of session.results) {
    const key = r.key ?? '(no concept)';
    const cur = byKey.get(key) ?? { key, correct: 0, total: 0 };
    cur.total += 1;
    if (r.correct) cur.correct += 1;
    byKey.set(key, cur);
  }
  const byConcept = [...byKey.values()].sort((a, b) => a.total - b.total || a.key.localeCompare(b.key));
  const weakKeys = byConcept.filter((c) => c.total > 0 && c.correct / c.total < 0.5).map((c) => c.key);
  return {
    sessionId: session.id,
    kind: session.kind,
    title: session.title,
    total: session.results.length,
    correct: session.results.filter((r) => r.correct).length,
    byConcept,
    weakKeys,
  };
}

// ---------------------------------------------------------------------------
// Deep links — /practice?kind=…&keys=a,b&lessonId=…&origin=…&length=…
// ---------------------------------------------------------------------------

export type PracticeDeepLink = {
  kind: PracticeKind;
  focusKeys: string[];
  lessonId?: string;
  origin?: PracticeOrigin;
  length?: number;
};

const deepLinkSchema = z.object({
  kind: z.enum(PRACTICE_KINDS),
  keys: z.string().optional(),
  lessonId: z.string().min(1).optional(),
  origin: z.enum(['inspector', 'tutor', 'review', 'curriculum']).optional(),
  originKey: z.string().min(1).optional(),
  length: z.coerce.number().int().min(1).max(40).optional(),
});

/**
 * Parse + validate deep-link params. Accepts a URLSearchParams (from
 * useSearchParams()) or a raw query string. Returns null for absent/invalid
 * params — callers show the launcher grid instead. Unknown params are
 * ignored; known-but-invalid ones make the whole link invalid (honest
 * rejection rather than half-applied intent).
 */
export function practiceFromSearchParams(input: URLSearchParams | string): PracticeDeepLink | null {
  try {
    const sp = typeof input === 'string' ? new URLSearchParams(input) : input;
    const raw: Record<string, string> = {};
    for (const key of ['kind', 'keys', 'lessonId', 'origin', 'originKey', 'length']) {
      const v = sp.get(key);
      if (v !== null && v !== '') raw[key] = v;
    }
    if (!('kind' in raw)) return null;
    const parsed = deepLinkSchema.safeParse(raw);
    if (!parsed.success) return null;
    const focusKeys = [
      ...new Set(
        (parsed.data.keys ?? '')
          .split(/[,，\s]+/)
          .map((k) => k.trim())
          .filter(Boolean),
      ),
    ].slice(0, 40);
    return {
      kind: parsed.data.kind,
      focusKeys,
      lessonId: parsed.data.lessonId,
      origin: parsed.data.origin ? { kind: parsed.data.origin, key: parsed.data.originKey } : undefined,
      length: parsed.data.length,
    };
  } catch {
    return null;
  }
}
