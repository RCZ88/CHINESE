/**
 * HANZI LAB — Lesson schema (Zod) + semantic validation.
 *
 * Structured, schema-validated lesson output instead of unrestricted prose.
 * The frontend renders blocks ONLY through the allowlisted component registry;
 * AI-generated answers never directly mutate learner mastery.
 */
import { z } from 'zod';
import { DIMENSIONS } from '../domain/types';

export const LESSON_SCHEMA_VERSION = 1;

export const dimensionSchema = z.enum(DIMENSIONS as unknown as [string, ...string[]]);

// ---------------------------------------------------------------------------
// Structure-first pedagogy (structure-formula pass) — SHARED CONTRACT
// ---------------------------------------------------------------------------

/**
 * The role a piece of a structure formula / annotated example plays:
 * 'frame' = fixed grammar scaffold (对…来说), 'slotA'/'slotB'/'slotC' = the
 * variable slots learners fill (topic / subject / predicate…). Exported as
 * the shared contract other agents import.
 */
export type SlotRole = 'frame' | 'slotA' | 'slotB' | 'slotC';

export const slotRoleSchema = z.enum(['frame', 'slotA', 'slotB', 'slotC']);

/** Character-index range into a Chinese sentence — contract: `start`
 * inclusive, `end` exclusive, indexing the hanzi string's code points. */
export const charSpanSchema = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  role: slotRoleSchema,
  label: z.string().optional(),
});

/** Pinyin-index span (into the pinyin string, same start/end convention). */
export const pinyinSpanSchema = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  role: slotRoleSchema,
});

/** English-translation-index span (into the translation string). */
export const enSpanSchema = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  role: slotRoleSchema,
});

// ---------------------------------------------------------------------------
// Exercise schemas
// ---------------------------------------------------------------------------
export const mcqExerciseSchema = z.object({
  kind: z.literal('mcq'),
  id: z.string().min(1),
  prompt: z.string().min(1),
  promptHanzi: z.string().optional(),
  options: z.array(z.string().min(1)).min(2),
  answerIndex: z.number().int().min(0),
  explanation: z.string().min(1),
  dimension: dimensionSchema,
});

export const clozeExerciseSchema = z.object({
  kind: z.literal('cloze'),
  id: z.string().min(1),
  sentence: z.string().min(1),
  accepted: z.array(z.string().min(1)).min(1),
  translation: z.string().optional(),
  explanation: z.string().min(1),
  dimension: dimensionSchema,
});

export const sentenceOrderExerciseSchema = z.object({
  kind: z.literal('sentence-order'),
  id: z.string().min(1),
  english: z.string().min(1),
  tokens: z.array(z.string().min(1)).min(2),
  answer: z.array(z.string().min(1)).min(2),
  explanation: z.string().min(1),
  dimension: dimensionSchema,
});

export const translationExerciseSchema = z.object({
  kind: z.literal('translation'),
  id: z.string().min(1),
  direction: z.enum(['zh-en', 'en-zh']),
  prompt: z.string().min(1),
  accepted: z.array(z.string().min(1)).min(1),
  exampleAnswer: z.string().min(1),
  explanation: z.string().min(1),
  dimension: dimensionSchema,
});

export const grammarCorrectionExerciseSchema = z.object({
  kind: z.literal('grammar-correction'),
  id: z.string().min(1),
  wrong: z.string().min(1),
  correct: z.string().min(1),
  explanation: z.string().min(1),
  dimension: dimensionSchema,
});

export const freeWritingExerciseSchema = z.object({
  kind: z.literal('free-writing'),
  id: z.string().min(1),
  prompt: z.string().min(1),
  minChars: z.number().int().min(1).max(400),
  sampleAnswer: z.string().min(1),
  explanation: z.string().min(1),
  dimension: dimensionSchema,
});

export const listeningExerciseSchema = z.object({
  kind: z.literal('listening'),
  id: z.string().min(1),
  audioText: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2),
  answerIndex: z.number().int().min(0),
  explanation: z.string().min(1),
  dimension: dimensionSchema,
});

export const speakingExerciseSchema = z.object({
  kind: z.literal('speaking'),
  id: z.string().min(1),
  phrase: z.string().min(1),
  pinyin: z.string().min(1),
  translation: z.string().min(1),
  coaching: z.string().optional(),
  dimension: dimensionSchema,
});

export const exerciseSchema = z.discriminatedUnion('kind', [
  mcqExerciseSchema,
  clozeExerciseSchema,
  sentenceOrderExerciseSchema,
  translationExerciseSchema,
  grammarCorrectionExerciseSchema,
  freeWritingExerciseSchema,
  listeningExerciseSchema,
  speakingExerciseSchema,
]);

export type ExerciseInput = z.infer<typeof exerciseSchema>;

// ---------------------------------------------------------------------------
// Block schemas (allowlisted renderers)
// ---------------------------------------------------------------------------
export const lessonBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('core-intuition'),
    id: z.string().min(1),
    title: z.string().min(1),
    body: z.string().min(1),
  }),
  z.object({
    type: z.literal('word-order-formula'),
    id: z.string().min(1),
    title: z.string().min(1),
    formula: z.string().min(1),
    explanation: z.string().min(1),
    /** ordered formula pieces, e.g. 对[Frame] + Slot A + 来说[Frame] — color-coded rendering */
    segments: z
      .array(
        z.object({
          text: z.string().min(1),
          role: slotRoleSchema.optional(),
          label: z.string().optional(),
        }),
      )
      .min(1)
      .optional(),
    /** named slot legend for the color-coded structure formula */
    slots: z
      .array(
        z.object({
          role: slotRoleSchema,
          label: z.string().min(1),
        }),
      )
      .min(1)
      .optional(),
  }),
  z.object({
    type: z.literal('contrast-table'),
    id: z.string().min(1),
    title: z.string().min(1),
    columns: z.tuple([z.string().min(1), z.string().min(1)]),
    rows: z
      .array(
        z.union([
          // legacy tuple row (backwards compatible — every saved lesson validates)
          z.tuple([z.string().min(1), z.string().min(1)]),
          // extended row with an optional per-row "why" (structure-first pass)
          z.object({
            left: z.string().min(1),
            right: z.string().min(1),
            why: z.string().optional(),
          }),
        ]),
      )
      .min(1),
    note: z.string().optional(),
  }),
  z.object({
    type: z.literal('vocab-cards'),
    id: z.string().min(1),
    title: z.string().min(1),
    items: z
      .array(
        z.object({
          word: z.string().min(1),
          pinyin: z.string().min(1),
          meaning: z.string().min(1),
        }),
      )
      .min(1),
  }),
  z.object({
    type: z.literal('examples'),
    id: z.string().min(1),
    title: z.string().min(1),
    items: z
      .array(
        z.object({
          hanzi: z.string().min(1),
          pinyin: z.string().min(1),
          translation: z.string().min(1),
          note: z.string().optional(),
          /** explicit span alignment into the hanzi string (role-tagged) */
          spans: z.array(charSpanSchema).min(1).optional(),
          /** explicit span alignment into the pinyin string (role-tagged) */
          pinyinSpans: z.array(pinyinSpanSchema).min(1).optional(),
          /** explicit span alignment into the translation string (role-tagged) */
          enSpans: z.array(enSpanSchema).min(1).optional(),
        }),
      )
      .min(1),
  }),
  z.object({
    type: z.literal('character-demo'),
    id: z.string().min(1),
    title: z.string().optional(),
    char: z.string().min(1).max(2),
    note: z.string().optional(),
  }),
  z.object({
    type: z.literal('word-order-transformer'),
    id: z.string().min(1),
    title: z.string().min(1),
    /** step-through contrasting English vs Chinese clause/modifier order */
    steps: z
      .array(
        z.object({
          en: z.string().min(1),
          zh: z.string().min(1),
          note: z.string().optional(),
        }),
      )
      .min(2)
      .max(8),
    explanation: z.string().min(1),
  }),
  z.object({
    type: z.literal('character-anatomy'),
    id: z.string().min(1),
    /** single character decomposed into semantic / phonetic components */
    char: z.string().min(1).max(1),
    components: z
      .array(
        z.object({
          char: z.string().min(1).max(1),
          role: z.enum(['semantic', 'phonetic', 'component']),
          note: z.string().optional(),
        }),
      )
      .min(0)
      .max(8)
      .optional(),
    note: z.string().optional(),
  }),
  z.object({
    type: z.literal('dialogue'),
    id: z.string().min(1),
    title: z.string().min(1),
    lines: z
      .array(
        z.object({
          speaker: z.string().min(1),
          hanzi: z.string().min(1),
          pinyin: z.string().min(1),
          translation: z.string().min(1),
          /** explicit span alignment into the Chinese line (role-tagged) */
          spans: z.array(charSpanSchema).min(1).optional(),
        }),
      )
      .min(1),
  }),
  z.object({
    type: z.literal('exercise'),
    id: z.string().min(1),
    exercise: exerciseSchema,
  }),
  z.object({
    type: z.literal('recap'),
    id: z.string().min(1),
    title: z.string().min(1),
    body: z.string().min(1),
  }),
]);

export const lessonSchema = z.object({
  id: z.string().min(1),
  schemaVersion: z.number().int().min(LESSON_SCHEMA_VERSION).max(2),
  title: z.string().min(1),
  level: z.string().min(1),
  subtitle: z.string().optional(),
  source: z.enum(['offline-curriculum', 'ai-generated', 'manual-import']),
  // lesson identity (repair §3) — optional so all existing lesson records stay valid
  chapterId: z.string().optional(),
  kind: z.enum(['curriculum', 'practice', 'standalone']).optional(),
  version: z.number().int().min(1).optional(),
  variationOf: z.string().optional(),
  promptVersion: z.number().int().optional(),
  objectives: z.array(z.string().min(1)).min(1),
  prerequisites: z.array(z.string()),
  targetVocab: z
    .array(
      z.object({
        word: z.string().min(1),
        pinyin: z.string().min(1),
        meaning: z.string().min(1),
      }),
    )
    .min(1),
  grammarRefs: z.array(z.string()),
  blocks: z.array(lessonBlockSchema).min(1),
  /** Core Linguistic Intuition section (structure-first pass) — optional so
   *  every existing saved lesson keeps validating. */
  pedagogy: z
    .object({
      coreIntuition: z.string().min(1),
      focusStructure: z.string().optional(),
    })
    .optional(),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
  provenance: z
    .object({
      provider: z.string().optional(),
      model: z.string().optional(),
      contextPacketVersion: z.number().optional(),
      promptSummary: z.string().optional(),
      rawJsonSize: z.number().optional(),
      importedBy: z.enum(['manual-paste', 'api']).optional(),
    })
    .optional(),
});

export type Lesson = z.infer<typeof lessonSchema>;
export type LessonBlockType = z.infer<typeof lessonBlockSchema>;
export type Exercise = z.infer<typeof exerciseSchema>;
export type CharSpan = z.infer<typeof charSpanSchema>;
export type PinyinSpan = z.infer<typeof pinyinSpanSchema>;
export type EnSpan = z.infer<typeof enSpanSchema>;

/** Allowlisted block registry (the runner renders ONLY these). */
export const LESSON_BLOCK_KINDS = [
  'core-intuition',
  'word-order-formula',
  'word-order-transformer',
  'contrast-table',
  'vocab-cards',
  'examples',
  'character-demo',
  'character-anatomy',
  'dialogue',
  'exercise',
  'recap',
] as const;

// ---------------------------------------------------------------------------
// Semantic validation (beyond shape)
// ---------------------------------------------------------------------------

export type SemanticIssue = { severity: 'error' | 'warning'; message: string; path?: string };

export type SemanticContext = {
  /** Does the word exist in the local CC-CEDICT index? */
  dictionaryHas?: (word: string) => Promise<boolean> | boolean;
};

export async function semanticValidate(lesson: Lesson, ctx: SemanticContext = {}): Promise<SemanticIssue[]> {
  const issues: SemanticIssue[] = [];

  // 1) dictionary references exist
  if (ctx.dictionaryHas) {
    for (const v of lesson.targetVocab) {
      const ok = await ctx.dictionaryHas(v.word);
      if (!ok) {
        issues.push({
          severity: 'warning',
          message: `Target vocab "${v.word}" not found in CC-CEDICT — verify the word or keep it as an intentional proper noun.`,
          path: `targetVocab:${v.word}`,
        });
      }
    }
  }

  // 2) exercise answer consistency
  for (const block of lesson.blocks) {
    if (block.type === 'character-anatomy') {
      if ([...block.char].length !== 1) {
        issues.push({
          severity: 'error',
          message: `Block ${block.id}: character-anatomy requires exactly one character.`,
          path: block.id,
        });
      }
    }
    if (block.type === 'word-order-transformer') {
      for (const step of block.steps) {
        if (!step.zh.trim() || !step.en.trim()) {
          issues.push({
            severity: 'warning',
            message: `Block ${block.id}: transformer step missing zh/en text.`,
            path: block.id,
          });
        }
      }
    }
    if (block.type === 'exercise') {
      const ex = block.exercise;
      if (ex.kind === 'mcq' || ex.kind === 'listening') {
        if (ex.answerIndex >= ex.options.length) {
          issues.push({
            severity: 'error',
            message: `Exercise ${ex.id}: answerIndex ${ex.answerIndex} out of range (options: ${ex.options.length}).`,
            path: ex.id,
          });
        }
      }
      if (ex.kind === 'sentence-order') {
        const sorted = [...ex.tokens].join('\u0000');
        const answerJoined = [...ex.answer].join('\u0000');
        if (sorted !== answerJoined) {
          // tokens and answer must be the same multiset
          const count = (arr: string[], v: string) => arr.filter((t) => t === v).length;
          const same = ex.tokens.every((t) => count(ex.tokens, t) === count(ex.answer, t)) && ex.tokens.length === ex.answer.length;
          if (!same) {
            issues.push({
              severity: 'error',
              message: `Exercise ${ex.id}: sentence-order answer is not a permutation of tokens.`,
              path: ex.id,
            });
          }
        }
      }
    }
  }

  // 3) at least one exercise in the lesson (pedagogical constraint)
  if (!lesson.blocks.some((b) => b.type === 'exercise')) {
    issues.push({
      severity: 'warning',
      message: 'Lesson contains no exercises — active production cannot be assessed.',
    });
  }

  return issues;
}

/** Full validation: shape (Zod) + semantic checks. */
export async function validateLesson(
  input: unknown,
  ctx: SemanticContext = {},
): Promise<{ ok: boolean; zodIssues: string[]; semanticIssues: SemanticIssue[]; lesson?: Lesson }> {
  const parsed = lessonSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      zodIssues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      semanticIssues: [],
    };
  }
  const semanticIssues = await semanticValidate(parsed.data, ctx);
  const blocking = semanticIssues.filter((i) => i.severity === 'error');
  return {
    ok: blocking.length === 0,
    zodIssues: [],
    semanticIssues,
    lesson: parsed.data,
  };
}

/**
 * Friendly issue-path rendering: numeric path segments become `[n]` so a
 * learner-facing message reads like "examples[2].spans[0].end: expected number"
 * instead of "blocks.2.items.1.spans.0.end".
 */
export function formatIssuePath(path: ReadonlyArray<PropertyKey>): string {
  return path
    .map((seg, i) =>
      typeof seg === 'number' ? `[${seg}]` : i === 0 ? String(seg) : `.${String(seg)}`,
    )
    .join('');
}

/**
 * Shape-level lesson artifact validation with human-readable issue strings —
 * the CONTRACT the AiStudio preview agent uses. Wraps lessonSchema.safeParse;
 * never throws, never mutates.
 */
export function validateLessonArtifact(
  json: unknown,
): { ok: true; lesson: Lesson } | { ok: false; issues: string[] } {
  const parsed = lessonSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => `${formatIssuePath(i.path)}: ${i.message}`),
    };
  }
  return { ok: true, lesson: parsed.data };
}

/** Extract the first {...} or [...] JSON block from pasted ChatGPT output. */
export function extractJsonFromText(text: string): unknown | null {
  const trimmed = text.trim();
  const candidates: string[] = [];
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) candidates.push(fence[1]);
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      // try next candidate
    }
  }
  return null;
}
