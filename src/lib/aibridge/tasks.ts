/**
 * HANZI LAB — AIBridge task registry (expansion §1).
 *
 * Every AI task: intent template, strict Zod output schema, prompt compiler
 * (token-budgeted, embeds the learner context packet + JSON contract +
 * anti-repeat fingerprints), and a two-phase apply() that produces an undoable
 * mutation batch. Additive drafts only — no hard deletes, no direct mastery
 * mutation, ever.
 */
import { ulid } from 'ulid';
import { z } from 'zod';
import { lessonSchema } from '../lessons/schema';
import { buildGenerationSpec, LESSON_GEN_SPEC_VERSION } from '../lessons/genspec';
import { speakingPracticeSchema } from '../speech/practice';
import { DIMENSIONS } from '../domain/types';
import { autonomousBundleSchema } from './bundle-schema';
import { bundleJsonContract } from './manifest';
import type { TutorPlanRow } from '../domain/types';
import { tutorPlanSchema } from '../planner/types';
import type { TutorPlan } from '../planner/types';
import type { AiActionBatch, AiTransport, AiTaskType, CompiledBridgePrompt, LearnerContextPacket, TaskRequest } from './types';

// ---------------------------------------------------------------------------
// Task output schemas (Zod v4, strict)
// ---------------------------------------------------------------------------

export const examItemSchema = z.object({
  kind: z.enum(['mcq', 'cloze', 'sentence-order', 'listening', 'translation', 'grammar-correction']),
  id: z.string().min(1),
  section: z.enum(['listening', 'reading', 'writing', 'tones']),
  prompt: z.string().min(1),
  promptHanzi: z.string().optional(),
  options: z.array(z.string()).optional(),
  answer: z.string().min(1),
  accepted: z.array(z.string()).optional(),
  explanation: z.string().min(1),
  dimension: z.enum(DIMENSIONS as unknown as [string, ...string[]]),
});

export const dynamicExamSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  blueprint: z.enum(['hsk-mock', 'weakness-checkpoint', 'module-checkpoint']),
  hskTrack: z.enum(['2', '3', '26']),
  level: z.number().int().min(1).max(9),
  pinyinRule: z.enum(['full', 'reading-only', 'writing-blanks-only', 'none']),
  timeLimitMinutes: z.number().int().min(5).max(180),
  items: z.array(examItemSchema).min(8).max(40),
  integrity: z
    .object({
      novelItemsRatio: z.number().min(0).max(1).optional(),
      priorFingerprints: z.array(z.string()).optional(),
    })
    .optional(),
});

export const curriculumModuleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  rationale: z.string().min(1),
  lessons: z
    .array(
      z.object({
        order: z.number().int().min(1),
        title: z.string().min(1),
        words: z.array(z.string()).min(1).max(12),
        grammar: z.array(z.string()).max(4),
        prerequisites: z.array(z.string()).optional(),
        sourceLessonIds: z.array(z.string()).optional(),
      }),
    )
    .min(3)
    .max(5),
  capstoneExamTrigger: z.string().optional(),
});

export const curriculumGroupingSchema = z.object({
  modules: z.array(curriculumModuleSchema).min(1).max(12),
  ungroupedItems: z.array(z.string()).optional(),
  rationale: z.string().min(1),
});

export const exerciseFeedbackSchema = z.object({
  overall: z.enum(['strong', 'adequate', 'needs-work']),
  checks: z
    .array(
      z.object({
        id: z.enum(['order', 'connectors', 'register', 'vocab', 'natural']),
        label: z.string().min(1),
        verdict: z.enum(['ok', 'issue']),
        note: z.string().min(1),
      }),
    )
    .min(3),
  naturalRewrite: z.string().optional(),
  errorClasses: z.array(z.enum(['word-order', 'connector', 'tone', 'register', 'vocab'])).optional(),
});

export const noteExtractionSchema = z.object({
  extractions: z
    .array(
      z.object({
        value: z.string().min(1),
        kind: z.enum(['word', 'character', 'grammar']),
        pinyin: z.string().optional(),
        meaning: z.string().optional(),
        confidence: z.number().min(0).max(1),
        reason: z.string().optional(),
      }),
    )
    .min(1)
    .max(200),
});

// ---------------------------------------------------------------------------
// Structure-formula pass — five new task schemas
// ---------------------------------------------------------------------------

/** 'passage-analysis' — sentence translations + spanned grammar structures + vocab notes for one reading passage. */
export const passageAnalysisSchema = z.object({
  /** echo of the task parameter, so the artifact is self-contained on apply */
  passageId: z.string().min(1).optional(),
  sentenceTranslations: z
    .array(
      z.object({
        zh: z.string().min(1),
        en: z.string().min(1),
      }),
    )
    .min(1)
    .max(80),
  grammarStructures: z
    .array(
      z.object({
        pattern: z.string().min(1),
        /** char-index ranges into the passage text (start inclusive, end exclusive) */
        spans: z
          .array(
            z.object({
              start: z.number().int().min(0),
              end: z.number().int().min(0),
            }),
          )
          .min(1)
          .max(24),
        explanation: z.string().min(1),
      }),
    )
    .max(16),
  vocabNotes: z
    .array(
      z.object({
        word: z.string().min(1),
        note: z.string().min(1),
      }),
    )
    .max(60),
  generatedAt: z.number().int().default(() => Date.now()),
});

/** 'word-enrichment' — deep usage guidance for ONE word (usage, synonyms, collocations, mistakes, examples). */
export const wordEnrichmentSchema = z.object({
  /** echo of the task parameter, so the artifact is self-contained on apply */
  word: z.string().min(1).optional(),
  usageGuide: z.string().min(1),
  synonymComparison: z
    .object({
      focus: z.string().min(1),
      pairs: z
        .array(
          z.object({
            a: z.string().min(1),
            b: z.string().min(1),
            whenToUse: z.string().min(1),
          }),
        )
        .min(1)
        .max(10),
    })
    .optional(),
  collocations: z.array(z.string().min(1)).max(30).optional(),
  commonMistakes: z
    .array(
      z.object({
        wrong: z.string().min(1),
        right: z.string().min(1),
        why: z.string().min(1),
      }),
    )
    .max(12)
    .optional(),
  personalizedExamples: z
    .array(
      z.object({
        zh: z.string().min(1),
        pinyin: z.string().optional(),
        en: z.string().optional(),
      }),
    )
    .max(12)
    .optional(),
});

/** 'hsk-assignment' — lessonPlan sub-shape ({title, focus, outline}). */
export const hskLessonPlanSchema = z.object({
  title: z.string().min(1),
  focus: z.string().min(1),
  outline: z.array(z.string().min(1)).min(1).max(10),
});

/** 'hsk-assignment' — the next exact study step with material to run it. */
export const hskAssignmentSchema = z
  .object({
    hskLevel: z.number().int().min(1).max(9),
    unitTopic: z.string().min(1),
    rationale: z.string().min(1),
    structures: z
      .array(
        z.object({
          pattern: z.string().min(1),
          note: z.string().optional(),
        }),
      )
      .min(2)
      .max(3),
    vocabulary: z
      .array(
        z.object({
          word: z.string().min(1),
          pinyin: z.string().optional(),
          meaning: z.string().optional(),
        }),
      )
      .min(6)
      .max(10),
    textbookRef: z.string().optional(),
    lesson: lessonSchema.optional(),
    lessonPlan: hskLessonPlanSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.lesson && !v.lessonPlan) {
      ctx.addIssue({
        code: 'custom',
        path: ['lesson'],
        message:
          'Provide either "lesson" (a full lessonSchema object) or "lessonPlan" ({title, focus, outline}) — at least one of the two is REQUIRED.',
      });
    }
  });

/** 'notes-organize' — group note items + optional additive per-note enrichments. */
export const notesOrganizeSchema = z.object({
  groups: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        itemKeys: z.array(z.string().min(1)).min(1).max(200),
      }),
    )
    .min(1)
    .max(24),
  noteEnrichments: z
    .array(
      z.object({
        noteId: z.string().min(1),
        markdownAppend: z.string().min(1),
      }),
    )
    .max(50)
    .optional(),
});

/** 'note-lesson' — a full lesson built from the learner's notes (the lesson contract, unchanged). */
export const noteLessonSchema = lessonSchema;

/** 'tutor-plan' (V4 planner pass) — a validated TutorPlan: the interpretation
 *  of a raw learner request (intent/depth/destination/topic keys/…). Staging
 *  it lets the learner inspect the interpretation before any lesson is built
 *  from it; apply persists it to db.tutorPlans (status 'interpreted'). */
export const tutorPlanTaskSchema = tutorPlanSchema;

// ---------------------------------------------------------------------------
// V5.8 relay-pass schemas — the hanzi.plan.v1 WRITE ops (§1.9)
// ---------------------------------------------------------------------------

/** 'passage' — a reader passage staged by create_passage. Text is re-segmented
 *  at apply time by the same analyzePassage the composer uses. */
export const relayPassageSchema = z.object({
  title: z.string().trim().max(160).default('Relay passage'),
  text: z.string().trim().min(1).max(4000),
  source: z.enum(['paste', 'note', 'ocr', 'file']).default('paste'),
});

/** 'lesson-link' — one persistent lesson relation (link_lessons op). */
export const relayLessonLinkSchema = z.object({
  fromLessonId: z.string().min(1).max(80),
  toLessonId: z.string().min(1).max(80),
  relation: z.enum([
    'prerequisite',
    'builds-on',
    'continues',
    'contrasts-with',
    'explains',
    'uses-vocabulary',
    'teaches-grammar',
    'example-of',
    'related-to',
    'review-of',
  ]),
  note: z.string().max(400).optional(),
});

/** 'ask-human' — the relay asks the learner one clarifying question. */
export const relayAskHumanSchema = z.object({
  question: z.string().trim().min(1).max(600),
  context: z.string().trim().max(1200).optional(),
});

export const TASK_SCHEMAS: Record<AiTaskType, z.ZodTypeAny> = {
  lesson: lessonSchema,
  // 'lesson-v2' shares the ONE unified lesson contract: the optional `version`
  // field accepts version-2 payloads, so both aliases validate identically.
  'lesson-v2': lessonSchema,
  'dynamic-exam': dynamicExamSchema,
  'curriculum-grouping': curriculumGroupingSchema,
  'exercise-feedback': exerciseFeedbackSchema,
  'note-extractions': noteExtractionSchema,
  'speaking-practice': speakingPracticeSchema,
  'passage-analysis': passageAnalysisSchema,
  'word-enrichment': wordEnrichmentSchema,
  'hsk-assignment': hskAssignmentSchema,
  'notes-organize': notesOrganizeSchema,
  'note-lesson': noteLessonSchema,
  'autonomous-bundle': autonomousBundleSchema,
  // V4 planner + V5.8 relay-pass task contracts
  'tutor-plan': tutorPlanTaskSchema,
  passage: relayPassageSchema,
  'lesson-link': relayLessonLinkSchema,
  'ask-human': relayAskHumanSchema,
};

export function parseTaskArtifact(task: AiTaskType, input: unknown): { ok: boolean; data?: unknown; issues: string[] } {
  const schema = TASK_SCHEMAS[task];
  const res = schema.safeParse(input);
  if (!res.success) {
    return { ok: false, issues: res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  }
  return { ok: true, data: res.data, issues: [] };
}

// ---------------------------------------------------------------------------
// JSON schema block embedded in every manual prompt
// ---------------------------------------------------------------------------

export function jsonContractFor(task: AiTaskType): string {
  switch (task) {
    case 'lesson':
    case 'lesson-v2':
      // THE single versioned generation contract (lib/lessons/genspec.ts) —
      // shared with /api/ai/generate and the session handoff. Never a second copy.
      return buildGenerationSpec();
    case 'dynamic-exam':
      return `Return ONLY one JSON object:
{ "id": string, "title": string, "blueprint": "hsk-mock"|"weakness-checkpoint"|"module-checkpoint",
  "hskTrack": "2"|"3"|"26", "level": number(1..9),
  "pinyinRule": "full"|"reading-only"|"writing-blanks-only"|"none",
  "timeLimitMinutes": number, "items": [ { "kind": "mcq"|"cloze"|"sentence-order"|"listening"|"translation"|"grammar-correction",
    "id": string, "section": "listening"|"reading"|"writing"|"tones", "prompt": string, "promptHanzi"?: string,
    "options"?: string[], "answer": string, "accepted"?: string[], "explanation": string,
    "dimension": one of overall|recognition|meaning|pinyin|tones|listening|pronunciation|handwriting|reading|grammar|production } ] }
Constraints: 8-40 items across sections; NO reuse of the prior test sentences listed in the context — 100% novel sentences, distractors and contexts; pinyin in items must respect pinyinRule.`;
    case 'curriculum-grouping':
      return `Return ONLY one JSON object:
{ "modules": [ { "id": string, "title": string, "rationale": string,
    "lessons": [ { "order": number, "title": string, "words": string[] (5-8), "grammar": string[] (1-2), "prerequisites"?: string[] } ] (3-5 lessons),
    "capstoneExamTrigger"?: string } ],
  "ungroupedItems"?: string[], "rationale": string }
Constraints: only use vocabulary/grammar from the provided pool; every module explains why items belong together.`;
    case 'exercise-feedback':
      return `Return ONLY one JSON object:
{ "overall": "strong"|"adequate"|"needs-work",
  "checks": [ { "id": "order"|"connectors"|"register"|"vocab"|"natural", "label": string, "verdict": "ok"|"issue", "note": string } ],
  "naturalRewrite"?: string, "errorClasses"?: ("word-order"|"connector"|"tone"|"register"|"vocab")[] }
The feedback PROPOSES — it never mutates learner mastery.`;
    case 'note-extractions':
      return `Return ONLY one JSON object:
{ "extractions": [ { "value": string (the exact hanzi), "kind": "word"|"character"|"grammar", "pinyin"?: string, "meaning"?: string, "confidence": number 0..1, "reason"?: string } ] }
Constraints: values must appear verbatim in the provided source text; confidence honest.`;
    case 'speaking-practice':
      return `Return ONLY one JSON object:
{ "id": string, "schemaVersion": 1, "title": string, "level": string,
  "prompt": string (English situational instruction telling the learner WHAT to say),
  "chinese": string (ONE natural spoken sentence, 6-16 characters, conversational register),
  "pinyin": string (the same sentence with tone-marked pinyin, char-for-char),
  "translation": string (natural English translation),
  "vocabularyNotes": [ { "word": string, "pinyin"?: string, "meaning": string, "note"?: string } ] (1-6 items),
  "toneFocus": string[] (1-4 items, e.g. "3-3 sandhi", "half-third tone before 4th", "neutral tone on 吗"),
  "grammarFocus"?: string[] (≤3),
  "followUps"?: [ { "chinese": string, "pinyin": string, "translation": string } ] (≤2),
  "dimension": "pronunciation"|"tones"|"production",
  "source": "ai-generated", "createdAt": number (ms) }
Constraints: the sentence MUST use the target vocabulary/grammar from the learner context where given, plus only words the learner already knows; ONE sentence, spoken register; pinyin syllables match the hanzi exactly; toneFocus names concrete, checkable tone behaviour in THIS sentence.`;
    case 'passage-analysis':
      return `Return ONLY one JSON object:
{ "sentenceTranslations": [ { "zh": string (the exact sentence from the passage), "en": string (natural English translation) } ] (min 1),
  "grammarStructures": [ { "pattern": string (the structure, e.g. "对…来说"),
    "spans": [ { "start": int, "end": int } ] (char-index ranges into the PASSAGE text; start inclusive, end exclusive, JS slice semantics),
    "explanation": string (what the structure contributes here) } ],
  "vocabNotes": [ { "word": string, "note": string } ],
  "passageId"?: string (echo the passage id from the task parameters),
  "generatedAt"?: number (epoch ms — defaults to now) }
Constraints: every "zh" sentence must appear VERBATIM in the provided passage; span indices must point at characters of that exact structure inside the passage; grammar structures must actually occur at their spans; vocabNotes cover only words that appear in the passage; explanations suit the learner's stated level.`;
    case 'word-enrichment':
      return `Return ONLY one JSON object:
{ "word"?: string (the enriched word — echo the task parameter),
  "usageGuide": string (how to actually USE this word: register, typical subjects/objects, aspect behaviour 着/了/过, negation, separability if a 离合词),
  "synonymComparison"?: { "focus": string, "pairs": [ { "a": string, "b": string, "whenToUse": string } ] },
  "collocations"?: string[] (real collocations, each with a short gloss),
  "commonMistakes"?: [ { "wrong": string, "right": string, "why": string } ],
  "personalizedExamples"?: [ { "zh": string, "pinyin"?: string, "en"?: string } ] (reuse the learner's known vocabulary and life context from the packet) }
Constraints: every claim must be defensible modern-Mandarin usage; when a rule is context- or register-dependent, SAY so explicitly instead of papering over; wrong/right pairs must be real learner errors; examples must be within the learner's stated level.`;
    case 'hsk-assignment':
      return `Return ONLY one JSON object:
{ "hskLevel": number (1..9), "unitTopic": string, "rationale": string (WHY this exact step now — grounded in the HSK readiness + verified knowledge in the context packet),
  "structures": [ { "pattern": string, "note"?: string } ] (exactly 2-3 REUSABLE grammar structures for this unit),
  "vocabulary": [ { "word": string, "pinyin"?: string, "meaning"?: string } ] (6-10 words NEW to the learner),
  "textbookRef"?: string,
  "lesson"?: <a FULL lesson object obeying the LESSON SUB-CONTRACT below> OR "lessonPlan"?: { "title": string, "focus": string, "outline": string[] } — at least ONE of the two is REQUIRED }
Constraints: pick hskLevel from the learner's readiness line and verified knowledge, never by guesswork; NEVER assign structures the DO-NOT-RETEACH exclusion list marks mastered; rationale names the evidence (coverage %, mastered counts, weak items); structures come from the priority sources (aspect/state particles 着 了 过 起来 下去 · frames 对…来说 当…的时候 把 被 连…都 除了…以外 · connectors 更 越…越 既然…就 不管…都 之所以…是因为 虽然…但是 · daily-life/technical usage patterns).

LESSON SUB-CONTRACT (only if you include "lesson"):
${buildGenerationSpec()}`;
    case 'notes-organize':
      return `Return ONLY one JSON object:
{ "groups": [ { "name": string, "description"?: string, "itemKeys": string[] (the EXACT note/item keys that belong in this group) } ] (min 1),
  "noteEnrichments"?: [ { "noteId": string (an existing note id from the task parameters), "markdownAppend": string (a markdown block APPENDED to that note's body) } ] }
Constraints: every itemKey/noteId must come from the provided note list — never invent ids; an item appears in at most one group; markdownAppend is ADDITIVE (never replaces content), ≤ ~30 lines, and correct for the note's actual content; group names follow a consistent scheme (topic/structure/level).`;
    case 'note-lesson':
      return `${buildGenerationSpec()}

NOTES-SOURCE ADDENDUM: this lesson is built FROM the learner's notes (excerpts in the LEARNER CONTEXT PACKET). Use their actual examples, words and grammar observations as source material; the STRUCTURE-FIRST, DO-NOT-RETEACH and MANDATORY LESSON SECTIONS contracts above still apply unchanged; prefer structures that appear repeatedly across their notes.`;
    case 'autonomous-bundle':
      // The full capability manifest + bundle JSON contract is compiled by
      // lib/aibridge/manifest.ts (one source of truth) — see
      // CAPABILITY_MANIFEST + bundleJsonContract().
      return bundleJsonContract();
    case 'tutor-plan':
      return `Return ONLY one JSON object — a TutorPlan (the interpretation of the learner request in the task parameters):
{ "schemaVersion": 1,
  "intent": one of [vocab-question | grammar-explanation | synonym-comparison | pronunciation-question | translation | sentence-correction | source-analysis | general-question | quick-practice | targeted-revision | single-lesson | masterclass | chapter | curriculum-plan | continue-previous | conversation-practice | mixed-language],
  "teachingMode": one of [auto | concise | masterclass | comparison | practical-examples | conversation | technical | writing-clinic | pronunciation | source-based],
  "depth": one of [quick-answer | explanation | activity | lesson | multi-lesson | chapter],
  "objective": string (one sentence: what the learner will be able to DO),
  "rationale": string (why this depth/format — shown to the learner),
  "topicKeys": string[] (1-12 — the actual words/structures/topics from the request),
  "targetVocab": [ { "word": string, "pinyin": string, "meaning": string } ] (max 24),
  "grammarStructures": string[] (max 12, pattern names like "对…来说 frame"),
  "relevantKnowledge": [ { "type": "character"|"word"|"grammar"|"lesson"|"chapter", "key": string, "why": string } ] (max 12),
  "curriculumDestination": { "placement": "inline"|"library"|"new-chapter", "newChapterTitle"?: string, "chapterId"?: string, "sectionId"?: string },
  "prerequisiteLessonIds": string[] (max 12), "continuationOf": string[] (max 6, lesson ids only from the packet),
  "avoidReteaching": string[] (max 60 — echo the known/mastered material from the packet),
  "presentationHints": one or more of [core-intuition | grammar-rule | word-definition | vocab-cards | character-anatomy | word-order-formula | word-order-transformer | contrast-table | common-mistakes | worked-example | annotated-sentence | segmentation-view | char-family | collocations | separable-verb | synonym-comparison | sentence-tree | morph-transforms | dialogue | mini-story | passage | bilingual-paragraph | comprehension-questions | exercise | flow-diagram | timeline | expandable-comparison | tabbed-explanation | concept-map | draggable-order | char-sequence-demo | tone-contour | handwriting-exercise | reference-audio | knowledge-link] (max 12),
  "practiceModalities": one or more of [mcq | cloze | sentence-order | translation | grammar-correction | free-writing | listening | speaking | handwriting | tone-discrimination] (max 10),
  "dimensions": one or more of [overall | recognition | meaning | pinyin | tones | listening | pronunciation | handwriting | reading | grammar | production] (max 6),
  "practiceSpecs": [ { "kind": "weak-vocab"|"mistakes"|"tones"|"grammar"|"mixed-review"|"production"|"listening"|"reading"|"handwriting", "title": string, "length": number 3-40, "focusKeys"?: string[] } ] (max 4 — only when depth === "activity" or the intent is revision),
  "chapterOutline": [ { "title": string, "summary": string, "objectives": string[] (max 6), "targetVocab": string[] (max 16), "grammarStructures": string[] (max 6) } ] (2-12 sections — ONLY when depth === "chapter") }
Constraints: interpret honestly — a narrow question is NEVER a full lesson (depth "explanation"/"quick-answer", placement "inline"); pick topicKeys from the actual Chinese words/English topic terms in the request; avoidReteaching echoes the packet exclusion lists; chapterOutline is REQUIRED when depth === "chapter"; never invent lesson ids — continuationOf uses only packet ids.`;
    case 'passage':
      return `Return ONLY one JSON object: { "title": string (max 160 chars), "text": string (simplified Chinese, 1..4000 chars) } — a reading passage for the learner's level. Plain prose, no markdown.`;
    case 'lesson-link':
      return `Return ONLY one JSON object: { "fromLessonId": string, "toLessonId": string, "relation": one of [prerequisite|builds-on|continues|contrasts-with|explains|uses-vocabulary|teaches-grammar|example-of|related-to|review-of], "note"?: string } — lesson ids come from the learner context packet only.`;
    case 'ask-human':
      return `Return ONLY one JSON object: { "question": string (1..1000 chars, ask the learner directly), "context"?: string } — used when you need a human decision before continuing.`;
  }
}

// ---------------------------------------------------------------------------
// Prompt compilers (manual Mode A + API user prompts share these)
// ---------------------------------------------------------------------------

export function contextPacketLines(ctx: LearnerContextPacket): string[] {
  const lines: string[] = [];
  lines.push(`- Learner level: ${ctx.level ?? 'intermediate-low'}`);
  if (ctx.hskTrack) lines.push(`- Syllabus track: ${ctx.hskTrack === '2' ? 'HSK 2.0' : ctx.hskTrack === '3' ? 'HSK 3.0' : 'HSK 2026 syllabus'}`);
  if (ctx.knownVocab?.length) {
    // actual items with states — the AI knows WHICH words are known (repair §2)
    lines.push(`- Known vocabulary (${ctx.knownVocab.length} shown, state + meaning):`);
    lines.push(`  ${ctx.knownVocab.slice(0, 150).map((v) => `${v.word}${v.state ? `[${v.state}]` : ''}${v.meaning ? `=${v.meaning.slice(0, 40)}` : ''}`).join('、')}`);
  } else if (ctx.knownVocabCount !== undefined) {
    lines.push(`- Tracked vocabulary size: ${ctx.knownVocabCount}`);
  }
  if (ctx.weakItems?.length) lines.push(`- Weak items (prioritize): ${ctx.weakItems.slice(0, 24).map((w) => `${w.word}${w.meaning ? `(${w.meaning.slice(0, 30)}:${w.dimension}:${w.state})` : `(${w.dimension}:${w.state})`}`).join('、')}`);
  if (ctx.recentMistakes?.length) lines.push(`- Recent mistakes: ${ctx.recentMistakes.slice(0, 10).map((m) => `Q:${m.prompt} learner:${m.response || '(blank)'} expected:${m.expected}`).join(' | ')}`);
  if (ctx.grammarTargets?.length) lines.push(`- Grammar targets: ${ctx.grammarTargets.join('; ')}`);
  if (ctx.priorLessonSummaries?.length) {
    lines.push('- Already-generated lessons (DO NOT duplicate their targets/content):');
    for (const p of ctx.priorLessonSummaries.slice(0, 8)) {
      lines.push(`  · "${p.title}" — targets: ${p.targets.slice(0, 12).join('、')}`);
    }
  }
  if (ctx.textbookCitations?.length) lines.push(`- Textbook progress (stay synced): ${ctx.textbookCitations.slice(0, 6).join('; ')}`);
  if (ctx.noteExcerpts?.length) lines.push(`- Learner notes: ${ctx.noteExcerpts.slice(0, 6).join(' | ')}`);
  if (ctx.effectivenessSummary) lines.push(`- Effectiveness snapshot: ${ctx.effectivenessSummary}`);
  if (ctx.hskReadiness) lines.push(`- HSK readiness: ${ctx.hskReadiness}`);
  if (ctx.masteredGrammar?.length) {
    lines.push(`- DO-NOT-RETEACH — already-known/mastered grammar structures (exclusion list):`);
    lines.push(`  ${ctx.masteredGrammar.slice(0, 40).join('、')}`);
  }
  if (ctx.focus) lines.push(`- Requested focus: ${ctx.focus}`);
  return lines;
}

export function compileBridgePrompt(req: TaskRequest): CompiledBridgePrompt {
  const lines: string[] = [];
  lines.push(`You are the curriculum engine for HANZI LAB. Task: ${req.intent}.`);
  lines.push('');
  lines.push('## LEARNER CONTEXT PACKET (versioned, compressed)');
  lines.push(...contextPacketLines(req.context));
  if (req.context.priorArtifactFingerprints?.length) {
    lines.push('');
    lines.push('## PRIOR ARTIFACT FINGERPRINTS (DO NOT REPEAT)');
    lines.push(`These are hashes of previously generated items — generate 100% novel content, never reuse these sentences/distractors: ${req.context.priorArtifactFingerprints.slice(0, 12).join(', ')}`);
  }
  if (req.params && Object.keys(req.params).length) {
    lines.push('');
    lines.push('## TASK PARAMETERS');
    for (const [k, v] of Object.entries(req.params)) lines.push(`- ${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
  }
  // Structure-formula pass: lesson-family tasks carry the learner's explicit
  // DO-NOT-RETEACH exclusion list right next to the structure-first contract
  // (which lives in the OUTPUT CONTRACT section — one source of truth).
  if (req.task === 'lesson' || req.task === 'note-lesson') {
    lines.push('');
    lines.push('## DO-NOT-RETEACH EXCLUSION LIST (this learner, from the context packet)');
    const mastered = req.context.masteredGrammar ?? [];
    const knownWords = (req.context.knownVocab ?? [])
      .filter((v) => v.state === 'mastered' || v.state === 'familiar')
      .map((v) => v.word);
    lines.push(
      mastered.length
        ? `- Mastered grammar structures (NEVER re-teach as the lesson objective): ${mastered.slice(0, 40).join('、')}`
        : '- No mastered grammar structures recorded yet — choose the most useful next structure.',
    );
    if (knownWords.length) {
      lines.push(`- Verified-known words (NOT teaching targets; may scaffold examples): ${knownWords.slice(0, 80).join('、')}`);
    }
    lines.push('- The OUTPUT CONTRACT below spells out the full DO-NOT-RETEACH exclusion contract and the STRUCTURE-FIRST REQUIREMENT.');
  }
  // V4 planner pass: the tutor-plan prompt carries the raw learner request
  // front and center so the interpreter sees exactly what was typed.
  if (req.task === 'tutor-plan') {
    const raw = typeof req.params?.request === 'string' ? (req.params.request as string) : '';
    lines.push('');
    lines.push('## RAW LEARNER REQUEST');
    lines.push('"""');
    lines.push(raw || '(see TASK PARAMETERS — the request to interpret)');
    lines.push('"""');
    lines.push('Interpret the request above into the TutorPlan OUTPUT CONTRACT below. Extract the Chinese runs and English topic terms, pick the intent honestly (a narrow question is NEVER a full lesson), and respect the DO-NOT-RETEACH exclusion lists in the packet.');
  }
  lines.push('');
  lines.push('## OUTPUT CONTRACT');
  lines.push(jsonContractFor(req.task));
  lines.push('');
  lines.push('Generate the artifact now. Return ONLY the JSON object.');
  const prompt = lines.join('\n');
  return { task: req.task, prompt, estimatedTokens: Math.ceil(prompt.length / 4) };
}

/** Fingerprint an artifact (used for novelty enforcement across sessions). */
export async function fingerprintArtifact(artifact: unknown): Promise<string> {
  const json = JSON.stringify(artifact);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Diff builders (human-readable preview for the staged changeset)
// ---------------------------------------------------------------------------

export function diffForTask(task: AiTaskType, artifact: unknown): { summary: string; additions: string[]; changes: string[]; deletions: string[] } {
  switch (task) {
      case 'tutor-plan': {
        const a = artifact as { intent?: string; teachingMode?: string; topicKeys?: string[] };
        return {
          summary: `TutorPlan — intent: ${a.intent ?? 'unknown'}${a.teachingMode ? ` · mode ${a.teachingMode}` : ''}`,
          additions: (a.topicKeys ?? []).slice(0, 6).map((k) => `+ topic ${k}`),
          changes: [],
          deletions: [],
        };
      }
      case 'passage': {
        const a = artifact as { title?: string; text: string; source?: string };
        return {
          summary: `Reading passage “${a.title ?? 'Relay passage'}” — ${a.text.length} chars (source ${a.source ?? 'paste'})`,
          additions: [
            `+1 passage (${a.text.length} chars, auto-segmented into sentences on apply)`,
            `Opens with: ${a.text.slice(0, 60)}${a.text.length > 60 ? '…' : ''}`,
          ],
          changes: [],
          deletions: [],
        };
      }
      case 'lesson-link': {
        const a = artifact as { fromLessonId: string; toLessonId: string; relation: string; note?: string };
        return {
          summary: `Link ${a.fromLessonId} →(${a.relation})→ ${a.toLessonId}`,
          additions: a.note ? [`+ note: ${a.note.slice(0, 60)}`] : [],
          changes: [],
          deletions: [],
        };
      }
      case 'ask-human': {
        const a = artifact as { question: string; context?: string };
        return {
          summary: `Ask human — ${a.question.slice(0, 60)}`,
          additions: a.context ? [`+ context: ${a.context.slice(0, 60)}`] : [],
          changes: [],
          deletions: [],
        };
      }
    case 'lesson':
    case 'lesson-v2': {
      const a = artifact as { title: string; blocks: unknown[]; targetVocab?: unknown[] };
      return {
        summary: `Draft lesson "${a.title}" — ${a.blocks?.length ?? 0} blocks`,
        additions: [
          `+1 draft lesson (${a.blocks?.length ?? 0} blocks, ${(a.targetVocab?.length ?? 0)} target vocab)`,
          `Blocks: ${(a.blocks ?? []).map((b) => (b as { type: string }).type).join(', ')}`,
        ],
        changes: [],
        deletions: [],
      };
    }
    case 'dynamic-exam': {
      const a = artifact as { title: string; items: unknown[]; blueprint: string; level: number };
      return {
        summary: `Draft exam "${a.title}" — ${a.items.length} items (${a.blueprint}, L${a.level})`,
        additions: [`+1 draft exam (${a.items.length} novel items)`, `Sections: ${[...new Set(a.items.map((i) => (i as { section: string }).section))].join(', ')}`],
        changes: [],
        deletions: [],
      };
    }
    case 'curriculum-grouping': {
      const a = artifact as { modules: { title: string; lessons: unknown[]; rationale: string }[] };
      return {
        summary: `${a.modules.length} proposed modules`,
        additions: a.modules.map((m) => `+ module "${m.title}" — ${m.lessons.length} lessons · ${m.rationale.slice(0, 80)}`),
        changes: [],
        deletions: [],
      };
    }
    case 'exercise-feedback': {
      const a = artifact as { overall: string; checks: { id: string; verdict: string }[] };
      return {
        summary: `Advisory feedback (${a.overall})`,
        additions: a.checks.filter((c) => c.verdict === 'issue').map((c) => `! ${c.id}: issue`),
        changes: [],
        deletions: [],
      };
    }
    case 'note-extractions': {
      const a = artifact as { extractions: { value: string; kind: string; confidence: number }[] };
      return {
        summary: `${a.extractions.length} proposed extractions`,
        additions: a.extractions.slice(0, 12).map((e) => `+ ${e.kind} ${e.value} (${Math.round(e.confidence * 100)}%)`),
        changes: [],
        deletions: [],
      };
    }
    case 'speaking-practice': {
      const a = artifact as { title: string; chinese: string; toneFocus: string[] };
      return {
        summary: `Speaking drill "${a.title}" — ${a.chinese.slice(0, 24)}…`,
        additions: [
          `+1 speaking drill (dimension: pronunciation/tones/production)`,
          `Sentence: ${a.chinese}`,
          `Tone focus: ${a.toneFocus.join('、')}`,
        ],
        changes: [],
        deletions: [],
      };
    }
    case 'passage-analysis': {
      const a = artifact as {
        passageId?: string;
        sentenceTranslations: unknown[];
        grammarStructures: { pattern: string }[];
        vocabNotes: { word: string }[];
      };
      return {
        summary: `Passage analysis${a.passageId ? ` (${a.passageId})` : ''} — ${a.sentenceTranslations.length} sentences, ${a.grammarStructures.length} structures, ${a.vocabNotes.length} vocab notes`,
        additions: [
          `+ ${a.sentenceTranslations.length} sentence translations`,
          ...a.grammarStructures.slice(0, 6).map((g) => `+ structure ${g.pattern} (spanned into the passage)`),
          ...a.vocabNotes.slice(0, 6).map((v) => `+ vocab note ${v.word}`),
        ],
        changes: [],
        deletions: [],
      };
    }
    case 'word-enrichment': {
      const a = artifact as {
        word?: string;
        usageGuide: string;
        collocations?: string[];
        commonMistakes?: { wrong: string; right: string }[];
        personalizedExamples?: unknown[];
      };
      return {
        summary: `Word enrichment — ${a.word ?? '(unspecified word)'}: usage guide + ${a.collocations?.length ?? 0} collocations`,
        additions: [
          `+1 usage guide${a.word ? ` for ${a.word}` : ''}`,
          ...(a.collocations ?? []).slice(0, 6).map((c) => `+ collocation ${c}`),
          ...(a.commonMistakes ?? []).slice(0, 6).map((m) => `+ mistake contrast ${m.wrong} → ${m.right}`),
          ...(a.personalizedExamples?.length ? [`+ ${a.personalizedExamples.length} personalized examples`] : []),
        ],
        changes: [],
        deletions: [],
      };
    }
    case 'hsk-assignment': {
      const a = artifact as {
        hskLevel: number;
        unitTopic: string;
        structures: { pattern: string }[];
        vocabulary: { word: string }[];
        lesson?: unknown;
        lessonPlan?: { title: string };
      };
      return {
        summary: `HSK assignment — L${a.hskLevel} "${a.unitTopic}" (${a.structures.length} structures, ${a.vocabulary.length} words)`,
        additions: [
          `+ next-step assignment for HSK L${a.hskLevel}: ${a.unitTopic}`,
          ...a.structures.map((s) => `+ structure ${s.pattern}`),
          ...a.vocabulary.slice(0, 10).map((v) => `+ word ${v.word}`),
          a.lesson ? '+1 full lesson attached (staged as a draft lesson row)' : a.lessonPlan ? `+ lesson plan "${a.lessonPlan.title}"` : '',
        ].filter(Boolean),
        changes: [],
        deletions: [],
      };
    }
    case 'notes-organize': {
      const a = artifact as {
        groups: { name: string; itemKeys: string[] }[];
        noteEnrichments?: { noteId: string; markdownAppend: string }[];
      };
      const totalItems = a.groups.reduce((n, g) => n + g.itemKeys.length, 0);
      return {
        summary: `Notes organization — ${a.groups.length} groups over ${totalItems} items`,
        additions: a.groups.map((g) => `+ group "${g.name}" (${g.itemKeys.length} items)`),
        changes: (a.noteEnrichments ?? []).map(
          (e) => `~ note ${e.noteId}: body +${e.markdownAppend.length} chars enrichment (additive append)`,
        ),
        deletions: [],
      };
    }
    case 'note-lesson': {
      const a = artifact as { title: string; blocks: unknown[]; targetVocab?: unknown[] };
      return {
        summary: `Note-derived draft lesson "${a.title}" — ${a.blocks?.length ?? 0} blocks`,
        additions: [
          `+1 note-derived draft lesson (${a.blocks?.length ?? 0} blocks, ${a.targetVocab?.length ?? 0} target vocab)`,
          `Blocks: ${(a.blocks ?? []).map((b) => (b as { type: string }).type).join(', ')}`,
        ],
        changes: [],
        deletions: [],
      };
    }
    case 'autonomous-bundle': {
      const a = artifact as {
        rationale?: string;
        create_lessons?: { title: string; difficulty?: string }[];
        link_lessons?: unknown[];
        update_exclusions?: { action: string; key: string }[];
        create_practice?: unknown[];
        create_exam?: unknown[];
        create_notes_or_groups?: unknown[];
        request_more_context?: unknown[];
      };
      if (a.request_more_context?.length) {
        return {
          summary: `Context request — ${a.request_more_context.length} fetch(es) before generating`,
          additions: a.request_more_context.map((r) => `? ${(r as { fetch: string }).fetch}`),
          changes: [],
          deletions: [],
        };
      }
      return {
        summary: `Autonomous bundle — ${a.create_lessons?.length ?? 0} lesson(s), ${a.link_lessons?.length ?? 0} link(s), ${a.update_exclusions?.length ?? 0} exclusion update(s)`,
        additions: [
          ...(a.create_lessons ?? []).map((l) => `+ lesson "${l.title}"${l.difficulty ? ` (${l.difficulty})` : ''}`),
          ...(a.link_lessons?.length ? [`+ ${a.link_lessons.length} network edge(s)`] : []),
          ...(a.update_exclusions ?? []).map((e) => `${e.action === 'add' ? '+' : '−'} exclusion ${e.key}`),
          ...(a.create_practice?.length ? [`+ ${a.create_practice.length} practice drill(s)`] : []),
          ...(a.create_exam?.length ? [`+ ${a.create_exam.length} exam(s)`] : []),
          ...(a.create_notes_or_groups?.length ? [`+ ${a.create_notes_or_groups.length} note(s)/group(s)`] : []),
        ],
        changes: [],
        deletions: [],
      };
    }
  }
}

export const TUTOR_PLAN_INTENT = 'Interpret the learner\u2019s raw request into a TutorPlan learning plan';

export type ApplyTutorPlanResult = {
  ok: boolean;
  /** the undoable action batch (persisted to db.aiActions) */
  batch?: AiActionBatch;
  /** id of the persisted TutorPlanRow */
  planId?: string;
  error?: string;
  issues: string[];
};

/**
 * Phase-2 apply for the 'tutor-plan' task: persists a validated TutorPlan as a
 * TutorPlanRow in db.tutorPlans with status 'interpreted' (the caller advances
 * the status later), records an undoable AiActionBatch following the existing
 * staged-changeset pattern — additive row + delete-row inverse op, no hard
 * deletes elsewhere, no learner-state mutation.
 *
 * db/audit are imported lazily so importing this module server-side (the
 * /api/ai/task route) never instantiates the client-only Dexie singleton.
 */
export async function applyTutorPlan(
  artifact: unknown,
  meta: { requestText?: string; transport?: AiTransport } = {},
): Promise<ApplyTutorPlanResult> {
  const parsed = parseTaskArtifact('tutor-plan', artifact);
  if (!parsed.ok) return { ok: false, error: 'validation_failed', issues: parsed.issues };
  const plan = parsed.data as TutorPlan;
  const now = Date.now();
  const planId = `tutorplan_${ulid().toLowerCase()}`;
  // requestText fallback: the plan's objective is an honest one-line
  // paraphrase of the request when the raw text is not available
  const row: TutorPlanRow = {
    id: planId,
    requestText: meta.requestText ?? plan.objective,
    intent: plan.intent,
    teachingMode: plan.teachingMode,
    plan,
    status: 'interpreted',
    createdAt: now,
    updatedAt: now,
  };
  const batch: AiActionBatch = {
    id: ulid(),
    mutationBatchId: ulid(),
    task: 'tutor-plan',
    transport: meta.transport ?? 'manual',
    summary: `Interpreted tutor request — ${plan.intent} (${plan.depth}, ${plan.curriculumDestination.placement})`,
    appliedAt: now,
    undone: false,
    undoOps: [{ op: 'delete-row', table: 'tutorPlans', id: planId }],
  };
  try {
    const [{ db }, { recordAudit }] = await Promise.all([import('../db/db'), import('../audit/audit')]);
    await db.tutorPlans.put(row);
    await db.aiActions.put(batch);
    await recordAudit({
      actor: meta.transport === 'mcp' ? 'system' : 'user',
      category: 'lesson',
      action: 'ai-changeset-applied',
      subject: `tutor-plan:${planId}`,
      detail: `Applied tutor plan — ${batch.summary}. Batch ${batch.mutationBatchId} reversible via 1-click undo.`,
      payload: { batchId: batch.mutationBatchId, additions: 1 },
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'db write failed', issues: [] };
  }
  return { ok: true, batch, planId, issues: [] };
}

/**
 * Stage → approve wiring for staged tutor-plan changesets: applies the staged
 * artifact via applyTutorPlan and marks the changeset applied. Drop-in for the
 * generic approve flow — same shape as applyChangeset's results.
 */
export async function applyTutorPlanChangeset(
  changesetId: string,
  meta: { requestText?: string } = {},
): Promise<{ ok: boolean; batchId?: string; planId?: string; error?: string }> {
  const { db } = await import('../db/db');
  const cs = await db.stagedChangesets.get(changesetId);
  if (!cs || cs.status !== 'pending') return { ok: false, error: 'not_pending' };
  const out = await applyTutorPlan(cs.artifact, { ...meta, transport: cs.transport });
  if (!out.ok) return { ok: false, error: out.error };
  await db.stagedChangesets.update(changesetId, { status: 'applied' });
  return { ok: true, batchId: out.batch?.id, planId: out.planId };
}

