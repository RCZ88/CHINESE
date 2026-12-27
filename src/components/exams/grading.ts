'use client';

/**
 * HANZI LAB — Exam grading bridge (Stream F).
 *
 * Deterministic per-item grading through the shared 3-tier engine
 * (`gradeExercise`), with the traditional→simplified normalization map built
 * once per session (CC-CEDICT derived). MC options are graded against the
 * client-shuffled `runtimeOrder` persisted on each item, so the same run row
 * always reproduces the same verdict.
 */
import { gradeExercise, type GradeResult, type GradingContext } from '@/lib/lessons/grading';
import { buildSimplificationMap } from '@/lib/dictionary/dictionary';
import type { Exercise } from '@/lib/domain/types';
import type { ExamItem } from './blueprint';

/** Build the shared grading context (simplify map cached module-side). */
export async function examGradingContext(): Promise<GradingContext> {
  const map = await buildSimplificationMap();
  return {
    simplify: (s) => {
      let out = '';
      for (const ch of s) out += map.get(ch) ?? ch;
      return out;
    },
  };
}

/** Options in display order: runtimeOrder[i] maps display slot i -> original index. */
export function displayedOptions(item: ExamItem): string[] | null {
  if (!item.options?.length) return null;
  if (item.runtimeOrder?.length === item.options.length) {
    return item.runtimeOrder.map((orig) => item.options![orig] ?? '');
  }
  return [...item.options];
}

const CJK = /[\u4e00-\u9fff]/;

/** Convert an exam item into the shared Exercise contract for gradeExercise. */
export function toExercise(item: ExamItem, opts: string[] | null): Exercise | null {
  const options = opts ?? item.options ?? [];
  switch (item.kind) {
    case 'mcq': {
      let answerIndex = options.indexOf(item.answer);
      if (answerIndex < 0 && /^(?:[0-9]+)$/.test(item.answer)) {
        const idx = Number(item.answer);
        answerIndex = item.runtimeOrder?.length ? item.runtimeOrder.indexOf(idx) : idx;
      }
      return {
        kind: 'mcq',
        id: item.id,
        prompt: item.prompt,
        promptHanzi: item.promptHanzi,
        options,
        answerIndex,
        explanation: item.explanation,
        dimension: item.dimension,
      };
    }
    case 'listening': {
      let answerIndex = options.indexOf(item.answer);
      if (answerIndex < 0 && /^(?:[0-9]+)$/.test(item.answer)) {
        const idx = Number(item.answer);
        answerIndex = item.runtimeOrder?.length ? item.runtimeOrder.indexOf(idx) : idx;
      }
      return {
        kind: 'listening',
        id: item.id,
        audioText: item.promptHanzi ?? item.prompt,
        question: item.prompt,
        options,
        answerIndex,
        explanation: item.explanation,
        dimension: item.dimension,
      };
    }
    case 'cloze':
      return {
        kind: 'cloze',
        id: item.id,
        sentence: item.prompt,
        accepted: item.accepted?.length ? item.accepted : [item.answer],
        explanation: item.explanation,
        dimension: item.dimension,
      };
    case 'sentence-order':
      return {
        kind: 'sentence-order',
        id: item.id,
        english: item.prompt,
        tokens: item.options ?? [],
        answer: item.answer.split(' '),
        explanation: item.explanation,
        dimension: item.dimension,
      };
    case 'translation':
      return {
        kind: 'translation',
        id: item.id,
        direction: CJK.test(item.prompt) ? 'zh-en' : 'en-zh',
        prompt: item.prompt,
        accepted: item.accepted?.length ? item.accepted : [item.answer],
        exampleAnswer: item.answer,
        explanation: item.explanation,
        dimension: item.dimension,
      };
    case 'grammar-correction':
      return {
        kind: 'grammar-correction',
        id: item.id,
        wrong: item.prompt,
        correct: item.answer,
        explanation: item.explanation,
        dimension: item.dimension,
      };
    default:
      return null;
  }
}

/** The stored string response, converted to the shape gradeExercise expects. */
export function responseForGrading(item: ExamItem, opts: string[] | null): unknown {
  const response = item.response ?? '';
  switch (item.kind) {
    case 'mcq':
    case 'listening': {
      if (response === '') return -1;
      const options = opts ?? item.options ?? [];
      const idx = options.indexOf(response);
      return idx;
    }
    case 'sentence-order':
      return response === '' ? [] : response.split(' ');
    default:
      return response;
  }
}

/** Deterministic grade of one (possibly unanswered) exam item. */
export function gradeExamItem(item: ExamItem, ctx?: GradingContext): GradeResult | null {
  const opts = displayedOptions(item);
  const ex = toExercise(item, opts);
  if (!ex) return null;
  return gradeExercise(ex, responseForGrading(item, opts), ctx);
}
