/**
 * HANZI LAB V4 — Stream I (wave 2) — REAL learner-request regression scenarios.
 *
 * Twelve end-to-end pipeline scenarios (interpretRequest → assert plan shape →
 * where applicable validate the artifact the plan produces), plus the §11
 * systemic invariants of docs/V4_ARCHITECTURE.md:
 *   - small questions never create permanent lessons (inline route, no prefill)
 *   - broad requests never collapse into one lesson (chapter → separate rows)
 *   - completion-summary continuity flows into the tutor context packet
 *   - learner-context honesty ('missing' markers, never fabricated aggregates)
 *   - TutorAnswer parity: fenced/prose-wrapped paste-back === raw JSON
 *   - tutorAnswerToLesson keeps the legacy V1 save flow working
 *
 * Complements (never duplicates): tests/planner.test.ts (one test per intent,
 * mode detection, contract validation), tests/hierarchy.test.ts (chapter-job
 * mechanics from a hand-written outline), tests/context-v2.test.ts (summary
 * evidence derivation + packet assembly), tests/tutor-ui.test.ts (route table,
 * paste-back kinds, V1 mapping mechanics). Here every input is a REAL learner
 * request and the pipeline is asserted end-to-end.
 *
 * Every interpretation runs ONCE at module load — BEFORE any chapter job can
 * warm the real segmenter (startChapterJob → assembleChildLesson →
 * ensureSegmenter) — so detectZhWords stays on its deterministic naive-bigram
 * path, exactly like a fresh /tutor session.
 *
 * Where actual behavior deviates from the V4 scenario spec, the test asserts
 * the IMPLEMENTED contract and carries a `FIXME(v4): documented actual
 * behavior` comment — the implementation is the spec now; no non-test file
 * was modified by this suite.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { interpretRequest } from '@/lib/planner/classify';
import { parseTutorAnswer, compileTutorLessonPrompt } from '@/lib/planner/prompts';
import { parseTutorPlan } from '@/lib/planner/types';
import type { TutorPlan, InterpretationResult } from '@/lib/planner/types';
import { db } from '@/lib/db/db';
import { buildCompletionSummary, saveCompletionSummary } from '@/lib/learner/summary';
import { buildTutorContextPacket } from '@/lib/context/packet-v2';
import {
  startChapterJob,
  generateNextChild,
  resumeChapterJob,
  getChapterJob,
} from '@/lib/curriculum/chapter-jobs';
import {
  validateLessonV2Artifact,
  toLessonRow,
  flattenSections,
  sectionDepth,
} from '@/lib/lessons/v2/schema';
import { lessonSchema } from '@/lib/lessons/schema';
import {
  routeForPlan,
  parseTutorPasteBack,
  tutorAnswerToLesson,
} from '@/components/tutor/logic';
import type { DictionaryWord, LessonBlock, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// The twelve REAL learner requests, interpreted once (cold segmenter)
// ---------------------------------------------------------------------------

const R1 = interpretRequest('Explain 另.');
const R2 = interpretRequest('What is the difference between 当前 and 目前?');
const R3 = interpretRequest('Teach me three ways to express the idea (方法 / 方式 / 办法)');
const R4 = interpretRequest('Give me a masterclass on 想到 and related words');
// Dictionary-enriched variant of the same request (the real /tutor flow can
// resolve headwords through the local CC-CEDICT index — see planner opts).
const R4_ENRICHED = interpretRequest('Give me a masterclass on 想到 and related words', {
  lookupWord: (w) =>
    w === '想到' ? { pinyin: 'xiǎngdào', meaning: 'to think of; to come to mind (an idea)' } : undefined,
});
const R5 = interpretRequest('How do I say I made a mistake or mixed something up?');
const R6 = interpretRequest("Teach me to say I'm about to go home");
// The translation-shaped phrasing of the same learner goal (scenario 6 variant).
const R6_HOW = interpretRequest("How do I say I'm about to go home?");
const R7 = interpretRequest('Explain 到 versus 至');
const R9 = interpretRequest('Continue from the previous lesson.', {
  recentLessonSummaries: [
    { id: 'lesson_41', title: 'Connectors basics', updatedAt: 1 },
    { id: 'lesson_42', title: '把-sentences basics', updatedAt: 2 },
  ],
  knownVocab: ['帮忙', '虽然', '对…来说'],
});
const R10 = interpretRequest('Teach me through comparisons and examples.');
// The same request with the learner's comparison chip preselected (the
// implemented teaching-mode signal for this phrasing — see the FIXME in §10).
const R10_COMPARISON = interpretRequest('Teach me through comparisons and examples.', {
  teachingMode: 'comparison',
});
const R11 = interpretRequest('I want multiple lessons about this topic: Chinese workplace communication');
const R12 = interpretRequest('Can I say 我弄错他了 when I mean I got him wrong?');

// ---------------------------------------------------------------------------
// Scenario 8 — a pasted programming-engineering log (200+ Chinese chars,
// multi-line, Chinese-dominant; every CJK run is a sequence of real 2-char
// words so the naive bigram fallback yields exactly 18 distinct headwords)
// ---------------------------------------------------------------------------

const TECH_LOG_LINES = [
  '系统日志：服务告警。',
  '网关超时，接口报错。',
  '排查服务，查询日志。',
  '数据查询，缓存失效。',
  '流量负载，系统超时。',
  '节点报错，网关告警。',
  '扩容节点，恢复服务。',
  '缓存失效，接口超时。',
  '数据负载，流量告警。',
  '系统报错，服务排查。',
  '日志排查，缓存超时。',
  '网关负载，接口失效。',
  '数据扩容，节点恢复。',
  '查询超时，报错日志。',
  '流量扩容，系统恢复。',
  '服务告警，排查网关。',
  '缓存负载，数据告警。',
  '节点超时，恢复接口。',
  '系统扩容，流量恢复。',
  '服务恢复，缓存恢复。',
  '日志恢复，网关超时。',
  '数据节点，服务恢复。',
  '查询扩容，缓存负载。',
  '告警接口，排查系统。',
  '流量网关，报错节点。',
  '系统服务，恢复日志。',
];
const SCENARIO_8_REQUEST =
  'Build a lesson using this programming-engineering log:\n' + TECH_LOG_LINES.join('\n');
const R8 = interpretRequest(SCENARIO_8_REQUEST);

/** The plan must always satisfy the full interpretation contract. */
function expectValidPlan(result: InterpretationResult): TutorPlan {
  const check = parseTutorPlan(result.plan);
  expect(check.ok).toBe(true);
  return result.plan;
}

// ---------------------------------------------------------------------------
// Realistic TutorAnswer samples (what the teaching prompt's contract produces)
// ---------------------------------------------------------------------------

/** Scenario 1 — the inline interactive answer for "Explain 另." */
const LING_ANSWER_JSON = {
  answer:
    '另 (lìng) means "other / another" — a single-character, written-leaning word that binds tightly to the measure word or verb that follows it. In speech you usually reach for 另外 or 其他; 另 survives in fixed patterns like 另一个 and 另有安排.',
  blocks: [
    {
      type: 'word-definition',
      headword: '另',
      pinyin: 'lìng',
      pos: 'adverb / attributive',
      senses: [
        {
          gloss: 'another; the other; separately',
          examples: [
            { zh: '另一个方法', pinyin: 'lìng yī gè fāngfǎ', en: 'another method' },
            { zh: '另有安排', pinyin: 'lìng yǒu ānpái', en: 'to have other arrangements' },
          ],
        },
      ],
      note: 'Literary register — notices, formal writing, fixed compounds.',
    },
    {
      type: 'grammar-rule',
      statement: '另 never stands alone in a sentence — it fuses with the following measure word or verb.',
      formula: '另 + Measure Word + Noun / 另 + V',
      explanation:
        '另一个, 另一种, 另一次, 另想办法 ("find another way") — the measure word is mandatory between 另 and the noun.',
      example: { zh: '我们再想另一个办法。', pinyin: 'Wǒmen zài xiǎng lìng yī gè bànfǎ.', en: "Let's think of another way." },
    },
    {
      type: 'synonym-comparison',
      title: '另 vs 其他 vs 另外',
      words: [
        {
          word: '另',
          core: 'single "other" — written, binds to the next measure word/verb',
          syntax: '另 + M + N',
          contexts: 'formal writing, notices: 另有规定',
          examples: [{ zh: '另有一种可能。', en: 'There is another possibility.' }],
        },
        {
          word: '其他',
          core: 'general "other" for people or things, usually plural or uncounted',
          syntax: '其他 + N (measure word optional)',
          contexts: 'neutral, spoken and written: 其他人, 其他问题',
          examples: [{ zh: '还有其他问题吗？', en: 'Any other questions?' }],
        },
        {
          word: '另外',
          core: 'conversational "another / in addition" — also a sentence adverb',
          syntax: '另外 + (M) + N / sentence-initial 另外,…',
          contexts: 'speech, everyday writing: 另外一个人, 另外我们还要…',
          examples: [{ zh: '另外一个人来过。', en: 'Another person came by.' }],
        },
      ],
      ruleOfThumb: 'One specific other → 另 + M + N; "the rest" plural → 其他; talking → 另外.',
    },
    {
      type: 'common-mistakes',
      rows: [
        {
          wrong: '其他一个方法',
          right: '另一个方法',
          why: '其他 selects plural/uncounted nouns — a single counted "other" needs 另 + measure word.',
        },
        {
          wrong: '另要一个',
          right: '另外要一个',
          why: 'Spoken standalone "additionally" is 另外; bare 另 cannot head the verb directly in speech.',
        },
        {
          wrong: '另的方法',
          right: '另一种方法',
          why: 'The measure word cannot be dropped between 另 and the noun.',
        },
      ],
    },
    {
      type: 'micro-exercise',
      prompt: 'Pick the natural one: "Let\'s try ___ method." (exactly one other method)',
      options: ['另一种方法', '其他一种方法', '另方法'],
      answerIndex: 0,
      explanation: 'A single, counted "other" is 另 + measure word 种 + noun; 其他 needs plural nouns and 另 cannot drop the measure word.',
    },
  ],
} as const;

/** Scenario 6 — the answer that teaches 快要…了 and the return-family contrast. */
const GOING_HOME_ANSWER_JSON = {
  answer:
    "To say you're about to go home: 我快要回家了 (Wǒ kuàiyào huí jiā le). 快要 … 了 marks an action that is imminent — the 了 is mandatory, not optional.",
  blocks: [
    {
      type: 'grammar-rule',
      statement: '快要 … 了 marks an action about to happen — 了 must close the phrase.',
      formula: 'S + 快要 + V (phrase) + 了',
      explanation:
        '快要 and 就要 are interchangeable here; adverbs like 马上 push it even closer to "right away". Without 了 the sentence is ungrammatical.',
      example: { zh: '我快要回家了。', pinyin: 'Wǒ kuàiyào huí jiā le.', en: "I'm about to go home." },
      exceptions: ['In the near-past the frame flips: 快到家了 (almost arrived) uses the same 了.'],
    },
    {
      type: 'synonym-comparison',
      title: '回去 vs 回来 vs 到家',
      words: [
        {
          word: '回去',
          core: 'return THERE — away from where the speaker is now',
          syntax: '回 + 去',
          contexts: 'you are not at the destination and not moving toward the speaker',
          examples: [{ zh: '你们几点回去？', en: 'What time are you (two) heading back?' }],
        },
        {
          word: '回来',
          core: 'come HERE — movement back toward the speaker',
          syntax: '回 + 来',
          contexts: 'the destination is where the speaker is or will be',
          examples: [{ zh: '妈妈回来了！', en: 'Mom is back!' }],
        },
        {
          word: '到家',
          core: 'arrive home — the endpoint reached, not the movement',
          syntax: 'V + 到 + 家',
          contexts: 'emphasis on having gotten there: 快到家了',
          examples: [{ zh: '他快到家了。', en: "He's almost home." }],
        },
      ],
      ruleOfThumb: '回+去/回来 set the direction of travel; 到家 states arrival — the pair is direction vs endpoint.',
    },
    {
      type: 'examples',
      items: [
        { zh: '我快要回家了。', pinyin: 'Wǒ kuàiyào huí jiā le.', en: "I'm about to go home." },
        { zh: '我马上就回去了。', pinyin: 'Wǒ mǎshàng jiù huíqù le.', en: "I'm heading back right away." },
        { zh: '他快到家了。', pinyin: 'Tā kuài dào jiā le.', en: "He's almost home." },
      ],
    },
  ],
  naturalMandarinSuggestions: [
    { zh: '我快要回家了。', pinyin: 'Wǒ kuàiyào huí jiā le.', en: "I'm about to go home." },
    { zh: '我马上就回去了。', pinyin: 'Wǒ mǎshàng jiù huíqù le.', en: 'I’m heading back right away.' },
  ],
} as const;

/** Scenario 12 — the natural-Mandarin rescue for 我弄错他了. */
const NONGCUO_ANSWER_JSON = {
  answer:
    '我弄错他了 is understandable but unidiomatic. With 弄错 the thing you got wrong is the object, so the person moves in front with 把: 我把他弄错了. If you mean you mistook him for someone else, the idiom is 我认错人了.',
  blocks: [
    {
      type: 'correction',
      original: '我弄错他了',
      corrected: '我把他弄错了',
      why: '弄错 takes the misplaced THING as its object; the affected person is fronted with 把.',
    },
    {
      type: 'correction',
      original: '我弄错他了',
      corrected: '我认错人了',
      why: '"I mistook him for someone else" is the fixed idiom 认错人.',
    },
  ],
  naturalMandarinSuggestions: [
    { zh: '我把他弄错了。', pinyin: 'Wǒ bǎ tā nòngcuò le.', en: 'I got him wrong.' },
    { zh: '我认错人了。', pinyin: 'Wǒ rèncuò rén le.', en: 'I mistook the person.' },
    { zh: '我误会他了。', pinyin: 'Wǒ wùhuì tā le.', en: 'I misunderstood him.' },
  ],
  corrections: [
    {
      wrong: '我弄错他了',
      right: '我把他弄错了',
      why: '弄错 puts the mistaken thing after the verb; the person is fronted with 把.',
    },
    {
      wrong: '我弄错他了',
      right: '我认错人了',
      why: 'Mixing up a PERSON is 认错人, not 弄错 + person.',
    },
  ],
} as const;

/** Scenario 4 — the quick inline take on the 想-complement family (used for the
 *  tutorAnswerToLesson V1-parity invariant). */
const XIANGDAO_ANSWER_JSON = {
  answer:
    '想到 means the idea ARRIVES at you — "it occurred to me". 想起 means you RETRIEVE something from memory. Both are 想 + a result/direction complement, so the difference is where the thinking lands.',
  blocks: [
    {
      type: 'word-definition',
      headword: '想到',
      pinyin: 'xiǎngdào',
      senses: [
        {
          gloss: 'to think of; to have (an idea) come to mind',
          examples: [{ zh: '我突然想到一个好主意。', pinyin: 'Wǒ tūrán xiǎngdào yī gè hǎo zhǔyi.', en: 'I suddenly thought of a good idea.' }],
        },
      ],
    },
    {
      type: 'word-definition',
      headword: '想起',
      pinyin: 'xiǎngqǐ',
      senses: [
        {
          gloss: 'to recall; to bring back to memory',
          examples: [{ zh: '我想起了他的名字。', pinyin: 'Wǒ xiǎngqǐle tā de míngzi.', en: "I remembered his name." }],
        },
      ],
    },
    {
      type: 'synonym-comparison',
      words: [
        { word: '想到', core: 'the idea arrives — often unsought', syntax: '想 + 到', examples: [{ zh: '我想到一个办法。', en: 'An idea occurred to me.' }] },
        { word: '想起', core: 'you retrieve something already stored', syntax: '想 + 起', examples: [{ zh: '我想起那首歌。', en: 'That song came back to me.' }] },
      ],
      ruleOfThumb: 'New idea landing → 想到; old memory surfacing → 想起.',
    },
    {
      type: 'micro-exercise',
      prompt: '"The song suddenly came back to me" — which verb?',
      options: ['我想起了那首歌。', '我想到了那首歌。', '我想了那首歌。'],
      answerIndex: 0,
      explanation: 'A memory surfacing is 想起; 想到 is for ideas that arrive, not things you retrieve.',
    },
  ],
} as const;

// ---------------------------------------------------------------------------
// Scenario 4 — a hand-written LessonV2 masterclass artifact on the 想-family
// (resultative/potential complements; morph-transforms + separable-verb +
// synonym-comparison blocks; a nested edge-case section; production exercises)
// ---------------------------------------------------------------------------

const XiangdaoMasterclassV2 = {
  id: 'mc_xiangdao_family_v2',
  schemaVersion: 2,
  title: 'The 想-complement family: 想到、想起、想出 and their potential forms',
  level: 'HSK 4',
  subtitle: 'Resultative and potential complements of 想',
  source: 'ai-generated',
  objectives: [
    'Distinguish 想到 / 想起 / 想出 by where the thinking lands',
    'Form negative potential complements 想不起来 / 想不出',
  ],
  prerequisites: ['resultative complements (V + 到 / 起 / 出)'],
  targetVocab: [
    { word: '想到', pinyin: 'xiǎngdào', meaning: 'to think of; to have an idea come to mind' },
    { word: '想起', pinyin: 'xiǎngqǐ', meaning: 'to recall; to bring back to memory' },
    { word: '想出', pinyin: 'xiǎngchū', meaning: 'to come up with (a solution/idea)' },
    { word: '想不起来', pinyin: 'xiǎng bu qǐlái', meaning: 'cannot recall (negative potential)' },
    { word: '想不出', pinyin: 'xiǎng bu chū', meaning: 'cannot come up with (negative potential)' },
  ],
  grammarRefs: ['resultative complement', 'potential complement'],
  pedagogy: {
    coreIntuition: '想 + 到/起/出 means the thinking REACHES an endpoint — arriving, retrieving, producing.',
    focusStructure: '想 + result/direction complement (到 / 起 / 出 / 不…) ',
  },
  sections: [
    {
      id: 'mc_s1',
      title: 'The core intuition',
      summary: 'One verb, three endpoints.',
      blocks: [
        {
          type: 'core-intuition',
          id: 'mc_b_core',
          title: 'Thinking that reaches somewhere',
          body: 'Chinese treats 想 + complement like a journey: 到 = arrive at the idea, 起 = lift it out of memory, 出 = produce it. Pick the complement by the endpoint, not the dictionary.',
        },
        {
          type: 'word-definition',
          id: 'mc_b_def',
          word: '想到',
          pinyin: 'xiǎngdào',
          partOfSpeech: 'verb',
          senses: [
            {
              gloss: 'to think of; to have (an idea) occur to one',
              note: 'The idea arrives — often unsought.',
              example: { zh: '我突然想到一个好主意。', pinyin: 'Wǒ tūrán xiǎngdào yī gè hǎo zhǔyi.', en: 'A good idea suddenly occurred to me.' },
            },
          ],
          etymology: '想 (think) + 到 (arrive at)',
        },
        {
          type: 'grammar-rule',
          id: 'mc_b_rule',
          title: 'The resultative frame',
          statement: '想 + Result complement = the thinking reaches an endpoint',
          formula: '想 + 到 / 起 / 出 (+ object)',
          explanation: 'The complement encodes the endpoint of the mental act, so translating 想 alone never captures the sentence.',
          register: 'Neutral — spoken and written alike.',
          exceptions: ['想起 needs a memory object: *我想起了 (missing what) is incomplete.'],
        },
        {
          type: 'morph-transforms',
          id: 'mc_b_morph',
          base: '想',
          transforms: [
            { form: '想到', example: '我想到一个办法。', note: 'arrive at an idea' },
            { form: '想起', example: '我想起了他的名字。', note: 'retrieve a memory' },
            { form: '想出', example: '我们想出了新方案。', note: 'produce a solution' },
            { form: '想不起来', example: '他的名字我想不起来了。', note: 'potential, negative' },
            { form: '想不出', example: '我想不出更好的办法。', note: 'potential, negative' },
          ],
        },
      ],
    },
    {
      id: 'mc_s2',
      title: 'Choosing between the family members',
      summary: 'Contrast the three productive forms.',
      blocks: [
        {
          type: 'synonym-comparison',
          id: 'mc_b_cmp',
          title: '想到 vs 想起 vs 想出',
          focus: 'Where does the thinking land?',
          words: [
            {
              word: '想到',
              pinyin: 'xiǎngdào',
              partOfSpeech: 'verb',
              core: 'the idea arrives — often unsought',
              syntax: '想 + 到',
              contexts: ['sudden realizations', 'planned outcomes'],
              examples: [{ zh: '我想到一个办法。', en: 'An idea occurred to me.' }],
            },
            {
              word: '想起',
              pinyin: 'xiǎngqǐ',
              partOfSpeech: 'verb',
              core: 'a stored memory surfaces',
              syntax: '想 + 起',
              contexts: ['reminiscing', 'recognizing'],
              examples: [{ zh: '我想起那首歌。', en: 'That song came back to me.' }],
            },
            {
              word: '想出',
              pinyin: 'xiǎngchū',
              partOfSpeech: 'verb',
              core: 'you produce an answer that did not exist yet',
              syntax: '想 + 出',
              contexts: ['problem solving', 'brainstorming'],
              examples: [{ zh: '我们想出了新方案。', en: 'We came up with a new plan.' }],
            },
          ],
          ruleOfThumb: 'Arriving → 想到; retrieving → 想起; producing → 想出.',
        },
      ],
      sections: [
        {
          id: 'mc_s2_edge',
          title: 'Edge cases',
          summary: 'The potential forms.',
          blocks: [
            {
              type: 'separable-verb',
              id: 'mc_b_sep',
              verb: '想起来',
              pinyin: 'xiǎng qǐlái',
              components: [
                { char: '想', role: 'verb — the mental act' },
                { char: '起来', role: 'directional complement — out of memory' },
              ],
              patterns: [
                {
                  pattern: '想不起来',
                  example: '他的名字我想不起来了。',
                  ungrammatical: '不想起来他的名字。',
                  note: 'Negative potential: insert 不 between verb and complement.',
                },
                {
                  pattern: '想得起来',
                  example: '她的电话号码我还想得起来。',
                  ungrammatical: '想起来得了。',
                  note: 'Affirmative potential with 得.',
                },
              ],
            },
            {
              type: 'common-mistakes',
              id: 'mc_b_mistakes',
              title: 'Learner slips',
              mistakes: [
                { wrong: '我不想起他的名字。', right: '我想不起他的名字。', why: 'Negating the verb refuses the whole act; the potential complement 不起 negates the ABILITY to recall.' },
                { wrong: '我想起来这个主意了。', right: '我想到了这个主意。', why: 'A brand-new idea arrives (想到); 想起 presupposes it was already in memory.' },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'mc_s3',
      title: 'Produce it',
      summary: 'Active production.',
      blocks: [
        {
          type: 'exercise',
          id: 'mc_b_x1',
          exercise: {
            kind: 'mcq',
            id: 'mc_ex_mcq',
            prompt: '"That song suddenly came back to me" — which one is natural?',
            options: ['我想起了那首歌。', '我想到那首歌了。', '我不想起那首歌。'],
            answerIndex: 0,
            explanation: 'A memory surfacing is 想起; the potential-negative 想不起 means you cannot recall it.',
            dimension: 'meaning',
          },
        },
        {
          type: 'exercise',
          id: 'mc_b_x2',
          exercise: {
            kind: 'translation',
            direction: 'en-zh',
            id: 'mc_ex_tr',
            prompt: 'I suddenly thought of a good idea.',
            accepted: ['我突然想到了一个好主意。'],
            exampleAnswer: '我突然想到了一个好主意。',
            explanation: '想到 + 了 marks the idea arriving; the measure word 个 is required.',
            dimension: 'production',
          },
        },
        {
          type: 'exercise',
          id: 'mc_b_x3',
          exercise: {
            kind: 'grammar-correction',
            id: 'mc_ex_gc',
            wrong: '我不想起他的名字。',
            correct: '我想不起他的名字。',
            explanation: 'Cannot-recall is the negative potential complement 想 + 不 + 起, not negating the verb.',
            dimension: 'grammar',
          },
        },
        {
          type: 'recap',
          id: 'mc_b_recap',
          title: 'Recap',
          body: '想到 = arrive at the idea; 想起 = retrieve the memory; 想出 = produce the solution; 想 + 不 + complement = you cannot do it.',
        },
      ],
    },
  ],
} as const;

// ---------------------------------------------------------------------------
// db fixtures
// ---------------------------------------------------------------------------

/** Real numbered pinyin + meanings for the 18 technical log headwords. */
const TECH_DICT: Record<string, [string, string]> = {
  系统: ['xi4 tong3', 'system'],
  日志: ['ri4 zhi4', 'log; journal'],
  服务: ['fu2 wu4', 'service'],
  告警: ['gao4 jing3', 'alert; alarm'],
  网关: ['wang3 guan1', 'gateway'],
  超时: ['chao1 shi2', 'timeout'],
  接口: ['jie1 kou3', 'interface; API'],
  报错: ['bao4 cuo4', 'to throw an error'],
  排查: ['pai2 cha2', 'to troubleshoot'],
  查询: ['cha2 xun2', 'query; lookup'],
  数据: ['shu4 ju4', 'data'],
  缓存: ['huan3 cun2', 'cache'],
  失效: ['shi1 xiao4', 'to fail; become invalid'],
  流量: ['liu2 liang4', 'traffic'],
  负载: ['fu4 zai4', 'load'],
  节点: ['jie2 dian3', 'node'],
  扩容: ['kuo4 rong2', 'to scale out'],
  恢复: ['hui1 fu4', 'to recover; restore'],
};

const NOW = 1_700_000_000_000;
const CONTINUITY_LESSON_ID = 'sc_continuity_lesson';

/** A completed V2-shaped lesson whose mcq on 弄错 was answered wrong once. */
const CONTINUITY_BLOCKS: LessonBlock[] = [
  {
    type: 'core-intuition',
    id: 'sc_b_core',
    title: 'Mixing things up vs mixing people up',
    body: '弄错 gets THINGS wrong; 认错人 gets PEOPLE wrong.',
  },
  {
    type: 'exercise',
    id: 'sc_b_x1',
    exercise: {
      kind: 'mcq',
      id: 'sc_ex_nongcuo',
      prompt: 'Which word means "to get something wrong"?',
      promptHanzi: '弄错',
      options: ['弄错', '弄好', '弄完'],
      answerIndex: 0,
      explanation: '弄错 = to get something wrong.',
      dimension: 'meaning',
    },
  },
  {
    type: 'exercise',
    id: 'sc_b_x2',
    exercise: {
      kind: 'cloze',
      id: 'sc_ex_bangmang',
      sentence: '对不起，你能___我一下吗？',
      accepted: ['帮忙'],
      translation: 'Sorry, could you give me a hand?',
      explanation: '帮忙 = to help; do a favor.',
      dimension: 'recognition',
    },
  },
];

function continuityLessonRow(): LessonRow {
  return {
    id: CONTINUITY_LESSON_ID,
    schemaVersion: 2,
    title: 'Getting things wrong',
    level: 'HSK 3',
    source: 'manual-import',
    objectives: ['Say "I got it wrong" with 弄错 and 认错人'],
    prerequisites: [],
    targetVocab: [
      { word: '弄错', pinyin: 'nòng cuò', meaning: 'to get something wrong' },
      { word: '帮忙', pinyin: 'bāng máng', meaning: 'to help; do a favor' },
    ],
    grammarRefs: ['把-construction'],
    blocks: CONTINUITY_BLOCKS,
    sections: [{ id: 'sc_sec1', title: 'Practice', blocks: CONTINUITY_BLOCKS }],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

beforeEach(async () => {
  await Promise.all([
    db.lessons.clear(),
    db.lessonProgress.clear(),
    db.attempts.clear(),
    db.completionSummaries.clear(),
    db.learnerItems.clear(),
    db.meta.clear(),
    db.curriculumChapters.clear(),
    db.curriculumNodes.clear(),
    db.knowledgeEdges.clear(),
    db.lessonGenHistory.clear(),
    db.events.clear(),
    db.examples.clear(),
    db.dictionaryWords.clear(),
    db.hskWords.clear(),
    db.tutorPlans.clear(),
    db.auditEvents.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// The twelve scenarios
// ---------------------------------------------------------------------------

describe('scenario 1 — "Explain 另."', () => {
  it('reads as a vocab question: explanation depth, inline placement, 另 as topic', () => {
    const plan = expectValidPlan(R1);
    expect(plan.intent).toBe('vocab-question');
    expect(plan.depth).toBe('explanation');
    expect(plan.curriculumDestination.placement).toBe('inline');
    expect(plan.topicKeys).toContain('另');
    expect(plan.targetVocab.map((v) => v.word)).toContain('另');
    expect(R1.confidence).toBe('high');
  });

  it('is NOT a permanent lesson: inline route, never a studio prefill', () => {
    // routeForPlan 'inline' = the TutorInlineRenderer surface; the /learn
    // studio prefill (buildPrefillPayload) is only constructed on the
    // 'studio' route, so a small question never opens the lesson studio.
    expect(R1.plan.curriculumDestination.placement).toBe('inline');
    expect(routeForPlan(R1.plan)).toBe('inline');
    expect(R1.plan.depth).not.toBe('lesson');
    expect(R1.plan.depth).not.toBe('chapter');
  });

  it('a realistic TutorAnswer (definition + rule + comparison + mistakes + micro-exercise) validates', () => {
    const out = parseTutorAnswer(LING_ANSWER_JSON);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const kinds = out.answer.blocks.map((b) => b.type);
    expect(kinds).toEqual([
      'word-definition',
      'grammar-rule',
      'synonym-comparison',
      'common-mistakes',
      'micro-exercise',
    ]);
    // the grammar-rule block carries the 另 + measure-word pattern
    const rule = out.answer.blocks.find((b) => b.type === 'grammar-rule');
    if (rule?.type !== 'grammar-rule') throw new Error('grammar-rule block missing');
    expect(rule.formula).toContain('Measure Word');
    // the comparison block contrasts 另 vs 其他 vs 另外
    const cmp = out.answer.blocks.find((b) => b.type === 'synonym-comparison');
    if (cmp?.type !== 'synonym-comparison') throw new Error('synonym-comparison block missing');
    expect(cmp.words.map((w) => w.word)).toEqual(['另', '其他', '另外']);
    expect(cmp.ruleOfThumb).toBeTruthy();
  });

  it('compileTutorLessonPrompt for this plan surfaces comparison teaching', () => {
    // At explanation depth the OUTPUT CONTRACT is the TutorAnswer JSON — the
    // block-kind contract lists synonym-comparison (comparison teaching) for
    // the provider/manual paste-back.
    const prompt = compileTutorLessonPrompt(R1.plan);
    expect(prompt).toContain('TutorAnswer');
    expect(prompt).toContain('synonym-comparison');
    expect(prompt).toContain('word-definition');
    expect(prompt).toContain('micro-exercise');
  });
});

describe('scenario 2 — "What is the difference between 当前 and 目前?"', () => {
  it('reads as a synonym comparison in comparison mode, both words as topics', () => {
    const plan = expectValidPlan(R2);
    expect(plan.intent).toBe('synonym-comparison');
    expect(plan.depth).toBe('explanation');
    expect(plan.teachingMode).toBe('comparison');
    expect(plan.curriculumDestination.placement).toBe('inline');
    expect(plan.topicKeys).toContain('当前');
    expect(plan.topicKeys).toContain('目前');
    // the comparison teaching signal is surfaced for transparency
    expect(R2.signals.some((s) => s.includes('comparison'))).toBe(true);
  });

  it('presentation hints include comparison block kinds', () => {
    expect(R2.plan.presentationHints).toContain('synonym-comparison');
    expect(R2.plan.presentationHints).toContain('contrast-table');
  });

  it('a small comparison stays inline — no permanent lesson', () => {
    expect(routeForPlan(R2.plan)).toBe('inline');
  });
});

describe('scenario 3 — "Teach me three ways to express the idea (方法 / 方式 / 办法)"', () => {
  it('is a comparison-family request naming all three words', () => {
    const plan = expectValidPlan(R3);
    // Actual behavior: the request matches the lesson keywords ("Teach me")
    // before any comparison trigger — one single-lesson covering the family.
    // FIXME(v4): documented actual behavior — spec allowed synonym-comparison
    // OR single-lesson; the heuristic classifies this as single-lesson because
    // RE.comparison has no "three ways to express" trigger.
    expect(['synonym-comparison', 'single-lesson']).toContain(plan.intent);
    expect(plan.intent).toBe('single-lesson');
    expect(plan.depth).toBe('lesson');
    // the comparison family must survive into the plan's topics either way
    for (const w of ['方法', '方式', '办法']) {
      expect(plan.topicKeys).toContain(w);
      expect(plan.targetVocab.map((v) => v.word)).toContain(w);
    }
  });

  it('the 种 pattern (数量 + 种 + noun) IS detected in grammarStructures', () => {
    // FIXED in v4 (lead pass): STRUCTURE_HINTS now carries the "N ways /
    // kinds of" pattern, so the plan teaches the construction that names
    // the three ways — not just the three words.
    expect(R3.plan.grammarStructures).toContain('数量 + 种 + noun (N kinds of)');
  });
});

describe('scenario 4 — "Give me a masterclass on 想到 and related words"', () => {
  it('reads as a masterclass: lesson depth, library placement, 想到 as topic', () => {
    const plan = expectValidPlan(R4);
    expect(plan.intent).toBe('masterclass');
    expect(plan.depth).toBe('lesson');
    expect(plan.teachingMode).toBe('masterclass');
    expect(plan.curriculumDestination.placement).toBe('library');
    expect(plan.topicKeys).toContain('想到');
  });

  it('a hand-written LessonV2 masterclass artifact passes validation with ZERO error-severity issues', () => {
    const out = validateLessonV2Artifact(XiangdaoMasterclassV2);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // no error-severity semantic issues — and none at all (exercises present,
    // unique ids, separable-verb components are part of the verb)
    expect(out.semanticIssues.every((i) => i.severity !== 'error')).toBe(true);
    expect(out.semanticIssues).toEqual([]);
    // the artifact covers the 想-complement family as requested
    expect(out.lesson.targetVocab.map((v) => v.word)).toEqual([
      '想到',
      '想起',
      '想出',
      '想不起来',
      '想不出',
    ]);
    expect(sectionDepth(out.lesson.sections)).toBeLessThanOrEqual(3);
  });

  it('toLessonRow flattens the nested sections preserving depth-first order', () => {
    const validated = validateLessonV2Artifact(XiangdaoMasterclassV2);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const row = toLessonRow(validated.lesson, { origin: 'api', now: NOW });
    // s1[core, def, rule, morph] → s2[cmp] → s2-edge[sep, mistakes] → s3[x1, x2, x3, recap]
    expect(row.blocks.map((b) => b.id)).toEqual([
      'mc_b_core',
      'mc_b_def',
      'mc_b_rule',
      'mc_b_morph',
      'mc_b_cmp',
      'mc_b_sep',
      'mc_b_mistakes',
      'mc_b_x1',
      'mc_b_x2',
      'mc_b_x3',
      'mc_b_recap',
    ]);
    expect(row.blocks.map((b) => b.id)).toEqual(
      flattenSections(validated.lesson.sections).map((b) => b.id),
    );
    expect(row.schemaVersion).toBe(2);
    expect(row.sections).toEqual(validated.lesson.sections as unknown as typeof row.sections);
  });

  it('the V2 artifact uses separable-verb/morph-transform and synonym-comparison blocks for the family', () => {
    const validated = validateLessonV2Artifact(XiangdaoMasterclassV2);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const kinds = new Set(flattenSections(validated.lesson.sections).map((b) => b.type));
    expect(kinds).toContain('morph-transforms');
    expect(kinds).toContain('separable-verb');
    expect(kinds).toContain('synonym-comparison');
    expect(kinds).toContain('exercise');
  });
});

describe('scenario 5 — "How do I say I made a mistake or mixed something up?"', () => {
  it('reads as a translation request: explanation depth, inline', () => {
    const plan = expectValidPlan(R5);
    expect(plan.intent).toBe('translation');
    expect(plan.depth).toBe('explanation');
    expect(plan.curriculumDestination.placement).toBe('inline');
    expect(routeForPlan(plan)).toBe('inline');
    expect(plan.practiceModalities).toContain('translation');
  });

  it('the teaching prompt demands the natural-Mandarin rescue fields', () => {
    const prompt = compileTutorLessonPrompt(R5.plan);
    expect(prompt).toContain('naturalMandarinSuggestions');
    expect(prompt).toContain('corrections');
    expect(prompt).toContain('MANDATORY for this intent');
  });
});

describe('scenario 6 — "Teach me to say I\'m about to go home"', () => {
  it('"Teach me to say X" reads as translation, answered inline — never a forced lesson', () => {
    // FIXED in v4 (lead pass): RE.translation now carries the "teach me to
    // say" shape, so this small translation-shaped request gets the inline
    // answer the §11 principle prescribes instead of a permanent lesson.
    const plan = expectValidPlan(R6);
    expect(plan.intent).toBe('translation');
    expect(plan.depth).toBe('explanation');
    expect(plan.curriculumDestination.placement).toBe('inline');
    expect(routeForPlan(plan)).toBe('inline');
  });

  it('the "How do I say …?" phrasing of the same goal reads as translation, inline', () => {
    const plan = expectValidPlan(R6_HOW);
    expect(plan.intent).toBe('translation');
    expect(plan.depth).toBe('explanation');
    expect(plan.curriculumDestination.placement).toBe('inline');
    expect(routeForPlan(plan)).toBe('inline');
    // with no Chinese in the request, topicKeys carry the English topic
    // terms ("home"); the 回家-family content arrives with the TutorAnswer.
    expect(plan.topicKeys).toContain('home');
  });

  it('the TutorAnswer sample teaches 快要…了 and contrasts 回去/回来/到家', () => {
    const out = parseTutorAnswer(GOING_HOME_ANSWER_JSON);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const rule = out.answer.blocks.find((b) => b.type === 'grammar-rule');
    if (rule?.type !== 'grammar-rule') throw new Error('grammar-rule block missing');
    expect(rule.formula).toContain('快要');
    expect(rule.formula).toContain('了');
    expect(rule.statement).toContain('了');
    const cmp = out.answer.blocks.find((b) => b.type === 'synonym-comparison');
    if (cmp?.type !== 'synonym-comparison') throw new Error('synonym-comparison block missing');
    for (const w of ['回去', '回来', '到家']) {
      expect(cmp.words.map((x) => x.word)).toContain(w);
    }
    expect(out.answer.naturalMandarinSuggestions?.length).toBeGreaterThan(0);
  });
});

describe('scenario 7 — "Explain 到 versus 至"', () => {
  it('reads as a synonym comparison in comparison mode, both characters as topics', () => {
    const plan = expectValidPlan(R7);
    expect(plan.intent).toBe('synonym-comparison');
    expect(plan.depth).toBe('explanation');
    expect(plan.teachingMode).toBe('comparison');
    expect(plan.curriculumDestination.placement).toBe('inline');
    expect(plan.topicKeys).toContain('到');
    expect(plan.topicKeys).toContain('至');
    expect(plan.presentationHints).toContain('synonym-comparison');
    // a two-character comparison stays a small inline question
    expect(routeForPlan(plan)).toBe('inline');
  });
});

describe('scenario 8 — pasted programming-engineering log', () => {
  it('reads as source analysis: chapter depth, new-chapter placement, ≥2 outline entries', () => {
    const plan = expectValidPlan(R8);
    expect(SCENARIO_8_REQUEST.length).toBeGreaterThan(300); // long paste (200+ Chinese chars)
    expect(TECH_LOG_LINES.join('').length).toBeGreaterThanOrEqual(200);
    expect(plan.intent).toBe('source-analysis');
    // FIXME guard: a broad request is NEVER one oversized lesson
    expect(['chapter', 'multi-lesson']).toContain(plan.depth);
    expect(plan.depth).toBe('chapter');
    expect(plan.curriculumDestination.placement).toBe('new-chapter');
    expect(plan.curriculumDestination.newChapterTitle).toBeTruthy();
    expect(plan.chapterOutline).toBeDefined();
    expect(plan.chapterOutline!.length).toBeGreaterThanOrEqual(2);
    // the outline entries carry disjoint vocabulary slices (never one blob)
    const outline = plan.chapterOutline!;
    expect(outline).toHaveLength(3);
    for (let i = 0; i < outline.length; i++) {
      for (let j = i + 1; j < outline.length; j++) {
        const overlap = outline[i].targetVocab.filter((w) => outline[j].targetVocab.includes(w));
        expect(overlap).toEqual([]);
      }
    }
  });

  it('startChapterJob materializes the outline as 3 SEPARATE stored lessons (resume completes, never merged)', async () => {
    const outline = R8.plan.chapterOutline!;
    // seed the local dictionary for every outline word so the deterministic
    // assembler can build honest, dictionary-backed lessons offline
    await db.dictionaryWords.bulkPut(
      outline
        .flatMap((e) => e.targetVocab)
        .map(
          (w) =>
            ({
              s: w,
              r: [{ p: TECH_DICT[w]?.[0] ?? 'ci2 hui4', d: [TECH_DICT[w]?.[1] ?? `technical term ${w}`] }],
              h: 4,
            }) satisfies DictionaryWord,
        ),
    );
    await db.examples.bulkPut([
      { word: '系统', pairs: [['新系统很稳定。', 'The new system is very stable.']] },
      { word: '数据', pairs: [['我备份了数据。', 'I backed up the data.']] },
      { word: '节点', pairs: [['这个节点恢复了。', 'This node recovered.']] },
    ]);

    const started = await startChapterJob({
      title: R8.plan.curriculumDestination.newChapterTitle ?? 'Pasted material study chapter',
      trackId: 'hsk2',
      outline,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const jobId = started.state.id;
    expect(started.state.outline).toHaveLength(outline.length);

    // simulate an interrupted job: ONE child, then resume
    const first = await generateNextChild(jobId);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.lessonId).toBeTruthy();
    expect((await getChapterJob(jobId))?.status).toBe('partial');

    const resumed = await resumeChapterJob(jobId);
    expect(resumed.ok).toBe(true);
    expect(resumed.complete).toBe(true);
    expect(resumed.generated).toHaveLength(outline.length - 1);

    const job = await getChapterJob(jobId);
    expect(job?.status).toBe('complete');
    expect(job?.childLessonIds).toHaveLength(outline.length); // 3
    const ids = job!.childLessonIds;
    expect(new Set(ids).size).toBe(ids.length); // distinct ids — never merged

    // each outline entry became its OWN lesson row (count + content mapping)
    expect(await db.lessons.count()).toBe(outline.length);
    const rows = await db.lessons.bulkGet(ids);
    rows.forEach((row, i) => {
      const entry = outline[i];
      expect(row?.id).toBe(ids[i]);
      expect(row?.chapterId).toBe(job!.chapterId);
      expect(row?.title).toBe(`${started.state.title} · ${entry.title}`);
      expect(row?.targetVocab.map((v) => v.word)).toEqual(entry.targetVocab);
      expect(lessonSchema.safeParse(row).success).toBe(true);
      expect(row?.blocks.some((b) => b.type === 'exercise')).toBe(true);
    });

    // no merged lesson contains another child's id (in blocks or anywhere)
    for (const a of rows) {
      for (const b of rows) {
        if (!a || !b || a.id === b.id) continue;
        expect(JSON.stringify(a)).not.toContain(b.id);
      }
    }
  });
});

describe('scenario 9 — "Continue from the previous lesson."', () => {
  it('continues the most recent lesson and excludes mastered material', () => {
    const plan = expectValidPlan(R9);
    expect(plan.intent).toBe('continue-previous');
    expect(plan.continuationOf).toEqual(['lesson_42']); // newest updatedAt wins
    // mastered items provided via opts.knownVocab are packed, never retaught
    for (const w of ['帮忙', '虽然', '对…来说']) {
      expect(plan.avoidReteaching).toContain(w);
    }
    expect(R9.confidence).toBe('high'); // recent lessons were available
  });
});

describe('scenario 10 — "Teach me through comparisons and examples."', () => {
  it('the comparison teaching-mode signal fires — comparison surfaces land in the plan', () => {
    // FIXED in v4 (lead pass): RE.comparison matches the plural "comparisons"
    // and RE.practicalExamples matches "and examples", so the plan carries
    // the comparison teaching mode plus its presentation hints.
    const plan = expectValidPlan(R10);
    expect(plan.intent).toBe('single-lesson');
    expect(plan.teachingMode).toBe('comparison');
    expect(plan.presentationHints).toContain('contrast-table');
    expect(plan.presentationHints.length).toBeGreaterThan(0);
  });

  it('the implemented comparison-teaching entry point: the learner-selected mode chip', () => {
    // opts.teachingMode is the implemented mechanism through which a learner
    // forces comparison teaching for this request (stream F's mode chips).
    const plan = expectValidPlan(R10_COMPARISON);
    expect(plan.teachingMode).toBe('comparison');
    expect(plan.presentationHints).toContain('contrast-table');
  });
});

describe('scenario 11 — "I want multiple lessons about this topic: Chinese workplace communication"', () => {
  it('reads as a chapter: chapter depth, new-chapter placement — NEVER one oversized lesson', () => {
    const plan = expectValidPlan(R11);
    expect(plan.intent).toBe('chapter');
    expect(plan.depth).toBe('chapter'); // the inverse guard: NOT depth 'lesson'
    expect(plan.depth).not.toBe('lesson');
    expect(plan.curriculumDestination.placement).toBe('new-chapter');
    expect(plan.curriculumDestination.newChapterTitle).toBeTruthy();
    expect(plan.chapterOutline).toBeDefined();
    expect(plan.chapterOutline!.length).toBeGreaterThanOrEqual(2);
    // FIXED in v4 (lead pass): the fallback chapter skeleton now carries a
    // full understand → apply → produce arc (3 entries) for topic-only
    // requests, satisfying the spec's ≥3 expectation.
    expect(plan.chapterOutline!.length).toBeGreaterThanOrEqual(3);
    expect(plan.chapterOutline!.map((e) => e.title)).toEqual([
      'Core concepts',
      'Applying the language',
      'Production and review',
    ]);
  });
});

describe('scenario 12 — mixed-language "Can I say 我弄错他了…"', () => {
  it('reads as a usage attempt (mixed-language), not a question about a word', () => {
    const plan = expectValidPlan(R12);
    // actual behavior: mixed-language (the spec allowed sentence-correction too)
    expect(['mixed-language', 'sentence-correction']).toContain(plan.intent);
    expect(plan.intent).toBe('mixed-language');
    expect(plan.intent).not.toBe('vocab-question');
    expect(plan.depth).toBe('explanation');
    expect(plan.curriculumDestination.placement).toBe('inline');
    expect(R12.language).toBe('mixed');
    expect(R12.signals.some((s) => s.includes('usage attempt'))).toBe(true);
  });

  it('tutorAnswerSchema accepts the rescue answer with 把他弄错了 / 认错人了 variants', () => {
    const out = parseTutorAnswer(NONGCUO_ANSWER_JSON);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const suggestions = (out.answer.naturalMandarinSuggestions ?? []).map((s) => s.zh);
    expect(suggestions).toContain('我把他弄错了。');
    expect(suggestions).toContain('我认错人了。');
    expect(suggestions).toContain('我误会他了。');
    expect(out.answer.corrections).toHaveLength(2);
    const corrected = (out.answer.corrections ?? []).map((c) => c.right);
    expect(corrected).toContain('我把他弄错了');
    expect(corrected).toContain('我认错人了');
    // the same content also arrives as correction BLOCKS for inline rendering
    const blockCorrections = out.answer.blocks
      .filter((b) => b.type === 'correction')
      .map((b) => (b.type === 'correction' ? b.corrected : ''));
    expect(blockCorrections).toContain('我把他弄错了');
  });

  it('the teaching prompt mandates the natural-Mandarin + correction fields', () => {
    const prompt = compileTutorLessonPrompt(R12.plan);
    expect(prompt).toContain('Natural-Mandarin rescue');
    expect(prompt).toContain('MANDATORY for this intent');
  });
});

describe('every scenario produces a schema-valid TutorPlan', () => {
  it('the full 12-request sweep (scenario texts, not synthetic fixtures)', () => {
    const results = [R1, R2, R3, R4, R5, R6, R7, R8, R9, R10, R11, R12];
    for (const r of results) {
      expect(parseTutorPlan(r.plan).ok, JSON.stringify(r.plan.topicKeys)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// §11 systemic invariants
// ---------------------------------------------------------------------------

describe('invariant — small questions never create permanent lessons', () => {
  it('scenarios 1/2/5/7 (+ the translation-shaped 6) route inline with no studio prefill', () => {
    const smallQuestions: [string, InterpretationResult][] = [
      ['Explain 另.', R1],
      ['difference between 当前 and 目前?', R2],
      ['How do I say I made a mistake or mixed something up?', R5],
      ["How do I say I'm about to go home?", R6_HOW],
      ['Explain 到 versus 至', R7],
    ];
    for (const [label, r] of smallQuestions) {
      // inline placement + inline route ⇒ the TutorInlineRenderer surface;
      // buildPrefillPayload (the /learn studio prefill) is only ever built on
      // the 'studio' route, so these questions never open the lesson studio.
      expect(r.plan.curriculumDestination.placement, label).toBe('inline');
      expect(routeForPlan(r.plan), label).toBe('inline');
      expect(r.plan.depth, label).not.toBe('lesson');
      expect(r.plan.chapterOutline, label).toBeUndefined();
    }
  });

  it('scenario 6 as literally phrased now ALSO satisfies the small-question invariant', () => {
    // FIXED in v4 (lead pass): "Teach me to say I'm about to go home" is a
    // small translation-shaped question and now reads as translation/inline
    // like every other small question — no studio prefill, no forced lesson.
    expect(R6.plan.curriculumDestination.placement).toBe('inline');
    expect(routeForPlan(R6.plan)).toBe('inline');
  });
});

describe('invariant — broad requests never collapse into one lesson', () => {
  it('scenario 8/11 plans are chapters with multi-entry outlines, never depth lesson', () => {
    for (const r of [R8, R11]) {
      expect(r.plan.depth).not.toBe('lesson');
      expect(r.plan.depth).toBe('chapter');
      expect(r.plan.curriculumDestination.placement).toBe('new-chapter');
      expect((r.plan.chapterOutline ?? []).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('each outline entry becomes its own lesson row (count check — scenario 8 pipeline)', async () => {
    // The full materialization proof lives in scenario 8's test; here the
    // count identity is pinned against a fresh job run so the invariant is
    // self-contained: outline entries → exactly N stored rows, one per entry.
    const outline = R8.plan.chapterOutline!;
    await db.dictionaryWords.bulkPut(
      outline
        .flatMap((e) => e.targetVocab)
        .map(
          (w) =>
            ({
              s: w,
              r: [{ p: TECH_DICT[w]?.[0] ?? 'ci2 hui4', d: [TECH_DICT[w]?.[1] ?? `technical term ${w}`] }],
              h: 4,
            }) satisfies DictionaryWord,
        ),
    );
    const started = await startChapterJob({
      title: 'Pasted material study chapter',
      trackId: 'hsk2',
      outline,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const done = await resumeChapterJob(started.state.id);
    expect(done.complete).toBe(true);
    expect(await db.lessons.count()).toBe(outline.length); // one row per entry
    const job = await getChapterJob(started.state.id);
    const byChapter = await db.lessons.where('chapterId').equals(job!.chapterId!).toArray();
    expect(byChapter).toHaveLength(outline.length);
    expect(byChapter.every((row) => row.blocks.length <= 12)).toBe(true); // never a merged blob
  });
});

describe('invariant — completion summary continuity flows into the tutor packet', () => {
  it('a lesson with one wrong attempt on 弄错 produces a narrative that names the unresolved word', async () => {
    await db.lessons.put(continuityLessonRow());
    await db.lessonProgress.put({
      lessonId: CONTINUITY_LESSON_ID,
      startedAt: NOW,
      updatedAt: NOW + 10,
      completedBlockIds: CONTINUITY_BLOCKS.map((b) => b.id),
      exerciseResults: {},
      completed: true,
    });
    // one WRONG attempt on the 弄错 mcq + one correct attempt on the 帮忙 cloze
    await db.attempts.bulkPut([
      {
        id: 'sc_att_1',
        ts: NOW + 1,
        lessonId: CONTINUITY_LESSON_ID,
        exerciseId: 'sc_ex_nongcuo',
        dimension: 'meaning',
        kind: 'lesson-exercise',
        correct: false,
        response: '弄好',
        expected: '弄错',
      },
      {
        id: 'sc_att_2',
        ts: NOW + 2,
        lessonId: CONTINUITY_LESSON_ID,
        exerciseId: 'sc_ex_bangmang',
        dimension: 'recognition',
        kind: 'lesson-exercise',
        correct: true,
        response: '帮忙',
        expected: '帮忙',
      },
    ]);

    const summary = await buildCompletionSummary(CONTINUITY_LESSON_ID);
    expect(summary).not.toBeNull();
    expect(summary!.unresolved).toEqual(['弄错']);
    expect(summary!.wordsDemonstrated).toEqual(['帮忙']);
    expect(summary!.errors[0]).toMatchObject({ exerciseId: 'sc_ex_nongcuo', expected: '弄错' });
    // the narrative names the error/unresolved word
    expect(summary!.narrative).toContain('弄错');

    // persist, then the packet built with topicKeys matching that word
    // INCLUDES the summary data (never 'missing')
    const saved = await saveCompletionSummary(CONTINUITY_LESSON_ID);
    expect(saved).not.toBeNull();
    const packet = await buildTutorContextPacket({ topicKeys: ['弄错'] });
    expect(packet.completionSummaries).not.toBe('missing');
    if (packet.completionSummaries === 'missing') return;
    expect(packet.completionSummaries.length).toBeGreaterThan(0);
    const carried = packet.completionSummaries.find((s) => s.lessonTitle === 'Getting things wrong');
    expect(carried).toBeDefined();
    expect(carried!.errors?.[0]).toMatchObject({ prompt: 'Which word means "to get something wrong"?', expected: '弄错' });
    expect(packet.requestTopicKeys).toContain('弄错');
  });
});

describe('invariant — learner context honesty on an empty database', () => {
  it('knownVocab/weakItems/recentMistakes are marked missing, never fabricated', async () => {
    const packet = await buildTutorContextPacket({ text: 'How do I say I made a mistake?' });
    expect(packet.version).toBe(2);
    expect(packet.knownVocab).toBe('missing');
    expect(packet.weakItems).toBe('missing');
    expect(packet.recentMistakes).toBe('missing');
    expect(packet.dimensionCounts).toEqual({});
  });
});

describe('invariant — TutorAnswer parity: fenced paste-back === raw JSON', () => {
  it('a markdown-fenced, prose-wrapped answer parses identically to the raw object', () => {
    // raw parse (the provider contract)
    const direct = parseTutorAnswer(LING_ANSWER_JSON);
    expect(direct.ok).toBe(true);
    if (!direct.ok) return;

    // the same answer as a learner pastes it back from an external chat
    const pasted = [
      '好的！Here is the interactive explanation for 另:',
      '',
      '```json',
      JSON.stringify(LING_ANSWER_JSON, null, 2),
      '```',
      '',
      'Save it as a note or a knowledge clip from the actions below.',
    ].join('\n');
    const outcome = parseTutorPasteBack(pasted);
    expect(outcome.kind).toBe('answer');
    if (outcome.kind !== 'answer') return;
    // extractJsonCandidate flow → identical parsed TutorAnswer
    expect(outcome.answer).toEqual(direct.answer);
    expect(outcome.answer.blocks).toHaveLength(5);
  });
});

describe('invariant — tutorAnswerToLesson keeps the legacy V1 save flow working', () => {
  it("scenario 4's answer converts to a row that passes the V1 lessonSchema", () => {
    const parsed = parseTutorAnswer(XIANGDAO_ANSWER_JSON);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const conversion = tutorAnswerToLesson(
      'Give me a masterclass on 想到 and related words',
      R4_ENRICHED.plan,
      parsed.answer,
    );
    expect(conversion.ok).toBe(true);
    if (!conversion.ok) return;

    // the wrapped artifact validates against the V1 lesson schema unchanged
    const verdict = lessonSchema.safeParse(conversion.artifact);
    expect(verdict.success, JSON.stringify(verdict.success ? [] : verdict.error.issues)).toBe(true);
    if (!verdict.success) return;
    expect(verdict.data.schemaVersion).toBe(1);
    expect(verdict.data.targetVocab.map((v) => v.word)).toContain('想到');
    expect(verdict.data.targetVocab.map((v) => v.word)).toContain('想起');
    // core-intuition lead + the mapped block kinds + a graded mcq exercise
    const kinds = verdict.data.blocks.map((b) => b.type);
    expect(kinds).toContain('core-intuition');
    expect(kinds).toContain('vocab-cards');
    expect(kinds).toContain('contrast-table');
    expect(kinds).toContain('exercise');
  });
});
