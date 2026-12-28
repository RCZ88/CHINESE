/**
 * HANZI LAB V4 — Planner public surface (Stream A).
 *
 * One import site for the offline interpreter, the prompt compilers, and the
 * planForRequest convenience that heuristically interprets a request AND
 * loads the learner context (Dexie reads only) so the result is ready for
 * Mode A copy / Mode B posting.
 */
import { interpretRequest, detectZhWords } from './classify';
import type { InterpretOptions, RecentLessonSummary, VocabResolver } from './classify';
import { compileInterpretationPrompt, compileTutorLessonPrompt } from './prompts';
import type { TutorPromptContext } from './prompts';
import { tutorAnswerSchema, parseTutorAnswer } from './prompts';
import type { TutorAnswer, TutorAnswerBlock, TutorAnswerBlockKind } from './prompts';
import { TUTOR_ANSWER_BLOCK_KINDS, v2BlockKindCatalog } from './prompts';
import type { InterpretationResult } from './types';
import { parseTutorPlan, TEACHING_MODES, TUTOR_INTENTS, PLAN_DEPTHS, PRESENTATION_BLOCK_KINDS, PRACTICE_MODALITIES } from './types';
import type { TeachingMode, TutorIntent, PlanDepth } from './types';
import { buildTutorPlanPacket } from '../aibridge/packets';
import { db } from '../db/db';
import { lookupWord } from '../dictionary/dictionary';
import { numberedToMarked } from '../pinyin/pinyin';
import type { DictionaryWord } from '../domain/types';

export { interpretRequest, detectZhWords };
export type { InterpretOptions, RecentLessonSummary, VocabResolver };
export { compileInterpretationPrompt, compileTutorLessonPrompt, tutorAnswerSchema, parseTutorAnswer };
export type { TutorPromptContext, TutorAnswer, TutorAnswerBlock, TutorAnswerBlockKind };
export { TUTOR_ANSWER_BLOCK_KINDS, v2BlockKindCatalog };
export { parseTutorPlan, TEACHING_MODES, TUTOR_INTENTS, PLAN_DEPTHS, PRESENTATION_BLOCK_KINDS, PRACTICE_MODALITIES };
export type { TeachingMode, TutorIntent, PlanDepth };

export type PlanForRequestOptions = {
  /** learner-selected teaching mode chip ('auto' or absent = detect) */
  teachingMode?: TeachingMode;
  /** level tag override for the context packet (defaults to last lesson's level) */
  level?: string;
};

/** The planForRequest result: the full InterpretationResult fields spread at
 *  the top level (plan/confidence/signals/language/interpreter/openQuestions)
 *  PLUS the interpretation object and the compiled Mode A prompt — so both
 *  `out.interpretation` and `out.plan` access styles work (the tutor UI uses
 *  the spread form). */
export type PlanForRequestResult = InterpretationResult & {
  interpretation: InterpretationResult;
  /** the Mode A interpretation prompt (copy out to any web chat) */
  prompt: string;
  estimatedTokens: number;
};

/** Resolve a CC-CEDICT row to compact pinyin + meaning strings. */
function toVocabEntry(w: DictionaryWord): { pinyin: string; meaning: string } {
  const first = w.r[0];
  const pinyin = first ? numberedToMarked(first.p) : '';
  const meaning = first ? first.d.join('; ') : '';
  return { pinyin, meaning };
}

/** Prefetch dictionary entries for the request's Chinese words (bounded). */
async function vocabResolverFor(words: string[]): Promise<VocabResolver | undefined> {
  if (words.length === 0) return undefined;
  const map = new Map<string, { pinyin: string; meaning: string }>();
  await Promise.all(
    words.slice(0, 12).map(async (word) => {
      try {
        const hit = await lookupWord(word);
        if (hit) map.set(word, toVocabEntry(hit));
      } catch {
        // dictionary unavailable (e.g. packs not ingested) — word-only entries
      }
    }),
  );
  if (map.size === 0) return undefined;
  return (word) => map.get(word);
}

/**
 * Heuristically interpret a learner request AND load the learner context from
 * the local db (known vocab, recent lessons, tutor preferences, dictionary
 * enrichment), returning the interpretation plus the compiled Mode A prompt.
 * Read-only: nothing is persisted (persistence happens via db.tutorPlans by
 * the tutor UI / aibridge apply).
 */
export async function planForRequest(
  request: string,
  opts: PlanForRequestOptions = {},
): Promise<PlanForRequestResult> {
  const [packet, lessons] = await Promise.all([
    buildTutorPlanPacket(request, { level: opts.level }),
    db
      .lessons
      .toArray()
      .then((rows) =>
        rows
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 6)
          .map((l) => ({ id: l.id, title: l.title, updatedAt: l.updatedAt })),
      )
      .catch(() => [] as RecentLessonSummary[]),
  ]);
  const recentLessonSummaries: RecentLessonSummary[] = lessons;
  const lookup = await vocabResolverFor(detectZhWords(request));
  const interpretation = interpretRequest(request, {
    teachingMode: opts.teachingMode,
    knownVocab: (packet.knownVocab ?? []).map((v) => v.word),
    recentLessonSummaries,
    ...(lookup ? { lookupWord: lookup } : {}),
  });
  const prompt = compileInterpretationPrompt(request, packet);
  return { ...interpretation, interpretation, prompt, estimatedTokens: Math.ceil(prompt.length / 4) };
}
