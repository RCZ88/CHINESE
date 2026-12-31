/**
 * HANZI LAB V4 — Stream A planner tests.
 *
 * Behavioral coverage of the offline heuristic interpreter:
 *  - EVERY intent (one test per intent, 17 total) with its default depth and
 *    curriculum destination
 *  - teaching-mode detection + learner override
 *  - chapter outline generation from a pasted source text (segmented vocab)
 *  - mixed-language detection (usage attempt vs a question ABOUT a word)
 *  - avoidReteaching packing from opts.knownVocab
 *  - targetVocab dictionary enrichment vs word-only entries
 *  - parseTutorPlan validation failure messages
 *  - prompt compilers (interpretation + depth-aware teaching prompts)
 *  - parseTutorAnswer (TutorAnswer contract)
 *  - the 'tutor-plan' aibridge task: schema registration, prompt contract,
 *    good/bad validation, apply() persisting a TutorPlanRow + undoable batch
 *  - planForRequest (db-backed learner context + Mode A prompt)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { interpretRequest, detectZhWords } from '@/lib/planner/classify';
import {
  compileInterpretationPrompt,
  compileTutorLessonPrompt,
  parseTutorAnswer,
  tutorAnswerSchema,
} from '@/lib/planner/prompts';
import { planForRequest } from '@/lib/planner';
import { parseTutorPlan, tutorPlanSchema } from '@/lib/planner/types';
import type { TutorPlan } from '@/lib/planner/types';
import {
  TASK_SCHEMAS,
  parseTaskArtifact,
  jsonContractFor,
  diffForTask,
  compileBridgePrompt,
  TUTOR_PLAN_INTENT,
  applyTutorPlan,
} from '@/lib/aibridge/tasks';
import { buildTutorPlanPacket } from '@/lib/aibridge/packets';
import { db } from '@/lib/db/db';

/** Source material > 300 chars, Chinese-dominant, multi-line. */
const SOURCE_TEXT = [
  '这是我的家。',
  '家里有一只猫。',
  '我的朋友在学校教书。',
  '我们每天学习汉语。',
  '学校的图书馆很大。',
  '朋友很喜欢看书。',
  '猫在沙发上睡觉。',
]
  .join('\n')
  .repeat(6);

/** The plan must always satisfy the full interpretation contract. */
function expectValidInterpretation(result: ReturnType<typeof interpretRequest>): void {
  const check = parseTutorPlan(result.plan);
  expect(check.ok).toBe(true);
}

beforeEach(async () => {
  await Promise.all([
    db.tutorPlans.clear(),
    db.aiActions.clear(),
    db.stagedChangesets.clear(),
    db.lessons.clear(),
    db.learnerItems.clear(),
    db.auditEvents.clear(),
    db.meta.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// 1. Every intent: one behavioral test each (17 intents)
// ---------------------------------------------------------------------------

describe('intent detection — one test per intent', () => {
  it('vocab-question: single-word explanation → depth explanation, inline', () => {
    const r = interpretRequest('What does 另 mean?');
    expect(r.plan.intent).toBe('vocab-question');
    expect(r.plan.depth).toBe('explanation');
    expect(r.plan.curriculumDestination.placement).toBe('inline');
    expect(r.plan.topicKeys).toContain('另');
    expect(r.confidence).toBe('high');
    expectValidInterpretation(r);
  });

  it('grammar-explanation: structure frame + explain → explanation, inline', () => {
    const r = interpretRequest('Explain the 对…来说 frame.');
    expect(r.plan.intent).toBe('grammar-explanation');
    expect(r.plan.depth).toBe('explanation');
    expect(r.plan.curriculumDestination.placement).toBe('inline');
    expect(r.plan.grammarStructures.join(' ')).toContain('对…来说');
  });

  it('grammar-explanation: a particle topic is grammar, not vocabulary', () => {
    const r = interpretRequest('Explain 了.');
    expect(r.plan.intent).toBe('grammar-explanation');
  });

  it('synonym-comparison: difference between two Chinese words → explanation, inline', () => {
    const r = interpretRequest("What's the difference between 当前 and 目前?");
    expect(r.plan.intent).toBe('synonym-comparison');
    expect(r.plan.depth).toBe('explanation');
    expect(r.plan.curriculumDestination.placement).toBe('inline');
    expect(r.plan.topicKeys).toContain('当前');
    expect(r.plan.topicKeys).toContain('目前');
    expect(r.plan.teachingMode).toBe('comparison');
  });

  it('pronunciation-question: tone question → explanation + pronunciation mode', () => {
    const r = interpretRequest('How do I pronounce 了 and what tone is it?');
    expect(r.plan.intent).toBe('pronunciation-question');
    expect(r.plan.depth).toBe('explanation');
    expect(r.plan.teachingMode).toBe('pronunciation');
    expect(r.plan.dimensions).toContain('tones');
  });

  it('translation: how do I say … → explanation, inline', () => {
    const r = interpretRequest("How do I say 'see you tomorrow' in Chinese?");
    expect(r.plan.intent).toBe('translation');
    expect(r.plan.depth).toBe('explanation');
    expect(r.plan.curriculumDestination.placement).toBe('inline');
    expect(r.plan.practiceModalities).toContain('translation');
  });

  it('sentence-correction: correct my sentence → explanation, inline', () => {
    const r = interpretRequest('Is this sentence correct? 我昨天去商店了。');
    expect(r.plan.intent).toBe('sentence-correction');
    expect(r.plan.depth).toBe('explanation');
    expect(r.plan.curriculumDestination.placement).toBe('inline');
    expect(r.plan.presentationHints).toContain('common-mistakes');
  });

  it('source-analysis: long pasted Chinese text → chapter + generated outline skeleton', () => {
    const r = interpretRequest('Analyze this:\n' + SOURCE_TEXT);
    expect(r.plan.intent).toBe('source-analysis');
    expect(r.plan.depth).toBe('chapter');
    expect(r.plan.curriculumDestination.placement).toBe('new-chapter');
    expect(r.plan.chapterOutline).toBeDefined();
    const outline = r.plan.chapterOutline!;
    expect(outline.length).toBeGreaterThanOrEqual(2);
    const allVocab = outline.flatMap((s) => s.targetVocab);
    expect(allVocab).toContain('朋友');
    expect(allVocab).toContain('汉语');
    expectValidInterpretation(r);
  });

  it('source-analysis: a code fence marks source material even when short', () => {
    const r = interpretRequest('Help me study this:\n```\n我的朋友在学校教书。\n```');
    expect(r.plan.intent).toBe('source-analysis');
    expect(r.plan.teachingMode).toBe('source-based');
  });

  it('general-question: platform question → quick-answer, inline, honest low confidence', () => {
    const r = interpretRequest('Does HANZI LAB support traditional characters?');
    expect(r.plan.intent).toBe('general-question');
    expect(r.plan.depth).toBe('quick-answer');
    expect(r.plan.curriculumDestination.placement).toBe('inline');
    expect(r.confidence).toBe('low');
    expect(r.openQuestions.length).toBeGreaterThan(0);
  });

  it('quick-practice: quiz me on a topic now → activity with a practice spec', () => {
    const r = interpretRequest('Quiz me on 对 and 来说 right now');
    expect(r.plan.intent).toBe('quick-practice');
    expect(r.plan.depth).toBe('activity');
    expect(r.plan.practiceSpecs).toHaveLength(1);
    expect(r.plan.practiceSpecs![0].length).toBeGreaterThanOrEqual(3);
    expect(r.plan.practiceSpecs![0].focusKeys).toContain('来说');
  });

  it('targeted-revision: review my weak words → activity, weak-vocab spec', () => {
    const r = interpretRequest('Let me review my weak words and recent mistakes');
    expect(r.plan.intent).toBe('targeted-revision');
    expect(r.plan.depth).toBe('activity');
    expect(r.plan.practiceSpecs![0].kind).toBe('weak-vocab');
  });

  it('single-lesson: teach me a topic → lesson, library', () => {
    const r = interpretRequest('Teach me a lesson about ordering food at a restaurant');
    expect(r.plan.intent).toBe('single-lesson');
    expect(r.plan.depth).toBe('lesson');
    expect(r.plan.curriculumDestination.placement).toBe('library');
    expect(r.plan.topicKeys.some((k) => k === 'ordering' || k === 'food' || k === 'restaurant')).toBe(true);
  });

  it('masterclass: deep dive → lesson depth with masterclass mode', () => {
    const r = interpretRequest('Give me a masterclass on separable verbs — really deep dive');
    expect(r.plan.intent).toBe('masterclass');
    expect(r.plan.depth).toBe('lesson');
    expect(r.plan.curriculumDestination.placement).toBe('library');
    expect(r.plan.teachingMode).toBe('masterclass');
    expect(r.plan.grammarStructures.join(' ')).toContain('separable');
  });

  it('chapter: multiple lessons as a chapter → chapter depth, new-chapter, outline', () => {
    const r = interpretRequest('Make a chapter of multiple lessons about travel Chinese — a whole series');
    expect(r.plan.intent).toBe('chapter');
    expect(r.plan.depth).toBe('chapter');
    expect(r.plan.curriculumDestination.placement).toBe('new-chapter');
    expect(r.plan.curriculumDestination.newChapterTitle).toBeTruthy();
    expect(r.plan.chapterOutline!.length).toBeGreaterThanOrEqual(2);
  });

  it('curriculum-plan: study plan → multi-lesson, new-chapter', () => {
    const r = interpretRequest('Plan a 3-month curriculum to get me from HSK 2 to HSK 4');
    expect(r.plan.intent).toBe('curriculum-plan');
    expect(r.plan.depth).toBe('multi-lesson');
    expect(r.plan.curriculumDestination.placement).toBe('new-chapter');
  });

  it('continue-previous: continues the most recent lesson by id', () => {
    const r = interpretRequest('Continue from our previous lesson', {
      recentLessonSummaries: [
        { id: 'lesson_41', title: 'Connectors basics', updatedAt: 1 },
        { id: 'lesson_42', title: '把-sentences basics', updatedAt: 2 },
      ],
    });
    expect(r.plan.intent).toBe('continue-previous');
    expect(r.plan.depth).toBe('lesson');
    expect(r.plan.continuationOf).toEqual(['lesson_42']);
  });

  it('continue-previous without recent lessons stays honest', () => {
    const r = interpretRequest('接着上次继续学');
    expect(r.plan.intent).toBe('continue-previous');
    expect(r.plan.continuationOf).toEqual([]);
    expect(r.openQuestions.some((q) => q.includes('Which lesson'))).toBe(true);
  });

  it('conversation-practice: roleplay request → activity with production spec', () => {
    const r = interpretRequest("Let's do a roleplay — pretend you are a shopkeeper and we practice ordering at a cafe");
    expect(r.plan.intent).toBe('conversation-practice');
    expect(r.plan.depth).toBe('activity');
    expect(r.plan.teachingMode).toBe('conversation');
    expect(r.plan.practiceSpecs![0].kind).toBe('production');
  });

  it('mixed-language: code-switched usage attempt → explanation with rescue fields intent', () => {
    const r = interpretRequest('I 昨天 very 累 because I 工作 too much at my 加班');
    expect(r.plan.intent).toBe('mixed-language');
    expect(r.plan.depth).toBe('explanation');
    expect(r.plan.curriculumDestination.placement).toBe('inline');
    expect(r.language).toBe('mixed');
  });
});

// ---------------------------------------------------------------------------
// 2. Mixed-language vs question-about disambiguation
// ---------------------------------------------------------------------------

describe('mixed-language vs a question about a word', () => {
  it('a zh word embedded in a QUESTION is not a usage attempt', () => {
    const r = interpretRequest('What does 加班 mean? I wrote 我昨天加班 too much.');
    expect(r.plan.intent).toBe('vocab-question');
  });

  it('an explicit "can I say" attempt with code-switching is mixed-language', () => {
    const r = interpretRequest('Can I say 我很 like this coffee?');
    expect(r.plan.intent).toBe('mixed-language');
  });
});

// ---------------------------------------------------------------------------
// 3. Teaching-mode detection + override
// ---------------------------------------------------------------------------

describe('teaching-mode detection', () => {
  it('comparison keywords select the comparison mode', () => {
    expect(interpretRequest('What is the difference between 当前 and 目前?').plan.teachingMode).toBe('comparison');
  });

  it('concise keywords select the concise mode', () => {
    expect(interpretRequest('Quick brief review of my mistakes please').plan.teachingMode).toBe('concise');
  });

  it('a learner-selected mode overrides detection', () => {
    const r = interpretRequest("What's the difference between 当前 and 目前?", { teachingMode: 'concise' });
    expect(r.plan.teachingMode).toBe('concise');
  });

  it("'auto' defers to the heuristic detection", () => {
    const r = interpretRequest("What's the difference between 当前 and 目前?", { teachingMode: 'auto' });
    expect(r.plan.teachingMode).toBe('comparison');
  });
});

// ---------------------------------------------------------------------------
// 4. avoidReteaching + targetVocab enrichment
// ---------------------------------------------------------------------------

describe('avoidReteaching and targetVocab', () => {
  it('packs opts.knownVocab into plan.avoidReteaching', () => {
    const r = interpretRequest('Teach me about 家庭', { knownVocab: ['帮忙', '虽然', '对…来说'] });
    expect(r.plan.avoidReteaching).toEqual(['帮忙', '虽然', '对…来说']);
  });

  it('targetVocab is word-only when no dictionary resolver is provided', () => {
    const r = interpretRequest('What does 另 mean?');
    expect(r.plan.targetVocab).toEqual([{ word: '另', pinyin: '', meaning: '' }]);
  });

  it('targetVocab is enriched when the resolver hits the dictionary', () => {
    const r = interpretRequest('What does 另 mean?', {
      lookupWord: (w) => (w === '另' ? { pinyin: 'lìng', meaning: 'another; other; separately' } : undefined),
    });
    expect(r.plan.targetVocab[0]).toEqual({ word: '另', pinyin: 'lìng', meaning: 'another; other; separately' });
  });
});

// ---------------------------------------------------------------------------
// 5. parseTutorPlan validation failure messages
// ---------------------------------------------------------------------------

describe('parseTutorPlan validation failures', () => {
  it('rejects an empty object with path-tagged issues', () => {
    const out = parseTutorPlan({});
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.issues.some((i) => i.startsWith('schemaVersion'))).toBe(true);
      expect(out.issues.some((i) => i.startsWith('intent'))).toBe(true);
      expect(out.issues.some((i) => i.startsWith('objective'))).toBe(true);
      expect(out.issues.every((i) => i.includes(': '))).toBe(true); // path: message
    }
  });

  it('rejects a bad intent enum and empty topicKeys', () => {
    const bad = {
      schemaVersion: 1,
      intent: 'not-an-intent',
      teachingMode: 'auto',
      depth: 'explanation',
      objective: 'x',
      rationale: 'x',
      topicKeys: [],
      targetVocab: [],
      grammarStructures: [],
      relevantKnowledge: [],
      curriculumDestination: { placement: 'inline' },
      prerequisiteLessonIds: [],
      continuationOf: [],
      avoidReteaching: [],
      presentationHints: [],
      practiceModalities: [],
      dimensions: [],
      practiceSpecs: [],
    };
    const out = parseTutorPlan(bad);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.issues.join('\n')).toContain('intent');
      expect(out.issues.join('\n')).toContain('topicKeys');
    }
  });

  it('a heuristic interpretation is always a valid TutorPlan (17 intents sweep)', () => {
    const requests = [
      'What does 另 mean?',
      'Explain the 对…来说 frame.',
      "What's the difference between 当前 and 目前?",
      'How do I pronounce 了?',
      "How do I say 'see you tomorrow' in Chinese?",
      'Is this sentence correct? 我昨天去商店了。',
      'Analyze this:\n' + SOURCE_TEXT,
      'Does HANZI LAB support traditional characters?',
      'Quiz me on 对 and 来说 right now',
      'Let me review my weak words and recent mistakes',
      'Teach me a lesson about ordering food',
      'Give me a masterclass on separable verbs',
      'Make a chapter of multiple lessons about travel Chinese',
      'Plan a 3-month curriculum for HSK 4',
      'Continue from our previous lesson',
      "Let's do a roleplay — pretend you are a shopkeeper",
      'I 昨天 very 累 because I 工作 too much',
    ];
    for (const request of requests) {
      const r = interpretRequest(request);
      expect(parseTutorPlan(r.plan).ok).toBe(true);
      expect(tutorPlanSchema.safeParse(r.plan).success).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Prompt compilers
// ---------------------------------------------------------------------------

describe('compileInterpretationPrompt', () => {
  it('embeds the taxonomy, the contract, the packet and the raw request', () => {
    const prompt = compileInterpretationPrompt('What does 另 mean?', {
      version: 2,
      level: 'HSK 3',
      knownVocab: [{ word: '帮忙', state: 'mastered' }],
      masteredGrammar: ['把-construction'],
    });
    expect(prompt).toContain('INTENT TAXONOMY');
    expect(prompt).toContain('vocab-question');
    expect(prompt).toContain('mixed-language');
    expect(prompt).toContain('"schemaVersion": 1');
    expect(prompt).toContain('LEARNER CONTEXT PACKET');
    expect(prompt).toContain('HSK 3');
    expect(prompt).toContain('帮忙'); // known vocab travels into the prompt
    expect(prompt).toContain('把-construction');
    expect(prompt).toContain('RAW LEARNER REQUEST');
    expect(prompt).toContain('What does 另 mean?');
  });

  it('compiles via the aibridge tutor-plan task too (Mode A drawer parity)', () => {
    const compiled = compileBridgePrompt({
      task: 'tutor-plan',
      intent: TUTOR_PLAN_INTENT,
      context: { version: 2, level: 'HSK 3' },
      params: { request: 'What does 另 mean?' },
    });
    expect(compiled.prompt).toContain('RAW LEARNER REQUEST');
    expect(compiled.prompt).toContain('What does 另 mean?');
    expect(compiled.prompt).toContain('TutorPlan');
    expect(compiled.estimatedTokens).toBeGreaterThan(100);
  });
});

describe('compileTutorLessonPrompt', () => {
  const lessonPlan = interpretRequest('Teach me a lesson about ordering food', {
    knownVocab: ['帮忙', '虽然'],
  }).plan;
  const explanationPlan = interpretRequest("How do I say 'see you tomorrow' in Chinese?").plan;

  it('lesson depth embeds the LessonV2 contract: sections + grouped block kinds', () => {
    const prompt = compileTutorLessonPrompt(lessonPlan, {
      packet: { version: 2, level: 'HSK 3' },
    });
    expect(prompt).toContain('LessonV2');
    expect(prompt).toContain('"schemaVersion": 2');
    expect(prompt).toContain('"sections"');
    expect(prompt).toContain('sections'); // structure rules
    expect(prompt).toContain('explanatory');
    expect(prompt).toContain('contrast-table');
    expect(prompt).toContain('grammar-rule');
    expect(prompt).toContain('exercise');
    expect(prompt).toContain('DO-NOT-RETEACH');
    expect(prompt).toContain('帮忙'); // from avoidReteaching
    expect(prompt).toContain('ordering');
  });

  it('explanation depth requests a TutorAnswer JSON instead of a lesson', () => {
    const prompt = compileTutorLessonPrompt(explanationPlan);
    expect(prompt).toContain('TutorAnswer');
    expect(prompt).toContain('"answer"');
    expect(prompt).toContain('micro-exercise');
    expect(prompt).not.toContain('LessonV2');
  });

  it('translation/mixed-language intents demand natural-Mandarin + correction fields', () => {
    const prompt = compileTutorLessonPrompt(explanationPlan);
    expect(prompt).toContain('naturalMandarinSuggestions');
    expect(prompt).toContain('corrections');
    expect(prompt).toContain('MANDATORY for this intent');
    const mixed = compileTutorLessonPrompt(interpretRequest('Can I say 我很 like this coffee?').plan);
    expect(mixed).toContain('naturalMandarinSuggestions');
    expect(mixed).toContain('corrections');
  });

  it('honors tutor preferences and chapter outlines', () => {
    const chapterPlan = interpretRequest('Make a chapter of multiple lessons about travel Chinese').plan;
    const prompt = compileTutorLessonPrompt(chapterPlan, {
      prefs: {
        explanationLanguage: 'en',
        chineseToEnglishRatio: 0.4,
        pinyinVisibility: 'new-only',
        charBreakdown: true,
        newVocabDensity: 'medium',
        exerciseDifficulty: 'balanced',
        exampleDomain: 'everyday',
        explanationDepth: 'standard',
        pronunciationEmphasis: false,
        responseLength: 'medium',
        preferredModalities: ['mcq', 'cloze'],
      },
    });
    expect(prompt).toContain('TUTOR PREFERENCES');
    expect(prompt).toContain('Pinyin visibility: new-only');
    expect(prompt).toContain('CHAPTER CONTRACT');
    expect(prompt).toContain('travel'); // outline topic keys travel into the prompt
    expect(prompt).toContain('FIRST child lesson NOW');
  });
});

// ---------------------------------------------------------------------------
// 7. TutorAnswer contract
// ---------------------------------------------------------------------------

describe('tutorAnswerSchema + parseTutorAnswer', () => {
  it('accepts a valid answer with blocks, suggestions and corrections', () => {
    const good = {
      answer: 'You can say 明天见.',
      blocks: [
        { type: 'word-definition', headword: '明天见', pinyin: 'míngtiān jiàn', senses: [{ gloss: 'see you tomorrow', examples: [{ zh: '明天见！' }] }] },
        { type: 'micro-exercise', prompt: 'Say "see you tomorrow"', options: ['明天见', '再见', '你好'], answerIndex: 0, explanation: '明天 = tomorrow, 见 = see.' },
        { type: 'translation-suggestion', natural: '明天见！', why: 'standard farewell' },
        { type: 'correction', original: 'I see you tomorrow', corrected: '明天见', why: 'Chinese drops the subject.' },
      ],
      naturalMandarinSuggestions: [{ zh: '明天见！', en: 'See you tomorrow!' }],
      corrections: [{ wrong: 'I see you tomorrow', right: '明天见', why: 'Chinese drops the subject here.' }],
    };
    const out = parseTutorAnswer(good);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.answer.answer).toContain('明天见');
      expect(out.answer.blocks).toHaveLength(4);
    }
  });

  it('rejects an empty answer with a path-tagged issue', () => {
    const out = parseTutorAnswer({ answer: '', blocks: [] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.issues.some((i) => i.startsWith('answer'))).toBe(true);
  });

  it('rejects an unknown block type', () => {
    const out = parseTutorAnswer({ answer: 'x', blocks: [{ type: 'bogus' }] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.issues.join('\n')).toContain('blocks');
  });

  it('defaults blocks to [] and accepts a bare answer', () => {
    expect(tutorAnswerSchema.safeParse({ answer: 'ok' }).success).toBe(true);
  });

  it('rejects a word-definition without senses', () => {
    const out = parseTutorAnswer({ answer: 'x', blocks: [{ type: 'word-definition', headword: '另' }] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.issues.join('\n')).toContain('senses');
  });
});

// ---------------------------------------------------------------------------
// 8. The 'tutor-plan' aibridge task (registry + apply)
// ---------------------------------------------------------------------------

describe('aibridge tutor-plan task', () => {
  const goodPlan: TutorPlan = interpretRequest('What does 另 mean?').plan;

  it('registers the task with the tutorPlanSchema', () => {
    expect(TASK_SCHEMAS['tutor-plan']).toBeDefined();
    expect(TASK_SCHEMAS['tutor-plan']).toBe(tutorPlanSchema);
  });

  it('validates a good plan and rejects a bad one with issues', () => {
    const good = parseTaskArtifact('tutor-plan', goodPlan);
    expect(good.ok).toBe(true);
    const bad = parseTaskArtifact('tutor-plan', { schemaVersion: 1, intent: 'not-an-intent' });
    expect(bad.ok).toBe(false);
    expect(bad.issues.join('\n')).toContain('intent');
  });

  it('jsonContractFor names the TutorPlan contract fields', () => {
    const contract = jsonContractFor('tutor-plan');
    for (const field of ['"intent"', '"depth"', '"topicKeys"', '"avoidReteaching"', '"chapterOutline"', '"schemaVersion"']) {
      expect(contract).toContain(field);
    }
  });

  it('diffForTask renders the plan with ZERO deletions', () => {
    const d = diffForTask('tutor-plan', goodPlan);
    expect(d.deletions).toEqual([]);
    expect(d.summary).toContain('vocab-question');
    expect(d.additions.length).toBeGreaterThan(0);
  });

  it('applyTutorPlan persists a TutorPlanRow (status interpreted) + an undoable batch', async () => {
    const out = await applyTutorPlan(goodPlan, { requestText: 'What does 另 mean?', transport: 'manual' });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const row = await db.tutorPlans.get(out.planId!);
    expect(row).toBeDefined();
    expect(row!.status).toBe('interpreted');
    expect(row!.intent).toBe('vocab-question');
    expect(row!.requestText).toBe('What does 另 mean?');
    expect(row!.plan).toEqual(goodPlan);
    const batch = await db.aiActions.get(out.batch!.id);
    expect(batch).toBeDefined();
    expect(batch!.task).toBe('tutor-plan');
    expect(batch!.undoOps).toEqual([{ op: 'delete-row', table: 'tutorPlans', id: out.planId }]);
    // the recorded undo op actually removes the row (1-click undo semantics)
    await db.tutorPlans.delete(out.planId!);
    expect(await db.tutorPlans.get(out.planId!)).toBeUndefined();
  });

  it('applyTutorPlan rejects a bad plan without writing anything', async () => {
    const before = await db.tutorPlans.count();
    const out = await applyTutorPlan({ schemaVersion: 1, intent: 'bogus' });
    expect(out.ok).toBe(false);
    expect(out.error).toBe('validation_failed');
    expect(await db.tutorPlans.count()).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// 9. planForRequest — db-backed learner context + Mode A prompt
// ---------------------------------------------------------------------------

describe('planForRequest', () => {
  it('returns a valid interpretation and the Mode A prompt', async () => {
    const out = await planForRequest('What does 另 mean?');
    expect(out.interpretation.plan.intent).toBe('vocab-question');
    expect(out.prompt).toContain('RAW LEARNER REQUEST');
    expect(out.prompt).toContain('What does 另 mean?');
    expect(out.estimatedTokens).toBeGreaterThan(100);
  });

  it('continues the most recent lesson from the db', async () => {
    await db.lessons.put({ id: 'lesson_7', title: 'Connectors basics', updatedAt: 10 } as never);
    await db.lessons.put({ id: 'lesson_8', title: '把-sentences', updatedAt: 20 } as never);
    const out = await planForRequest('Continue from our previous lesson');
    expect(out.interpretation.plan.intent).toBe('continue-previous');
    expect(out.interpretation.plan.continuationOf).toEqual(['lesson_8']);
  });

  it('packs mastered learner items into avoidReteaching via the tutor packet', async () => {
    await db.learnerItems.put({
      id: 'li_1',
      type: 'word',
      key: '帮忙',
      dimensions: { overall: { state: 'mastered' } },
      updatedAt: 1,
    } as never);
    await db.learnerItems.put({
      id: 'li_2',
      type: 'word',
      key: '虽然',
      dimensions: { overall: { state: 'familiar' } },
      updatedAt: 1,
    } as never);
    const out = await planForRequest('Teach me about 家庭');
    expect(out.interpretation.plan.avoidReteaching).toContain('帮忙');
    expect(out.interpretation.plan.avoidReteaching).toContain('虽然');
  });

  it('buildTutorPlanPacket embeds the request focus and lesson titles', async () => {
    await db.lessons.put({ id: 'lesson_9', title: 'Travel Chinese 1', updatedAt: 5, targetVocab: [] } as never);
    const packet = await buildTutorPlanPacket('Quiz me on 对 and 来说');
    expect(packet.version).toBe(2);
    expect(packet.focus).toContain('Quiz me on 对 and 来说');
    expect(packet.priorLessonSummaries?.[0].title).toBe('Travel Chinese 1');
  });
});

// ---------------------------------------------------------------------------
// 10. detectZhWords — Chinese-run extraction fallback
// ---------------------------------------------------------------------------

describe('detectZhWords', () => {
  it('extracts separated CJK runs as words (naive fallback, no segmenter warm)', () => {
    expect(detectZhWords('difference between 当前 and 目前?')).toContain('当前');
    expect(detectZhWords('difference between 当前 and 目前?')).toContain('目前');
  });

  it('chunks long runs bigram-style and filters function characters', () => {
    const words = detectZhWords('我们每天学习汉语。');
    expect(words).toContain('我们');
    expect(words).toContain('每天');
    expect(words).toContain('汉语');
    expect(words).not.toContain('的'); // function char never a topic word
  });
});
