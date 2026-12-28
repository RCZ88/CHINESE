/**
 * HANZI LAB V4 — AI Request Interpreter & Learning Planner — SHARED CONTRACT.
 *
 * The AI must first UNDERSTAND what the learner is asking for, not treat every
 * request as a lesson-generation command. This module defines the typed
 * taxonomy every interpreter (offline heuristic, provider JSON, manual) must
 * produce, and the LearningPlan that drives the whole application: what to
 * teach, why, at what depth, where it lands in the curriculum, and in which
 * presentation formats.
 *
 * This file is the single source of truth for the contract; renderers,
 * packet builders, prompt compilers and tests import from here. Do NOT
 * duplicate these types elsewhere.
 */
import { z } from 'zod';
import { dimensionSchema } from '../lessons/schema';

// ---------------------------------------------------------------------------
// Intent taxonomy
// ---------------------------------------------------------------------------

/**
 * What the learner is actually asking for. Values are stable strings —
 * persisted in db.tutorPlans.intent and used in analytics.
 */
export const TUTOR_INTENTS = [
  // — questions answered inline (interactive explanation, optionally saved) —
  'vocab-question', // "Explain 另." — one word/character: role, meaning, patterns
  'grammar-explanation', // "Explain 把 sentences." — one grammar structure
  'synonym-comparison', // "difference between 当前 and 目前?"
  'pronunciation-question', // "How do I pronounce 了?" / tone questions
  'translation', // "How do I say …?" — express an idea in Chinese
  'sentence-correction', // fix/critique the learner's Chinese sentence
  'source-analysis', // pasted material: extract vocab/patterns, propose study
  'general-question', // about the language/platform, not directly teachable
  // — study artifacts —
  'quick-practice', // "quiz me on X now" — immediate activity, no lesson
  'targeted-revision', // review of previously-learned/weak material
  'single-lesson', // one complete lesson
  'masterclass', // deep dive on a concept family (multi-section lesson)
  'chapter', // several distinct lessons organized as a chapter
  'curriculum-plan', // multi-chapter path plan
  // — continuity —
  'continue-previous', // "continue from our previous lesson"
  'conversation-practice', // dialogue practice / roleplay request
  'mixed-language', // code-switched attempt needing natural-Mandarin rescue
] as const;

export type TutorIntent = (typeof TUTOR_INTENTS)[number];

export const tutorIntentSchema = z.enum(TUTOR_INTENTS);

// ---------------------------------------------------------------------------
// Teaching modes (learner-selectable; 'auto' lets the AI choose)
// ---------------------------------------------------------------------------

export const TEACHING_MODES = [
  'auto',
  'concise',
  'masterclass',
  'comparison',
  'practical-examples',
  'conversation',
  'technical',
  'writing-clinic',
  'pronunciation',
  'source-based',
] as const;

export type TeachingMode = (typeof TEACHING_MODES)[number];

export const teachingModeSchema = z.enum(TEACHING_MODES);

// ---------------------------------------------------------------------------
// Depth / output mode
// ---------------------------------------------------------------------------

/** How much teaching the request warrants — decides the output surface. */
export const PLAN_DEPTHS = [
  'quick-answer', // a sentence-to-paragraph answer + optional micro-activity
  'explanation', // interactive inline explanation (multi-block, saveable)
  'activity', // standalone interactive practice, no permanent lesson
  'lesson', // one complete stored lesson
  'multi-lesson', // several separately-stored lessons
  'chapter', // organized chapter with child lessons (batched job)
] as const;

export type PlanDepth = (typeof PLAN_DEPTHS)[number];

export const planDepthSchema = z.enum(PLAN_DEPTHS);

// ---------------------------------------------------------------------------
// Presentation hints (which V2 block kinds fit this concept)
// ---------------------------------------------------------------------------

/** Allowlisted block kinds the planner may recommend (V2 content registry).
 *  The AI SELECTS representations per concept — comparison ⇒ contrast table,
 *  resultative complement family ⇒ structural breakdown, etc. */
export const PRESENTATION_BLOCK_KINDS = [
  // explanatory
  'core-intuition',
  'grammar-rule',
  'word-definition',
  'vocab-cards',
  'character-anatomy',
  'word-order-formula',
  'word-order-transformer',
  'contrast-table',
  'common-mistakes',
  'worked-example',
  // structured language analysis
  'annotated-sentence',
  'segmentation-view',
  'char-family',
  'collocations',
  'separable-verb',
  'synonym-comparison',
  'sentence-tree',
  'morph-transforms',
  // reading & conversational
  'dialogue',
  'mini-story',
  'passage',
  'bilingual-paragraph',
  'comprehension-questions',
  // practice
  'exercise',
  // visual & interactive
  'flow-diagram',
  'timeline',
  'expandable-comparison',
  'tabbed-explanation',
  'concept-map',
  'draggable-order',
  'char-sequence-demo',
  // multimodal
  'tone-contour',
  'handwriting-exercise',
  'reference-audio',
  'knowledge-link',
] as const;

export type PresentationBlockKind = (typeof PRESENTATION_BLOCK_KINDS)[number];

export const presentationBlockKindSchema = z.enum(PRESENTATION_BLOCK_KINDS);

// ---------------------------------------------------------------------------
// Exercise modalities the planner may recommend
// ---------------------------------------------------------------------------

export const PRACTICE_MODALITIES = [
  'mcq',
  'cloze',
  'sentence-order',
  'translation',
  'grammar-correction',
  'free-writing',
  'listening',
  'speaking',
  'handwriting',
  'tone-discrimination',
] as const;

export type PracticeModality = (typeof PRACTICE_MODALITIES)[number];

export const practiceModalitySchema = z.enum(PRACTICE_MODALITIES);

// ---------------------------------------------------------------------------
// The typed LearningPlan (v1 contract)
// ---------------------------------------------------------------------------

export const TUTOR_PLAN_SCHEMA_VERSION = 1;

export const tutorPlanSchema = z.object({
  schemaVersion: z.literal(TUTOR_PLAN_SCHEMA_VERSION),

  /** what the learner asked for (interpretation) */
  intent: tutorIntentSchema,
  /** learner-selected teaching mode ('auto' = AI chooses) */
  teachingMode: teachingModeSchema,
  /** how much teaching this request warrants */
  depth: planDepthSchema,

  /** one sentence: what the learner wants to be able to DO after this */
  objective: z.string().min(1),
  /** why the planner chose this depth/format (shown to the learner) */
  rationale: z.string().min(1),

  /** Chinese/English keys the request is about (words, structures, topics) */
  topicKeys: z.array(z.string().min(1)).min(1).max(12),
  /** target vocabulary the plan should teach/practise */
  targetVocab: z
    .array(
      z.object({
        word: z.string().min(1),
        pinyin: z.string(),
        meaning: z.string(),
      }),
    )
    .max(24),
  /** grammar structures involved (pattern ids or descriptions) */
  grammarStructures: z.array(z.string()).max(12),
  /** learner-relevant knowledge to reference (IDs into the knowledge graph) */
  relevantKnowledge: z
    .array(
      z.object({
        type: z.enum(['character', 'word', 'grammar', 'lesson', 'chapter']),
        key: z.string().min(1),
        why: z.string(),
      }),
    )
    .max(12),

  /** where the result should live in the curriculum */
  curriculumDestination: z.object({
    /** 'inline' = transient explanation (may be saved later);
     *  'library' = standalone lesson;
     *  'new-chapter' = create a chapter (title in newChapterTitle) */
    placement: z.enum(['inline', 'library', 'new-chapter']),
    /** for placement 'new-chapter' */
    newChapterTitle: z.string().optional(),
    /** id of existing chapter/section when the result lands in one */
    chapterId: z.string().optional(),
    sectionId: z.string().optional(),
  }),

  /** lessons the plan builds on / must not reteach */
  prerequisiteLessonIds: z.array(z.string()).max(12),
  /** lessons this plan continues (continuity) */
  continuationOf: z.array(z.string()).max(6),
  /** already-mastered items the AI must NOT reteach as new */
  avoidReteaching: z.array(z.string()).max(60),

  /** recommended presentation formats for the concept at hand */
  presentationHints: z.array(presentationBlockKindSchema).max(12),
  /** practice modalities that will demonstrate production ability */
  practiceModalities: z.array(practiceModalitySchema).max(10),
  /** which 11 dimensions this plan trains */
  dimensions: z.array(dimensionSchema).max(6),

  /** practice-session specs when depth==='activity' or intent is revision */
  practiceSpecs: z
    .array(
      z.object({
        kind: z.enum([
          'weak-vocab',
          'mistakes',
          'tones',
          'grammar',
          'mixed-review',
          'production',
          'listening',
          'reading',
          'handwriting',
        ]),
        title: z.string(),
        length: z.number().int().min(3).max(40),
        focusKeys: z.array(z.string()).max(40).optional(),
      }),
    )
    .max(4),

  /** for 'chapter' depth: the planned section outline (child lessons are
   *  generated as SEPARATE stored lessons in controlled batches) */
  chapterOutline: z
    .array(
      z.object({
        title: z.string().min(1),
        summary: z.string(),
        objectives: z.array(z.string()).max(6),
        targetVocab: z.array(z.string()).max(16),
        grammarStructures: z.array(z.string()).max(6),
      }),
    )
    .min(2)
    .max(12)
    .optional(),
});

export type TutorPlan = z.infer<typeof tutorPlanSchema>;

// ---------------------------------------------------------------------------
// Interpretation result (heuristic or AI) — plan + metadata
// ---------------------------------------------------------------------------

/** The result of interpreting a raw learner request. The `plan` is the
 *  actionable contract; `signals`/`language` explain the read. */
export const interpretationResultSchema = z.object({
  plan: tutorPlanSchema,
  /** how sure the interpreter is (offline heuristics report honestly) */
  confidence: z.enum(['high', 'medium', 'low']),
  /** what signalled the intent (for transparency in the UI) */
  signals: z.array(z.string()).max(8),
  /** detected request language mix */
  language: z.enum(['en', 'zh', 'mixed']),
  /** the interpreter that produced this: heuristic | provider | manual */
  interpreter: z.enum(['heuristic', 'provider', 'manual']),
  /** what the interpreter still needs the AI to decide (Mode A prompt help) */
  openQuestions: z.array(z.string()).max(6),
});

export type InterpretationResult = z.infer<typeof interpretationResultSchema>;

/** Parse + validate an arbitrary object as a TutorPlan (never throws). */
export function parseTutorPlan(json: unknown): { ok: true; plan: TutorPlan } | { ok: false; issues: string[] } {
  const parsed = tutorPlanSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  }
  return { ok: true, plan: parsed.data };
}
