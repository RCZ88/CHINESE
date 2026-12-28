/**
 * HANZI LAB V4 — V2 block registry (Stream B).
 *
 * One entry per NEW block kind from `V2_BLOCK_KINDS` — the single source of
 * truth for what each block is FOR. The `description` doubles as prompt
 * documentation: the AI lesson compiler embeds these one-liners so the
 * provider knows when to SELECT each representation (a comparison naturally
 * uses synonym-comparison; a resultative family uses a structural breakdown).
 *
 * The category buckets drive the planner/teaching UI (explanatory vs practice
 * vs multimodal…) and must stay in sync with the renderer dispatcher in
 * `src/components/learn/blocks/v2/dispatch.tsx`.
 */
import { V2_BLOCK_KINDS, type V2BlockKind } from './schema';

/** The six registry categories (frozen names — UI + planner depend on them). */
export const V2_REGISTRY_CATEGORIES = [
  'explanatory',
  'analysis',
  'reading',
  'practice',
  'visual',
  'multimodal',
] as const;

export type V2BlockCategory = (typeof V2_REGISTRY_CATEGORIES)[number];

export type V2BlockMeta = {
  /** which teaching bucket this block belongs to */
  category: V2BlockCategory;
  /** human-facing label (card headers, inspector chips) */
  label: string;
  /** prompt-facing one-liner: what this block is FOR — embedded in AI prompts */
  description: string;
};

/**
 * Every new V2 block kind, keyed by kind. The `Record<V2BlockKind, …>` typing
 * makes TypeScript fail compilation when the schema adds a kind without a
 * registry entry (and the lesson-v2 test re-checks it at runtime).
 */
export const BLOCK_V2_REGISTRY: Record<V2BlockKind, V2BlockMeta> = {
  // ---- explanatory ----------------------------------------------------------
  'grammar-rule': {
    category: 'explanatory',
    label: 'Grammar Rule',
    description:
      'A titled grammar rule as a one-line formula (e.g. “S + 快要 + V + 了”) plus explanation, register notes and exceptions — the canonical way to teach a pattern.',
  },
  'word-definition': {
    category: 'explanatory',
    label: 'Word Definition',
    description:
      'A dictionary-style entry for ONE word: pinyin, part of speech, numbered senses with examples, optional etymology.',
  },
  'common-mistakes': {
    category: 'explanatory',
    label: 'Common Mistakes',
    description:
      'Wrong-vs-right pairs with the reason — typical learner errors like 我能说中文 vs 我会说中文.',
  },
  'worked-example': {
    category: 'explanatory',
    label: 'Worked Example',
    description:
      'A step-by-step worked problem: statement, numbered steps (action + note), final result — e.g. building a sentence transform one move at a time.',
  },
  'knowledge-link': {
    category: 'explanatory',
    label: 'Knowledge Link',
    description:
      'A cross-reference card to a character, word, grammar pattern, lesson or chapter, with the reason it matters here — opens the matching inspector.',
  },

  // ---- analysis -------------------------------------------------------------
  'annotated-sentence': {
    category: 'analysis',
    label: 'Annotated Sentence',
    description:
      'One sentence with labeled color-coded span annotations (roles, errors, highlights) — grammar dissection of a single example.',
  },
  'segmentation-view': {
    category: 'analysis',
    label: 'Segmentation',
    description:
      'A sentence split into its word tokens with per-token glosses — shows where the word boundaries actually are.',
  },
  'char-family': {
    category: 'analysis',
    label: 'Character Family',
    description:
      'All common words sharing one character, with meanings and relations — character-family vocabulary expansion (电 → 电脑/电视/电影).',
  },
  collocations: {
    category: 'analysis',
    label: 'Collocations',
    description:
      'The habitual word partnerships of one word: pattern + example + translation rows (提高水平, not 增高水平).',
  },
  'separable-verb': {
    category: 'analysis',
    label: 'Separable Verb',
    description:
      'A separable (离合) verb like 见面 or 睡觉: components, then legal patterns with ✅ grammatical vs ❌ ungrammatical examples.',
  },
  'synonym-comparison': {
    category: 'analysis',
    label: 'Synonym Comparison',
    description:
      'Side-by-side senses/syntax/contexts of near-synonyms like 当前 vs 目前 — the flagship comparison block with a rule-of-thumb footer.',
  },
  'sentence-tree': {
    category: 'analysis',
    label: 'Sentence Tree',
    description:
      'A sentence broken into a labeled syntax tree (indented rows with connector lines) — constituent structure.',
  },
  'morph-transforms': {
    category: 'analysis',
    label: 'Morphology Transforms',
    description:
      'One base word with its morphological transforms (reduplication 试一试, aspect 看了看…) each with an example.',
  },

  // ---- reading --------------------------------------------------------------
  'mini-story': {
    category: 'reading',
    label: 'Mini Story',
    description:
      'A short narrative in simple Chinese: paragraphs with pinyin, translation and inline vocab glosses.',
  },
  passage: {
    category: 'reading',
    label: 'Reading Passage',
    description:
      'An extended reading passage: Chinese paragraphs with optional English and a source note — pair with comprehension-questions.',
  },
  'bilingual-paragraph': {
    category: 'reading',
    label: 'Bilingual Paragraph',
    description:
      'One paragraph pair: Chinese + English, with an optional note — the reading-comprehension building block.',
  },

  // ---- practice -------------------------------------------------------------
  'comprehension-questions': {
    category: 'practice',
    label: 'Comprehension Questions',
    description:
      'Multiple-choice questions graded client-side with per-question explanations — attach after a passage or story.',
  },
  'draggable-order': {
    category: 'practice',
    label: 'Ordering Drill',
    description:
      'A self-check ordering drill: scrambled tokens the learner arranges (click/drag/keyboard), then reveal + reset. Not FSRS-graded.',
  },
  'handwriting-exercise': {
    category: 'practice',
    label: 'Handwriting Exercise',
    description:
      'A handwriting practice plate for ONE character: stroke-order reveal plus a deep link into the Handwriting Studio.',
  },

  // ---- visual ---------------------------------------------------------------
  'flow-diagram': {
    category: 'visual',
    label: 'Flow Diagram',
    description:
      'A vertical node-and-connector flow with labeled edges — process pipelines, politeness ladders, decision paths.',
  },
  timeline: {
    category: 'visual',
    label: 'Timeline',
    description:
      'A vertical timeline of events (when + what + note) — history, schedules, story arcs, aspect narratives.',
  },
  'expandable-comparison': {
    category: 'visual',
    label: 'Expandable Comparison',
    description:
      'Comparison items as expandable cards: summary always visible, detail rows (label/value) on click — for deep multi-facet contrasts.',
  },
  'tabbed-explanation': {
    category: 'visual',
    label: 'Tabbed Explanation',
    description:
      'Several explanations as tabs of nested blocks — same content, grouped facets (usage / register / common errors). Tabs hold any block except tabbed-explanation itself.',
  },
  'concept-map': {
    category: 'visual',
    label: 'Concept Map',
    description:
      'A concept centered with related nodes and labeled relations — the vocabulary constellation of one idea.',
  },
  'char-sequence-demo': {
    category: 'visual',
    label: 'Character Sequence',
    description:
      'A horizontal gallery of per-character stroke-order players for a sequence of characters — tone/vocab lessons covering many chars.',
  },

  // ---- multimodal -----------------------------------------------------------
  'tone-contour': {
    category: 'multimodal',
    label: 'Tone Contours',
    description:
      'Per-syllable tone-shape curves (tones 0–5) with pinyin chips and tone numbers — tone-pair drills and pronunciation focus.',
  },
  'reference-audio': {
    category: 'multimodal',
    label: 'Reference Audio',
    description:
      'A reference line the learner can play aloud (speech synthesis) with pinyin and a note — listen-and-repeat anchors.',
  },
};

/** Runtime kind check: is this block type one of the 27 NEW V2 kinds? */
export function isV2BlockKind(type: string): type is V2BlockKind {
  return (V2_BLOCK_KINDS as readonly string[]).includes(type);
}

/** Category of a registered V2 kind (defaults to 'explanatory' — unreachable for typed callers). */
export function blockCategory(kind: V2BlockKind): V2BlockCategory {
  return BLOCK_V2_REGISTRY[kind]?.category ?? 'explanatory';
}

/** Human label for a kind; unknown strings fall back to themselves (card headers). */
export function blockV2Label(kind: V2BlockKind | string): string {
  return isV2BlockKind(kind) ? BLOCK_V2_REGISTRY[kind].label : kind;
}
