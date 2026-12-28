/**
 * HANZI LAB V4 — Stream F — Tutor UI pure logic + persistence helpers.
 *
 * Everything the /tutor page needs that is meaningfully testable lives here:
 *   - depth→action routing (routeForPlan) and route builders for the practice
 *     launcher and the /learn prefill contract (buildPrefillPayload),
 *   - the db.tutorPlans persistence lifecycle (saveTutorPlan →
 *     updateTutorStatus / updateTutorPlanRow) with honest never-throw
 *     outcomes,
 *   - paste-back parsing (prose-wrapped JSON via extractJsonCandidate, then
 *     an injected TutorAnswer parser, then the real parseTutorPlan — so a
 *     pasted refined PLAN is adopted too),
 *   - TutorAnswer → note / vocab-group / V1-lesson mappings (the "save as…"
 *     actions), and the human-readable label maps for the interpretation UI.
 *
 * No React here — tests import this module freely. Planner imports are the
 * REAL Stream A surface (parseTutorAnswer / parseTutorPlan from '@/lib/planner'),
 * and Stream D's TutorContextPacket adapts into the aibridge
 * LearnerContextPacket the interpret route + prompt compilers consume.
 */
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import type { TutorPlanRow, TutorPlanStatus, VocabGroupItem } from '@/lib/domain/types';
import { parseTutorAnswer, parseTutorPlan, TEACHING_MODES } from '@/lib/planner';
import type {
  InterpretationResult,
  PlanDepth,
  TeachingMode,
  TutorIntent,
  TutorPlan,
} from '@/lib/planner/types';
import type { LearnerContextPacket } from '@/lib/aibridge/types';
import type { TutorContextPacket } from '@/lib/context/packet-v2';
import { extractJsonCandidate, friendlyIssues } from '@/lib/lessons/save';
import { payloadToMarkdown } from '@/lib/notes/clips';
import type { SaveToNotesPayload } from '@/lib/notes/clips';
import type { AiStudioPrefill } from '@/components/learn/AiStudio';
import { hasChinese } from './answer';
import type { TutorAnswer, TutorAnswerBlock } from './answer';

// ---------------------------------------------------------------------------
// Depth → action routing (the surface the plan should produce)
// ---------------------------------------------------------------------------

/** Mode B (/api/ai/interpret) failure classification — mirrors AiStudio's
 *  honest provider states: no-key, spend-cap, provider, network, invalid
 *  (schema issues), other. */
export type ModeBError = {
  kind: 'no-key' | 'spend-cap' | 'provider' | 'network' | 'invalid' | 'other';
  message: string;
  issues?: string[];
};

export type TutorRoute = 'inline' | 'practice' | 'studio' | 'chapter';

/**
 * Which surface a plan lands on, by depth:
 *   quick-answer / explanation → 'inline'  (TutorInlineRenderer + save actions)
 *   activity                   → 'practice' (/practice?kind=…&keys=…)
 *   lesson / multi-lesson      → 'studio'   (/learn?prefill=…)
 *   chapter                    → 'chapter' (outline view + Library queue note)
 */
export function routeForPlan(plan: Pick<TutorPlan, 'depth'>): TutorRoute {
  switch (plan.depth) {
    case 'quick-answer':
    case 'explanation':
      return 'inline';
    case 'activity':
      return 'practice';
    case 'lesson':
    case 'multi-lesson':
      return 'studio';
    case 'chapter':
      return 'chapter';
  }
}

/** The activity-depth practiceSpec shape (subset of TutorPlan.practiceSpecs). */
export type PracticeSpec = NonNullable<TutorPlan['practiceSpecs']>[number];

/**
 * Deep link for one planned practice spec — Stream G's documented contract
 * `/practice?kind=<kind>&keys=<comma-joined focusKeys>`. `keys` is omitted
 * honestly when the spec carries no focus keys.
 */
export function practiceRouteForSpec(spec: Pick<PracticeSpec, 'kind' | 'focusKeys'>): string {
  const keys = (spec.focusKeys ?? []).filter(Boolean);
  const base = `/practice?kind=${encodeURIComponent(spec.kind)}`;
  return keys.length ? `${base}&keys=${encodeURIComponent(keys.join(','))}` : base;
}

// ---------------------------------------------------------------------------
// /learn prefill contract (AiStudioPrefill — must match /learn's parser)
// ---------------------------------------------------------------------------

function dedupe(items: string[]): string[] {
  return [...new Set(items.map((s) => s.trim()).filter(Boolean))];
}

/**
 * Build the /learn?prefill= payload for a plan: the exact AiStudioPrefill
 * shape ({ task, focus, structures, vocabulary }) the Lesson Studio reads —
 * focus carries the plan objective (fallback: the raw request), structures
 * the grammar structures, vocabulary the target words plus Chinese topic
 * keys. The /learn page ignores unknown keys, but this emits none — it
 * matches the documented contract exactly.
 */
export function buildPrefillPayload(request: string, plan: TutorPlan): Required<AiStudioPrefill> {
  const focus = (plan.objective || request).trim() || plan.topicKeys.join(', ');
  const vocabulary = dedupe([
    ...plan.targetVocab.map((v) => v.word),
    ...plan.topicKeys.filter(hasChinese),
  ]);
  const structures = dedupe(plan.grammarStructures);
  return {
    task: 'lesson',
    focus,
    structures,
    vocabulary,
  };
}

/** The /learn URL with the prefill param encoded — what the studio button pushes. */
export function studioRouteForPlan(request: string, plan: TutorPlan): string {
  return `/learn?prefill=${encodeURIComponent(JSON.stringify(buildPrefillPayload(request, plan)))}`;
}

// ---------------------------------------------------------------------------
// db.tutorPlans persistence lifecycle
// ---------------------------------------------------------------------------

export type SaveTutorPlanInput = {
  requestText: string;
  intent: TutorIntent | string;
  teachingMode?: TeachingMode | string;
  plan: TutorPlan;
};

/** Create the TutorPlanRow for an interpreted exchange (status 'interpreted'). */
export async function saveTutorPlan(input: SaveTutorPlanInput): Promise<TutorPlanRow> {
  const now = Date.now();
  const teachingMode = typeof input.teachingMode === 'string' && TEACHING_MODES.includes(input.teachingMode as TeachingMode)
    ? input.teachingMode
    : undefined;
  const row: TutorPlanRow = {
    id: ulid(),
    requestText: input.requestText,
    intent: input.intent,
    teachingMode,
    plan: input.plan,
    status: 'interpreted',
    createdAt: now,
    updatedAt: now,
  };
  await db.tutorPlans.put(row);
  return row;
}

/** Outcome type for the never-throwing update helpers. */
export type DbOutcome = { ok: true } | { ok: false; error: string };

/**
 * Transition a plan row's status (interpreted → answered / saved-lesson /
 * saved-note / saved-practice / discarded …) and optionally attach what the
 * plan produced. Missing rows and Dexie failures are reported honestly.
 */
export async function updateTutorStatus(
  id: string,
  status: TutorPlanStatus,
  responseRef?: TutorPlanRow['responseRef'],
): Promise<DbOutcome> {
  try {
    const row = await db.tutorPlans.get(id);
    if (!row) return { ok: false, error: 'That request is no longer in your history — nothing was changed.' };
    await db.tutorPlans.put({
      ...row,
      status,
      responseRef: responseRef ?? row.responseRef,
      updatedAt: Date.now(),
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'the local database write failed.' };
  }
}

/** Refresh a row's plan after an adjustment (status untouched). */
export async function updateTutorPlanRow(
  id: string,
  patch: { plan?: TutorPlan; intent?: TutorIntent | string; teachingMode?: TeachingMode | string },
): Promise<DbOutcome> {
  try {
    const row = await db.tutorPlans.get(id);
    if (!row) return { ok: false, error: 'That request is no longer in your history — nothing was changed.' };
    await db.tutorPlans.put({
      ...row,
      ...(patch.plan ? { plan: patch.plan } : {}),
      ...(patch.intent ? { intent: patch.intent } : {}),
      ...(patch.teachingMode ? { teachingMode: patch.teachingMode } : {}),
      updatedAt: Date.now(),
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'the local database write failed.' };
  }
}

/**
 * Rebuild an InterpretationResult from a stored history row. The stored row
 * keeps the validated plan; the original signals/confidence are NOT stored,
 * so the rebuilt read is labeled honestly (interpreter 'manual', a restore
 * note among the signals) instead of fabricating the original rationale.
 */
export function restoredResult(row: TutorPlanRow): { ok: true; result: InterpretationResult } | { ok: false; issues: string[] } {
  const verdict = parseTutorPlan(row.plan);
  if (!verdict.ok) return { ok: false, issues: verdict.issues };
  return {
    ok: true,
    result: {
      plan: verdict.plan,
      confidence: 'medium',
      signals: ['restored from history — the original detection signals are not stored'],
      language: hasChinese(row.requestText) ? 'mixed' : 'en',
      interpreter: 'manual',
      openQuestions: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Manual plan adjustment (the interpretation card's dropdowns)
// ---------------------------------------------------------------------------

export type PlanAdjustment = {
  intent?: TutorIntent;
  depth?: PlanDepth;
  placement?: 'inline' | 'library' | 'new-chapter';
};

/**
 * Apply a learner's manual reading adjustment (intent / depth / destination)
 * LOCALLY on the plan — the planner itself exposes no override input, so the
 * adjusted plan is rebuilt field-by-field and re-validated through
 * parseTutorPlan (never an invalid plan). The result is labeled 'manual' by
 * the caller, and the interpretation prompt (request-based) stays valid.
 */
export function applyPlanAdjustment(
  plan: TutorPlan,
  patch: PlanAdjustment,
): { ok: true; plan: TutorPlan } | { ok: false; issues: string[] } {
  const adjusted: TutorPlan = {
    ...plan,
    ...(patch.intent ? { intent: patch.intent } : {}),
    ...(patch.depth ? { depth: patch.depth } : {}),
    ...(patch.placement
      ? {
          curriculumDestination: {
            ...plan.curriculumDestination,
            placement: patch.placement,
          },
        }
      : {}),
  };
  return parseTutorPlan(adjusted);
}

// ---------------------------------------------------------------------------
// Context packet adapter (Stream D's TutorContextPacket → aibridge's
// LearnerContextPacket — what the interpret route and the prompt compilers
// consume; 'missing' collections are dropped, never fabricated)
// ---------------------------------------------------------------------------

export function toLearnerPacket(packet: TutorContextPacket): LearnerContextPacket {
  const recentLessons = packet.recentLessons !== 'missing' ? packet.recentLessons : [];
  return {
    version: 2,
    ...(packet.knownVocab !== 'missing' ? { knownVocab: packet.knownVocab } : {}),
    ...(packet.weakItems !== 'missing' ? { weakItems: packet.weakItems } : {}),
    ...(packet.recentMistakes !== 'missing' ? { recentMistakes: packet.recentMistakes } : {}),
    ...(packet.masteredGrammar !== 'missing' ? { masteredGrammar: packet.masteredGrammar } : {}),
    ...(recentLessons.length
      ? { priorLessonSummaries: recentLessons.map((l) => ({ title: l.title, targets: [] })) }
      : {}),
    ...(packet.curriculumIndex !== 'missing' && packet.curriculumIndex
      ? { textbookCitations: packet.curriculumIndex.map((c) => c.chapterTitle) }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Paste-back parsing (Mode A step 2)
// ---------------------------------------------------------------------------

/** The parser contract Stream A's parseTutorAnswer satisfies. */
export type TutorAnswerParser = (json: unknown) => { ok: true; answer: TutorAnswer } | { ok: false; issues: string[] };

export type PasteBackOutcome =
  | { kind: 'empty' }
  | { kind: 'no-json' }
  | { kind: 'answer'; answer: TutorAnswer }
  | { kind: 'plan'; plan: TutorPlan }
  | { kind: 'invalid'; issues: string[] };

/**
 * Parse a pasted tutor exchange. Prose-wrapped JSON and ```json fences are
 * handled by extractJsonCandidate first; the extracted JSON is then tried as
 * a TutorAnswer (the common case), and — so a copied interpretation prompt's
 * TutorPlan reply can be adopted — as a TutorPlan. Both failures produce the
 * friendly, hinted issue list.
 */
export function parseTutorPasteBack(
  text: string,
  parseAnswer: TutorAnswerParser = parseTutorAnswer,
  parsePlan: (json: unknown) => { ok: true; plan: TutorPlan } | { ok: false; issues: string[] } = parseTutorPlan,
): PasteBackOutcome {
  const trimmed = text.trim();
  if (!trimmed) return { kind: 'empty' };
  const extracted = extractJsonCandidate(trimmed);
  if (!extracted) return { kind: 'no-json' };
  const answerVerdict = parseAnswer(extracted.json);
  if (answerVerdict.ok) return { kind: 'answer', answer: answerVerdict.answer };
  const planVerdict = parsePlan(extracted.json);
  if (planVerdict.ok) return { kind: 'plan', plan: planVerdict.plan };
  const issues = [
    ...friendlyIssues(answerVerdict.issues).map((l) => `answer · ${l}`),
    ...friendlyIssues(planVerdict.issues).map((l) => `plan · ${l}`),
  ];
  return { kind: 'invalid', issues: issues.slice(0, 16) };
}

// ---------------------------------------------------------------------------
// TutorAnswer → notes / vocab-group clips
// ---------------------------------------------------------------------------

/**
 * The note-clip payload(s) a block maps to (empty for blocks with nothing
 * sensible to clip: micro-exercise, knowledge-link).
 */
export function clipsFromBlock(block: TutorAnswerBlock): SaveToNotesPayload[] {
  switch (block.type) {
    case 'word-definition': {
      const out: SaveToNotesPayload[] = [
        { kind: 'vocab', word: block.headword, pinyin: block.pinyin, meaning: block.senses[0]?.gloss },
      ];
      for (const sense of block.senses) {
        for (const ex of sense.examples ?? []) {
          out.push({ kind: 'example', zh: ex.zh, pinyin: ex.pinyin, en: ex.en });
        }
      }
      return out;
    }
    case 'grammar-rule': {
      const out: SaveToNotesPayload[] = [
        {
          kind: 'structure',
          formula: block.formula || block.statement,
          explanation: block.explanation || block.statement,
        },
      ];
      if (block.example) {
        out.push({ kind: 'example', zh: block.example.zh, pinyin: block.example.pinyin, en: block.example.en });
      }
      return out;
    }
    case 'synonym-comparison': {
      const out: SaveToNotesPayload[] = [];
      for (const w of block.words) {
        for (const ex of w.examples ?? []) {
          out.push({ kind: 'example', zh: ex.zh, pinyin: ex.pinyin, en: ex.en });
        }
      }
      if (block.ruleOfThumb) {
        out.push({
          kind: 'structure',
          formula: block.words.map((w) => w.word).join(' vs '),
          explanation: block.ruleOfThumb,
        });
      }
      return out;
    }
    case 'common-mistakes':
      return block.rows.map((r) => ({ kind: 'contrast' as const, wrong: r.wrong, right: r.right, why: r.why }));
    case 'examples':
      return block.items.map((it) => ({ kind: 'example' as const, zh: it.zh, pinyin: it.pinyin, en: it.en }));
    case 'translation-suggestion':
      return [{ kind: 'example', zh: block.natural, pinyin: block.pinyin, en: block.literal ?? block.why }];
    case 'correction':
      return [{ kind: 'contrast', wrong: block.original, right: block.corrected, why: block.why }];
    case 'micro-exercise':
    case 'knowledge-link':
      return [];
  }
}

/** The representative clip for a block's inline "Save" chip (or null). */
export function clipFromBlock(block: TutorAnswerBlock): SaveToNotesPayload | null {
  return clipsFromBlock(block)[0] ?? null;
}

/** The note body for "Save as note": the answer lead + every block's clips
 *  + the root natural-Mandarin suggestions and corrections. */
export function answerToNoteBody(answer: TutorAnswer): string {
  const parts: string[] = [];
  const lead = answer.answer.trim();
  if (lead) parts.push(lead);
  for (const block of answer.blocks) {
    for (const clip of clipsFromBlock(block)) {
      parts.push(payloadToMarkdown(clip));
    }
  }
  for (const suggestion of answer.naturalMandarinSuggestions ?? []) {
    parts.push(payloadToMarkdown({ kind: 'example', zh: suggestion.zh, pinyin: suggestion.pinyin, en: suggestion.en }));
  }
  for (const correction of answer.corrections ?? []) {
    parts.push(payloadToMarkdown({ kind: 'contrast', wrong: correction.wrong, right: correction.right, why: correction.why }));
  }
  return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// TutorAnswer → vocab-group knowledge save
// ---------------------------------------------------------------------------

export type KnowledgeWord = Pick<VocabGroupItem, 'key'> & { pinyin?: string; meaning?: string };

/**
 * The words worth persisting into a vocab group: the answer's word-definition
 * headwords plus the plan's target vocabulary, deduped by word.
 */
export function answerKnowledgeWords(answer: TutorAnswer, plan: Pick<TutorPlan, 'targetVocab'>): KnowledgeWord[] {
  const byWord = new Map<string, KnowledgeWord>();
  for (const def of answer.blocks) {
    if (def.type !== 'word-definition') continue;
    if (!byWord.has(def.headword)) {
      byWord.set(def.headword, {
        key: def.headword,
        pinyin: def.pinyin,
        meaning: def.senses[0]?.gloss,
      });
    }
  }
  for (const v of plan.targetVocab) {
    if (!byWord.has(v.word)) byWord.set(v.word, { key: v.word, pinyin: v.pinyin, meaning: v.meaning });
  }
  return [...byWord.values()];
}

/** Group name for the "save as knowledge" action. */
export function knowledgeGroupName(plan: Pick<TutorPlan, 'topicKeys'>): string {
  const first = plan.topicKeys.find((k) => k.trim()) ?? 'Tutor words';
  return `Tutor — ${first.slice(0, 48)}`;
}

// ---------------------------------------------------------------------------
// TutorAnswer → V1-compatible lesson artifact ("Save as lesson")
// ---------------------------------------------------------------------------

function clampText(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function lessonTitleFor(request: string, plan: Pick<TutorPlan, 'topicKeys'>): string {
  const keys = plan.topicKeys.filter((k) => k.trim());
  if (keys.length) return keys.slice(0, 2).join(' · ');
  const req = request.trim();
  return req ? clampText(req, 60) : 'Tutor answer';
}

/** Merge the plan's target vocab with the answer's word-definition headwords. */
function lessonVocab(plan: TutorPlan, answer: TutorAnswer): { word: string; pinyin: string; meaning: string }[] {
  const byWord = new Map<string, { word: string; pinyin: string; meaning: string }>();
  for (const v of plan.targetVocab) {
    byWord.set(v.word, { word: v.word, pinyin: v.pinyin, meaning: v.meaning });
  }
  for (const def of answer.blocks) {
    if (def.type !== 'word-definition') continue;
    if (!byWord.has(def.headword)) {
      byWord.set(def.headword, {
        word: def.headword,
        pinyin: def.pinyin || '—',
        meaning: def.senses[0]?.gloss || '—',
      });
    }
  }
  return [...byWord.values()];
}

/**
 * Wrap an inline TutorAnswer in a V1-compatible lesson artifact (validated by
 * lessonSchema through saveLessonArtifact): a core-intuition block carries
 * the answer lead, then one block per answer block kind — word-definition →
 * vocab-cards, grammar-rule → word-order-formula, synonym-comparison →
 * contrast-table, examples/translation-suggestion → examples, micro-exercise
 * → a graded mcq exercise, common-mistakes/correction → readable intuition
 * blocks. Returns honest issues when the answer has nothing teachable.
 */
export function tutorAnswerToLesson(
  request: string,
  plan: TutorPlan,
  answer: TutorAnswer,
): { ok: true; artifact: Record<string, unknown> } | { ok: false; issues: string[] } {
  const targetVocab = lessonVocab(plan, answer);
  if (!targetVocab.length) {
    return {
      ok: false,
      issues: [
        'This answer has no target vocabulary — save it as a note, or turn it into a full lesson via the Lesson Studio prefill.',
      ],
    };
  }
  const idBase = `tutor-${ulid().toLowerCase()}`;
  const dimension = plan.dimensions[0] ?? 'grammar';
  const blocks: Record<string, unknown>[] = [
    {
      type: 'core-intuition',
      id: `${idBase}-core`,
      title: 'The short answer',
      body: answer.answer.trim() || plan.objective,
    },
  ];
  for (const block of answer.blocks) {
    switch (block.type) {
      case 'word-definition':
        blocks.push({
          type: 'vocab-cards',
          id: `${idBase}-w-${blocks.length}`,
          title: block.headword,
          items: [
            {
              word: block.headword,
              pinyin: block.pinyin || '—',
              meaning: block.senses[0]?.gloss || '—',
            },
          ],
        });
        break;
      case 'grammar-rule':
        blocks.push({
          type: 'word-order-formula',
          id: `${idBase}-g-${blocks.length}`,
          title: block.title || clampText(block.statement, 48),
          formula: block.formula || block.statement,
          explanation: block.explanation || block.statement,
        });
        break;
      case 'synonym-comparison': {
        const [a, b, ...rest] = block.words;
        if (!a || !b) break;
        const aspectPairs: { why: string; left: string; right: string }[] = [
          { why: 'core meaning', left: a.core, right: b.core },
          { why: 'syntax', left: a.syntax ?? '', right: b.syntax ?? '' },
          { why: 'contexts', left: a.contexts ?? '', right: b.contexts ?? '' },
        ];
        let rows = aspectPairs.filter((p) => p.left.trim() && p.right.trim());
        if (!rows.length) rows = [{ why: 'core meaning', left: a.core, right: b.core }];
        blocks.push({
          type: 'contrast-table',
          id: `${idBase}-s-${blocks.length}`,
          title: block.title || `${a.word} vs ${b.word}`,
          columns: [a.word, b.word] as [string, string],
          rows,
          note: rest.length ? `Also compared: ${rest.map((w) => w.word).join(', ')}.` : block.ruleOfThumb,
        });
        break;
      }
      case 'common-mistakes':
        blocks.push({
          type: 'core-intuition',
          id: `${idBase}-m-${blocks.length}`,
          title: block.title || 'Common mistakes',
          body: block.rows.map((r) => `✗ ${r.wrong} → ✓ ${r.right} — ${r.why}`).join('\n'),
        });
        break;
      case 'examples':
        blocks.push({
          type: 'examples',
          id: `${idBase}-e-${blocks.length}`,
          title: block.title || 'Examples',
          items: block.items.map((it) => ({
            hanzi: it.zh,
            pinyin: it.pinyin || '—',
            translation: it.en || it.note || '—',
          })),
        });
        break;
      case 'micro-exercise': {
        const answerIndex = Math.min(Math.max(block.answerIndex, 0), block.options.length - 1);
        blocks.push({
          type: 'exercise',
          id: `${idBase}-x-${blocks.length}`,
          exercise: {
            kind: 'mcq',
            id: `${idBase}-x-${blocks.length}`,
            prompt: block.prompt,
            options: block.options,
            answerIndex,
            explanation: block.explanation,
            dimension,
          },
        });
        break;
      }
      case 'translation-suggestion':
        blocks.push({
          type: 'examples',
          id: `${idBase}-t-${blocks.length}`,
          title: block.title || 'Natural Mandarin',
          items: [
            {
              hanzi: block.natural,
              pinyin: block.pinyin || '—',
              translation: block.literal || block.why || '—',
            },
          ],
        });
        break;
      case 'correction':
        blocks.push({
          type: 'core-intuition',
          id: `${idBase}-c-${blocks.length}`,
          title: block.title || 'Correction',
          body: [`✗ ${block.original} → ✓ ${block.corrected}`, block.why].filter(Boolean).join('\n'),
        });
        break;
      case 'knowledge-link':
        // references, not teachable content — the objectives carry the topic
        break;
    }
  }
  // root-level natural-Mandarin suggestions + corrections (translation /
  // mixed-language intents) fold into teachable blocks too
  if (answer.naturalMandarinSuggestions?.length) {
    blocks.push({
      type: 'examples',
      id: `${idBase}-nms-${blocks.length}`,
      title: 'Natural Mandarin',
      items: answer.naturalMandarinSuggestions.map((s) => ({
        hanzi: s.zh,
        pinyin: s.pinyin || '—',
        translation: s.en || s.note || '—',
      })),
    });
  }
  if (answer.corrections?.length) {
    blocks.push({
      type: 'core-intuition',
      id: `${idBase}-rc-${blocks.length}`,
      title: 'Corrections',
      body: answer.corrections.map((c) => `✗ ${c.wrong} → ✓ ${c.right} — ${c.why}`).join('\n'),
    });
  }
  const now = Date.now();
  return {
    ok: true,
    artifact: {
      id: idBase,
      schemaVersion: 1,
      title: lessonTitleFor(request, plan),
      level: 'Tutor',
      subtitle: clampText(request.trim(), 120) || undefined,
      source: 'ai-generated',
      objectives: [plan.objective],
      prerequisites: [],
      targetVocab,
      grammarRefs: plan.grammarStructures,
      blocks,
      pedagogy: {
        coreIntuition: answer.answer.trim().slice(0, 400) || plan.objective,
      },
      createdAt: now,
      updatedAt: now,
    },
  };
}

// ---------------------------------------------------------------------------
// Human-readable labels
// ---------------------------------------------------------------------------

export const INTENT_LABELS: Record<TutorIntent, string> = {
  'vocab-question': 'Word question',
  'grammar-explanation': 'Grammar explanation',
  'synonym-comparison': 'Synonym comparison',
  'pronunciation-question': 'Pronunciation question',
  translation: 'Translation request',
  'sentence-correction': 'Sentence correction',
  'source-analysis': 'Source analysis',
  'general-question': 'General question',
  'quick-practice': 'Quick practice',
  'targeted-revision': 'Targeted revision',
  'single-lesson': 'Single lesson',
  masterclass: 'Masterclass',
  chapter: 'Chapter',
  'curriculum-plan': 'Curriculum plan',
  'continue-previous': 'Continue previous',
  'conversation-practice': 'Conversation practice',
  'mixed-language': 'Mixed-language rescue',
};

export const DEPTH_LABELS: Record<PlanDepth, string> = {
  'quick-answer': 'Quick answer',
  explanation: 'Interactive explanation',
  activity: 'Practice activity',
  lesson: 'Full lesson',
  'multi-lesson': 'Multiple lessons',
  chapter: 'Chapter',
};

export const MODE_LABELS: Record<TeachingMode, string> = {
  auto: 'Auto',
  concise: 'Concise',
  masterclass: 'Masterclass',
  comparison: 'Comparison',
  'practical-examples': 'Practical examples',
  conversation: 'Conversation',
  technical: 'Technical',
  'writing-clinic': 'Writing clinic',
  pronunciation: 'Pronunciation',
  'source-based': 'Source-based',
};

export const PLACEMENT_LABELS: Record<'inline' | 'library' | 'new-chapter', string> = {
  inline: 'Inline answer',
  library: 'Lesson library',
  'new-chapter': 'New chapter',
};

export const STATUS_LABELS: Record<TutorPlanStatus, string> = {
  interpreted: 'Interpreted',
  answered: 'Answered',
  'saved-lesson': 'Saved as lesson',
  'saved-note': 'Saved as note',
  'saved-practice': 'Practice started',
  discarded: 'Discarded',
  error: 'Error',
};
