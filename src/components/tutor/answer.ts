/**
 * HANZI LAB V4 — Stream F — the TutorAnswer rendering contract.
 *
 * The validation authority and single source of truth for the inline-answer
 * artifact is Stream A's planner (`tutorAnswerSchema` / `parseTutorAnswer`
 * from '@/lib/planner', see src/lib/planner/prompts.ts). This module re-exports
 * those types for the tutor components (one import point to keep stable) and
 * adds the two presentational unicode helpers the renderer needs.
 */
export type { TutorAnswer, TutorAnswerBlock, TutorAnswerBlockKind } from '@/lib/planner';
import type { TutorAnswerBlock } from '@/lib/planner';

/** A zh/pinyin/en example row — the recurring presentation atom. */
export type AnswerExample = Extract<TutorAnswerBlock, { type: 'examples' }>['items'][number];

/** Does the string contain at least one CJK code point? */
export function hasChinese(s: string): boolean {
  // CJK Unified Ideographs + Extension A + compatibility ideographs
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)) {
      return true;
    }
  }
  return false;
}

/** Share of CJK code points in the string (0..1) — used for lead styling. */
export function chineseShare(s: string): number {
  let cjk = 0;
  let total = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c > 0x2e80) {
      total++;
      if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)) cjk++;
    }
  }
  return total === 0 ? 0 : cjk / total;
}
