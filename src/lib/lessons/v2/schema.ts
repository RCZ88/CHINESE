/**
 * HANZI LAB V4 — LessonV2: versioned, composable learning-content system.
 *
 * Evolves the LessonV1 fixed block list into a typed content registry with
 * nested sections and ~27 new block kinds across six categories. The AI
 * SELECTS representations per concept (a comparison naturally uses a
 * contrast table; a resultative-complement family uses a structural
 * breakdown). Rendering stays 100% allowlisted — no AI-generated HTML/JS.
 *
 * COMPATIBILITY CONTRACT:
 * - LessonV1 rows keep validating untouched (V1 schema is never edited here).
 * - A V2 lesson stores `sections` AND a flattened `blocks` array containing
 *   the SAME block objects in order — every V1 consumer (dedupe, library,
 *   counting, review) keeps working unchanged.
 * - New block types are additive; V1 block kinds remain valid V2 blocks.
 */
import { z } from 'zod';
import {
  lessonBlockSchema,
  lessonSchema,
  dimensionSchema,
} from '../schema';
import type { LessonBlock, LessonRow, LessonSectionNode } from '../../domain/types';

export const LESSON_V2_SCHEMA_VERSION = 2;

// ---------------------------------------------------------------------------
// Shared leaf schemas
// ---------------------------------------------------------------------------

export const v2BlockBase = {
  id: z.string().min(1),
};

/** a hanzi-span annotation into a sentence (code-point indexes, start incl / end excl) */
export const annotationSpanSchema = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  label: z.string().min(1),
  note: z.string().optional(),
  /** semantic color bucket used by the renderer */
  tone: z.enum(['frame', 'slot', 'highlight', 'error', 'ok']).optional(),
});

// ---------------------------------------------------------------------------
// Explanatory content
// ---------------------------------------------------------------------------

export const grammarRuleBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('grammar-rule'),
  title: z.string().min(1),
  /** the rule as a one-line formula, e.g. “S + 快要 + V + 了” */
  statement: z.string().min(1),
  explanation: z.string().min(1),
  /** register/formality notes, spoken-vs-written etc. */
  register: z.string().optional(),
  exceptions: z.array(z.string()).max(6).optional(),
});

export const wordDefinitionBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('word-definition'),
  word: z.string().min(1),
  pinyin: z.string().min(1),
  partOfSpeech: z.string().optional(),
  senses: z
    .array(
      z.object({
        gloss: z.string().min(1),
        note: z.string().optional(),
        example: z
          .object({
            zh: z.string().min(1),
            pinyin: z.string().optional(),
            en: z.string().optional(),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(8),
  etymology: z.string().optional(),
});

export const commonMistakesBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('common-mistakes'),
  title: z.string().optional(),
  mistakes: z
    .array(
      z.object({
        wrong: z.string().min(1),
        right: z.string().min(1),
        why: z.string().min(1),
      }),
    )
    .min(1)
    .max(10),
});

export const workedExampleBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('worked-example'),
  title: z.string().optional(),
  problem: z.string().min(1),
  steps: z
    .array(
      z.object({
        step: z.string().min(1),
        action: z.string().min(1),
        note: z.string().optional(),
      }),
    )
    .min(2)
    .max(12),
  result: z.string().min(1),
});

export const knowledgeLinkBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('knowledge-link'),
  title: z.string().optional(),
  target: z.object({
    type: z.enum(['character', 'word', 'grammar', 'lesson', 'chapter']),
    key: z.string().min(1),
  }),
  reason: z.string().min(1),
});

// ---------------------------------------------------------------------------
// Structured language analysis
// ---------------------------------------------------------------------------

export const annotatedSentenceBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('annotated-sentence'),
  sentence: z.string().min(1),
  pinyin: z.string().optional(),
  translation: z.string().optional(),
  annotations: z.array(annotationSpanSchema).min(1).max(16),
});

export const segmentationViewBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('segmentation-view'),
  sentence: z.string().min(1),
  tokens: z
    .array(
      z.object({
        text: z.string().min(1),
        start: z.number().int().min(0),
        end: z.number().int().min(0),
        isPunct: z.boolean().optional(),
        gloss: z.string().optional(),
      }),
    )
    .min(1)
    .max(40),
  note: z.string().optional(),
});

export const charFamilyBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('char-family'),
  char: z.string().min(1).max(2),
  title: z.string().optional(),
  family: z
    .array(
      z.object({
        word: z.string().min(1),
        pinyin: z.string().optional(),
        meaning: z.string().optional(),
        relation: z.string().optional(),
      }),
    )
    .min(1)
    .max(16),
});

export const collocationsBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('collocations'),
  word: z.string().min(1),
  collocations: z
    .array(
      z.object({
        pattern: z.string().min(1),
        example: z.string().min(1),
        translation: z.string().optional(),
      }),
    )
    .min(2)
    .max(12),
});

export const separableVerbBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('separable-verb'),
  verb: z.string().min(1),
  pinyin: z.string().optional(),
  components: z
    .array(
      z.object({
        char: z.string().min(1),
        role: z.string().min(1),
        note: z.string().optional(),
      }),
    )
    .min(2)
    .max(4),
  patterns: z
    .array(
      z.object({
        pattern: z.string().min(1),
        example: z.string().min(1),
        /** the version learners must NOT produce */
        ungrammatical: z.string().optional(),
        note: z.string().optional(),
      }),
    )
    .min(2)
    .max(8),
});

export const synonymComparisonBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('synonym-comparison'),
  title: z.string().optional(),
  focus: z.string().min(1),
  words: z
    .array(
      z.object({
        word: z.string().min(1),
        pinyin: z.string().optional(),
        partOfSpeech: z.string().optional(),
        core: z.string().min(1),
        syntax: z.string().optional(),
        contexts: z.array(z.string()).max(6).optional(),
        examples: z
          .array(
            z.object({
              zh: z.string().min(1),
              en: z.string().optional(),
            }),
          )
          .max(4)
          .optional(),
      }),
    )
    .min(2)
    .max(6),
  /** guidance on choosing between them */
  ruleOfThumb: z.string().optional(),
});

export interface SentenceTreeNode {
  label: string;
  text?: string;
  note?: string;
  children?: SentenceTreeNode[];
}

export const sentenceTreeNodeSchema: z.ZodType<SentenceTreeNode> = z.lazy(() =>
  z.object({
    label: z.string().min(1),
    text: z.string().optional(),
    note: z.string().optional(),
    children: z.array(sentenceTreeNodeSchema).max(8).optional(),
  }),
);

export const sentenceTreeBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('sentence-tree'),
  sentence: z.string().min(1),
  translation: z.string().optional(),
  tree: sentenceTreeNodeSchema,
});

export const morphTransformsBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('morph-transforms'),
  base: z.string().min(1),
  transforms: z
    .array(
      z.object({
        form: z.string().min(1),
        example: z.string().min(1),
        note: z.string().optional(),
      }),
    )
    .min(2)
    .max(10),
});

// ---------------------------------------------------------------------------
// Reading & conversational content
// ---------------------------------------------------------------------------

export const miniStoryBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('mini-story'),
  title: z.string().min(1),
  paragraphs: z
    .array(
      z.object({
        zh: z.string().min(1),
        pinyin: z.string().optional(),
        en: z.string().optional(),
        vocabGlosses: z
          .array(
            z.object({
              word: z.string().min(1),
              meaning: z.string().min(1),
            }),
          )
          .max(12)
          .optional(),
      }),
    )
    .min(1)
    .max(20),
});

export const passageBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('passage'),
  title: z.string().optional(),
  paragraphs: z
    .array(
      z.object({
        zh: z.string().min(1),
        en: z.string().optional(),
      }),
    )
    .min(1)
    .max(30),
  sourceNote: z.string().optional(),
});

export const bilingualParagraphBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('bilingual-paragraph'),
  zh: z.string().min(1),
  en: z.string().min(1),
  note: z.string().optional(),
});

export const comprehensionQuestionsBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('comprehension-questions'),
  title: z.string().optional(),
  questions: z
    .array(
      z.object({
        prompt: z.string().min(1),
        options: z.array(z.string().min(1)).min(2).max(6),
        answerIndex: z.number().int().min(0),
        explanation: z.string().min(1),
        dimension: dimensionSchema.optional(),
      }),
    )
    .min(1)
    .max(12),
});

// ---------------------------------------------------------------------------
// Visual & interactive content
// ---------------------------------------------------------------------------

export const flowDiagramBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('flow-diagram'),
  title: z.string().optional(),
  nodes: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        note: z.string().optional(),
      }),
    )
    .min(2)
    .max(16),
  edges: z
    .array(
      z.object({
        from: z.string().min(1),
        to: z.string().min(1),
        label: z.string().optional(),
      }),
    )
    .min(1)
    .max(24),
});

export const timelineBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('timeline'),
  title: z.string().optional(),
  events: z
    .array(
      z.object({
        when: z.string().min(1),
        what: z.string().min(1),
        note: z.string().optional(),
      }),
    )
    .min(2)
    .max(20),
});

export const expandableComparisonBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('expandable-comparison'),
  title: z.string().optional(),
  items: z
    .array(
      z.object({
        label: z.string().min(1),
        summary: z.string().min(1),
        details: z
          .array(
            z.object({
              label: z.string().min(1),
              value: z.string().min(1),
            }),
          )
          .min(1)
          .max(10),
      }),
    )
    .min(2)
    .max(8),
});

export const conceptMapBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('concept-map'),
  title: z.string().optional(),
  center: z.string().min(1),
  nodes: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        relation: z.string().optional(),
      }),
    )
    .min(2)
    .max(16),
  edges: z
    .array(
      z.object({
        from: z.string().min(1),
        to: z.string().min(1),
        label: z.string().optional(),
      }),
    )
    .max(24)
    .optional(),
});

export const draggableOrderBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('draggable-order'),
  title: z.string().optional(),
  prompt: z.string().min(1),
  tokens: z.array(z.string().min(1)).min(2).max(12),
  answer: z.array(z.string().min(1)).min(2).max(12),
  translation: z.string().optional(),
});

export const charSequenceDemoBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('char-sequence-demo'),
  title: z.string().optional(),
  /** a repeatable character sequence — tone/vocab lessons cover MANY chars */
  chars: z.array(z.string().min(1).max(2)).min(2).max(16),
  note: z.string().optional(),
});

// ---------------------------------------------------------------------------
// Multimodal content
// ---------------------------------------------------------------------------

export const toneContourBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('tone-contour'),
  title: z.string().optional(),
  syllables: z
    .array(
      z.object({
        char: z.string().min(1),
        pinyin: z.string().min(1),
        tone: z.number().int().min(0).max(5),
        note: z.string().optional(),
      }),
    )
    .min(1)
    .max(16),
  note: z.string().optional(),
});

export const handwritingExerciseBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('handwriting-exercise'),
  char: z.string().min(1).max(2),
  instructions: z.string().optional(),
});

export const referenceAudioBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('reference-audio'),
  text: z.string().min(1),
  pinyin: z.string().optional(),
  note: z.string().optional(),
});

// ---------------------------------------------------------------------------
// The V2 block union: every V1 kind + all new kinds
// ---------------------------------------------------------------------------

/**
 * All new V2 block object schemas in one array (used by tests, the renderer
 * registry and the prompt compiler).
 */
export const V2_BLOCK_KINDS = [
  'grammar-rule',
  'word-definition',
  'common-mistakes',
  'worked-example',
  'knowledge-link',
  'annotated-sentence',
  'segmentation-view',
  'char-family',
  'collocations',
  'separable-verb',
  'synonym-comparison',
  'sentence-tree',
  'morph-transforms',
  'mini-story',
  'passage',
  'bilingual-paragraph',
  'comprehension-questions',
  'flow-diagram',
  'timeline',
  'expandable-comparison',
  'tabbed-explanation',
  'concept-map',
  'draggable-order',
  'char-sequence-demo',
  'tone-contour',
  'handwriting-exercise',
  'reference-audio',
] as const;

export type V2BlockKind = (typeof V2_BLOCK_KINDS)[number];

/**
 * The full V2 block contract: every V1 kind (via the V1 union itself) plus
 * all new kinds. Zod v4 flattens nested unions, so wrapping the whole V1
 * union as one member keeps the V1 file untouched. `v2SimpleBlockSchema`
 * (everything except tabbed-explanation) is what tabs may contain.
 */
export const v2SimpleBlockSchema = z.union([
  lessonBlockSchema,
  grammarRuleBlockSchema,
  wordDefinitionBlockSchema,
  commonMistakesBlockSchema,
  workedExampleBlockSchema,
  knowledgeLinkBlockSchema,
  annotatedSentenceBlockSchema,
  segmentationViewBlockSchema,
  charFamilyBlockSchema,
  collocationsBlockSchema,
  separableVerbBlockSchema,
  synonymComparisonBlockSchema,
  sentenceTreeBlockSchema,
  morphTransformsBlockSchema,
  miniStoryBlockSchema,
  passageBlockSchema,
  bilingualParagraphBlockSchema,
  comprehensionQuestionsBlockSchema,
  flowDiagramBlockSchema,
  timelineBlockSchema,
  expandableComparisonBlockSchema,
  conceptMapBlockSchema,
  draggableOrderBlockSchema,
  charSequenceDemoBlockSchema,
  toneContourBlockSchema,
  handwritingExerciseBlockSchema,
  referenceAudioBlockSchema,
]);

/**
 * tabbed-explanation nests V2 blocks inside tabs. Tabs hold “simple” blocks —
 * every block kind except tabbed-explanation itself (tabs-in-tabs is not a
 * meaningful pattern; nested SECTIONS provide deeper structure).
 */
export const tabbedExplanationBlockSchema = z.object({
  ...v2BlockBase,
  type: z.literal('tabbed-explanation'),
  title: z.string().optional(),
  tabs: z
    .array(
      z.object({
        label: z.string().min(1),
        blocks: z.array(v2SimpleBlockSchema).min(1).max(8),
      }),
    )
    .min(2)
    .max(6),
});

export const v2BlockSchema = z.union([v2SimpleBlockSchema, tabbedExplanationBlockSchema]);

export type V2Block = z.infer<typeof v2BlockSchema>;

/**
 * All new V2 block schemas in one array (tabbed last). Used by tests and the
 * prompt compiler.
 */
export const v2NewBlockSchemas = [
  grammarRuleBlockSchema,
  wordDefinitionBlockSchema,
  commonMistakesBlockSchema,
  workedExampleBlockSchema,
  knowledgeLinkBlockSchema,
  annotatedSentenceBlockSchema,
  segmentationViewBlockSchema,
  charFamilyBlockSchema,
  collocationsBlockSchema,
  separableVerbBlockSchema,
  synonymComparisonBlockSchema,
  sentenceTreeBlockSchema,
  morphTransformsBlockSchema,
  miniStoryBlockSchema,
  passageBlockSchema,
  bilingualParagraphBlockSchema,
  comprehensionQuestionsBlockSchema,
  flowDiagramBlockSchema,
  timelineBlockSchema,
  expandableComparisonBlockSchema,
  conceptMapBlockSchema,
  draggableOrderBlockSchema,
  charSequenceDemoBlockSchema,
  toneContourBlockSchema,
  handwritingExerciseBlockSchema,
  referenceAudioBlockSchema,
  tabbedExplanationBlockSchema,
] as const;

// ---------------------------------------------------------------------------
// Sections (nested, max depth 3)
// ---------------------------------------------------------------------------

export interface LessonSectionV2 {
  id: string;
  title?: string;
  summary?: string;
  blocks: V2Block[];
  sections?: LessonSectionV2[];
}

export const lessonSectionV2Schema: z.ZodType<LessonSectionV2> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    title: z.string().optional(),
    summary: z.string().optional(),
    blocks: z.array(v2BlockSchema).min(1).max(24),
    sections: z.array(lessonSectionV2Schema).min(1).max(8).optional(),
  }) as unknown as z.ZodType<LessonSectionV2>,
);

// ---------------------------------------------------------------------------
// The V2 lesson artifact (what the AI produces — no flattened blocks,
// no timestamps: `toLessonRow` mints those deterministically)
// ---------------------------------------------------------------------------

export const lessonV2Schema = z.object({
  id: z.string().min(1),
  schemaVersion: z.literal(LESSON_V2_SCHEMA_VERSION),
  title: z.string().min(1),
  level: z.string().min(1),
  subtitle: z.string().optional(),
  /** 'ai-generated' | 'manual-import' for artifacts; offline-curriculum is
   *  reserved for bundled catalogue lessons. */
  source: z.enum(['ai-generated', 'manual-import']),
  chapterId: z.string().optional(),
  kind: z.enum(['curriculum', 'practice', 'standalone']).optional(),
  version: z.number().int().min(1).optional(),
  variationOf: z.string().optional(),
  promptVersion: z.number().int().optional(),
  sectionId: z.string().optional(),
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
  sections: z.array(lessonSectionV2Schema).min(1).max(12),
  pedagogy: z
    .object({
      coreIntuition: z.string().min(1),
      focusStructure: z.string().optional(),
    })
    .optional(),
});

export type LessonV2 = z.infer<typeof lessonV2Schema>;

// ---------------------------------------------------------------------------
// Adapters
// ---------------------------------------------------------------------------

/** Depth-first flatten of nested sections into one ordered block list. */
export function flattenSections(sections: LessonSectionV2[] | undefined): V2Block[] {
  const out: V2Block[] = [];
  const walk = (nodes: LessonSectionV2[]) => {
    for (const node of nodes) {
      out.push(...(node.blocks as V2Block[]));
      if (node.sections) walk(node.sections as LessonSectionV2[]);
    }
  };
  if (sections) walk(sections);
  return out;
}

/** Max nesting depth of a section tree (root sections = 1). */
export function sectionDepth(sections: LessonSectionV2[] | undefined): number {
  if (!sections || sections.length === 0) return 0;
  return 1 + Math.max(...sections.map((s) => sectionDepth(s.sections as LessonSectionV2[] | undefined)));
}

/** Convert a validated V2 artifact into a storable LessonRow. */
export function toLessonRow(
  v2: LessonV2,
  opts: { origin?: 'manual-paste' | 'api' | 'mcp'; now?: number } = {},
): LessonRow {
  const now = opts.now ?? Date.now();
  const blocks = flattenSections(v2.sections) as LessonBlock[];
  return {
    id: v2.id,
    schemaVersion: LESSON_V2_SCHEMA_VERSION,
    title: v2.title,
    level: v2.level,
    subtitle: v2.subtitle,
    source: v2.source,
    chapterId: v2.chapterId,
    kind: v2.kind ?? 'standalone',
    version: v2.version,
    variationOf: v2.variationOf,
    promptVersion: v2.promptVersion,
    sectionId: v2.sectionId,
    objectives: v2.objectives,
    prerequisites: v2.prerequisites,
    targetVocab: v2.targetVocab,
    grammarRefs: v2.grammarRefs,
    blocks,
    sections: v2.sections as unknown as LessonSectionNode[],
    createdAt: now,
    updatedAt: now,
    provenance: {
      importedBy: opts.origin === 'manual-paste' ? 'manual-paste' : 'api',
    },
  };
}

/** Upgrade adapter: present any V1 lesson as one flat V2 section tree so the
 *  V2 section renderer can present legacy lessons unchanged. */
export function upgradeLessonV1ToSections(row: LessonRow): LessonSectionV2[] {
  return [
    {
      id: `${row.id}-s1`,
      title: undefined,
      summary: undefined,
      blocks: row.blocks as unknown as V2Block[],
    },
  ];
}

/** Runtime check: does this stored row use V2 sections? */
export function isV2Lesson(row: LessonRow | undefined | null): boolean {
  return !!row && row.schemaVersion >= LESSON_V2_SCHEMA_VERSION && Array.isArray(row.sections) && row.sections.length > 0;
}

// ---------------------------------------------------------------------------
// Validation (shape + semantic) — never throws, returns readable issues
// ---------------------------------------------------------------------------

export type V2SemanticIssue = { severity: 'error' | 'warning'; message: string; path?: string };

/** Depth + uniqueness + cross-reference checks on a V2 artifact. */
export function semanticValidateV2(lesson: LessonV2): V2SemanticIssue[] {
  const issues: V2SemanticIssue[] = [];

  // section depth limit (root=1 … max 3)
  const depth = sectionDepth(lesson.sections);
  if (depth > 3) {
    issues.push({
      severity: 'error',
      message: `Sections nest ${depth} levels deep — the maximum is 3.`,
      path: 'sections',
    });
  }

  // unique ids across sections and blocks
  const seen = new Set<string>();
  const dup = (kind: string, id: string, path: string) => {
    if (seen.has(id)) {
      issues.push({ severity: 'error', message: `Duplicate ${kind} id "${id}".`, path });
    }
    seen.add(id);
  };
  const walkSections = (sections: LessonSectionV2[], path: string) => {
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i];
      dup('section', s.id, `${path}[${i}]`);
      for (let j = 0; j < s.blocks.length; j++) {
        const b = s.blocks[j] as V2Block & { [k: string]: unknown };
        dup('block', b.id, `${path}[${i}].blocks[${j}]`);
        issues.push(...validateBlockSemantics(b, `${path}[${i}].blocks[${j}]`));
      }
      if (s.sections) walkSections(s.sections as LessonSectionV2[], `${path}[${i}].sections`);
    }
  };
  walkSections(lesson.sections, 'sections');

  // at least one exercise-ish block in the whole lesson (warning only)
  const flat = flattenSections(lesson.sections);
  const hasExercise = flat.some((b) => b.type === 'exercise' || b.type === 'comprehension-questions');
  if (!hasExercise) {
    issues.push({
      severity: 'warning',
      message: 'Lesson contains no exercises — active production cannot be assessed.',
    });
  }
  return issues;
}

function codePoints(s: string): number {
  return [...s].length;
}

/** Per-block semantic checks (spans in bounds, edges reference nodes…). */
function validateBlockSemantics(b: V2Block, path: string): V2SemanticIssue[] {
  const issues: V2SemanticIssue[] = [];
  const anyB = b as unknown as Record<string, unknown>;
  switch (b.type) {
    case 'annotated-sentence': {
      const len = codePoints(anyB.sentence as string);
      for (const a of (anyB.annotations as { start: number; end: number }[]) ?? []) {
        if (a.start >= a.end || a.end > len) {
          issues.push({
            severity: 'error',
            message: `Annotation span [${a.start},${a.end}) out of bounds for a ${len}-char sentence.`,
            path,
          });
        }
      }
      break;
    }
    case 'segmentation-view': {
      const sentence = anyB.sentence as string;
      for (const t of (anyB.tokens as { text: string; start: number; end: number }[]) ?? []) {
        const slice = [...sentence].slice(t.start, t.end).join('');
        if (slice !== t.text) {
          issues.push({
            severity: 'error',
            message: `Token "${t.text}" [${t.start},${t.end}) does not match the sentence slice "${slice}".`,
            path,
          });
        }
      }
      break;
    }
    case 'flow-diagram':
    case 'concept-map': {
      const nodes = (anyB.nodes as { id: string }[]) ?? [];
      const ids = new Set(nodes.map((n) => n.id));
      const edges = (anyB.edges as { from: string; to: string }[]) ?? [];
      for (const e of edges) {
        if (!ids.has(e.from) || !ids.has(e.to)) {
          issues.push({
            severity: 'error',
            message: `Edge ${e.from} → ${e.to} references a node id that does not exist.`,
            path,
          });
        }
      }
      break;
    }
    case 'comprehension-questions': {
      const qs = (anyB.questions as { options: string[]; answerIndex: number }[]) ?? [];
      qs.forEach((q, i) => {
        if (q.answerIndex >= q.options.length) {
          issues.push({
            severity: 'error',
            message: `Question ${i + 1}: answerIndex ${q.answerIndex} out of range (${q.options.length} options).`,
            path,
          });
        }
      });
      break;
    }
    case 'draggable-order': {
      const tokens = [...((anyB.tokens as string[]) ?? [])].sort().join('\u0000');
      const answer = [...((anyB.answer as string[]) ?? [])].sort().join('\u0000');
      if (tokens !== answer) {
        issues.push({
          severity: 'error',
          message: 'answer is not a permutation of tokens.',
          path,
        });
      }
      break;
    }
    case 'separable-verb': {
      const verb = anyB.verb as string;
      for (const c of (anyB.components as { char: string }[]) ?? []) {
        if (!verb.includes(c.char)) {
          issues.push({
            severity: 'warning',
            message: `Component "${c.char}" is not part of the verb "${verb}".`,
            path,
          });
        }
      }
      break;
    }
    default:
      break;
  }
  return issues;
}

/** Full V2 artifact validation: shape + semantics. */
export function validateLessonV2Artifact(
  json: unknown,
): { ok: true; lesson: LessonV2; semanticIssues: V2SemanticIssue[] } | { ok: false; issues: string[] } {
  const parsed = lessonV2Schema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  }
  const semanticIssues = semanticValidateV2(parsed.data);
  const blocking = semanticIssues.filter((i) => i.severity === 'error');
  if (blocking.length > 0) {
    return { ok: false, issues: semanticIssues.map((i) => `[${i.severity}] ${i.path ?? ''}: ${i.message}`) };
  }
  return { ok: true, lesson: parsed.data, semanticIssues };
}

/** Re-export so callers validating mixed V1/V2 pastes have one entry point. */
export { lessonSchema as lessonV1Schema };
