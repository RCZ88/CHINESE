/**
 * HANZI LAB v5 — the `ai-autonomous-bundle` contract (Workstream 2).
 *
 * ONE AI response can autonomously select and execute MULTIPLE tasks and
 * MULTIPLE lessons at once:
 *   - create_lessons      — 1..N full lessons, each with a temporary client ref
 *   - link_lessons        — graph edges between new refs AND existing lesson ids
 *   - upsert_curriculum_nodes — organize tracks/chapters/branches
 *   - update_exclusions   — propose do-not-reteach additions/removals (with reason)
 *   - create_practice     — targeted practice drills materialized as practice lessons
 *   - create_exam         — a dynamic checkpoint exam
 *   - create_notes_or_groups — study notes / vocab groups linked to the lessons
 *   - set_recommended_next  — point the Dashboard & Network highlight ring
 *   - request_more_context  — multi-step agentic loop: ask HANZI LAB for more
 *                            local data before generating (Modes A/B/C)
 *
 * Backwards compatibility: a bare V1/V2 lesson JSON pasted directly (no
 * bundle wrapper) is auto-detected by `normalizeToBundle` and normalized into
 * a 1-lesson bundle.
 *
 * Human control: `BundleSelection` mirrors every action with an individual
 * checkbox in the Bundle Review Card — the user applies ONLY what they
 * checked, and the whole applied set is undone by ONE undo batch.
 */
import { z } from 'zod';
import { lessonSchema } from '../lessons/schema';
import { LESSON_RELATION_TYPES, LESSON_DIFFICULTIES } from '../domain/types';
import type { LessonRelationType, LessonDifficulty } from '../domain/types';
import type { Lesson } from '../lessons/schema';

export const AUTONOMOUS_BUNDLE_VERSION = 1;

// ---------------------------------------------------------------------------
// Bundle sub-schemas
// ---------------------------------------------------------------------------

/** A lesson in a bundle: full lesson shape (id/source/timestamps OPTIONAL —
 *  the client assigns fresh ones on save) + temporary client ref + AI-chosen
 *  placement fields (difficulty, chapterTitle, trackId). */
export const bundleLessonSchema = lessonSchema
  .omit({ id: true, source: true, createdAt: true, updatedAt: true })
  .extend({
    refId: z.string().min(1),
    /** optional — saveLessonArtifact mints a fresh uuid anyway */
    id: z.string().min(1).optional(),
    source: z.enum(['offline-curriculum', 'ai-generated', 'manual-import']).optional(),
    createdAt: z.number().optional(),
    updatedAt: z.number().optional(),
    difficulty: z.enum(LESSON_DIFFICULTIES as unknown as [LessonDifficulty, ...LessonDifficulty[]]).optional(),
    chapterTitle: z.string().optional(),
    trackId: z.string().optional(),
  });

/** A directed edge between lessons — refs resolve to this bundle's new lessons,
 *  everything else must be an existing db.lessons id. */
export const bundleLinkSchema = z.object({
  fromRef: z.string().min(1),
  toRef: z.string().min(1),
  relationType: z.enum(LESSON_RELATION_TYPES as unknown as [LessonRelationType, ...LessonRelationType[]]),
  note: z.string().optional(),
});

export const bundleCurriculumNodeSchema = z.object({
  id: z.string().min(1).optional(),
  parentId: z.string().nullable().optional(),
  kind: z.enum(['path', 'track', 'chapter', 'section', 'milestone', 'branch']),
  title: z.string().min(1),
  track: z.string().optional(),
  order: z.number().optional(),
  /** attach lessons (new refs and/or existing ids) to this node */
  attachLessonRefs: z.array(z.string()).optional(),
});

export const bundleExclusionUpdateSchema = z.object({
  action: z.enum(['add', 'remove']),
  key: z.string().min(1),
  kind: z.enum(['word', 'grammar', 'topic']),
  reason: z.string().optional(),
});

export const bundlePracticeSchema = z.object({
  refId: z.string().min(1).optional(),
  title: z.string().min(1),
  drill: z.enum(['tones', 'cloze', 'mistakes', 'writing']),
  focus: z.array(z.string()).optional(),
  note: z.string().optional(),
  /** full inline exercises — materialized into a practice lesson */
  exercises: z
    .array(
      z.object({
        kind: z.enum(['mcq', 'cloze', 'sentence-order', 'translation', 'grammar-correction', 'free-writing', 'listening', 'speaking']),
        id: z.string().min(1),
        prompt: z.string().min(1),
        promptHanzi: z.string().optional(),
        options: z.array(z.string()).optional(),
        answerIndex: z.number().int().optional(),
        sentence: z.string().optional(),
        accepted: z.array(z.string()).optional(),
        english: z.string().optional(),
        tokens: z.array(z.string()).optional(),
        answer: z.array(z.string()).optional(),
        direction: z.enum(['zh-en', 'en-zh']).optional(),
        exampleAnswer: z.string().optional(),
        wrong: z.string().optional(),
        correct: z.string().optional(),
        minChars: z.number().optional(),
        sampleAnswer: z.string().optional(),
        audioText: z.string().optional(),
        question: z.string().optional(),
        phrase: z.string().optional(),
        pinyin: z.string().optional(),
        translation: z.string().optional(),
        explanation: z.string().min(1),
        dimension: z.string(),
      }),
    )
    .optional(),
});

export const bundleExamSchema = z.object({
  title: z.string().min(1),
  blueprint: z.enum(['hsk-mock', 'weakness-checkpoint', 'module-checkpoint']),
  hskTrack: z.enum(['2', '3', '26']),
  level: z.number().int(),
  pinyinRule: z.enum(['full', 'reading-only', 'writing-blanks-only', 'none']),
  timeLimitMinutes: z.number().int().min(1),
  items: z
    .array(
      z.object({
        kind: z.enum(['mcq', 'cloze', 'sentence-order', 'listening', 'translation', 'grammar-correction']),
        id: z.string().min(1),
        section: z.enum(['listening', 'reading', 'writing', 'tones']),
        prompt: z.string().min(1),
        promptHanzi: z.string().optional(),
        options: z.array(z.string()).optional(),
        answer: z.string().min(1),
        accepted: z.array(z.string()).optional(),
        explanation: z.string().min(1),
        dimension: z.string(),
      }),
    )
    .min(1),
});

export const bundleNotesOrGroupSchema = z.object({
  kind: z.enum(['note', 'group']),
  title: z.string().min(1),
  /** note markdown body (kind=note) */
  body: z.string().optional(),
  /** group item keys (kind=group) */
  items: z.array(z.string()).optional(),
  /** link to a new bundle ref or an existing lesson id */
  lessonRef: z.string().optional(),
});

export const bundleContextRequestSchema = z.object({
  fetch: z.enum([
    'fetch_lesson_details',
    'fetch_weak_attempts',
    'fetch_dictionary_entries',
    'fetch_notes_by_tag',
    'fetch_hsk_gaps',
  ]),
  /** fetch_lesson_details: lesson ids/refs to expand */
  lessonIds: z.array(z.string()).optional(),
  /** fetch_dictionary_entries: headwords to look up */
  words: z.array(z.string()).optional(),
  /** fetch_notes_by_tag: tags to match */
  tags: z.array(z.string()).optional(),
  /** free-text why — shown to the user in the Step-2 review */
  why: z.string().optional(),
});

// ---------------------------------------------------------------------------
// The bundle root
// ---------------------------------------------------------------------------

export const autonomousBundleSchema = z.object({
  bundleVersion: z.literal(AUTONOMOUS_BUNDLE_VERSION).optional(),
  /** short human summary of what the AI decided and why */
  rationale: z.string().optional(),
  create_lessons: z.array(bundleLessonSchema).optional(),
  link_lessons: z.array(bundleLinkSchema).optional(),
  upsert_curriculum_nodes: z.array(bundleCurriculumNodeSchema).optional(),
  update_exclusions: z.array(bundleExclusionUpdateSchema).optional(),
  create_practice: z.array(bundlePracticeSchema).optional(),
  create_exam: z.array(bundleExamSchema).optional(),
  create_notes_or_groups: z.array(bundleNotesOrGroupSchema).optional(),
  /** lesson ids (existing) or refIds (new) the dashboard should highlight next */
  set_recommended_next: z.array(z.string()).optional(),
  /** agentic loop: ask for more local data instead of (or before) generating */
  request_more_context: z.array(bundleContextRequestSchema).optional(),
});

export type AutonomousBundle = z.infer<typeof autonomousBundleSchema>;
export type BundleLesson = z.infer<typeof bundleLessonSchema>;
export type BundleLink = z.infer<typeof bundleLinkSchema>;
export type BundleCurriculumNode = z.infer<typeof bundleCurriculumNodeSchema>;
export type BundleExclusionUpdate = z.infer<typeof bundleExclusionUpdateSchema>;
export type BundlePractice = z.infer<typeof bundlePracticeSchema>;
export type BundleExam = z.infer<typeof bundleExamSchema>;
export type BundleNotesOrGroup = z.infer<typeof bundleNotesOrGroupSchema>;
export type BundleContextRequest = z.infer<typeof bundleContextRequestSchema>;

// ---------------------------------------------------------------------------
// Detection + normalization
// ---------------------------------------------------------------------------

/** True when the JSON looks like an autonomous bundle (any action key present). */
export function looksLikeBundle(json: unknown): boolean {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
  const keys = [
    'bundleVersion',
    'create_lessons',
    'link_lessons',
    'upsert_curriculum_nodes',
    'update_exclusions',
    'create_practice',
    'create_exam',
    'create_notes_or_groups',
    'set_recommended_next',
    'request_more_context',
  ];
  return keys.some((k) => k in (json as Record<string, unknown>));
}

/**
 * Backwards compatibility: a bare V1/V2 lesson JSON pasted directly (not
 * wrapped in a bundle) is normalized into a 1-lesson bundle.
 */
export function normalizeToBundle(json: unknown): { ok: true; bundle: AutonomousBundle } | { ok: false; issues: string[] } {
  if (looksLikeBundle(json)) {
    const parsed = autonomousBundleSchema.safeParse(json);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
    }
    return { ok: true, bundle: parsed.data };
  }
  // bare lesson → 1-lesson bundle
  const parsed = lessonSchema.safeParse(json);
  if (!parsed.success) {
    const bundleAttempt = autonomousBundleSchema.safeParse(json);
    if (bundleAttempt.success) return { ok: true, bundle: bundleAttempt.data };
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  }
  const lesson = parsed.data as Lesson & { difficulty?: LessonDifficulty };
  return {
    ok: true,
    bundle: {
      bundleVersion: AUTONOMOUS_BUNDLE_VERSION,
      rationale: `Single lesson import: "${lesson.title}"`,
      create_lessons: [
        {
          ...lesson,
          refId: 'ref_1',
          difficulty: lesson.difficulty,
        },
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Human control — per-action checkbox selection
// ---------------------------------------------------------------------------

/** Mirrors every action of a bundle with an individual checkbox. All default
 *  to true (pre-checked) — the user UNchecks what they do not want. */
export type BundleSelection = {
  lessons: Record<string, boolean>; // keyed by refId
  links: Record<number, boolean>; // keyed by index in bundle.link_lessons
  curriculumNodes: Record<number, boolean>; // keyed by index
  exclusions: Record<number, boolean>; // keyed by index in bundle.update_exclusions
  practice: Record<string, boolean>; // keyed by refId/title
  exams: Record<number, boolean>;
  notesOrGroups: Record<number, boolean>;
  recommendedNext: boolean;
};

/** A fresh all-checked selection for a bundle. */
export function defaultSelection(bundle: AutonomousBundle): BundleSelection {
  const sel: BundleSelection = {
    lessons: {},
    links: {},
    curriculumNodes: {},
    exclusions: {},
    practice: {},
    exams: {},
    notesOrGroups: {},
    recommendedNext: bundle.set_recommended_next?.length ? true : false,
  };
  for (const l of bundle.create_lessons ?? []) sel.lessons[l.refId] = true;
  (bundle.link_lessons ?? []).forEach((_, i) => (sel.links[i] = true));
  (bundle.upsert_curriculum_nodes ?? []).forEach((_, i) => (sel.curriculumNodes[i] = true));
  (bundle.update_exclusions ?? []).forEach((_, i) => (sel.exclusions[i] = true));
  for (const p of bundle.create_practice ?? []) sel.practice[p.refId ?? p.title] = true;
  (bundle.create_exam ?? []).forEach((_, i) => (sel.exams[i] = true));
  (bundle.create_notes_or_groups ?? []).forEach((_, i) => (sel.notesOrGroups[i] = true));
  return sel;
}

/** True when at least one selected action exists (Apply button enabled). */
export function selectionHasActions(bundle: AutonomousBundle, sel: BundleSelection): boolean {
  const some = (rec: Record<string | number, boolean>) => Object.values(rec).some(Boolean);
  return (
    (bundle.create_lessons ?? []).some((l) => sel.lessons[l.refId]) ||
    (bundle.link_lessons ?? []).some((_, i) => sel.links[i]) ||
    (bundle.upsert_curriculum_nodes ?? []).some((_, i) => sel.curriculumNodes[i]) ||
    (bundle.update_exclusions ?? []).some((_, i) => sel.exclusions[i]) ||
    (bundle.create_practice ?? []).some((p) => sel.practice[p.refId ?? p.title]) ||
    (bundle.create_exam ?? []).some((_, i) => sel.exams[i]) ||
    (bundle.create_notes_or_groups ?? []).some((_, i) => sel.notesOrGroups[i]) ||
    (sel.recommendedNext && !!(bundle.set_recommended_next?.length))
  );
}

/** True when the bundle asks for more context instead of acting (agentic loop). */
export function bundleIsContextRequest(bundle: AutonomousBundle): boolean {
  return (bundle.request_more_context?.length ?? 0) > 0;
}

/** Count of actionable items for review-card badges. */
export function bundleActionCount(bundle: AutonomousBundle): number {
  return (
    (bundle.create_lessons?.length ?? 0) +
    (bundle.link_lessons?.length ?? 0) +
    (bundle.upsert_curriculum_nodes?.length ?? 0) +
    (bundle.update_exclusions?.length ?? 0) +
    (bundle.create_practice?.length ?? 0) +
    (bundle.create_exam?.length ?? 0) +
    (bundle.create_notes_or_groups?.length ?? 0) +
    (bundle.set_recommended_next?.length ?? 0)
  );
}
