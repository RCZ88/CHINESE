/**
 * HANZI LAB V4 — LessonV2 generation spec (the "lesson-v2" AI task).
 *
 * The V2 contract lets the AI CHOOSE representations per concept instead of
 * filling a fixed block list: a comparison naturally becomes a
 * synonym-comparison; a resultative-complement family becomes a
 * separable-verb / morph-transforms breakdown; a tone lesson becomes
 * tone-contour + char-sequence-demo + audio. Sections structure the lesson.
 *
 * Shared by the aibridge prompt compiler (jsonContractFor 'lesson-v2') and
 * /api/ai/generate-style flows. Never duplicated.
 */
import { LESSON_V2_SCHEMA_VERSION } from './schema';
import { BLOCK_V2_REGISTRY } from './registry';
import { V2_BLOCK_KINDS } from './schema';

export const LESSON_V2_GEN_SPEC_VERSION = 1;

function registryLines(): string {
  return V2_BLOCK_KINDS.map((kind) => {
    const meta = BLOCK_V2_REGISTRY[kind];
    return `  - ${kind} [${meta.category}] — ${meta.description}`;
  }).join('\n');
}

export function buildGenerationSpecV2(): string {
  return `HANZI LAB LESSON-V2 GENERATION CONTRACT v${LESSON_V2_GEN_SPEC_VERSION} (lesson schema v${LESSON_V2_SCHEMA_VERSION})

PURPOSE: teach THIS concept the way IT deserves. You choose the block kinds and
how many sections — a narrow question is NOT stretched into six sections, and a
masterclass is NOT squeezed into one. Representations follow the concept:
- comparing near-synonyms → synonym-comparison (+ common-mistakes)
- one word with several grammatical functions → word-definition + annotated-sentence
- pronunciation/tone focus → tone-contour + char-sequence-demo + reference-audio
- a process or word order → word-order-formula / flow-diagram / draggable-order
- reading material → passage or mini-story + comprehension-questions
- separable verbs / resultative complements → separable-verb + morph-transforms

OUTPUT RULES (absolute):
1. Return exactly ONE JSON object — no prose, no markdown fences, no trailing commas, no keys beyond this contract.
2. Every id (sections, blocks, exercises) is a unique non-empty string.
3. NO "blocks" key at the root — the app derives the flat list from sections.
4. Every targetVocab word is a real Chinese word; prefer words the app resolved in the learner context.

ROOT OBJECT fields:
  - id (REQUIRED): placeholder string, e.g. "ai_lesson_v2" (the app rewrites it).
  - schemaVersion (REQUIRED): exactly ${LESSON_V2_SCHEMA_VERSION}.
  - title (REQUIRED): string; level (REQUIRED): e.g. "HSK 3"; subtitle (optional).
  - source (REQUIRED): "ai-generated".
  - pedagogy (REQUIRED): { "coreIntuition": string, "focusStructure"?: string }.
  - objectives (REQUIRED): string[] (1-4).
  - prerequisites (REQUIRED): string[].
  - targetVocab (REQUIRED): [{ "word": string, "pinyin": string, "meaning": string }].
  - grammarRefs (REQUIRED): string[].
  - sections (REQUIRED): 1-12 section objects. A section groups one teaching
    move (e.g. "The core pattern", "对比: 当前 vs 目前", "Production"). Sections
    may nest ONE level (subsections) and never deeper.

SECTION OBJECT: { "id": string, "title"?: string, "summary"?: string,
  "blocks": [1-24 block objects], "sections"?: [subsections, max 8] }

BLOCK TYPES (discriminated by "type") — CHOOSE per concept, do not force variety.
V1 kinds still allowed: core-intuition, word-order-formula, word-order-transformer,
contrast-table, vocab-cards, examples, character-demo, character-anatomy, dialogue,
exercise, recap (same shapes as the v1 contract; spans/slots on formulas and
examples still apply). New V2 kinds:
${registryLines()}

COMMON BLOCK NOTES:
  - synonym-comparison.words: 2-6 entries, each {word, pinyin?, partOfSpeech?, core, syntax?, contexts?, examples?}; add "ruleOfThumb" when the choice is hard.
  - grammar-rule: statement is a one-line formula like "S + 快要 + V + 了".
  - word-definition.senses: 1-8 {gloss, note?, example?{zh,pinyin?,en?}}.
  - annotated-sentence.annotations: {start, end, label, note?, tone?} — start inclusive, end EXCLUSIVE, indexing the hanzi string's CODE POINTS.
  - segmentation-view.tokens: {text, start, end, isPunct?, gloss?} — text MUST equal the sentence slice [start,end).
  - char-sequence-demo.chars: 2-16 single characters (multi-character stroke gallery).
  - tone-contour.syllables: {char, pinyin, tone 0-5, note?}.
  - comprehension-questions.questions: {prompt, options[2-6], answerIndex, explanation, dimension?}.
  - draggable-order: tokens and answer hold the SAME multiset; answer is the correct order.
  - flow-diagram/concept-map edges reference node ids that exist in "nodes".
  - tabbed-explanation.tabs[].blocks may contain any block EXCEPT tabbed-explanation.
  - knowledge-link: {target:{type:"word"|"character"|"grammar"|"lesson"|"chapter", key}, reason}.

EXERCISES: at least 2 "exercise" blocks somewhere in the lesson (production must
be assessable); they use the SAME v1 exercise schemes (mcq / cloze /
sentence-order / translation / grammar-correction / free-writing / listening /
speaking) with the same answer-shape rules (mcq→answerIndex number; cloze→accepted
array with "_" blanks; sentence-order→tokens/answer same multiset).

STRUCTURE-FIRST REQUIREMENT (unchanged from v1): teach reusable functional
structures (着/了/过, 对…来说, 把/被, 越…越…, 虽然…但是…), not isolated word lists.
DO NOT re-teach anything on the DO-NOT-RETEACH exclusion list packed in the
context — go deeper (application, contrast, production) instead.`;
}
