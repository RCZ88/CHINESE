/**
 * HANZI LAB — Lesson generation contract, version 2 (repair §4).
 *
 * ONE versioned specification used by EVERY generation path:
 *   1. `POST /api/ai/generate` (direct API / local LLM),
 *   2. the manual web-chat exchange prompt (handoff.ts + aibridge tasks.ts),
 *   3. pasted-reply import validation feedback (importHandoffResponse).
 *
 * The exercise field tables are rendered from the LIVE Zod schemas in
 * `./schema.ts` so the contract can never drift from validation. A
 * contract-parity test (tests/lessonspec.parity.test.ts) verifies every block
 * type and exercise kind appears here with a validating example.
 */
import { DIMENSIONS } from '../domain/types';
import { LESSON_BLOCK_KINDS, LESSON_SCHEMA_VERSION, exerciseSchema } from './schema';

export const LESSON_GEN_SPEC_VERSION = 3;

// ---------------------------------------------------------------------------
// Structure-first pedagogy (structure-formula pass) — ONE source of truth.
// These sections are embedded in buildGenerationSpec() (used verbatim by the
// manual Mode A prompt, the /api/ai/generate + /api/ai/task Mode B prompts and
// the MCP context packet tool) and re-embedded by the aibridge lesson prompt
// compiler, so every transport carries the SAME pedagogy requirements.
// ---------------------------------------------------------------------------

export const STRUCTURE_FIRST_MARKER = 'STRUCTURE-FIRST REQUIREMENT';
export const DO_NOT_RETEACH_MARKER = 'DO-NOT-RETEACH';

/** The structure-first content policy — reusable structures, not word lists. */
export function structureFirstSection(): string {
  return `${STRUCTURE_FIRST_MARKER} (absolute):
1. The DEFAULT content of every lesson is REUSABLE FUNCTIONAL STRUCTURES and
   patterns, NOT isolated vocabulary lists — vocabulary exists to SUPPORT the
   structure (fill its slots), never as the lesson's purpose in itself.
   Priority sources for the focus structure:
   - aspect/state particles: 着 · 了 · 过 · 起来 · 下去 (verb-internal aspect and phase)
   - high-frequency frames: 对…来说 · 当…的时候 · 把-construction · 被-construction · 连…都 · 除了…以外
   - degree/comparison/logic connectors: 更 · 越…越… · 既然…就… · 不管…都… · 之所以…是因为… · 虽然…但是…
   - practical daily-life and real-world/technical usage patterns (requests,
     reasons, comparisons, changed-state descriptions, tech/work contexts)
2. ONE focus structure per lesson, taught to PRODUCTION depth: the learner
   leaves able to build new sentences with it, not just recognize it.
3. targetVocab words are slot-fillers for the structure (4-8 related items);
   grammarRefs names the structure (e.g. "对…来说 frame", "越…越… correlative").`;
}

/** The exclusion contract — the prompt-side DO-NOT-RETEACH instruction. */
export function doNotReteachInstruction(): string {
  return `${DO_NOT_RETEACH_MARKER} (exclusion contract):
- The LEARNER CONTEXT PACKET carries the learner's already-known/mastered
  grammar structures and verified-known words as an EXPLICIT EXCLUSION LIST.
- NEVER re-teach a mastered pattern as this lesson's objective. A mastered
  structure may appear ONLY as supporting scaffolding inside examples and
  exercises the learner can already handle.
- Verified-known words may appear inside example sentences but are NOT
  teaching targets: targetVocab must introduce genuinely new slot-fillers.
- If the exclusion list covers the requested focus entirely, pick the NEXT
  unmastered structure instead and say why in objectives/prerequisites.`;
}

/** The six mandatory pedagogy sections every generated lesson must include. */
export function mandatorySectionsSection(): string {
  return `MANDATORY LESSON SECTIONS (every generated lesson MUST include ALL six):
1. Core Linguistic Intuition — root "pedagogy": { "coreIntuition": string,
   "focusStructure"?: string } PLUS a core-intuition block: the ONE plain-
   language idea that makes the structure click (why native Chinese organizes
   it this way), not a grammar-lecture.
2. Color-Coded Structure Formula with NAMED SLOTS — a word-order-formula block
   whose "segments" are ordered role-tagged pieces (role: "frame"|"slotA"|
   "slotB"|"slotC"; e.g. 对[frame] + topic[slotA] + 来说[frame] + comment[slotB])
   plus a "slots" legend naming each slot (label = what fills it).
3. Annotated Real-Life Examples with EXPLICIT SPAN ALIGNMENT — an examples
   block where items carry "spans" ({start,end,role,label?} char indices into
   "hanzi"; start inclusive, end exclusive), "pinyinSpans" (indices into
   "pinyin") and "enSpans" (indices into "translation"), so EACH slot is shown
   as the Chinese substring AND the English substring it maps to.
4. Common Mistake ❌ vs Natural Native Chinese ✅ — a contrast-table block
   whose rows may be { "left": error, "right": natural, "why": string } objects
   (legacy [a, b] tuples also validate): learner error vs natural line, with
   the WHY for each contrast.
5. Contextual Dialogue / Mini-passage — a dialogue block reusing THE SAME
   structure across MULTIPLE vocabularies (different slot fillers per line;
   lines may carry role-tagged "spans" into their hanzi).
6. Active Production Exercises — at least 4 "exercise" blocks, mixing:
   slot-filling cloze, sentence-building/ordering (sentence-order),
   error-correction (grammar-correction), and guided daily-life production
   (translation en-zh or free-writing) reusing the focus structure.`;
}

// ---------------------------------------------------------------------------
// Zod v4 introspection (verified against zod@4 internals: `schema._zod.def`)
// ---------------------------------------------------------------------------

type Def = {
  type?: string;
  values?: unknown[];
  entries?: Record<string, unknown>;
  innerType?: { _zod?: { def?: Def } };
  element?: { _zod?: { def?: Def } };
  shape?: Record<string, unknown>;
  options?: { _zod?: { def?: { shape?: Record<string, unknown> } } }[];
};

function defOf(schema: unknown): Def {
  return (schema as { _zod?: { def?: Def } })._zod?.def ?? {};
}

function isOptional(schema: unknown): boolean {
  const fn = (schema as { isOptional?: () => boolean }).isOptional;
  return typeof fn === 'function' && fn.call(schema);
}

function describeType(schema: unknown): string {
  const d = defOf(schema);
  switch (d.type) {
    case 'optional': {
      const inner = d.innerType?._zod?.def;
      return inner ? `optional ${describeType(d.innerType)}` : 'optional';
    }
    case 'literal':
      return `literal "${String(d.values?.[0] ?? '')}"`;
    case 'enum':
      return `enum: ${d.entries ? Object.keys(d.entries).join(' | ') : ''}`;
    case 'array':
      return d.element ? `array of ${describeType(d.element)}` : 'array';
    case 'number': {
      const checks = (d as unknown as { checks?: { format?: string }[] }).checks ?? [];
      return checks.some((c) => c.format === 'safeint') ? 'number (integer)' : 'number';
    }
    default:
      return d.type ?? 'unknown';
  }
}

function unionOptions(union: unknown): Record<string, unknown>[] {
  return defOf(union).options ?? [];
}

/** Field table for one exercise kind, derived from its Zod object shape. */
function fieldRows(shape: Record<string, unknown>, skip: Set<string>): { name: string; req: string; type: string }[] {
  const rows: { name: string; req: string; type: string }[] = [];
  for (const [name, field] of Object.entries(shape)) {
    if (skip.has(name)) continue;
    rows.push({
      name,
      req: isOptional(field) ? 'optional' : 'REQUIRED',
      type: describeType(field),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Valid examples — one per exercise kind and block type (validated below)
// ---------------------------------------------------------------------------

const EXERCISE_EXAMPLES: Record<string, { label: string; json: unknown; why: string }> = {
  mcq: {
    label: 'answerIndex is a NUMBER (0-based index into options), not a generic "answer" string',
    json: {
      kind: 'mcq', id: 'ex_mcq_1', prompt: 'Which means "to help"?',
      promptHanzi: '帮忙',
      options: ['to help', 'to sleep', 'to dance', 'to meet'],
      answerIndex: 0,
      explanation: '帮忙 (bāngmáng) means to help / do a favor.',
      dimension: 'meaning',
    },
    why: 'answerIndex 0 selects options[0]. An out-of-range index is a blocking validation error.',
  },
  cloze: {
    label: 'sentence uses "_" for the blank; accepted is an ARRAY of strings',
    json: {
      kind: 'cloze', id: 'ex_cloze_1',
      sentence: '我想请你帮一个_。',
      accepted: ['忙'],
      translation: 'I want to ask you for a favor.',
      explanation: '帮忙 separates: 帮 + 一个 + 忙.',
      dimension: 'reading',
    },
    why: 'accepted is required even for a single answer: ["忙"]. The blank is the literal underscore character.',
  },
  'sentence-order': {
    label: 'english + tokens + answer; tokens and answer are the SAME multiset',
    json: {
      kind: 'sentence-order', id: 'ex_order_1',
      english: 'Yesterday I danced with friends for a while.',
      tokens: ['跳舞', '昨天', '朋友', '和', '了', '一会儿', '我'],
      answer: ['昨天', '我', '和', '朋友', '跳舞', '了', '一会儿'],
      explanation: 'Time → subject → manner → verb → aspect → duration.',
      dimension: 'grammar',
    },
    why: 'answer is the correct order; tokens holds the same elements (duplicates included) in scrambled order. A multiset mismatch is a blocking error.',
  },
  translation: {
    label: 'direction + prompt + accepted + exampleAnswer',
    json: {
      kind: 'translation', id: 'ex_tr_1', direction: 'en-zh',
      prompt: 'I took a shower before bed.',
      accepted: ['我睡觉前洗了个澡。'],
      exampleAnswer: '我睡觉前洗了个澡。',
      explanation: '洗了个澡 shows the V-O split with measure word.',
      dimension: 'production',
    },
    why: 'accepted lists acceptable natural translations; exampleAnswer shows one model answer.',
  },
  'grammar-correction': {
    label: 'wrong and correct are both plain strings',
    json: {
      kind: 'grammar-correction', id: 'ex_gc_1',
      wrong: '我帮忙了他。',
      correct: '我帮了他一个忙。',
      explanation: '离合词 takes 了 between verb and object: 帮 + 了 + 一个 + 忙.',
      dimension: 'grammar',
    },
    why: 'wrong is the flawed sentence; correct is the fixed one. No options/answerIndex on this kind.',
  },
  'free-writing': {
    label: 'prompt + minChars (integer 1..400) + sampleAnswer',
    json: {
      kind: 'free-writing', id: 'ex_fw_1',
      prompt: 'Describe your day using at least two separable verbs.',
      minChars: 30,
      sampleAnswer: '我今天早上起床以后洗了个澡，然后和朋友见面。',
      explanation: 'Self-assessed against a rubric; production practice.',
      dimension: 'production',
    },
    why: 'minChars is an integer 1-400; the runner enforces a live character count.',
  },
  listening: {
    label: 'audioText is spoken by TTS; answerIndex selects from options',
    json: {
      kind: 'listening', id: 'ex_li_1',
      audioText: '我们明天见面，好吗？',
      question: 'What are they going to do tomorrow?',
      options: ['meet', 'study', 'sleep', 'travel'],
      answerIndex: 0,
      explanation: '见面 jiànmiàn — to meet.',
      dimension: 'listening',
    },
    why: 'audioText is Chinese text (spoken aloud by the app); question and options are the learner\'s language or Chinese.',
  },
  speaking: {
    label: 'phrase + pinyin + translation; optional coaching',
    json: {
      kind: 'speaking', id: 'ex_sp_1',
      phrase: '我帮他一个忙。',
      pinyin: 'wǒ bāng tā yí ge máng.',
      translation: 'I do him a favor.',
      coaching: 'Keep 帮 (bāng) high-level tone; 忙 (máng) rising.',
      dimension: 'pronunciation',
    },
    why: 'pinyin must carry correct tone marks; coaching is optional pronunciation guidance.',
  },
};

const BLOCK_EXAMPLES: Record<string, { label: string; json: unknown }> = {
  'core-intuition': {
    label: 'the ONE central idea, plain language',
    json: { type: 'core-intuition', id: 'b_core', title: 'Core intuition', body: 'Separable verbs (离合词) hide a verb+object structure: 帮忙 is literally "lend busy-ness". Once you see the object inside, 了/过/measure words slot between the halves.' },
  },
  'vocab-cards': {
    label: 'target words with pinyin + meaning (slot-fillers for the structure)',
    json: { type: 'vocab-cards', id: 'b_vocab', title: 'Target vocabulary', items: [{ word: '帮忙', pinyin: 'bāngmáng', meaning: 'to help; do a favor' }] },
  },
  examples: {
    label: 'natural sentences with pinyin + translation + ROLE-TAGGED SPAN ALIGNMENT (spans into hanzi, pinyinSpans into pinyin, enSpans into translation; start inclusive, end exclusive)',
    json: {
      type: 'examples',
      id: 'b_ex',
      title: 'Real usage — annotated',
      items: [
        {
          hanzi: '对我来说，汉语很有意思。',
          pinyin: 'duì wǒ lái shuō, hàn yǔ hěn yǒu yìsi.',
          translation: 'For me, Chinese is really interesting.',
          spans: [
            { start: 0, end: 1, role: 'frame', label: '对' },
            { start: 1, end: 2, role: 'slotA', label: 'stance-holder 我' },
            { start: 2, end: 4, role: 'frame', label: '来说' },
            { start: 5, end: 12, role: 'slotB', label: 'comment 汉语很有意思。' },
          ],
          pinyinSpans: [
            { start: 0, end: 3, role: 'frame' },
            { start: 4, end: 6, role: 'slotA' },
            { start: 7, end: 15, role: 'frame' },
            { start: 17, end: 37, role: 'slotB' },
          ],
          enSpans: [
            { start: 0, end: 6, role: 'slotA' },
            { start: 8, end: 38, role: 'slotB' },
          ],
        },
      ],
    },
  },
  'character-demo': {
    label: 'one hanzi on the stroke plate (title optional)',
    json: { type: 'character-demo', id: 'b_char', char: '忙', note: '忄 heart-radical + 亡: "a heart preoccupied".' },
  },
  'word-order-transformer': {
    label: '2-8 steps contrasting English vs Chinese order',
    json: { type: 'word-order-transformer', id: 'b_wot', title: 'Order shift', steps: [{ en: 'I helped him once.', zh: '我帮了他一次忙。', note: 'aspect 了 and measure 一次 sit inside the V-O compound.' }, { en: 'We helped each other a lot.', zh: '我们互相帮了很多忙。', note: 'quantifier 很多的 modifies the object half.' }], explanation: 'English keeps the verb whole; Chinese interleaves particles between 帮 and 忙.' },
  },
  'character-anatomy': {
    label: 'ONE character decomposed',
    json: { type: 'character-anatomy', id: 'b_anat', char: '忙', components: [{ char: '忄', role: 'semantic', note: 'matters of the heart' }, { char: '亡', role: 'phonetic' }] },
  },
  'contrast-table': {
    label: 'two columns, tuple rows OR {left, right, why?} object rows',
    json: {
      type: 'contrast-table',
      id: 'b_contrast',
      title: '❌ Learner error vs ✅ Natural native Chinese',
      columns: ['❌ 我帮忙了他。', '✅ 我帮了他一个忙。'],
      rows: [
        ['帮我个忙 / 帮了一个忙', '帮助我 / 帮助了他'],
        { left: '我帮忙了他。', right: '我帮了他一个忙。', why: '了 sits between the verb half and the object half of the separable verb 帮忙.' },
      ],
    },
  },
  dialogue: {
    label: 'conversational usage — lines may carry role-tagged spans into their hanzi',
    json: {
      type: 'dialogue',
      id: 'b_dlg',
      title: 'Asking a favor',
      lines: [
        {
          speaker: 'A',
          hanzi: '能帮我个忙吗？',
          pinyin: 'néng bāng wǒ ge máng ma?',
          translation: 'Can you help me a moment?',
          spans: [
            { start: 1, end: 2, role: 'frame', label: '帮 verb half' },
            { start: 2, end: 3, role: 'slotA', label: 'beneficiary 我' },
            { start: 3, end: 5, role: 'frame', label: '个+忙 object half' },
          ],
        },
      ],
    },
  },
  exercise: {
    label: 'wraps one exercise object (see EXERCISE SCHEMES below)',
    json: { type: 'exercise', id: 'b_ex1', exercise: { kind: 'cloze', id: 'ex_cloze_1', sentence: '我想请你帮一个_。', accepted: ['忙'], explanation: '帮忙 separates: 帮 + 一个 + 忙.', dimension: 'reading' } },
  },
  recap: {
    label: 'the takeaway',
    json: { type: 'recap', id: 'b_recap', title: 'Recap', body: 'Separable verbs open between their halves: 帮 + 了/过/个 + 忙. Treat 帮忙、洗澡、见面、跳舞 as structures, not blocks.' },
  },
  'word-order-formula': {
    label: 'the pattern skeleton — with ordered role-tagged segments + named slot legend',
    json: {
      type: 'word-order-formula',
      id: 'b_formula',
      title: '对…来说 formula',
      formula: '对 + [Slot A: stance-holder] + 来说 + [Slot B: comment]',
      explanation: '对…来说 frames a judgement "from the standpoint of" the stance-holder; the comment is what holds from that standpoint.',
      segments: [
        { text: '对', role: 'frame', label: 'frame opener' },
        { text: 'stance-holder', role: 'slotA', label: 'person/topic whose standpoint' },
        { text: '来说', role: 'frame', label: 'frame closer' },
        { text: 'comment', role: 'slotB', label: 'judgement holding from that standpoint' },
      ],
      slots: [
        { role: 'slotA', label: 'Stance-holder (person/topic)' },
        { role: 'slotB', label: 'Comment / judgement' },
      ],
    },
  },
};

// ---------------------------------------------------------------------------
// Contract rendering — derived from the live schemas
// ---------------------------------------------------------------------------

function exerciseContract(): string {
  const parts: string[] = [];
  for (const opt of unionOptions(exerciseSchema)) {
    const shape = defOf(opt).shape ?? {};
    const kind = String(defOf(shape.kind).values?.[0] ?? '');
    const rows = fieldRows(shape, new Set(['kind', 'dimension']));
    const example = EXERCISE_EXAMPLES[kind];
    parts.push(`  ${kind}:
${rows.map((r) => `    - ${r.name}${r.req === 'REQUIRED' ? ' (REQUIRED)' : ' (optional)'}: ${r.type}`).join('\n')}
    - dimension (REQUIRED): one of ${DIMENSIONS.join(' | ')}${example ? `
    Example — ${example.label}:
    ${JSON.stringify(example.json)}
    Why: ${example.why}` : ''}`);
  }
  return parts.join('\n');
}

function blockContract(): string {
  const parts: string[] = [];
  for (const kind of LESSON_BLOCK_KINDS) {
    const ex = BLOCK_EXAMPLES[kind];
    parts.push(`  ${kind}:${ex ? `
    ${ex.label}.
    Example: ${JSON.stringify(ex.json)}` : ''}`);
  }
  return parts.join('\n');
}

export function buildGenerationSpec(): string {
  return `HANZI LAB LESSON GENERATION CONTRACT v${LESSON_GEN_SPEC_VERSION} (lesson schema v${LESSON_SCHEMA_VERSION})

OUTPUT RULES (absolute):
1. Return exactly ONE JSON object — no prose, no markdown fences, no comments, no trailing commas, no keys beyond this contract.
2. All ids (blocks, exercises) must be unique non-empty strings.
3. createdAt/updatedAt are integer epoch milliseconds (the app overwrites them on import; any positive integer is accepted).
4. Every targetVocab word must be a real Chinese word; prefer words the app resolved in the learner context.

ROOT OBJECT fields:
  - id (REQUIRED): string — a placeholder like "ai_lesson"; the app rewrites it.
  - schemaVersion (REQUIRED): number — exactly ${LESSON_SCHEMA_VERSION}.
  - title (REQUIRED): string; level (REQUIRED): string like "HSK 3"; subtitle (optional): string.
  - source (REQUIRED): "ai-generated".
  - pedagogy (REQUIRED for every NEW generation): { "coreIntuition": string (min 1), "focusStructure"?: string } — the Core Linguistic Intuition; optional only so legacy saved lessons keep validating on import.
  - objectives (REQUIRED): string[] 1-4 items — the lesson's teaching goals.
  - prerequisites (REQUIRED): string[] — what the learner should already know.
  - targetVocab (REQUIRED): [{ "word": string, "pinyin": string, "meaning": string }] — 4-8 related items (slot-fillers, see STRUCTURE-FIRST REQUIREMENT).
  - grammarRefs (REQUIRED): string[] — grammar pattern names this lesson teaches.
  - blocks (REQUIRED): 6-12 block objects below, INCLUDING at least 4 "exercise" blocks.
  - createdAt / updatedAt (REQUIRED): numbers.

BLOCK TYPES (discriminated by "type"):
${blockContract()}

EXERCISE SCHEMES (the "exercise" field of an "exercise" block; discriminated by "kind").
Every kind also requires "id" and "dimension". Four CONFIRMED import failure modes you must never produce:
  - mcq's answer is "answerIndex": a NUMBER indexing options — never a generic "answer" string.
  - cloze's "sentence" marks blanks with "_" and its answer is "accepted": an ARRAY of strings — never a single string.
  - sentence-order has "english", "tokens" AND "answer"; tokens and answer hold the SAME multiset (duplicates included).
  - grammar-correction has "wrong" and "correct": plain strings.

${exerciseContract()}

SPAN ALIGNMENT CONTRACT (structure-formula pass):
  - spans / pinyinSpans / enSpans are { "start": int, "end": int, "role": "frame"|"slotA"|"slotB"|"slotC", "label"?: string } objects (pinyinSpans/enSpans carry no label).
  - indices are into the EXACT string they annotate: "spans" → the item's "hanzi", "pinyinSpans" → the item's "pinyin", "enSpans" → the item's "translation"; dialogue-line "spans" → that line's "hanzi".
  - start is INCLUSIVE, end is EXCLUSIVE (JS slice semantics); a span's substring must be a real contiguous slice of the annotated string and use ONLY characters the learner can already read or the lesson teaches.

${structureFirstSection()}

${doNotReteachInstruction()}

${mandatorySectionsSection()}

TEACHING QUALITY REQUIREMENTS:
1. ONE principal grammar objective per lesson (e.g. "separable verbs with aspect particles"), a tight related targetVocab cluster, and exercises reusing the learner's KNOWN vocabulary — solvable, not guesswork.
2. If any target is a separable verb (离合词: 帮忙、洗澡、见面、跳舞、睡觉、起床、聊天、唱歌、拍照、毕业、开会、请假…), teach its verb+object internal structure explicitly: 帮忙 → 帮个忙 → 帮了一个忙; 洗澡 → 洗了个澡 → 洗完澡; 见面 → 见了一次面 → 跟朋友见面; 跳舞 → 跳了一会儿舞. NEVER claim arbitrary characters separate freely.
3. Contrast near pairs in a contrast-table (帮忙 vs 帮助 vs 帮个忙) — and use it for the ❌ vs ✅ common-mistake contrast.
4. Natural, modern example sentences (conversation / school / tech contexts welcome). No word-for-word English calques.
5. Choose "dimension" by the skill actually tested: cloze→reading, order→grammar, pinyin/tones→pinyin/tones, listening→listening, speaking→pronunciation, writing tasks→production or handwriting.
6. Do not use characters beyond the learner's level unless introduced in targetVocab.
7. Include ONE "speaking" exercise when (and only when) the lesson's objective or targets suit spoken production (e.g. dialogues, requests, everyday interaction): the learner records the phrase aloud and self-assesses; a lesson sentence can later be drilled in the Speaking & Tone Studio. Keep it at most one speaking exercise per lesson.`;
}

// ---------------------------------------------------------------------------
// Coverage self-check (also exercised by tests/lessonspec.parity.test.ts)
// ---------------------------------------------------------------------------

export function exampleCoverageReport(): { covered: string[]; missing: string[]; invalid: { kind: string; issues: string }[] } {
  const covered: string[] = [];
  const missing: string[] = [];
  const invalid: { kind: string; issues: string }[] = [];
  for (const opt of unionOptions(exerciseSchema)) {
    const shape = defOf(opt).shape ?? {};
    const kind = String(defOf(shape.kind).values?.[0] ?? '');
    const example = EXERCISE_EXAMPLES[kind];
    if (!example) {
      missing.push(kind);
      continue;
    }
    const parsed = exerciseSchema.safeParse(example.json);
    if (!parsed.success) {
      invalid.push({ kind, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    } else {
      covered.push(kind);
    }
  }
  return { covered, missing, invalid };
}

export function blockCoverageReport(): { covered: string[]; missing: string[]; invalid: string[] } {
  const spec = buildGenerationSpec();
  const covered: string[] = [];
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const kind of LESSON_BLOCK_KINDS) {
    if (!spec.includes(`  ${kind}:`)) {
      missing.push(kind);
      continue;
    }
    if (!BLOCK_EXAMPLES[kind]) {
      invalid.push(kind);
      continue;
    }
    covered.push(kind);
  }
  return { covered, missing, invalid };
}
