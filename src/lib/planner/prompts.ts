/**
 * HANZI LAB V4 — Planner prompt compilers (Stream A).
 *
 * Two prompts drive the tutor flows:
 *
 * 1. compileInterpretationPrompt(request, contextPacket) — asks a provider (or
 *    a manual web chat) to interpret a raw learner request as a TutorPlan
 *    JSON: the full taxonomy documentation, the plan contract rendered as a
 *    compact JSON example, the learner context packet and the raw request.
 *
 * 2. compileTutorLessonPrompt(plan, ctx) — the TEACHING prompt honoring every
 *    plan field: depth (LessonV2 JSON contract for lesson/chapter/masterclass,
 *    TutorAnswer contract for quick-answer/explanation/activity), teaching
 *    mode, curriculum destination, avoidReteaching, presentationHints and the
 *    learner's tutor preferences.
 *
 * Plus the TutorAnswer zod contract + parser for the inline-answer surface.
 */
import { z } from 'zod';
import { PLAN_DEPTHS, TEACHING_MODES, TUTOR_INTENTS } from './types';
import type { TutorPlan } from './types';
import { LESSON_BLOCK_KINDS } from '../lessons/schema';
import { V2_BLOCK_KINDS as LESSON_V2_BLOCK_KINDS } from '../lessons/v2/schema';
import { contextPacketLines } from '../aibridge/tasks';
import type { LearnerContextPacket } from '../aibridge/types';
import type { TutorPreferences } from '../domain/types';

// ---------------------------------------------------------------------------
// V2 block-kind categories
// ---------------------------------------------------------------------------

/**
 * Category map for the V2 block kinds (Stream B's renderer registry groups the
 * same six categories). Kept local until '@/lib/lessons/v2/registry' exports
 * BLOCK_V2_REGISTRY — this file only needs the grouping for prompt text.
 */
const V2_BLOCK_CATEGORY: Record<(typeof LESSON_V2_BLOCK_KINDS)[number], 'explanatory' | 'analysis' | 'reading' | 'practice' | 'visual' | 'multimodal'> = {
  'grammar-rule': 'explanatory',
  'word-definition': 'explanatory',
  'common-mistakes': 'explanatory',
  'worked-example': 'explanatory',
  'knowledge-link': 'explanatory',
  'annotated-sentence': 'analysis',
  'segmentation-view': 'analysis',
  'char-family': 'analysis',
  collocations: 'analysis',
  'separable-verb': 'analysis',
  'synonym-comparison': 'analysis',
  'sentence-tree': 'analysis',
  'morph-transforms': 'analysis',
  'mini-story': 'reading',
  passage: 'reading',
  'bilingual-paragraph': 'reading',
  'comprehension-questions': 'reading',
  'draggable-order': 'practice',
  'flow-diagram': 'visual',
  timeline: 'visual',
  'expandable-comparison': 'visual',
  'tabbed-explanation': 'visual',
  'concept-map': 'visual',
  'char-sequence-demo': 'visual',
  'tone-contour': 'multimodal',
  'handwriting-exercise': 'multimodal',
  'reference-audio': 'multimodal',
};

/** The V2 block-kind list grouped by category, for prompt embedding. */
export function v2BlockKindCatalog(): string {
  const groups: Record<string, string[]> = {};
  for (const kind of LESSON_V2_BLOCK_KINDS) {
    const cat = V2_BLOCK_CATEGORY[kind] ?? 'explanatory';
    (groups[cat] ??= []).push(kind);
  }
  const order = ['explanatory', 'analysis', 'reading', 'practice', 'visual', 'multimodal'];
  return order
    .filter((c) => groups[c]?.length)
    .map((c) => `- ${c}: ${groups[c].join(', ')}`)
    .join('\n');
}

// ---------------------------------------------------------------------------
// 1) Interpretation prompt (Mode A copy / Mode B user prompt)
// ---------------------------------------------------------------------------

const INTENT_DOCS: Record<(typeof TUTOR_INTENTS)[number], string> = {
  'vocab-question': 'one word/character: role, meaning, patterns ("Explain 另")',
  'grammar-explanation': 'one grammar structure ("Explain 把 sentences")',
  'synonym-comparison': 'difference between near-synonyms ("当前 vs 目前")',
  'pronunciation-question': 'how to pronounce / tone questions',
  translation: 'express an idea in Chinese ("How do I say …?")',
  'sentence-correction': 'fix/critique the learner\u2019s Chinese sentence',
  'source-analysis': 'pasted material: extract vocab/patterns, propose study',
  'general-question': 'about the language/platform, not directly teachable',
  'quick-practice': 'quiz me on X now — immediate activity, no lesson',
  'targeted-revision': 'review of previously-learned/weak material',
  'single-lesson': 'one complete lesson',
  masterclass: 'deep dive on a concept family (multi-section lesson)',
  chapter: 'several distinct lessons organized as a chapter',
  'curriculum-plan': 'multi-chapter path plan',
  'continue-previous': 'continue from our previous lesson',
  'conversation-practice': 'dialogue practice / roleplay request',
  'mixed-language': 'code-switched attempt needing natural-Mandarin rescue',
};

/**
 * Compile the provider-assisted interpretation prompt: asks for a TutorPlan
 * JSON, embeds the taxonomy, the plan contract, the context packet and the
 * raw request. Same prompt for Mode A (copy out) and Mode B (POST /api/ai/interpret).
 */
export function compileInterpretationPrompt(
  request: string,
  contextPacket: LearnerContextPacket = { version: 2 },
): string {
  const lines: string[] = [];
  lines.push('You are the HANZI LAB request interpreter. A learner typed ONE raw request.');
  lines.push('Interpret WHAT they actually want — a narrow question is NEVER a lesson-generation command — and return a TutorPlan JSON.');
  lines.push('');
  lines.push('## INTENT TAXONOMY — pick exactly one');
  for (const intent of TUTOR_INTENTS) lines.push(`- ${intent}: ${INTENT_DOCS[intent]}`);
  lines.push('');
  lines.push('## TEACHING MODES (learner may preselect; "auto" = choose the most effective presentation)');
  lines.push(`- ${TEACHING_MODES.join(' | ')}`);
  lines.push('');
  lines.push('## PLAN DEPTHS (how much teaching the request warrants)');
  lines.push(`- ${PLAN_DEPTHS.join(' | ')}`);
  lines.push('Default depth guidance: a vocab/synonym/pronunciation/translation/correction/mixed-language question → "explanation"; a single narrow fact → "quick-answer"; immediate drills/roleplay → "activity"; one complete lesson → "lesson"; multi-chapter planning → "multi-lesson"; a chapter of separate lessons (incl. pasted source material) → "chapter".');
  lines.push('');
  lines.push('## THE TUTORPLAN CONTRACT — return ONLY this JSON object');
  lines.push(tutorPlanContractText());
  lines.push('');
  lines.push('## LEARNER CONTEXT PACKET (versioned, compressed)');
  lines.push(...contextPacketLines(contextPacket));
  lines.push('');
  lines.push('## RAW LEARNER REQUEST');
  lines.push('"""');
  lines.push(request);
  lines.push('"""');
  lines.push('');
  lines.push('Output rules: exactly ONE JSON object — no prose, no markdown fences. topicKeys must name the actual Chinese words/English topic terms from the request; avoidReteaching must echo the known/mastered material from the packet; chapterOutline (2-12 sections) is required when depth === "chapter"; continuationOf holds lesson ids ONLY from the packet\u2019s prior-lesson list; be honest — pick confidence by how clear the request is.');
  return lines.join('\n');
}

/** The TutorPlan zod contract rendered as a compact JSON example. */
function tutorPlanContractText(): string {
  return `{ "schemaVersion": 1,
  "intent": one of [${TUTOR_INTENTS.join(' | ')}],
  "teachingMode": one of [${TEACHING_MODES.join(' | ')}],
  "depth": one of [${PLAN_DEPTHS.join(' | ')}],
  "objective": string (one sentence: what the learner will be able to DO),
  "rationale": string (why this depth/format — shown to the learner),
  "topicKeys": string[] (1-12 — the actual words/structures/topics),
  "targetVocab": [ { "word": string, "pinyin": string, "meaning": string } ] (max 24),
  "grammarStructures": string[] (max 12 — pattern names like "对…来说 frame"),
  "relevantKnowledge": [ { "type": "character"|"word"|"grammar"|"lesson"|"chapter", "key": string, "why": string } ] (max 12),
  "curriculumDestination": { "placement": "inline"|"library"|"new-chapter", "newChapterTitle"?: string, "chapterId"?: string, "sectionId"?: string },
  "prerequisiteLessonIds": string[] (max 12), "continuationOf": string[] (max 6, lesson ids from the packet),
  "avoidReteaching": string[] (max 60 — echo the mastered material),
  "presentationHints": one or more of [contrast-table | grammar-rule | word-definition | vocab-cards | character-anatomy | word-order-formula | word-order-transformer | common-mistakes | worked-example | core-intuition | annotated-sentence | segmentation-view | char-family | collocations | separable-verb | synonym-comparison | sentence-tree | morph-transforms | dialogue | mini-story | passage | bilingual-paragraph | comprehension-questions | exercise | flow-diagram | timeline | expandable-comparison | tabbed-explanation | concept-map | draggable-order | char-sequence-demo | tone-contour | handwriting-exercise | reference-audio | knowledge-link] (max 12),
  "practiceModalities": one or more of [mcq | cloze | sentence-order | translation | grammar-correction | free-writing | listening | speaking | handwriting | tone-discrimination] (max 10),
  "dimensions": one or more of [${'overall | recognition | meaning | pinyin | tones | listening | pronunciation | handwriting | reading | grammar | production'}] (max 6),
  "practiceSpecs": [ { "kind": "weak-vocab"|"mistakes"|"tones"|"grammar"|"mixed-review"|"production"|"listening"|"reading"|"handwriting", "title": string, "length": number 3-40, "focusKeys"?: string[] } ] (max 4 — only when depth === "activity" or intent is revision),
  "chapterOutline": [ { "title": string, "summary": string, "objectives": string[] (max 6), "targetVocab": string[] (max 16), "grammarStructures": string[] (max 6) } ] (2-12 sections — ONLY when depth === "chapter") }`;
}

// ---------------------------------------------------------------------------
// 2) Teaching prompt (honors the plan)
// ---------------------------------------------------------------------------

export type TutorPromptContext = {
  /** learner context packet (Mode A/B both embed it) */
  packet?: LearnerContextPacket;
  /** tutor preferences (from AppSettings.tutor) */
  prefs?: TutorPreferences;
  /** the source material for source-based plans (pasted text) */
  sourceText?: string;
  /** the raw request that produced the plan (provenance) */
  requestText?: string;
};

const MODE_DIRECTIVES: Record<(typeof TEACHING_MODES)[number], string> = {
  auto: 'Choose the most effective presentation yourself.',
  concise: 'Keep it tight: lead with the rule or answer, then ONE strong example per point. No padding.',
  masterclass: 'Go deep: multiple sections, edge cases, register variation, cross-references to related structures.',
  comparison: 'Anchor everything in A-vs-B contrasts — contrast tables and minimal pairs over prose.',
  'practical-examples': 'Lead with real, everyday examples; every rule follows from examples, not the reverse.',
  conversation: 'Frame everything as spoken interaction — dialogues, spoken register, back-and-forth turns.',
  technical: 'Use technical/work registers — tech, office and business contexts.',
  'writing-clinic': 'Focus on written composition: written register, connectives, paragraph structure.',
  pronunciation: 'Prioritize pronunciation and tones: audio-first presentation, tone contours, mouth positions.',
  'source-based': 'Teach FROM the provided source material — quote it, annotate it, extend it.',
};

function prefsLines(prefs: TutorPreferences | undefined): string[] {
  if (!prefs) return [];
  const lines: string[] = [];
  if (prefs.explanationLanguage) lines.push(`- Explanation language: ${prefs.explanationLanguage}`);
  if (typeof prefs.chineseToEnglishRatio === 'number') {
    lines.push(`- Chinese-to-English mix: aim for roughly ${Math.round(prefs.chineseToEnglishRatio * 100)}% Chinese in explanations`);
  }
  if (prefs.pinyinVisibility) lines.push(`- Pinyin visibility: ${prefs.pinyinVisibility}`);
  if (typeof prefs.charBreakdown === 'boolean') {
    lines.push(`- Character-component breakdowns: ${prefs.charBreakdown ? 'show them by default' : 'only when central'}`);
  }
  if (prefs.newVocabDensity) lines.push(`- New vocabulary density: ${prefs.newVocabDensity}`);
  if (prefs.exerciseDifficulty) lines.push(`- Exercise difficulty: ${prefs.exerciseDifficulty}`);
  if (prefs.exampleDomain) lines.push(`- Example domain: ${prefs.exampleDomain}`);
  if (prefs.explanationDepth) lines.push(`- Explanation depth: ${prefs.explanationDepth}`);
  if (prefs.pronunciationEmphasis) lines.push('- Emphasize pronunciation throughout');
  if (prefs.responseLength) lines.push(`- Response length: ${prefs.responseLength}`);
  if (prefs.preferredModalities?.length) lines.push(`- Preferred practice modalities: ${prefs.preferredModalities.join(', ')}`);
  return lines;
}

/**
 * Compile the TEACHING prompt for a validated TutorPlan. Honors depth,
 * teaching mode, curriculum destination, avoidReteaching, presentationHints
 * and the learner's tutor preferences.
 */
export function compileTutorLessonPrompt(plan: TutorPlan, ctx: TutorPromptContext = {}): string {
  const lines: string[] = [];
  const lessonFamily = plan.depth === 'lesson' || plan.depth === 'multi-lesson' || plan.depth === 'chapter' || plan.intent === 'masterclass';

  lines.push('You are the HANZI LAB tutor engine. Teach the plan below.');
  lines.push('');
  lines.push('## THE LEARNING PLAN (already approved by the learner)');
  lines.push(`- Intent: ${plan.intent}`);
  lines.push(`- Objective: ${plan.objective}`);
  lines.push(`- Teaching mode: ${plan.teachingMode} — ${MODE_DIRECTIVES[plan.teachingMode]}`);
  lines.push(`- Depth: ${plan.depth}`);
  lines.push(`- Why: ${plan.rationale}`);
  if (plan.topicKeys.length) lines.push(`- Topic keys: ${plan.topicKeys.join('、')}`);
  if (plan.grammarStructures.length) lines.push(`- Grammar structures: ${plan.grammarStructures.join('、')}`);
  if (plan.targetVocab.length) {
    lines.push(`- Target vocabulary: ${plan.targetVocab.map((v) => `${v.word}${v.pinyin ? ` (${v.pinyin})` : ''}`).join('、')}`);
  }
  if (plan.presentationHints.length) {
    lines.push(`- Presentation hints (choose block kinds accordingly): ${plan.presentationHints.join(', ')}`);
  }
  if (plan.practiceModalities.length) lines.push(`- Practice modalities: ${plan.practiceModalities.join(', ')}`);
  if (plan.dimensions.length) lines.push(`- Dimensions trained: ${plan.dimensions.join(', ')}`);
  lines.push(`- Curriculum destination: ${plan.curriculumDestination.placement}${plan.curriculumDestination.newChapterTitle ? ` — new chapter "${plan.curriculumDestination.newChapterTitle}"` : ''}`);
  if (plan.continuationOf.length) lines.push(`- Continues lesson(s): ${plan.continuationOf.join(', ')}`);
  if (plan.practiceSpecs.length) {
    lines.push(`- Practice specs: ${plan.practiceSpecs.map((s) => `${s.kind} × ${s.length}${s.focusKeys?.length ? ` (focus: ${s.focusKeys.slice(0, 8).join('、')})` : ''}`).join('; ')}`);
  }
  if (plan.intent === 'mixed-language' || plan.intent === 'translation') {
    lines.push('- Natural-Mandarin rescue: the learner code-switched/translated — provide naturalMandarinSuggestions AND corrections.');
  }

  // — destination guidance —
  lines.push('');
  lines.push('## DESTINATION CONTRACT');
  if (plan.curriculumDestination.placement === 'inline') {
    lines.push('This is a TRANSIENT inline answer — the learner may save it later. Do NOT frame it as a permanent lesson.');
  } else if (plan.curriculumDestination.placement === 'library') {
    lines.push('This lands as a STANDALONE stored lesson in the library — fully self-contained.');
  } else {
    lines.push(`This creates a NEW CHAPTER${plan.curriculumDestination.newChapterTitle ? ` titled "${plan.curriculumDestination.newChapterTitle}"` : ''} — its lessons are generated as SEPARATE stored lessons in controlled batches.`);
  }

  // — avoid reteaching —
  lines.push('');
  lines.push('## DO-NOT-RETEACH (exclusion contract)');
  if (plan.avoidReteaching.length) {
    lines.push(`Already-mastered material — NEVER teach as new (may scaffold examples): ${plan.avoidReteaching.join('、')}`);
  } else {
    lines.push('No mastered material recorded yet — choose the most useful next content.');
  }
  if (ctx.packet?.masteredGrammar?.length) {
    lines.push(`Mastered grammar structures (exclusion list): ${ctx.packet.masteredGrammar.slice(0, 40).join('、')}`);
  }

  // — learner context —
  if (ctx.packet) {
    lines.push('');
    lines.push('## LEARNER CONTEXT PACKET (versioned, compressed)');
    lines.push(...contextPacketLines(ctx.packet));
  }

  // — tutor preferences —
  const pLines = prefsLines(ctx.prefs);
  if (pLines.length) {
    lines.push('');
    lines.push('## TUTOR PREFERENCES');
    lines.push(...pLines);
  }

  // — source material —
  if (ctx.sourceText) {
    lines.push('');
    lines.push('## SOURCE MATERIAL (source-based plan — quote and teach from THIS)');
    lines.push('"""');
    lines.push(ctx.sourceText.slice(0, 4000));
    lines.push('"""');
  } else if (ctx.requestText) {
    lines.push('');
    lines.push('## RAW LEARNER REQUEST (provenance)');
    lines.push('"""');
    lines.push(ctx.requestText.slice(0, 800));
    lines.push('"""');
  }

  // — output contract by depth —
  lines.push('');
  lines.push('## OUTPUT CONTRACT');
  if (lessonFamily) {
    lines.push(...lessonV2ContractLines(plan));
  } else {
    lines.push(...tutorAnswerContractText(plan));
  }

  lines.push('');
  lines.push('Output rules: exactly ONE JSON object — no prose, no markdown fences, no keys beyond the contract. Every Chinese example must be natural, modern Mandarin within the learner\u2019s reach; never invent dictionary entries.');
  return lines.join('\n');
}

/** The LessonV2 JSON contract summary (lesson / chapter / masterclass depth). */
function lessonV2ContractLines(plan: TutorPlan): string[] {
  const lines: string[] = [];
  lines.push('Produce ONE lesson as a HANZI LAB LessonV2 JSON object (schema version 2):');
  lines.push('{ "id": string (placeholder like "ai_lesson_v2"), "schemaVersion": 2,');
  lines.push('  "title": string, "level": string (e.g. "HSK 3"), "subtitle"?: string,');
  lines.push('  "source": "ai-generated", "chapterId"?: string, "kind"?: "curriculum"|"practice"|"standalone",');
  lines.push('  "objectives": string[] (1-4), "prerequisites": string[],');
  lines.push('  "targetVocab": [ { "word": string, "pinyin": string, "meaning": string } ] (1-16 real words),');
  lines.push('  "grammarRefs": string[] (pattern names),');
  lines.push('  "pedagogy": { "coreIntuition": string (the ONE plain-language idea), "focusStructure"?: string },');
  lines.push('  "sections": [ { "id": string, "title"?: string, "summary"?: string,');
  lines.push('      "blocks": [ 1-24 block objects ], "sections"?: [ nested sections — max 3 levels deep ] } ] (1-12 root sections) }');
  lines.push('');
  lines.push('STRUCTURE RULES:');
  lines.push('- Sections are the organizing spine — group blocks under titled sections; nest at most 3 levels (root=1).');
  lines.push('- The app flattens sections into blocks automatically — do NOT emit a flat "blocks" array.');
  lines.push('- Every block object has a unique "id" string and a "type" from the lists below.');
  lines.push('- At least 4 blocks must be "exercise" blocks (the V1 exercise block wrapping one exercise object with kind mcq/cloze/sentence-order/translation/grammar-correction/free-writing/listening/speaking, each with "id", "dimension" and the kind-specific fields).');
  lines.push('- Spans (in annotated-sentence / segmentation-view blocks) are code-point indexes into the exact string they annotate; start inclusive, end exclusive.');
  lines.push('');
  lines.push('V2 BLOCK KINDS (choose representations per concept — a comparison is a contrast/synonym-comparison table; a structure family is a word-order formula or sentence tree):');
  lines.push(v2BlockKindCatalog());
  lines.push('');
  lines.push('LEGACY V1 BLOCK KINDS (still valid inside V2 sections):');
  lines.push(`- ${LESSON_BLOCK_KINDS.join(', ')}`);
  if (plan.depth === 'chapter') {
    lines.push('');
    lines.push('CHAPTER CONTRACT:');
    if (plan.chapterOutline?.length) {
      lines.push(`- This chapter is planned as ${plan.chapterOutline.length} child lessons. Produce the FIRST child lesson NOW as one LessonV2 object:`);
      plan.chapterOutline.slice(0, 6).forEach((s, i) => {
        lines.push(`  ${i + 1}. "${s.title}"${s.targetVocab.length ? ` — vocab: ${s.targetVocab.join('、')}` : ''}${s.grammarStructures.length ? ` · grammar: ${s.grammarStructures.join('、')}` : ''}`);
      });
      lines.push('  (later lessons are requested separately, one per outline section — never merge them).');
    } else {
      lines.push('- Produce the first lesson of the chapter now; later lessons are requested separately.');
    }
  }
  if (plan.intent === 'masterclass') {
    lines.push('');
    lines.push('MASTERCLASS CONTRACT: organize 4-8 sections that build from core intuition → structure → usage variation → register/edge cases → production. Use tabbed-explanation or concept-map for the overview; every claim earns its place.');
  }
  if (plan.curriculumDestination.placement === 'new-chapter' && plan.curriculumDestination.newChapterTitle) {
    lines.push(`- Chapter title for the outline: "${plan.curriculumDestination.newChapterTitle}".`);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 3) TutorAnswer contract (inline answers) — zod v4
// ---------------------------------------------------------------------------

/** Block kinds an inline tutor answer may contain. The seven core kinds plus
 *  translation-suggestion/correction (the natural-Mandarin rescue blocks —
 *  mirrored from the tutor UI's rendering contract so validation and
 *  rendering agree; see components/tutor/answer.ts). */
export const TUTOR_ANSWER_BLOCK_KINDS = [
  'word-definition',
  'grammar-rule',
  'synonym-comparison',
  'common-mistakes',
  'examples',
  'micro-exercise',
  'knowledge-link',
  'translation-suggestion',
  'correction',
] as const;

export type TutorAnswerBlockKind = (typeof TUTOR_ANSWER_BLOCK_KINDS)[number];

const answerExample = z.object({
  zh: z.string().min(1),
  pinyin: z.string().optional(),
  en: z.string().optional(),
  note: z.string().optional(),
});

export const tutorAnswerBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('word-definition'),
    title: z.string().optional(),
    headword: z.string().min(1),
    pinyin: z.string().optional(),
    pos: z.string().optional(),
    senses: z
      .array(
        z.object({
          gloss: z.string().min(1),
          examples: z.array(answerExample).max(6).optional(),
        }),
      )
      .min(1)
      .max(12),
    note: z.string().optional(),
  }),
  z.object({
    type: z.literal('grammar-rule'),
    title: z.string().optional(),
    /** the rule as a one-line formula/statement */
    statement: z.string().min(1),
    formula: z.string().optional(),
    explanation: z.string().optional(),
    exceptions: z.array(z.string().min(1)).max(8).optional(),
    example: answerExample.optional(),
  }),
  z.object({
    type: z.literal('synonym-comparison'),
    title: z.string().optional(),
    words: z
      .array(
        z.object({
          word: z.string().min(1),
          core: z.string().min(1),
          syntax: z.string().optional(),
          contexts: z.string().optional(),
          examples: z.array(answerExample).max(6).optional(),
        }),
      )
      .min(2)
      .max(4),
    ruleOfThumb: z.string().optional(),
  }),
  z.object({
    type: z.literal('common-mistakes'),
    title: z.string().optional(),
    rows: z
      .array(
        z.object({
          wrong: z.string().min(1),
          right: z.string().min(1),
          why: z.string().min(1),
        }),
      )
      .min(1)
      .max(10),
  }),
  z.object({
    type: z.literal('examples'),
    title: z.string().optional(),
    items: z.array(answerExample).min(1).max(12),
  }),
  z.object({
    type: z.literal('micro-exercise'),
    title: z.string().optional(),
    prompt: z.string().min(1),
    options: z.array(z.string().min(1)).min(2).max(6),
    answerIndex: z.number().int().min(0),
    explanation: z.string().min(1),
  }),
  z.object({
    type: z.literal('knowledge-link'),
    title: z.string().optional(),
    links: z
      .array(
        z.object({
          label: z.string().min(1),
          kind: z.enum(['word', 'character', 'grammar', 'lesson', 'chapter']).optional(),
          key: z.string().min(1),
          why: z.string().optional(),
        }),
      )
      .min(1)
      .max(12),
  }),
  z.object({
    type: z.literal('translation-suggestion'),
    title: z.string().optional(),
    natural: z.string().min(1),
    pinyin: z.string().optional(),
    literal: z.string().optional(),
    why: z.string().optional(),
  }),
  z.object({
    type: z.literal('correction'),
    title: z.string().optional(),
    original: z.string().min(1),
    corrected: z.string().min(1),
    why: z.string().optional(),
    notes: z.array(z.string().min(1)).max(6).optional(),
  }),
]);

/**
 * The inline-answer artifact for quick-answer / explanation / activity depth.
 * naturalMandarinSuggestions + corrections (root fields) are REQUIRED by the
 * prompt for translation and mixed-language intents (optional in schema so
 * other intents may omit them); the same content may also arrive as
 * translation-suggestion / correction BLOCKS.
 */
export const tutorAnswerSchema = z.object({
  /** the direct answer, 1-3 sentences, no hedging */
  answer: z.string().min(1),
  blocks: z.array(tutorAnswerBlockSchema).max(16).default([]),
  /** natural ways a native speaker would express the intended idea */
  naturalMandarinSuggestions: z
    .array(answerExample)
    .max(6)
    .optional(),
  /** wrong → right → why corrections of the learner's attempt */
  corrections: z
    .array(
      z.object({
        wrong: z.string().min(1),
        right: z.string().min(1),
        why: z.string().min(1),
      }),
    )
    .max(6)
    .optional(),
});

export type TutorAnswer = z.infer<typeof tutorAnswerSchema>;
export type TutorAnswerBlock = z.infer<typeof tutorAnswerBlockSchema>;

/** Parse + validate an arbitrary object as a TutorAnswer (never throws). */
export function parseTutorAnswer(json: unknown): { ok: true; answer: TutorAnswer } | { ok: false; issues: string[] } {
  const parsed = tutorAnswerSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  }
  return { ok: true, answer: parsed.data };
}

/** The TutorAnswer JSON contract text for the teaching prompt. */
function tutorAnswerContractText(plan: TutorPlan): string[] {
  const lines: string[] = [];
  lines.push(plan.depth === 'quick-answer'
    ? 'Produce a DIRECT inline answer as a TutorAnswer JSON object (keep it tight — a sentence-to-paragraph answer + at most 3 supporting blocks):'
    : 'Produce an INTERACTIVE inline explanation as a TutorAnswer JSON object:');
  lines.push('{ "answer": string (the direct answer in 1-3 sentences),');
  lines.push('  "blocks": [ one or more of: ');
  lines.push('    { "type": "word-definition", "headword": string, "pinyin"?: string, "pos"?: string, "senses": [ { "gloss": string, "examples"?: [ { "zh": string, "pinyin"?: string, "en"?: string } ] } ] (1-12), "note"?: string },');
  lines.push('    { "type": "grammar-rule", "statement": string (the one-line rule), "explanation"?: string, "formula"?: string, "exceptions"?: string[], "example"?: { "zh": string, "pinyin"?: string, "en"?: string } },');
  lines.push('    { "type": "synonym-comparison", "words": [ { "word": string, "core": string, "syntax"?: string, "contexts"?: string, "examples"?: [ { "zh": string, "pinyin"?: string, "en"?: string } ] } ] (2-4), "ruleOfThumb"?: string },');
  lines.push('    { "type": "common-mistakes", "rows": [ { "wrong": string, "right": string, "why": string } ] (1-10) },');
  lines.push('    { "type": "examples", "items": [ { "zh": string, "pinyin"?: string, "en"?: string } ] (1-12) },');
  lines.push('    { "type": "micro-exercise", "prompt": string, "options": string[] (2-6), "answerIndex": number (index into options), "explanation": string },');
  lines.push('    { "type": "knowledge-link", "links": [ { "label": string, "kind"?: "word"|"character"|"grammar"|"lesson"|"chapter", "key": string, "why"?: string } ] (1-12) },');
  lines.push('    { "type": "translation-suggestion", "natural": string, "pinyin"?: string, "literal"?: string, "why"?: string },');
  lines.push('    { "type": "correction", "original": string, "corrected": string, "why"?: string } ] (max 16),');
  lines.push('  "naturalMandarinSuggestions"?: [ { "zh": string, "pinyin"?: string, "en"?: string } ] (max 6),');
  lines.push('  "corrections"?: [ { "wrong": string, "right": string, "why": string } ] (max 6) }');
  if (plan.intent === 'translation' || plan.intent === 'mixed-language') {
    lines.push('MANDATORY for this intent: include "naturalMandarinSuggestions" (how a native speaker would express the intended idea) AND "corrections" (the learner\u2019s attempt fixed, wrong → right → why) — translation-suggestion / correction blocks may carry the same content inline.');
  }
  if (plan.intent === 'quick-practice' || plan.intent === 'targeted-revision' || plan.depth === 'activity') {
    lines.push('Activity-depth plans: include at least one micro-exercise block per practice spec the plan carries.');
  }
  if (plan.intent === 'synonym-comparison') {
    lines.push('Comparison requests: include at least one synonym-comparison block (and a contrast-oriented answer).');
  }
  if (plan.intent === 'pronunciation-question') {
    lines.push('Pronunciation requests: give tone-by-tone guidance in the answer and reference-audio-friendly example text in an examples block.');
  }
  return lines;
}
