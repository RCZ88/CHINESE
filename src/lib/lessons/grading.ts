/**
 * HANZI LAB — 3-tier exercise grading engine (patch §2.6).
 *
 * Tier 1  Deterministic offline: normalization (case/width/punctuation +
 *         traditional->simplified via the CC-CEDICT-derived map), accepted
 *         alternatives arrays, pinyin compatibility, token-order checks.
 * Tier 2  Guided self-assessment: free production without an AI key is graded
 *         against a structural rubric + reference answer; the learner self-rates
 *         into FSRS honestly.
 * Tier 3  Optional AI rubric: structured feedback classifying errors
 *         (Word Order / Connector / Tone / Register / Vocab) — it *proposes*,
 *         never mutates mastery directly.
 *
 * Grading is application-owned, never AI-owned: `gradeExercise` is the only
 * source of "correct" for scheduling purposes.
 */
import type { Exercise } from './schema';
import { numberedToMarked } from '../pinyin/pinyin';

export type GradeTier = 'deterministic' | 'self-assessed' | 'ai-rubric';

export type RubricCheck = {
  id: string;
  label: string;
  hint: string;
};

export type GradeResult = {
  tier: GradeTier;
  correct: boolean;
  verdict: string; // one-line human verdict for immediate feedback
  explanation: string;
  expected: string;
  response: string;
  /** Tier 2: structured self-assessment rubric for free production. */
  rubric?: RubricCheck[];
};

export type GradingContext = {
  /** preloaded traditional->simplified converter (from dictionary.buildSimplificationMap) */
  simplify?: (s: string) => string;
};

function normalize(s: string, ctx?: GradingContext): string {
  let t = s
    .trim()
    .toLowerCase()
    .replace(/[，。！？、；：,.!?;:\s"'（）()\[\]]/g, '')
    .replace(/[\u3000]/g, '')
    .normalize('NFC');
  if (ctx?.simplify) {
    try {
      t = ctx.simplify(t);
    } catch {
      // converter optional — normalized comparison still works
    }
  }
  return t;
}

function pinyinCompatible(a: string, b: string): boolean {
  const na = numberedToMarked(a.trim().toLowerCase().replace(/\s+/g, ' '));
  const nb = numberedToMarked(b.trim().toLowerCase().replace(/\s+/g, ' '));
  return na === nb;
}

/** Standard structure clinic rubric for free production (Tier 2). */
function productionRubric(): RubricCheck[] {
  return [
    { id: 'order', label: 'Word order', hint: 'Time -> Place -> Manner -> Verb; modifiers before head nouns.' },
    { id: 'connectors', label: 'Connector usage', hint: '但是/因为…所以/虽然…可是 used in the right slots?' },
    { id: 'register', label: 'Register', hint: 'Casual vs formal particle choice (吗/呢/吧, 您 vs 你).' },
    { id: 'vocab', label: 'Vocabulary accuracy', hint: 'Target words used with correct collocations?' },
    { id: 'natural', label: 'Naturalness', hint: 'Would a native speaker phrase it this way? Compare with the sample.' },
  ];
}

export function gradeExercise(ex: Exercise, rawResponse: unknown, ctx?: GradingContext): GradeResult {
  switch (ex.kind) {
    case 'mcq':
    case 'listening': {
      const idx = typeof rawResponse === 'number' ? rawResponse : -1;
      const correct = idx === ex.answerIndex;
      return {
        tier: 'deterministic',
        correct,
        verdict: correct ? 'Correct.' : `Incorrect — the answer was “${ex.options[ex.answerIndex]}”.`,
        explanation: ex.explanation,
        expected: ex.options[ex.answerIndex],
        response: idx >= 0 && ex.options[idx] ? ex.options[idx] : '(no answer)',
      };
    }
    case 'cloze': {
      const response = String(rawResponse ?? '');
      const accepted = ex.accepted.some(
        (a) => normalize(a, ctx) === normalize(response, ctx) || pinyinCompatible(a, response),
      );
      return {
        tier: 'deterministic',
        correct: accepted,
        verdict: accepted
          ? 'Correct.'
          : `Incorrect — accepted: ${ex.accepted.join(' / ')}.`,
        explanation: ex.explanation,
        expected: ex.accepted[0],
        response,
      };
    }
    case 'sentence-order': {
      const response = Array.isArray(rawResponse) ? (rawResponse as string[]) : [];
      const correct = response.join('\u0000') === ex.answer.join('\u0000');
      return {
        tier: 'deterministic',
        correct,
        verdict: correct
          ? 'Correct word order.'
          : `The natural order is: ${ex.answer.join(' ')}`,
        explanation: ex.explanation,
        expected: ex.answer.join(' '),
        response: response.join(' '),
      };
    }
    case 'translation': {
      const response = String(rawResponse ?? '');
      const correct = ex.accepted.some(
        (a) => normalize(a, ctx) === normalize(response, ctx) || pinyinCompatible(a, response),
      );
      return {
        tier: 'deterministic',
        correct,
        verdict: correct
          ? 'Accepted.'
          : `Not accepted — compare with: ${ex.exampleAnswer}`,
        explanation: ex.explanation,
        expected: ex.exampleAnswer,
        response,
      };
    }
    case 'grammar-correction': {
      const response = String(rawResponse ?? '');
      const correct = normalize(response, ctx) === normalize(ex.correct, ctx);
      return {
        tier: 'deterministic',
        correct,
        verdict: correct ? 'Correct fix.' : `Expected correction: ${ex.correct}`,
        explanation: ex.explanation,
        expected: ex.correct,
        response,
      };
    }
    case 'free-writing': {
      const response = String(rawResponse ?? '');
      const len = [...response.trim()].length;
      const complete = len >= ex.minChars;
      return {
        tier: 'self-assessed',
        correct: complete, // self-assessed: only the length gate is deterministic
        verdict:
          len === 0
            ? 'Nothing written yet.'
            : complete
              ? `Received ${len} characters — self-review against the sample answer.`
              : `Only ${len} characters — write at least ${ex.minChars}.`,
        explanation: ex.explanation,
        expected: ex.sampleAnswer,
        response,
        rubric: productionRubric(),
      };
    }
    case 'speaking': {
      // acoustic scoring lives in the Speaking studio; the runner treats completion as the response
      const spoken = String(rawResponse ?? '');
      const done = spoken.length > 0;
      return {
        tier: 'self-assessed',
        correct: done,
        verdict: done ? 'Recorded — see tone coaching in the Speaking Studio.' : 'Record the phrase to complete this exercise.',
        explanation: ex.coaching ?? 'Record the phrase, then compare your pitch contour with the reference in the Speaking & Tone Studio.',
        expected: ex.phrase,
        response: spoken,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Tier 3 — optional AI rubric (structured feedback that proposes, never mutates)
// ---------------------------------------------------------------------------

export type AiRubricVerdict = {
  overall: 'strong' | 'adequate' | 'needs-work';
  checks: { id: string; label: string; verdict: 'ok' | 'issue'; note: string }[];
  naturalRewrite?: string;
  errorClasses: ('word-order' | 'connector' | 'tone' | 'register' | 'vocab')[];
};

export function isAiRubricVerdict(v: unknown): v is AiRubricVerdict {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return Array.isArray(o.checks) && typeof o.overall === 'string';
}

export function aiRubricGradePlaceholder(): GradeResult {
  // returned when the AI rubric tier is unavailable — callers show honest status
  return {
    tier: 'ai-rubric',
    correct: false,
    verdict: 'AI rubric unavailable — the deterministic or self-assessed result stands.',
    explanation: '',
    expected: '',
    response: '',
  };
}
