/**
 * HANZI LAB V4 — Offline heuristic request interpreter (Stream A).
 *
 * interpretRequest(text, opts) reads a raw learner request 100% offline and
 * produces a full InterpretationResult: a TutorPlan with honest defaults per
 * intent, plus the signals/confidence metadata the tutor UI shows for
 * transparency ("not what I meant? adjust").
 *
 * Detection is keyword/structure based, bilingual (English + Chinese
 * triggers), and runs in a strict priority order so a narrow question is
 * NEVER mistaken for a lesson-generation command.
 *
 * Chinese-run extraction: real segmentation (segmentit) when the segmenter is
 * already warm in this session, else the naiveSplit fallback via
 * segmentSentence() — CJK runs are chunked into bigram candidates when the
 * dictionary is not loaded. No network, no provider, no IndexedDB writes.
 */
import type {
  InterpretationResult,
  PlanDepth,
  PresentationBlockKind,
  PracticeModality,
  TeachingMode,
  TutorIntent,
  TutorPlan,
} from './types';
import { interpretationResultSchema } from './types';
import { segmentSentence, segmenterReady, splitSentences } from '../segmentation/segment';
import type { Dimension } from '../domain/types';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/** A previously-stored lesson the interpreter may continue. */
export type RecentLessonSummary = {
  id: string;
  title: string;
  updatedAt?: number;
};

/** Optional synchronous dictionary resolver (word → pinyin + meaning). */
export type VocabResolver = (word: string) => { pinyin: string; meaning: string } | undefined;

export type InterpretOptions = {
  /** learner-selected teaching mode chip ('auto' or absent = detect / AI chooses) */
  teachingMode?: TeachingMode;
  /** already mastered/familiar words — packed into plan.avoidReteaching */
  knownVocab?: string[];
  /** recent lessons (id + title) — drives continue-previous continuity */
  recentLessonSummaries?: RecentLessonSummary[];
  /** optional dictionary resolver for targetVocab pinyin/meaning enrichment */
  lookupWord?: VocabResolver;
};

// ---------------------------------------------------------------------------
// Chinese-run extraction
// ---------------------------------------------------------------------------

const CJK_RE = /[\u4e00-\u9fff]/;
const ZH_RUN_RE = /[\u4e00-\u9fff]+/g;

/** Single-character function words never treated as topic vocabulary. */
const ZH_STOP_CHARS = new Set([
  '的', '了', '吗', '呢', '吧', '啊', '是', '有', '在', '我', '你', '他', '她', '它', '们',
  '不', '没', '很', '也', '都', '就', '会', '能', '要', '和', '这', '那', '个', '上', '下',
  '去', '来', '说', '想', '还', '再', '又', '对',
]);

/** Grammar particles that flip a word question into a grammar explanation. */
const ZH_GRAMMAR_CHARS = new Set(['把', '被', '着', '了', '过', '的', '地', '得']);

function zhRuns(text: string): string[] {
  return text.match(ZH_RUN_RE) ?? [];
}

/** Bigram-style chunking of a long CJK run when no segmenter is warm. */
function chunkRun(run: string): string[] {
  const chars = [...run];
  if (chars.length <= 2) return [run];
  const out: string[] = [];
  let i = 0;
  while (i < chars.length) {
    if (i + 2 <= chars.length) {
      out.push(chars[i] + chars[i + 1]);
      i += 2;
    } else {
      out.push(chars[i]);
      i += 1;
    }
  }
  return out;
}

/**
 * Content Chinese words in the text: real segmentation when the segmenter is
 * warm, else naive CJK runs chunked bigram-style. Function characters are
 * filtered from single-char results. Multi-char tokens always pass (the
 * segmenter knows what a word is; separated runs like 目前 are whole words
 * anyway).
 */
export function detectZhWords(text: string): string[] {
  const out: string[] = [];
  if (segmenterReady()) {
    for (const run of zhRuns(text)) {
      for (const t of segmentSentence(run)) {
        if (t.isPunct || !CJK_RE.test(t.text)) continue;
        out.push(t.text);
      }
    }
  } else {
    for (const run of zhRuns(text)) out.push(...chunkRun(run));
  }
  const seen = new Set<string>();
  return out.filter((w) => {
    if (seen.has(w)) return false;
    seen.add(w);
    if (w.length === 1) return !ZH_STOP_CHARS.has(w);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Grammar structure registry (literal textual hints)
// ---------------------------------------------------------------------------

const STRUCTURE_HINTS: { pattern: string; hints: string[] }[] = [
  { pattern: '把-construction', hints: ['把字句', '把 sentence', '把 sentences', 'ba construction', '把-construction', '把 structure'] },
  { pattern: '被-construction (passive)', hints: ['被字句', '被 sentence', '被 sentences', 'passive voice', 'passive construction', 'bei construction'] },
  { pattern: '对…来说 perspective frame', hints: ['对…来说', '对..来说', '对来说', 'dui lai shuo'] },
  { pattern: '越来越…', hints: ['越来越'] },
  { pattern: '虽然…但是…', hints: ['虽然…但是', '虽然但是'] },
  { pattern: '除了…以外', hints: ['除了…以外', '除了以外'] },
  { pattern: '着 aspect particle', hints: ['着 aspect', 'aspectual 着', 'zhe aspect'] },
  { pattern: '了 particle (aspect/change of state)', hints: ['了 particle', 'use of 了', 'when to use 了', 'le particle'] },
  { pattern: '过 experiential aspect', hints: ['过 experiential', 'experiential 过'] },
  { pattern: '比-comparison', hints: ['比 comparison', 'comparing with 比', 'bi comparison'] },
  { pattern: 'resultative complement', hints: ['resultative', 'complement of result', 'result complement'] },
  { pattern: 'directional complement', hints: ['directional complement', 'complement of direction'] },
  { pattern: 'potential complement', hints: ['potential complement'] },
  { pattern: 'separable verbs (离合词)', hints: ['separable verb', '离合词', 'separable verbs'] },
  { pattern: '数量 + 种 + noun (N kinds of)', hints: ['three ways', 'two ways', 'several ways', 'a few ways', 'ways to express', 'kinds of', '数量', '几种', '三种', '两种'] },
];

// ---------------------------------------------------------------------------
// Trigger patterns (English + Chinese)
// ---------------------------------------------------------------------------

const RE = {
  comparison: /\b(difference between|differ(s|ence|ent)?|comparisons?|compare[sd]?|versus|vs\.?|through comparisons|which is (better|right|more natural)|which one (is|sounds))\b|区别|对比|哪个更|有什么不同|不同在哪|不一样在哪/i,
  continuation: /\b(continue|next lesson|pick up|resume|carry on|where we left off|last lesson|previous lesson)\b|接着|继续|上次|上一课|接着上次/i,
  chapter: /\b(multiple lessons|several lessons|a set of lessons|whole chapter|entire chapter|chapter|series of lessons|multi-lesson|a bunch of lessons)\b|一套|几课|一整章|系列课|一章/i,
  masterclass: /\b(masterclass|deep[- ]?dive|thorough(ly)?|in depth|in-depth|exhaustive|everything about|all about)\b|彻底|深入|全面讲|大讲堂|全解/i,
  practice: /\b(quiz me|practice me|test me|drill me|give me (a )?(quiz|drill|test|practice)|quiz|drill)\b|练一练|测试我|考考我|考我|做几道题|出题/i,
  review: /\b(review|revise|go over|targeted practice|my weak(nesses)?|my mistakes)\b|复习|巩固|错题|查漏补缺/i,
  translation: /\b(how (do|would|can) (i|you|we) say|how to say|how do you express|teach me to say|teach me how to say|show me how to say|i want to say|translate|in (mandarin|chinese))\b|怎么说|翻译|译成中文|中文怎么说|教我说|教我表达/i,
  correction: /\b(is (this|that|my) [a-z ]{0,16}(right|correct|natural)|is (this|that) (right|correct|natural)|does (this|that) (sound|make sense)|correct (this|my|it|these)|fix (this|my|it)|check (this|my|it|these)|any (mistake|error)s?|what('?s| is) wrong with|improve (this|my))\b|对吗|对不对|有没有语病|帮我改|帮我看看|帮我修改|纠正|改错|哪里错了|自然吗/i,
  pronunciation: /\b(pronounc\w*|what tone|which tone|tone [1-5]\b|\btones?\b|pinyin (of|for|is)|how is .+ (said|read|pronounced)|read .+ aloud|sound like)\b|声调|发音|怎么读|读作|几声|念什么|拼音/i,
  curriculumPlan: /\b(curriculum|study plan|learning path|roadmap|plan my|study schedule|multi-?(week|month))\b|学习计划|学习规划|路线|规划/i,
  conversation: /\b(role-?play|dialogue practice|conversation practice|talk with me|chat with me|pretend (you|we)|simulate a (conversation|chat)|practice conversation)\b|角色扮演|对话练习|跟我聊|陪我聊|模拟对话/i,
  vocab: /\b(what (does|do|is)|explain|meaning of|usage of|how do (i|you) use|tell me about)\b|是什么意思|什么意思|讲解|讲讲|怎么用|用法/i,
  lesson: /\b(teach me|lesson (on|about)|make me a lesson|a lesson (on|about)|i want to learn|help me learn|give me a lesson|learn (about|some))\b|教我|上一课|讲一课|我想学|学一下/i,
  writing: /\b(writing|essay|composition|write (an?|my) (email|message|letter|essay|paragraph)|written chinese)\b|写作|作文|帮我写/i,
  mixedAttempt: /\b(can i say|did i say|i said|i wrote|i tried|my attempt|was that (right|natural)|am i right)\b|可以这么说吗|这样说对吗/i,
  generalQuestion: /\b(what is|what are|what does|why (is|do|does|are|was)|how does|is there|are there|does (the app|hanzi|hanzi lab)|can the app|where (is|do|can)|who is)\b/i,
  technical: /\b(technical|programming|coding|business chinese|office|work context|it context)\b|技术|科技|编程/i,
  practicalExamples: /\b(real examples|practical examples|example[- ]driven|with examples|lots of examples|and examples|through examples)\b|多举例|多给例子|实际例子/i,
  concise: /\b(quick(ly)?|short|brief|concise|just the gist|keep it simple)\b|简单说|简短|简单讲讲/i,
  sourceHint: /\b(analyze (this|the following)|study this|learn from this|from this (text|article|passage)|based on (this|the following))\b|分析这段|学习这篇|这篇文章/i,
  toneWord: /\btone?s?\b|声调/i,
  listeningWord: /\b(listen|listening|audio)\b|听力/i,
  handwritingWord: /\b(handwrit\w*|stroke)\b|写汉字|笔顺|练字/i,
  grammarWord: /\bgrammar\b|语法/i,
} as const;

// ---------------------------------------------------------------------------
// Intent defaults (the heuristic rules table)
// ---------------------------------------------------------------------------

type IntentDefaults = {
  depth: PlanDepth;
  placement: 'inline' | 'library' | 'new-chapter';
  presentationHints: PresentationBlockKind[];
  practiceModalities: PracticeModality[];
  dimensions: Dimension[];
  mode: TeachingMode;
};

const INTENT_DEFAULTS: Record<TutorIntent, IntentDefaults> = {
  'vocab-question': {
    depth: 'explanation', placement: 'inline',
    presentationHints: ['word-definition', 'character-anatomy', 'collocations', 'worked-example'],
    practiceModalities: [], dimensions: ['recognition', 'meaning'], mode: 'auto',
  },
  'grammar-explanation': {
    depth: 'explanation', placement: 'inline',
    presentationHints: ['grammar-rule', 'word-order-formula', 'annotated-sentence', 'common-mistakes'],
    practiceModalities: ['grammar-correction'], dimensions: ['grammar'], mode: 'auto',
  },
  'synonym-comparison': {
    depth: 'explanation', placement: 'inline',
    presentationHints: ['synonym-comparison', 'contrast-table', 'expandable-comparison'],
    practiceModalities: [], dimensions: ['meaning', 'grammar'], mode: 'comparison',
  },
  'pronunciation-question': {
    depth: 'explanation', placement: 'inline',
    presentationHints: ['tone-contour', 'reference-audio', 'word-definition'],
    practiceModalities: ['listening', 'speaking'], dimensions: ['pronunciation', 'tones'], mode: 'pronunciation',
  },
  translation: {
    depth: 'explanation', placement: 'inline',
    presentationHints: ['word-order-formula', 'word-order-transformer', 'worked-example'],
    practiceModalities: ['translation'], dimensions: ['production'], mode: 'auto',
  },
  'sentence-correction': {
    depth: 'explanation', placement: 'inline',
    presentationHints: ['common-mistakes', 'contrast-table', 'annotated-sentence'],
    practiceModalities: ['grammar-correction'], dimensions: ['grammar', 'production'], mode: 'auto',
  },
  'source-analysis': {
    depth: 'chapter', placement: 'new-chapter',
    presentationHints: ['passage', 'segmentation-view', 'comprehension-questions', 'annotated-sentence'],
    practiceModalities: ['cloze'], dimensions: ['reading', 'recognition'], mode: 'source-based',
  },
  'general-question': {
    depth: 'quick-answer', placement: 'inline',
    presentationHints: ['knowledge-link'],
    practiceModalities: [], dimensions: [], mode: 'auto',
  },
  'quick-practice': {
    depth: 'activity', placement: 'inline',
    presentationHints: ['exercise'],
    practiceModalities: ['mcq', 'cloze'], dimensions: ['recognition'], mode: 'auto',
  },
  'targeted-revision': {
    depth: 'activity', placement: 'inline',
    presentationHints: ['exercise'],
    practiceModalities: ['mcq', 'grammar-correction'], dimensions: ['recognition', 'grammar'], mode: 'auto',
  },
  'single-lesson': {
    depth: 'lesson', placement: 'library',
    presentationHints: ['core-intuition', 'word-order-formula', 'contrast-table', 'dialogue', 'exercise'],
    practiceModalities: [], dimensions: ['grammar', 'production'], mode: 'auto',
  },
  masterclass: {
    depth: 'lesson', placement: 'library',
    presentationHints: ['core-intuition', 'tabbed-explanation', 'concept-map', 'morph-transforms', 'exercise'],
    practiceModalities: [], dimensions: ['grammar', 'reading', 'production'], mode: 'masterclass',
  },
  chapter: {
    depth: 'chapter', placement: 'new-chapter',
    presentationHints: ['core-intuition', 'exercise', 'comprehension-questions'],
    practiceModalities: [], dimensions: ['recognition', 'grammar', 'production'], mode: 'auto',
  },
  'curriculum-plan': {
    depth: 'multi-lesson', placement: 'new-chapter',
    presentationHints: ['knowledge-link', 'timeline'],
    practiceModalities: [], dimensions: [], mode: 'auto',
  },
  'continue-previous': {
    depth: 'lesson', placement: 'library',
    presentationHints: ['core-intuition', 'exercise', 'dialogue'],
    practiceModalities: [], dimensions: ['grammar', 'production'], mode: 'auto',
  },
  'conversation-practice': {
    depth: 'activity', placement: 'inline',
    presentationHints: ['dialogue', 'mini-story', 'reference-audio'],
    practiceModalities: ['speaking'], dimensions: ['listening', 'production'], mode: 'conversation',
  },
  'mixed-language': {
    depth: 'explanation', placement: 'inline',
    presentationHints: ['contrast-table', 'annotated-sentence', 'common-mistakes'],
    practiceModalities: ['translation'], dimensions: ['production', 'grammar'], mode: 'auto',
  },
};

// ---------------------------------------------------------------------------
// English topic-term extraction (fallback when no Chinese words exist)
// ---------------------------------------------------------------------------

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'what', 'whats', 'how',
  'why', 'when', 'where', 'who', 'which', 'can', 'could', 'should', 'would', 'will',
  'i', 'me', 'my', 'mine', 'you', 'your', 'we', 'our', 'they', 'them', 'their', 'he', 'she', 'it',
  'to', 'in', 'on', 'at', 'for', 'of', 'about', 'with', 'and', 'or', 'but', 'please', 'give',
  'lesson', 'lessons', 'learn', 'teach', 'study', 'chinese', 'mandarin', 'hanzi', 'lab', 'app',
  'make', 'want', 'some', 'right', 'correct', 'natural', 'say', 'said', 'this', 'that', 'these',
  'those', 'there', 'now', 'very', 'much', 'too', 'mean', 'means', 'meaning', 'difference',
  'between', 'explain', 'sentence', 'sentences', 'word', 'words', 'tone', 'tones', 'pinyin',
  'support', 'plan', 'curriculum', 'review', 'revise', 'week', 'month', 'continue', 'previous',
  'last', 'next', 'time', 'create', 'multiple', 'several', 'whole', 'entire', 'series', 'set',
  'quiz', 'drill', 'test', 'practice', 'again', 'really', 'just', 'chapter', 'chapters',
]);

function englishTopicTerms(text: string, max = 3): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => w.length >= 3 && !EN_STOPWORDS.has(w));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Request analysis
// ---------------------------------------------------------------------------

type RequestRead = {
  text: string;
  hasZh: boolean;
  hasEn: boolean;
  zhRatio: number;
  zhWords: string[];
  /** raw single-char runs that are grammar particles (了 着 过 把 …) */
  zhParticles: string[];
  isSource: boolean;
  /** sentences that mix English and Chinese in one line */
  interleavedSentences: string[];
  newlines: number;
  codeFence: boolean;
  structures: string[];
};

function analyze(text: string): RequestRead {
  const zhMatch = text.match(/[\u4e00-\u9fff]/g) ?? [];
  const zhCount = zhMatch.length;
  const stripped = text.replace(/\s/g, '');
  const hasZh = zhCount > 0;
  const hasEn = /[a-zA-Z]/.test(text);
  const zhRatio = stripped.length ? zhCount / Math.max(1, stripped.length) : 0;
  const codeFence = text.includes('```');
  const newlines = (text.match(/\n/g) ?? []).length;
  const isSource = text.length > 300 || codeFence || (newlines >= 2 && zhRatio > 0.6);
  const interleaved = splitSentences(text).filter(
    (s) => /[\u4e00-\u9fff]/.test(s) && /[a-zA-Z]{2,}/.test(s),
  );
  const zhParticles = zhRuns(text).filter(
    (run) => run.length === 1 && ZH_GRAMMAR_CHARS.has(run),
  );
  const structures: string[] = [];
  for (const { pattern, hints } of STRUCTURE_HINTS) {
    if (hints.some((h) => text.toLowerCase().includes(h.toLowerCase()))) structures.push(pattern);
  }
  return {
    text,
    hasZh,
    hasEn,
    zhRatio,
    zhWords: detectZhWords(text),
    zhParticles,
    isSource,
    interleavedSentences: interleaved,
    newlines,
    codeFence,
    structures,
  };
}

// ---------------------------------------------------------------------------
// Teaching-mode detection (all 10 TEACHING_MODES)
// ---------------------------------------------------------------------------

function detectTeachingMode(c: RequestRead, intent: TutorIntent): { mode: TeachingMode; signals: string[] } {
  const signals: string[] = [];
  if (RE.sourceHint.test(c.text) || c.isSource) {
    signals.push('teaching-mode signal: source material pasted');
    return { mode: 'source-based', signals };
  }
  if (RE.pronunciation.test(c.text)) {
    signals.push('teaching-mode signal: pronunciation/tone keywords');
    return { mode: 'pronunciation', signals };
  }
  if (RE.comparison.test(c.text)) {
    signals.push('teaching-mode signal: comparison keywords');
    return { mode: 'comparison', signals };
  }
  if (RE.conversation.test(c.text)) {
    signals.push('teaching-mode signal: roleplay/dialogue keywords');
    return { mode: 'conversation', signals };
  }
  if (RE.writing.test(c.text)) {
    signals.push('teaching-mode signal: writing keywords');
    return { mode: 'writing-clinic', signals };
  }
  if (RE.masterclass.test(c.text) || intent === 'masterclass') {
    signals.push('teaching-mode signal: deep-dive keywords');
    return { mode: 'masterclass', signals };
  }
  if (RE.technical.test(c.text)) {
    signals.push('teaching-mode signal: technical domain keywords');
    return { mode: 'technical', signals };
  }
  if (RE.practicalExamples.test(c.text)) {
    signals.push('teaching-mode signal: example-driven keywords');
    return { mode: 'practical-examples', signals };
  }
  if (RE.concise.test(c.text)) {
    signals.push('teaching-mode signal: concise keywords');
    return { mode: 'concise', signals };
  }
  return { mode: 'auto', signals };
}

// ---------------------------------------------------------------------------
// Chapter outline skeleton (from segmented vocab + detected structures)
// ---------------------------------------------------------------------------

function buildChapterOutline(zhWords: string[], structures: string[], chapterTitle: string): NonNullable<TutorPlan['chapterOutline']> {
  const sections: NonNullable<TutorPlan['chapterOutline']> = [];
  // Grammar structures found in the material come first
  if (structures.length > 0) {
    sections.push({
      title: 'Grammar structures in the material',
      summary: `Work through the structures detected in "${chapterTitle}": ${structures.slice(0, 4).join('、')}.`,
      objectives: structures.slice(0, 4).map((s) => `Produce sentences using ${s}`),
      targetVocab: [],
      grammarStructures: structures.slice(0, 6),
    });
  }
  // Vocabulary chunks (≤ 6 words per lesson-sized section)
  const CHUNK = 6;
  const words = zhWords.slice(0, 24);
  if (words.length > 0) {
    const chunks: string[][] = [];
    for (let i = 0; i < words.length; i += CHUNK) chunks.push(words.slice(i, i + CHUNK));
    const total = chunks.length;
    chunks.forEach((chunk, i) => {
      sections.push({
        title: total > 1 ? `Key vocabulary (${i + 1} of ${total})` : 'Key vocabulary',
        summary: `Recognize, read and produce the vocabulary from "${chapterTitle}"${total > 1 ? ` — part ${i + 1}` : ''}.`,
        objectives: [`Use ${chunk.slice(0, 3).join('、')} in full sentences`],
        targetVocab: chunk,
        grammarStructures: [],
      });
    });
  }
  if (sections.length === 0) {
    // honest fallback — no segmented vocab or structures: a topic-shaped study
    // skeleton (three moves: understand → apply → produce) so a broad topic
    // request still plans a real multi-lesson chapter, never a thin outline
    sections.push(
      {
        title: 'Core concepts',
        summary: `Introduce the core language and vocabulary of "${chapterTitle}".`,
        objectives: ['Understand the core concepts of the topic'],
        targetVocab: [],
        grammarStructures: [],
      },
      {
        title: 'Applying the language',
        summary: `Use the topic's key words and structures in realistic "${chapterTitle}" situations.`,
        objectives: ['Apply the core language in context'],
        targetVocab: [],
        grammarStructures: [],
      },
      {
        title: 'Production and review',
        summary: 'Produce original sentences on the topic and review the material.',
        objectives: ['Produce the topic language independently'],
        targetVocab: [],
        grammarStructures: [],
      },
    );
  }
  if (sections.length < 2) {
    // pad so the outline stays schema-valid (min 2 sections)
    sections.push({
      title: 'Guided practice',
      summary: 'Active production and comprehension exercises over the extracted material.',
      objectives: ['Produce the extracted material in full sentences'],
      targetVocab: [],
      grammarStructures: [],
    });
  }
  return sections.slice(0, 12);
}

// ---------------------------------------------------------------------------
// Intent decision (priority order — first match wins)
// ---------------------------------------------------------------------------

/** Canonical structure label for a bare grammar particle topic. */
const PARTICLE_STRUCTURES: Record<string, string> = {
  '了': '了 particle (aspect/change of state)',
  '着': '着 aspect particle',
  '过': '过 experiential aspect',
  '把': '把-construction',
  '被': '被-construction (passive)',
  '的': '的 structural particle',
  '地': '地 adverbial particle',
  '得': '得 complement particle',
};

function looksLikeUsageAttempt(c: RequestRead): boolean {
  if (!(c.hasEn && c.hasZh)) return false;
  if (c.interleavedSentences.length === 0) return false;
  // An explicit study COMMAND with embedded Chinese references the topic —
  // it is not a code-switched usage attempt.
  if (
    RE.practice.test(c.text) || RE.lesson.test(c.text) || RE.review.test(c.text) ||
    RE.conversation.test(c.text) || RE.curriculumPlan.test(c.text)
  ) {
    return false;
  }
  // A question ABOUT the language is not a usage attempt
  const questionAbout =
    RE.vocab.test(c.text) || RE.comparison.test(c.text) || RE.translation.test(c.text) ||
    RE.pronunciation.test(c.text) || RE.correction.test(c.text) || RE.generalQuestion.test(c.text);
  if (questionAbout) return false;
  // English-dominant sentence frames with embedded Chinese functioning as
  // usage, or an explicit attempt marker
  const attempt = RE.mixedAttempt.test(c.text);
  const enWordCount = (c.text.match(/[a-zA-Z]+/g) ?? []).length;
  if (attempt && enWordCount >= 2) return true;
  const zhInMixed = c.interleavedSentences.reduce(
    (n, s) => n + (s.match(/[\u4e00-\u9fff]+/g) ?? []).length,
    0,
  );
  return enWordCount >= 4 && zhInMixed >= 2;
}

type IntentDecision = {
  intent: TutorIntent;
  signals: string[];
  confidence: 'high' | 'medium' | 'low';
};

function decideIntent(c: RequestRead, opts: InterpretOptions): IntentDecision {
  const signals: string[] = [];
  const push = (s: string) => {
    if (signals.length < 6) signals.push(s);
  };

  // 1. Long pasted material — the text itself IS the study source
  if (c.isSource) {
    if (c.codeFence) push('code fence detected');
    if (c.text.length > 300) push(`long paste (${c.text.length} chars)`);
    if (c.newlines >= 2 && c.zhRatio > 0.6) push('multi-line Chinese-dominant text');
    return { intent: 'source-analysis', signals, confidence: 'high' };
  }

  // 2. Explicit translation requests ("how do I say …")
  if (RE.translation.test(c.text)) {
    push(`translation keywords: "${firstMatch(c.text, RE.translation)}"`);
    return { intent: 'translation', signals, confidence: 'high' };
  }

  // 3. Comparison of (near-)synonyms — needs the compared words (vocabulary
  //    runs or bare grammar particles)
  const zhContent = c.zhWords.filter((w) => w.length >= 2 || !ZH_STOP_CHARS.has(w));
  if (RE.comparison.test(c.text) && zhContent.length + c.zhParticles.length >= 2) {
    push(`comparison keywords: "${firstMatch(c.text, RE.comparison)}"`);
    push(`compared words detected: ${[...zhContent, ...c.zhParticles].slice(0, 3).join('、')}`);
    return { intent: 'synonym-comparison', signals, confidence: 'high' };
  }

  // 4. Sentence correction / critique of the learner's Chinese
  if (RE.correction.test(c.text) && c.hasZh) {
    push(`correction keywords: "${firstMatch(c.text, RE.correction)}"`);
    push('learner Chinese sentence present');
    return { intent: 'sentence-correction', signals, confidence: 'high' };
  }

  // 5. Code-switched usage attempt needing a natural-Mandarin rescue
  if (looksLikeUsageAttempt(c)) {
    if (RE.mixedAttempt.test(c.text)) push(`attempt markers: "${firstMatch(c.text, RE.mixedAttempt)}"`);
    push('English and Chinese interleaved in a usage attempt');
    return { intent: 'mixed-language', signals, confidence: RE.mixedAttempt.test(c.text) ? 'high' : 'medium' };
  }

  // 6. Pronunciation / tone questions
  if (RE.pronunciation.test(c.text)) {
    push(`pronunciation keywords: "${firstMatch(c.text, RE.pronunciation)}"`);
    return { intent: 'pronunciation-question', signals, confidence: 'high' };
  }

  // 7. Continuation of a previous session
  if (RE.continuation.test(c.text)) {
    push(`continuation keywords: "${firstMatch(c.text, RE.continuation)}"`);
    const hasRecent = (opts.recentLessonSummaries ?? []).length > 0;
    if (!hasRecent) push('no recent lesson found — asking the AI which lesson to continue');
    return { intent: 'continue-previous', signals, confidence: hasRecent ? 'high' : 'medium' };
  }

  // 8. Multi-chapter curriculum planning
  if (RE.curriculumPlan.test(c.text)) {
    push(`planning keywords: "${firstMatch(c.text, RE.curriculumPlan)}"`);
    return { intent: 'curriculum-plan', signals, confidence: 'high' };
  }

  // 9. Conversation / roleplay practice
  if (RE.conversation.test(c.text)) {
    push(`conversation keywords: "${firstMatch(c.text, RE.conversation)}"`);
    return { intent: 'conversation-practice', signals, confidence: 'high' };
  }

  // 10. Quick practice ON a topic (quiz me on X now)
  const practiceOn = c.text.match(/(?:quiz|practice|test|drill)\s+me\s+on\s+([\w\s-]{2,40})/i);
  if (RE.practice.test(c.text) && (zhContent.length > 0 || practiceOn)) {
    push(`practice keywords: "${firstMatch(c.text, RE.practice)}"`);
    if (zhContent.length > 0) push(`topic to practise: ${zhContent.slice(0, 3).join('、')}`);
    else if (practiceOn) push(`topic to practise: "${practiceOn[1].trim().slice(0, 30)}"`);
    return { intent: 'quick-practice', signals, confidence: 'high' };
  }

  // 11. Revision of the learner's own previously-learned/weak material
  if (RE.review.test(c.text)) {
    push(`revision keywords: "${firstMatch(c.text, RE.review)}"`);
    return { intent: 'targeted-revision', signals, confidence: 'high' };
  }
  if (RE.practice.test(c.text)) {
    push(`practice keywords: "${firstMatch(c.text, RE.practice)}"`);
    push('no explicit topic — treating as revision of learned material');
    return { intent: 'targeted-revision', signals, confidence: 'medium' };
  }

  // 12. Chapter of several lessons
  if (RE.chapter.test(c.text)) {
    push(`chapter keywords: "${firstMatch(c.text, RE.chapter)}"`);
    return { intent: 'chapter', signals, confidence: 'high' };
  }

  // 13. Deep-dive masterclass
  if (RE.masterclass.test(c.text)) {
    push(`masterclass keywords: "${firstMatch(c.text, RE.masterclass)}"`);
    return { intent: 'masterclass', signals, confidence: 'high' };
  }

  // 14. One complete lesson
  if (RE.lesson.test(c.text)) {
    push(`lesson keywords: "${firstMatch(c.text, RE.lesson)}"`);
    return { intent: 'single-lesson', signals, confidence: 'high' };
  }

  // 15. Grammar explanation — structures or grammar particles + explain intent
  const grammarParticleTopic = c.zhParticles[0];
  if (
    (c.structures.length > 0 || grammarParticleTopic || RE.grammarWord.test(c.text)) &&
    (RE.vocab.test(c.text) || RE.grammarWord.test(c.text) || c.structures.length > 0)
  ) {
    if (c.structures.length > 0) push(`grammar structures mentioned: ${c.structures.slice(0, 2).join('、')}`);
    if (grammarParticleTopic) push(`grammar particle topic: ${grammarParticleTopic}`);
    if (RE.grammarWord.test(c.text)) push('explicit "grammar" keyword');
    return { intent: 'grammar-explanation', signals, confidence: c.structures.length > 0 ? 'high' : 'medium' };
  }

  // 16. Single word/character question
  if (zhContent.length >= 1 && RE.vocab.test(c.text)) {
    push(`question keywords: "${firstMatch(c.text, RE.vocab)}"`);
    push(`word detected: ${zhContent.slice(0, 2).join('、')}`);
    return { intent: 'vocab-question', signals, confidence: 'high' };
  }

  // 17. General question about the language / the platform
  if (RE.generalQuestion.test(c.text)) {
    push(`question shape: "${firstMatch(c.text, RE.generalQuestion)}"`);
    return { intent: 'general-question', signals, confidence: 'low' };
  }

  // Fallbacks — honest about the ambiguity
  if (zhContent.length > 0) {
    push('Chinese words present without explicit intent keywords');
    return { intent: 'single-lesson', signals, confidence: 'low' };
  }
  push('no intent signal matched');
  return { intent: 'general-question', signals, confidence: 'low' };
}

function firstMatch(text: string, re: RegExp): string {
  const m = text.match(re);
  return m ? m[0].slice(0, 24) : '';
}

// ---------------------------------------------------------------------------
// Objective / rationale copy
// ---------------------------------------------------------------------------

function topicLabel(zhWords: string[], enTerms: string[]): string {
  const zh = zhWords.slice(0, 3).join('、');
  const en = enTerms.join(' ');
  if (zh && en) return `${zh} (${en})`;
  return zh || en || 'the requested topic';
}

function objectiveFor(intent: TutorIntent, topic: string, lastLesson?: string): string {
  switch (intent) {
    case 'vocab-question':
      return `Understand ${topic} — meaning, core patterns and natural usage.`;
    case 'grammar-explanation':
      return `Understand and start producing the structure ${topic}.`;
    case 'synonym-comparison':
      return `Choose correctly between ${topic} in real sentences.`;
    case 'pronunciation-question':
      return `Pronounce ${topic} correctly, tones included.`;
    case 'translation':
      return `Express the intended idea in natural Mandarin (topic: ${topic}).`;
    case 'sentence-correction':
      return `Understand why the attempted sentence misses and how a native speaker says it (topic: ${topic}).`;
    case 'source-analysis':
      return `Extract the vocabulary, structures and reading comprehension of the pasted material (${topic}).`;
    case 'general-question':
      return `Get a direct answer to the question about ${topic}.`;
    case 'quick-practice':
      return `Demonstrate active recall of ${topic} in an immediate practice session.`;
    case 'targeted-revision':
      return `Strengthen previously-learned weak material (${topic}).`;
    case 'single-lesson':
      return `Complete one structured lesson on ${topic} and produce it in sentences.`;
    case 'masterclass':
      return `Master ${topic} end-to-end through a multi-section deep dive.`;
    case 'chapter':
      return `Work through a full chapter of lessons covering ${topic}.`;
    case 'curriculum-plan':
      return `Follow a multi-chapter study plan toward ${topic}.`;
    case 'continue-previous':
      return `Pick up where the last lesson${lastLesson ? ` ("${lastLesson}")` : ''} left off and push the same topic further.`;
    case 'conversation-practice':
      return `Hold a short real-time conversation about ${topic} using known material.`;
    case 'mixed-language':
      return `Rescue the code-switched attempt into natural Mandarin (topic: ${topic}).`;
    default:
      return `Learn ${topic}.`;
  }
}

function rationaleFor(intent: TutorIntent, decision: IntentDecision, depth: PlanDepth): string {
  const why = decision.signals.length
    ? `detected ${decision.signals.slice(0, 2).join('; ')}`
    : 'no explicit signal matched';
  switch (intent) {
    case 'vocab-question':
    case 'grammar-explanation':
    case 'synonym-comparison':
    case 'pronunciation-question':
    case 'translation':
    case 'sentence-correction':
    case 'mixed-language':
      return `A question answer, not a lesson request (${why}) — an inline interactive explanation at depth "${depth}" fits; it can be saved as a note or lesson later.`;
    case 'source-analysis':
      return `Pasted source material (${why}) — a chapter of separate short lessons keeps the material studyable without one overwhelming lesson.`;
    case 'general-question':
      return `A direct question (${why}) — a quick inline answer; no study artifact needed.`;
    case 'quick-practice':
    case 'targeted-revision':
    case 'conversation-practice':
      return `An immediate activity request (${why}) — a standalone practice session, not a stored lesson.`;
    case 'single-lesson':
      return `A broad teaching request (${why}) — one complete stored lesson in the library.`;
    case 'masterclass':
      return `A deep-dive request (${why}) — one lesson with deep multi-section structure (masterclass treatment).`;
    case 'chapter':
      return `Several distinct lessons were requested (${why}) — a chapter with a generated outline skeleton; child lessons are generated as separate stored lessons.`;
    case 'curriculum-plan':
      return `A long-horizon plan (${why}) — a multi-lesson plan creating a new chapter.`;
    case 'continue-previous':
      return `A continuity request (${why}) — the next lesson builds on the last stored lesson.`;
    default:
      return `Interpreted from ${why}.`;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Interpret a raw learner request offline. Never throws: every branch
 * produces a schema-valid InterpretationResult (validated before return).
 */
export function interpretRequest(text: string, opts: InterpretOptions = {}): InterpretationResult {
  const c = analyze(text);
  const decision = decideIntent(c, opts);
  const defaults = INTENT_DEFAULTS[decision.intent];

  // — topic keys: Chinese words, grammar particles, then English topic terms —
  const zhContent = c.zhWords.filter((w) => w.length >= 2 || !ZH_STOP_CHARS.has(w));
  const enTerms = englishTopicTerms(text, 3);
  const particleStructures = c.zhParticles
    .map((p) => PARTICLE_STRUCTURES[p] ?? `${p} particle`)
    .filter((s) => !c.structures.includes(s));
  const topicKeys = [...new Set([...zhContent.slice(0, 8), ...c.zhParticles, ...enTerms])].slice(0, 12);
  const finalTopicKeys = topicKeys.length > 0 ? topicKeys : ['learner request'];

  // — target vocab: dictionary entries when a resolver is provided —
  const targetVocab = zhContent.slice(0, 24).map((word) => {
    const hit = opts.lookupWord?.(word);
    return hit ? { word, pinyin: hit.pinyin, meaning: hit.meaning } : { word, pinyin: '', meaning: '' };
  });

  // — avoid reteaching: the learner's known/mastered words —
  const avoidReteaching = [...new Set(opts.knownVocab ?? [])]
    .filter((w) => w && w.trim().length > 0)
    .slice(0, 60);

  // — continuity —
  const recent = [...(opts.recentLessonSummaries ?? [])].sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
  const continuationOf =
    decision.intent === 'continue-previous' && recent.length > 0 ? [recent[0].id] : [];

  // — teaching mode: learner override > heuristic > intent default —
  const detected = detectTeachingMode(c, decision.intent);
  const detectedMode = detected.mode === 'auto' ? defaults.mode : detected.mode;
  const teachingMode: TeachingMode =
    opts.teachingMode && opts.teachingMode !== 'auto' ? opts.teachingMode : detectedMode;
  const modeSignals = detected.signals;

  // — depth & destination —
  const depth = defaults.depth;
  const newChapterTitle =
    decision.intent === 'source-analysis'
      ? 'Pasted material study chapter'
      : decision.intent === 'chapter' || decision.intent === 'curriculum-plan'
        ? `Chapter: ${topicLabel(zhContent, enTerms).slice(0, 40)}`
        : undefined;

  // — chapter outline skeleton from segmented vocab + structures —
  const chapterOutline =
    depth === 'chapter'
      ? buildChapterOutline(zhContent, c.structures, newChapterTitle ?? 'the material')
      : undefined;

  // — practice specs for activity-depth intents —
  const practiceSpecs = buildPracticeSpecs(decision.intent, c, zhContent, text);

  // — presentation hints: intent defaults + structure-driven additions —
  const presentationHints = [...defaults.presentationHints];
  if (c.structures.length > 0 && !presentationHints.includes('word-order-formula')) {
    presentationHints.push('word-order-formula');
  }

  const lastLessonTitle = recent[0]?.title;
  const plan: TutorPlan = {
    schemaVersion: 1,
    intent: decision.intent,
    teachingMode,
    depth,
    objective: objectiveFor(decision.intent, topicLabel(zhContent, enTerms), lastLessonTitle),
    rationale: rationaleFor(decision.intent, decision, depth),
    topicKeys: finalTopicKeys,
    targetVocab,
    grammarStructures: [...c.structures, ...particleStructures].slice(0, 12),
    relevantKnowledge: [],
    curriculumDestination: {
      placement: defaults.placement,
      ...(defaults.placement === 'new-chapter' && newChapterTitle ? { newChapterTitle } : {}),
    },
    prerequisiteLessonIds: [],
    continuationOf,
    avoidReteaching,
    presentationHints: presentationHints.slice(0, 12),
    practiceModalities: defaults.practiceModalities.slice(0, 10),
    dimensions: defaults.dimensions.slice(0, 6),
    practiceSpecs,
    ...(chapterOutline ? { chapterOutline } : {}),
  };

  const openQuestions: string[] = [];
  if (decision.confidence === 'low') {
    openQuestions.push('Confirm the interpreted intent before generating — the request was ambiguous.');
  }
  if (decision.intent === 'general-question') {
    openQuestions.push('Does this concern Mandarin usage or the HANZI LAB app itself?');
  }
  if (decision.intent === 'source-analysis') {
    openQuestions.push('Should the pasted material become a chapter of separate lessons or one focused analysis?');
  }
  if (decision.intent === 'chapter') {
    openQuestions.push('Confirm or reshape the generated chapter outline before lessons are created.');
  }
  if (decision.intent === 'continue-previous' && continuationOf.length === 0) {
    openQuestions.push('Which lesson should this continue? No recent lesson was found.');
  }
  if (targetVocab.length === 0 && depth !== 'activity') {
    openQuestions.push('Identify the exact target vocabulary for this request.');
  }

  const language: 'en' | 'zh' | 'mixed' = c.hasZh && c.hasEn ? 'mixed' : c.hasZh ? 'zh' : 'en';
  const signals = [...decision.signals, ...modeSignals].slice(0, 8);

  const result: InterpretationResult = {
    plan,
    confidence: decision.confidence,
    signals,
    language,
    interpreter: 'heuristic',
    openQuestions: openQuestions.slice(0, 6),
  };
  // self-check: never emit an invalid contract (honest failure instead)
  const parsed = interpretationResultSchema.safeParse(result);
  if (parsed.success) return parsed.data;
  // unreachable by construction; degrade to the safest valid shape
  return interpretationResultSchema.parse({
    plan: fallbackPlan(decision.intent),
    confidence: 'low',
    signals: ['heuristic interpreter produced an invalid plan — degraded to a safe default'],
    language,
    interpreter: 'heuristic',
    openQuestions: ['The heuristic plan failed validation; please adjust the interpretation manually.'],
  });
}

/** Safest valid TutorPlan for the (rare) self-check failure path. */
function fallbackPlan(intent: TutorIntent): TutorPlan {
  const d = INTENT_DEFAULTS[intent] ?? INTENT_DEFAULTS['general-question'];
  return {
    schemaVersion: 1,
    intent,
    teachingMode: 'auto',
    depth: d.depth,
    objective: 'Clarify what the learner wants to learn.',
    rationale: 'The heuristic interpretation was ambiguous; this is a safe default.',
    topicKeys: ['learner request'],
    targetVocab: [],
    grammarStructures: [],
    relevantKnowledge: [],
    curriculumDestination: { placement: 'inline' },
    prerequisiteLessonIds: [],
    continuationOf: [],
    avoidReteaching: [],
    presentationHints: d.presentationHints.slice(0, 12),
    practiceModalities: [],
    dimensions: [],
    practiceSpecs: [],
  };
}

/** Practice-session specs for activity-depth intents (quick-practice / revision / conversation). */
function buildPracticeSpecs(
  intent: TutorIntent,
  c: RequestRead,
  zhContent: string[],
  text: string,
): TutorPlan['practiceSpecs'] {
  if (intent === 'quick-practice') {
    let kind: 'weak-vocab' | 'mistakes' | 'tones' | 'grammar' | 'mixed-review' | 'production' | 'listening' | 'reading' | 'handwriting' = 'mixed-review';
    if (RE.toneWord.test(text) || RE.pronunciation.test(text)) kind = 'tones';
    else if (c.structures.length > 0 || RE.grammarWord.test(text)) kind = 'grammar';
    else if (RE.handwritingWord.test(text)) kind = 'handwriting';
    else if (RE.listeningWord.test(text)) kind = 'listening';
    const practiceOn = text.match(/(?:quiz|practice|test|drill)\s+me\s+on\s+([\w\s-]{2,40})/i);
    const label = topicLabel(zhContent, practiceOn ? [practiceOn[1].trim().slice(0, 30)] : englishTopicTerms(text, 2));
    return [
      {
        kind,
        title: `Quick practice: ${label.slice(0, 60)}`,
        length: 10,
        ...(zhContent.length > 0 ? { focusKeys: zhContent.slice(0, 20) } : {}),
      },
    ];
  }
  if (intent === 'targeted-revision') {
    let kind: 'weak-vocab' | 'mistakes' | 'tones' | 'grammar' | 'mixed-review' = 'mixed-review';
    if (/weak/i.test(text) || /弱/.test(text)) kind = 'weak-vocab';
    else if (/mistake|error/i.test(text) || /错题/.test(text)) kind = 'mistakes';
    else if (RE.toneWord.test(text)) kind = 'tones';
    else if (RE.grammarWord.test(text) || c.structures.length > 0) kind = 'grammar';
    return [{ kind, title: 'Targeted revision session', length: 12 }];
  }
  if (intent === 'conversation-practice') {
    return [
      {
        kind: 'production',
        title: `Conversation practice: ${topicLabel(zhContent, englishTopicTerms(text, 2)).slice(0, 60)}`,
        length: 6,
      },
    ];
  }
  return [];
}
