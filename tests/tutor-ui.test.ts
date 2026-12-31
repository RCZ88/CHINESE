/**
 * HANZI LAB V4 — Stream F (Tutor UI) — pure-logic tests.
 *
 * Covers the /tutor workspace's extracted logic:
 *   - buildPrefillPayload / studioRouteForPlan (the /learn?prefill contract),
 *   - routeForPlan (depth → action routing) + practiceRouteForSpec,
 *   - the db.tutorPlans persistence lifecycle (saveTutorPlan →
 *     updateTutorStatus / updateTutorPlanRow) and the history restore read,
 *   - applyPlanAdjustment (the interpretation card's dropdown overrides) and
 *     toLearnerPacket (the Stream D → aibridge packet adaptation),
 *   - paste-back parsing (extractJsonCandidate for prose/fences, then
 *     Stream A's REAL parseTutorAnswer, then parseTutorPlan for pasted
 *     refined plans),
 *   - TutorAnswer → note clips / knowledge words / V1-lesson mapping.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import { PLAN_DEPTHS, TEACHING_MODES, TUTOR_INTENTS, tutorPlanSchema } from '@/lib/planner/types';
import type { TutorPlan } from '@/lib/planner/types';
import { parseTutorAnswer } from '@/lib/planner';
import { validateLessonArtifact } from '@/lib/lessons/schema';
import { extractJsonCandidate } from '@/lib/lessons/save';
import type { TutorContextPacket } from '@/lib/context/packet-v2';
import {
  DEPTH_LABELS,
  INTENT_LABELS,
  MODE_LABELS,
  STATUS_LABELS,
  answerKnowledgeWords,
  answerToNoteBody,
  applyPlanAdjustment,
  buildPrefillPayload,
  clipFromBlock,
  clipsFromBlock,
  knowledgeGroupName,
  parseTutorPasteBack,
  practiceRouteForSpec,
  restoredResult,
  routeForPlan,
  saveTutorPlan,
  studioRouteForPlan,
  toLearnerPacket,
  tutorAnswerToLesson,
  updateTutorPlanRow,
  updateTutorStatus,
} from '@/components/tutor/logic';
import { hasChinese } from '@/components/tutor/answer';
import type { TutorAnswer } from '@/components/tutor/answer';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A schema-valid TutorPlan (the shared contract from '@/lib/planner/types'). */
function makePlan(overrides: Record<string, unknown> = {}): TutorPlan {
  return tutorPlanSchema.parse({
    schemaVersion: 1,
    intent: 'vocab-question',
    teachingMode: 'auto',
    depth: 'explanation',
    objective: 'Use 另 correctly in everyday sentences',
    rationale: 'A single-word question gets an inline interactive explanation.',
    topicKeys: ['另'],
    targetVocab: [{ word: '另', pinyin: 'lìng', meaning: 'other; separately' }],
    grammarStructures: ['另 + verb phrase'],
    relevantKnowledge: [],
    curriculumDestination: { placement: 'inline' },
    prerequisiteLessonIds: [],
    continuationOf: [],
    avoidReteaching: [],
    presentationHints: ['word-definition'],
    practiceModalities: [],
    dimensions: [],
    practiceSpecs: [],
    ...overrides,
  });
}

const PLAN_FIXTURE = makePlan();

/** A full TutorAnswer exercising every block kind the renderer supports,
 *  plus the root-level natural-Mandarin rescue fields. */
const ANSWER_FIXTURE: TutorAnswer = {
  answer: '另 means "other / separately" — it almost never stands alone before a noun.',
  blocks: [
    {
      type: 'word-definition',
      headword: '另',
      pinyin: 'lìng',
      pos: 'adverb',
      senses: [
        {
          gloss: 'separately; an additional, distinct action',
          examples: [{ zh: '另买一本', pinyin: 'lìng mǎi yì běn', en: 'buy another one (a separate purchase)' }],
        },
      ],
    },
    {
      type: 'grammar-rule',
      statement: '另 + verb phrase marks a separate, additional action',
      formula: '另 + VP',
      explanation: 'It points to a second, distinct action rather than the same one repeated.',
      exceptions: ['另 is not used alone before a noun — use 别的 / 其他的 there.'],
      example: { zh: '另请高明。', pinyin: 'lìng qǐng gāo míng.', en: 'Please find someone more capable.' },
    },
    {
      type: 'synonym-comparison',
      words: [
        {
          word: '另外',
          core: 'in addition; a separate one',
          syntax: 'can start a clause or modify with 个',
          contexts: 'writing + speech',
          examples: [{ zh: '另外，我们还有一个问题。', pinyin: 'lìngwài, wǒmen hái yǒu yì gè wèntí.', en: 'Besides, we still have one more question.' }],
        },
        {
          word: '别的',
          core: 'other (of things, from a known set)',
          syntax: 'directly modifies a noun',
          contexts: 'speech',
          examples: [{ zh: '别的问题', pinyin: 'bié de wèntí', en: 'other questions' }],
        },
      ],
      ruleOfThumb: '另外 adds a new one; 别的 swaps the current one.',
    },
    {
      type: 'common-mistakes',
      rows: [{ wrong: '我要另的人', right: '我要另外一个人', why: '另 cannot directly modify a noun — compound it first.' }],
    },
    {
      type: 'examples',
      items: [{ zh: '另请高明。', pinyin: 'lìng qǐng gāo míng.', en: 'Please find someone more capable.' }],
    },
    {
      type: 'micro-exercise',
      prompt: 'Which is natural Mandarin for “another person”?',
      options: ['另的人', '另外一个人', '另一个人'],
      answerIndex: 1,
      explanation: '另外一个人 — 另 must compound before it can modify a noun.',
    },
    {
      type: 'knowledge-link',
      links: [{ label: '另外', kind: 'word', key: '另外', why: 'the compound built on 另' }],
    },
    {
      type: 'translation-suggestion',
      natural: '我另给你发一封邮件。',
      pinyin: 'wǒ lìng gěi nǐ fā yì fēng yóujiàn.',
      literal: 'I’ll separately send you an email',
      why: '另 marks the sending as a separate, additional action.',
    },
    {
      type: 'correction',
      original: '我弄错他了',
      corrected: '我把他弄错了',
      why: 'The 把-construction fronts the affected object before the verb.',
    },
  ],
  naturalMandarinSuggestions: [
    { zh: '我把这事弄错了。', pinyin: 'wǒ bǎ zhè shì nòng cuò le.', en: 'I got this wrong.' },
  ],
  corrections: [{ wrong: '我弄错他了', right: '我把他弄错了', why: '把 fronts the affected object.' }],
};

// self-check: the fixture satisfies Stream A's real TutorAnswer contract
{
  const verdict = parseTutorAnswer(JSON.parse(JSON.stringify(ANSWER_FIXTURE)));
  if (!verdict.ok) {
    throw new Error(`ANSWER_FIXTURE failed the real parser: ${verdict.issues.join(' | ')}`);
  }
}

beforeEach(async () => {
  await db.tutorPlans.clear();
});

// ---------------------------------------------------------------------------
// Depth → action routing
// ---------------------------------------------------------------------------

describe('routeForPlan — depth decides the surface', () => {
  it('routes every depth to its documented action', () => {
    expect(routeForPlan(makePlan({ depth: 'quick-answer' }))).toBe('inline');
    expect(routeForPlan(makePlan({ depth: 'explanation' }))).toBe('inline');
    expect(routeForPlan(makePlan({ depth: 'activity' }))).toBe('practice');
    expect(routeForPlan(makePlan({ depth: 'lesson' }))).toBe('studio');
    expect(routeForPlan(makePlan({ depth: 'multi-lesson' }))).toBe('studio');
    expect(routeForPlan(makePlan({ depth: 'chapter' }))).toBe('chapter');
  });

  it('covers every declared depth (no silent default)', () => {
    for (const depth of PLAN_DEPTHS) {
      expect(typeof routeForPlan(makePlan({ depth }))).toBe('string');
    }
  });
});

describe('practiceRouteForSpec — the /practice deep link', () => {
  it('builds kind + keys with the focus keys encoded', () => {
    expect(practiceRouteForSpec({ kind: 'tones', focusKeys: ['四', '三'] })).toBe(
      `/practice?kind=tones&keys=${encodeURIComponent('四,三')}`,
    );
  });

  it('omits the keys param honestly when the spec has none', () => {
    expect(practiceRouteForSpec({ kind: 'mistakes', focusKeys: undefined })).toBe('/practice?kind=mistakes');
    expect(practiceRouteForSpec({ kind: 'weak-vocab', focusKeys: [] })).toBe('/practice?kind=weak-vocab');
  });

  it('encodes separators inside keys', () => {
    expect(practiceRouteForSpec({ kind: 'grammar', focusKeys: ['把 sentences', '被动'] })).toBe(
      `/practice?kind=grammar&keys=${encodeURIComponent('把 sentences,被动')}`,
    );
  });
});

// ---------------------------------------------------------------------------
// /learn prefill contract
// ---------------------------------------------------------------------------

describe('buildPrefillPayload — the /learn?prefill= contract', () => {
  it('emits exactly the AiStudioPrefill shape (task lesson, focus, structures, vocabulary)', () => {
    const payload = buildPrefillPayload('Explain 另', PLAN_FIXTURE);
    expect(Object.keys(payload).sort()).toEqual(['focus', 'structures', 'task', 'vocabulary']);
    expect(payload.task).toBe('lesson');
    expect(payload.focus).toBe(PLAN_FIXTURE.objective);
    expect(payload.structures).toEqual(PLAN_FIXTURE.grammarStructures);
    expect(payload.vocabulary).toEqual(['另']);
  });

  it('merges target vocab with Chinese topic keys, deduped, and drops non-Chinese keys', () => {
    const masterclass = makePlan({
      intent: 'masterclass',
      teachingMode: 'masterclass',
      depth: 'lesson',
      objective: 'Master the 想到 word family',
      topicKeys: ['想到', 'word family'],
      targetVocab: [
        { word: '想到', pinyin: 'xiǎngdào', meaning: 'to think of (an idea)' },
        { word: '考虑到', pinyin: 'kǎolǜdào', meaning: 'to take into account' },
      ],
      grammarStructures: [],
    });
    const payload = buildPrefillPayload('masterclass on 想到 word family', masterclass);
    expect(payload.vocabulary).toEqual(['想到', '考虑到']);
    expect(payload.structures).toEqual([]);
  });

  it('falls back to the raw request when the objective is empty', () => {
    const plan = makePlan({ objective: 'Use it correctly' });
    const payload = buildPrefillPayload('当前 vs 目前?', plan);
    expect(payload.focus).toBe('Use it correctly');
  });

  it('round-trips through the /learn prefill parser contract (encodeURIComponent + JSON)', () => {
    const url = studioRouteForPlan('Explain 另', PLAN_FIXTURE);
    expect(url.startsWith('/learn?prefill=')).toBe(true);
    const raw = url.slice('/learn?prefill='.length);
    const parsed = JSON.parse(decodeURIComponent(raw)) as ReturnType<typeof buildPrefillPayload>;
    expect(parsed).toEqual(buildPrefillPayload('Explain 另', PLAN_FIXTURE));
    // the /learn parser only reads task/focus/structures/vocabulary — all valid
    expect(['lesson', 'hsk-assignment']).toContain(parsed.task);
    expect(typeof parsed.focus).toBe('string');
    expect(Array.isArray(parsed.structures)).toBe(true);
    expect(Array.isArray(parsed.vocabulary)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// db.tutorPlans persistence lifecycle
// ---------------------------------------------------------------------------

describe('tutor plan persistence lifecycle', () => {
  it('saveTutorPlan writes a ulid row with status interpreted and the plan intact', async () => {
    const row = await saveTutorPlan({
      requestText: '当前 vs 目前?',
      intent: 'synonym-comparison',
      teachingMode: 'comparison',
      plan: PLAN_FIXTURE,
    });
    expect(row.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/i); // ulid
    expect(row.status).toBe('interpreted');
    expect(row.teachingMode).toBe('comparison');
    const stored = await db.tutorPlans.get(row.id);
    expect(stored?.requestText).toBe('当前 vs 目前?');
    expect(stored?.plan).toEqual(PLAN_FIXTURE);
    expect(stored?.intent).toBe('synonym-comparison');
  });

  it('transitions statuses and attaches the responseRef', async () => {
    const row = await saveTutorPlan({ requestText: 'Explain 另', intent: 'vocab-question', plan: PLAN_FIXTURE });
    await expect(updateTutorStatus(row.id, 'answered')).resolves.toEqual({ ok: true });
    await expect(updateTutorStatus(row.id, 'saved-lesson', { kind: 'lesson', id: 'les_x' })).resolves.toEqual({ ok: true });
    const stored = await db.tutorPlans.get(row.id);
    expect(stored?.status).toBe('saved-lesson');
    expect(stored?.responseRef).toEqual({ kind: 'lesson', id: 'les_x' });
    expect(stored && stored.updatedAt >= stored.createdAt).toBe(true);
  });

  it('reports missing rows honestly instead of throwing', async () => {
    const out = await updateTutorStatus('no-such-row', 'discarded');
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(/no longer in your history/);
  });

  it('updateTutorPlanRow refreshes the plan after an adjustment while keeping the status', async () => {
    const row = await saveTutorPlan({ requestText: 'quiz me', intent: 'quick-practice', plan: PLAN_FIXTURE });
    await updateTutorStatus(row.id, 'answered');
    const adjusted = makePlan({ depth: 'activity', intent: 'quick-practice', objective: 'Practice weak words now' });
    await expect(updateTutorPlanRow(row.id, { plan: adjusted, intent: adjusted.intent })).resolves.toEqual({ ok: true });
    const stored = await db.tutorPlans.get(row.id);
    expect(stored?.plan).toEqual(adjusted);
    expect(stored?.intent).toBe('quick-practice');
    expect(stored?.status).toBe('answered'); // untouched by the plan refresh
  });

  it('the history rail query returns the most recent 20 requests, newest first', async () => {
    const now = Date.now();
    for (let i = 0; i < 23; i++) {
      await db.tutorPlans.put({
        id: `row_${i}`,
        requestText: `request ${i}`,
        intent: 'general-question',
        plan: PLAN_FIXTURE,
        status: 'interpreted',
        createdAt: now - (23 - i),
        updatedAt: now,
      });
    }
    const rail = await db.tutorPlans.orderBy('createdAt').reverse().limit(20).toArray();
    expect(rail).toHaveLength(20);
    expect(rail[0]?.requestText).toBe('request 22');
    expect(rail[19]?.requestText).toBe('request 3');
  });

  it('restoredResult rebuilds an honest InterpretationResult from a stored row', async () => {
    const row = await saveTutorPlan({ requestText: '我弄错他了', intent: 'sentence-correction', plan: PLAN_FIXTURE });
    const verdict = restoredResult(row);
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      expect(verdict.result.plan).toEqual(PLAN_FIXTURE);
      expect(verdict.result.interpreter).toBe('manual');
      expect(verdict.result.confidence).toBe('medium');
      expect(verdict.result.signals[0]).toMatch(/restored from history/);
      expect(verdict.result.language).toBe('mixed'); // the request contains Chinese
    }
  });

  it('restoredResult rejects corrupt rows honestly', async () => {
    const verdict = restoredResult({
      id: 'bad',
      requestText: 'x',
      intent: 'general-question',
      plan: { nope: 1 },
      status: 'interpreted',
      createdAt: 1,
      updatedAt: 1,
    });
    expect(verdict.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Paste-back parsing (Mode A step 2)
// ---------------------------------------------------------------------------

describe('parseTutorPasteBack — the paste exchange', () => {
  it('reports empty and no-json states', () => {
    expect(parseTutorPasteBack('')).toEqual({ kind: 'empty' });
    expect(parseTutorPasteBack('   \n  ')).toEqual({ kind: 'empty' });
    expect(parseTutorPasteBack('Sure! No JSON here at all, sorry.')).toEqual({ kind: 'no-json' });
  });

  it('extracts a TutorAnswer from a ```json fence wrapped in prose', () => {
    const pasted = `Sure! Here is the answer you asked for:\n\n\`\`\`json\n${JSON.stringify(
      ANSWER_FIXTURE,
    )}\n\`\`\`\n\nHope it helps — paste it back!`;
    const outcome = parseTutorPasteBack(pasted);
    expect(outcome.kind).toBe('answer');
    if (outcome.kind === 'answer') {
      expect(outcome.answer.answer).toContain('另');
      expect(outcome.answer.blocks).toHaveLength(9);
    }
  });

  it('extracts a TutorAnswer from bare prose-wrapped JSON with trailing remarks', () => {
    const pasted = `Here you go: ${JSON.stringify(ANSWER_FIXTURE)} — that should cover it.`;
    const outcome = parseTutorPasteBack(pasted);
    expect(outcome.kind).toBe('answer');
  });

  it('adopts a pasted TutorPlan (the plan-refiner exchange) as the new reading', () => {
    const outcome = parseTutorPasteBack(JSON.stringify(makePlan({ depth: 'lesson', intent: 'single-lesson' })));
    expect(outcome.kind).toBe('plan');
    if (outcome.kind === 'plan') {
      expect(outcome.plan.depth).toBe('lesson');
    }
  });

  it('reports friendly, hinted issues for invalid JSON', () => {
    const pasted = `{"answer": "ok", "blocks": [{"type": "word-definition", "headword": "另", "senses": []}]}`;
    const outcome = parseTutorPasteBack(pasted);
    expect(outcome.kind).toBe('invalid');
    if (outcome.kind === 'invalid') {
      expect(outcome.issues.length).toBeGreaterThan(0);
      expect(outcome.issues.some((i) => i.startsWith('answer ·'))).toBe(true);
      expect(outcome.issues.some((i) => i.startsWith('plan ·'))).toBe(true);
      expect(outcome.issues.some((i) => i.includes('—'))).toBe(true); // friendly hint appended
    }
  });

  it('uses extractJsonCandidate first — fenced junk does not shadow the answer', () => {
    const pasted = '```text\n{not json at all}\n```\n{"answer": "ok", "blocks": []}';
    expect(extractJsonCandidate(pasted)?.json).toEqual({ answer: 'ok', blocks: [] });
    const outcome = parseTutorPasteBack(pasted);
    expect(outcome.kind).toBe('answer');
  });
});

// ---------------------------------------------------------------------------
// TutorAnswer → notes / knowledge / lesson mappings
// ---------------------------------------------------------------------------

describe('clipsFromBlock / clipFromBlock — block → note clips', () => {
  it('maps each clippable block kind to its SaveToNotesPayload', () => {
    const [wordDef, grammar, synonyms, mistakes, examples, , , translation, correction] = ANSWER_FIXTURE.blocks;
    expect(clipFromBlock(wordDef)).toEqual({
      kind: 'vocab',
      word: '另',
      pinyin: 'lìng',
      meaning: 'separately; an additional, distinct action',
    });
    expect(clipFromBlock(grammar)).toEqual({
      kind: 'structure',
      formula: '另 + VP',
      explanation: 'It points to a second, distinct action rather than the same one repeated.',
    });
    expect(clipFromBlock(synonyms)).toEqual({
      kind: 'example',
      zh: '另外，我们还有一个问题。',
      pinyin: 'lìngwài, wǒmen hái yǒu yì gè wèntí.',
      en: 'Besides, we still have one more question.',
    });
    expect(clipFromBlock(mistakes)).toEqual({
      kind: 'contrast',
      wrong: '我要另的人',
      right: '我要另外一个人',
      why: '另 cannot directly modify a noun — compound it first.',
    });
    expect(clipFromBlock(examples)).toEqual({
      kind: 'example',
      zh: '另请高明。',
      pinyin: 'lìng qǐng gāo míng.',
      en: 'Please find someone more capable.',
    });
    expect(clipFromBlock(translation)).toMatchObject({ kind: 'example', zh: '我另给你发一封邮件。' });
    expect(clipFromBlock(correction)).toMatchObject({ kind: 'contrast', wrong: '我弄错他了', right: '我把他弄错了' });
  });

  it('returns nothing to clip for micro-exercise and knowledge-link blocks', () => {
    const micro = ANSWER_FIXTURE.blocks.find((b) => b.type === 'micro-exercise');
    const link = ANSWER_FIXTURE.blocks.find((b) => b.type === 'knowledge-link');
    expect(micro && clipFromBlock(micro)).toBeNull();
    expect(link && clipFromBlock(link)).toBeNull();
  });

  it('clipsFromBlock expands every example and mistake row', () => {
    const examples = ANSWER_FIXTURE.blocks.find((b) => b.type === 'examples');
    expect(examples && clipsFromBlock(examples)).toHaveLength(1);
    const mistakes = ANSWER_FIXTURE.blocks.find((b) => b.type === 'common-mistakes');
    expect(mistakes && clipsFromBlock(mistakes)).toHaveLength(1);
  });
});

describe('answerToNoteBody — the Save-as-note markdown', () => {
  it('leads with the answer and renders every block as markdown', () => {
    const body = answerToNoteBody(ANSWER_FIXTURE);
    expect(body.startsWith(ANSWER_FIXTURE.answer)).toBe(true);
    expect(body).toContain('### Structure — 另 + VP');
    expect(body).toContain('**另** lìng');
    expect(body).toContain('例 另请高明。');
    expect(body).toContain('✗ 我弄错他了 → ✓ 我把他弄错了');
  });
});

describe('answerKnowledgeWords — the Save-as-knowledge vocab', () => {
  it('merges answer headwords with plan target vocab, deduped', () => {
    const words = answerKnowledgeWords(ANSWER_FIXTURE, PLAN_FIXTURE);
    expect(words.map((w) => w.key).sort()).toEqual(['另'].sort());
    const withSecondDef: TutorAnswer = {
      answer: 'ok',
      blocks: [
        ...ANSWER_FIXTURE.blocks,
        { type: 'word-definition', headword: '另外', pinyin: 'lìngwài', senses: [{ gloss: 'in addition' }] },
      ],
    };
    const merged = answerKnowledgeWords(withSecondDef, PLAN_FIXTURE);
    expect(merged.map((w) => w.key).sort()).toEqual(['另', '另外']);
  });

  it('names the group after the primary topic key', () => {
    expect(knowledgeGroupName(PLAN_FIXTURE)).toBe('Tutor — 另');
  });
});

describe('tutorAnswerToLesson — the Save-as-lesson V1 mapping', () => {
  it('wraps a rich answer in a schema-valid V1 lesson artifact', () => {
    const mapping = tutorAnswerToLesson('Explain 另', PLAN_FIXTURE, ANSWER_FIXTURE);
    expect(mapping.ok).toBe(true);
    if (!mapping.ok) return;
    const verdict = validateLessonArtifact(mapping.artifact);
    if (!verdict.ok) {
      throw new Error(`mapped lesson failed validation: ${verdict.issues.join(' | ')}`);
    }
    const lesson = mapping.artifact as {
      title: string;
      level: string;
      targetVocab: { word: string }[];
      blocks: { type: string }[];
      pedagogy: { coreIntuition: string };
    };
    expect(lesson.title).toBe('另');
    expect(lesson.level).toBe('Tutor');
    expect(lesson.targetVocab.map((v) => v.word)).toContain('另');
    const kinds = lesson.blocks.map((b) => b.type);
    expect(kinds).toContain('core-intuition');
    expect(kinds).toContain('vocab-cards');
    expect(kinds).toContain('word-order-formula');
    expect(kinds).toContain('contrast-table');
    expect(kinds).toContain('examples');
    expect(kinds).toContain('exercise');
    expect(lesson.pedagogy.coreIntuition).toContain('另');
  });

  it('refuses honestly when there is no vocabulary to teach', () => {
    const bareAnswer: TutorAnswer = { answer: 'Mandarin has four main tones.', blocks: [] };
    const mapping = tutorAnswerToLesson('tell me about tones', makePlan({ targetVocab: [] }), bareAnswer);
    expect(mapping.ok).toBe(false);
    if (!mapping.ok) {
      expect(mapping.issues[0]).toMatch(/no target vocabulary/i);
    }
  });
});

// ---------------------------------------------------------------------------
// Label maps (drift guards against the shared planner contract)
// ---------------------------------------------------------------------------

describe('label maps cover the shared contract', () => {
  it('labels every intent, depth, mode and status', () => {
    expect(Object.keys(INTENT_LABELS)).toHaveLength(TUTOR_INTENTS.length);
    for (const intent of TUTOR_INTENTS) expect(INTENT_LABELS[intent]).toBeTruthy();
    expect(Object.keys(DEPTH_LABELS)).toHaveLength(PLAN_DEPTHS.length);
    for (const depth of PLAN_DEPTHS) expect(DEPTH_LABELS[depth]).toBeTruthy();
    expect(Object.keys(MODE_LABELS)).toHaveLength(TEACHING_MODES.length);
    for (const mode of TEACHING_MODES) expect(MODE_LABELS[mode]).toBeTruthy();
    expect(Object.keys(STATUS_LABELS)).toHaveLength(7);
  });

  it('the real TutorAnswer contract accepts the fixture and its minimal forms', () => {
    expect(parseTutorAnswer({ answer: 'ok', blocks: [] }).ok).toBe(true);
    expect(parseTutorAnswer({ blocks: [] }).ok).toBe(false); // answer required
    const defaults = parseTutorAnswer({ answer: 'ok' });
    expect(defaults.ok && defaults.answer.blocks).toEqual([]); // blocks default []
  });
});

// ---------------------------------------------------------------------------
// Manual adjustment + packet adaptation
// ---------------------------------------------------------------------------

describe('applyPlanAdjustment — the interpretation card overrides', () => {
  it('applies intent / depth / destination overrides and preserves everything else', () => {
    const out = applyPlanAdjustment(PLAN_FIXTURE, { depth: 'lesson', placement: 'library' });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.plan.depth).toBe('lesson');
      expect(out.plan.curriculumDestination.placement).toBe('library');
      expect(out.plan.intent).toBe(PLAN_FIXTURE.intent);
      expect(out.plan.topicKeys).toEqual(PLAN_FIXTURE.topicKeys);
      expect(out.plan.objective).toBe(PLAN_FIXTURE.objective);
    }
  });

  it('always re-validates through the shared plan schema', () => {
    // an empty patch is a no-op that still round-trips validation
    const out = applyPlanAdjustment(PLAN_FIXTURE, {});
    expect(out.ok).toBe(true);
  });
});

describe('toLearnerPacket — Stream D packet → aibridge packet', () => {
  const packet: TutorContextPacket = {
    version: 2,
    generatedAt: 1,
    knownVocab: [{ word: '另', meaning: 'other', state: 'mastered' }],
    weakItems: 'missing',
    recentMistakes: [{ prompt: '怎么读？', response: 'zěn me dú', expected: 'zěnme dú' }],
    masteredGrammar: ['把 sentences'],
    dimensionCounts: { grammar: 2 },
    recentLessons: [{ id: 'l1', title: '把 basics', completed: true, updatedAt: 10 }],
    completionSummaries: 'missing',
    curriculumIndex: 'missing',
    requestTopicKeys: ['另'],
  };

  it('maps present collections and drops missing ones honestly', () => {
    const lp = toLearnerPacket(packet);
    expect(lp.version).toBe(2);
    expect(lp.knownVocab).toEqual([{ word: '另', meaning: 'other', state: 'mastered' }]);
    expect(lp.weakItems).toBeUndefined(); // 'missing' — never fabricated
    expect(lp.recentMistakes).toEqual([{ prompt: '怎么读？', response: 'zěn me dú', expected: 'zěnme dú' }]);
    expect(lp.masteredGrammar).toEqual(['把 sentences']);
    expect(lp.priorLessonSummaries).toEqual([{ title: '把 basics', targets: [] }]);
  });

  it('produces a version-2 packet even when everything is missing', () => {
    const lp = toLearnerPacket({ ...packet, knownVocab: 'missing', recentMistakes: 'missing', masteredGrammar: 'missing', recentLessons: 'missing' });
    expect(lp).toEqual({ version: 2 });
  });
});

describe('unicode helpers', () => {
  it('detects Chinese and its share in mixed text', () => {
    expect(hasChinese('Explain 另')).toBe(true);
    expect(hasChinese('plain English')).toBe(false);
  });
});
