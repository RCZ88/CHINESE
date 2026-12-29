'use client';

/**
 * HANZI LAB — Practice (演练) drill data layer.
 *
 * Nine targeted drills, each seeded EXCLUSIVELY from real local evidence:
 * learner-item dimension states, the graded attempt ledger, CC-CEDICT
 * readings, lesson grammar structures, reader passages, the Tatoeba example
 * bank, handwriting corrections and character metadata. Zero fabricated
 * content — an empty source shows an honest disabled card, and a missing
 * per-item lookup (pinyin / example sentence / stroke count) is stated
 * plainly in the reveal instead of being invented.
 *
 * Every graded item is persisted by DrillRunner as a REAL AttemptRow
 * (db.attempts, via ulid) plus a human-readable AuditEventRow
 * (db.auditEvents, via recordAudit) — see DrillRunner.tsx.
 */

import { ulid } from 'ulid';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { getExamples } from '@/lib/dictionary/dictionary';
import { numberedToMarked, pinyinForText, TONE_DESCRIPTIONS } from '@/lib/pinyin/pinyin';
import { DIMENSION_LABELS } from '@/lib/domain/types';
import type {
  AttemptRow,
  Dimension,
  DictionaryWord,
  LessonBlock,
  LessonRow,
  LearnerItem,
  PassageRow,
} from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------

export type DrillKey =
  | 'weak-vocab'
  | 'mistakes'
  | 'tones'
  | 'grammar'
  | 'listening'
  | 'reading'
  | 'production'
  | 'handwriting'
  | 'mixed';

/** The eight evidence-backed sources (Mixed interleaves them). */
export type DrillSourceKey = Exclude<DrillKey, 'mixed'>;

export type DrillMode = 'self' | 'tone' | 'typed';

/** One graded drill item + its persisted verdict (shown in the summary). */
export type GradedItem = {
  item: DrillItem;
  correct: boolean;
  response: string;
};

export type DrillItem = {
  uid: string;
  /** provenance drill — attempts record it as exerciseId `practice:<source>` */
  source: DrillSourceKey;
  /** learner-item id when the drill targets one (fed to attempts.itemId) */
  itemId?: string;
  /** lesson id when the drill targets lesson content (grammar drill) */
  lessonId?: string;
  /** honest skill dimension for the attempt row */
  dimension: Dimension;
  /** honest attempt kind (AttemptRow['kind']) */
  kind: AttemptRow['kind'];
  mode: DrillMode;
  /** interaction prompt */
  promptText?: string;
  /** big hanzi / formula display (omitted for listening — that is the answer) */
  promptHanzi?: string;
  /** small mono context line under the prompt */
  promptCaption?: string;
  /** listening: spoken text (Web Speech, zh-CN, rate 0.92) */
  ttsText?: string;
  /** listening: pinyin shown instead of audio when speechSynthesis is absent */
  audioSubstitute?: string;
  /** tones: correct main-syllable tone (1-4), auto-graded */
  tone?: number;
  /** reveal panel content */
  revealHanzi?: string;
  revealPinyin?: string;
  revealLines: string[];
  /** attempt.expected */
  expected: string;
};

export type DrillMeta = {
  key: DrillKey;
  num: string;
  hanzi: string;
  pinyin: string;
  en: string;
  desc: string;
  /** CSS var with the drill's accent color */
  accent: string;
};

/** Items per single-source drill run (sampled randomly from the live pool). */
export const SESSION_CAP = 12;
/** Items taken from each source inside a Mixed run. */
const MIXED_PER_SOURCE = 3;
/** Hard ceiling of a Mixed run. */
const MIXED_CAP = 15;

export const DRILL_META: Record<DrillKey, DrillMeta> = {
  'weak-vocab': {
    key: 'weak-vocab',
    num: '01',
    hanzi: '弱项词汇',
    pinyin: 'ruò xiàng cí huì',
    en: 'Weak Vocab',
    desc: 'Words your learner model still marks Learning on overall — recall pinyin and meaning.',
    accent: 'var(--accent-jade)',
  },
  mistakes: {
    key: 'mistakes',
    num: '02',
    hanzi: '近错',
    pinyin: 'jìn cuò',
    en: 'Recent Mistakes',
    desc: 'Re-test what you actually got wrong in the last 500 graded attempts.',
    accent: 'var(--accent-cinnabar)',
  },
  tones: {
    key: 'tones',
    num: '03',
    hanzi: '声调',
    pinyin: 'shēng diào',
    en: 'Tones',
    desc: 'Identify the main-syllable tone of your tracked words — auto-graded from CC-CEDICT.',
    accent: 'var(--accent-ochre)',
  },
  grammar: {
    key: 'grammar',
    num: '04',
    hanzi: '语法',
    pinyin: 'yǔ fǎ',
    en: 'Grammar',
    desc: 'Word-order formulas from your lessons — recall the pattern, then an example.',
    accent: 'var(--accent-indigo)',
  },
  listening: {
    key: 'listening',
    num: '05',
    hanzi: '听力',
    pinyin: 'tīng lì',
    en: 'Listening',
    desc: 'Hear a tracked word spoken (Web Speech, zh-CN) and type the hanzi — auto-compared.',
    accent: 'var(--accent-jade)',
  },
  reading: {
    key: 'reading',
    num: '06',
    hanzi: '阅读',
    pinyin: 'yuè dú',
    en: 'Reading',
    desc: 'Read a passage excerpt from your Reader, then reveal the full text and any recorded translation.',
    accent: 'var(--accent-indigo)',
  },
  production: {
    key: 'production',
    num: '07',
    hanzi: '造句',
    pinyin: 'zào jù',
    en: 'Production',
    desc: 'Compose a sentence with a Learning word, then compare against a real example sentence.',
    accent: 'var(--accent-ochre)',
  },
  handwriting: {
    key: 'handwriting',
    num: '08',
    hanzi: '书写',
    pinyin: 'shū xiě',
    en: 'Handwriting',
    desc: 'Write corrected characters (or tracked words) by hand, then check stroke counts.',
    accent: 'var(--accent-gold)',
  },
  mixed: {
    key: 'mixed',
    num: '09',
    hanzi: '混合',
    pinyin: 'hùn hé',
    en: 'Mixed',
    desc: 'Everything at once — interleaved items from whichever sources have data right now.',
    accent: 'var(--accent-plum)',
  },
};

export const DRILL_SOURCES: DrillSourceKey[] = [
  'weak-vocab',
  'mistakes',
  'tones',
  'grammar',
  'listening',
  'reading',
  'production',
  'handwriting',
];

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function sample<T>(arr: T[], n: number): T[] {
  return shuffle(arr).slice(0, n);
}

/** Punctuation/space-free string for typed-answer comparison. */
export function normalizeForCompare(s: string): string {
  return s.replace(/[\s。！？，、；：·…—,.!?;:'"“”‘’（）()《》〈〉【】\[\]{}-]/g, '');
}

/** Dictionary reading for a word (CC-CEDICT first reading, pinyin-pro fallback). */
function wordInfo(key: string, entry?: DictionaryWord): { numbered: string; marked: string; senses: string[] } {
  const reading = entry?.r[0];
  const numbered = (reading?.p ?? pinyinForText(key, 'num').join(' ')).replace(/u:/g, 'ü');
  const marked = reading ? numberedToMarked(numbered) : pinyinForText(key, 'tone').join(' ');
  const senses = entry ? entry.r.flatMap((r) => r.d).slice(0, 3) : [];
  return { numbered, marked, senses };
}

/**
 * Main-syllable (first-syllable) tone of a word, derived from its numbered
 * pinyin. Returns null for neutral/unnumbered syllables — those cannot be
 * asked as one of the four tone buttons.
 */
function mainToneOf(key: string, entry?: DictionaryWord): number | null {
  const { numbered } = wordInfo(key, entry);
  const first = numbered.split(/\s+/)[0] ?? '';
  const m = first.match(/(\d)$/);
  if (!m) return null;
  const t = Number(m[1]);
  return t >= 1 && t <= 4 ? t : null;
}

// ---------------------------------------------------------------------------
// LIVE counts (dexie-react-hooks — real IndexedDB queries, `?? 0` downstream)
// ---------------------------------------------------------------------------

export type DrillCounts = Record<DrillKey, number | undefined>;

/** Learner word items whose overall dimension is still 'learning'. */
export async function countWeakVocabWords(): Promise<number> {
  const n = await db.learnerItems
    .where('type')
    .equals('word')
    .filter((i) => i.dimensions.overall?.state === 'learning')
    .count();
  return n ?? 0;
}

async function countLearnerWords(): Promise<number> {
  return (await db.learnerItems.where('type').equals('word').count()) ?? 0;
}

/** Wrong attempts inside the most recent 500 attempts, by id descending. */
export async function countRecentMistakes(): Promise<number> {
  const rows = await db.attempts.orderBy('id').reverse().limit(500).toArray();
  return rows.filter((r) => r.correct === false).length;
}

/** Learner words whose main-syllable tone (1-4) is derivable from pinyin data. */
export async function countToneWords(): Promise<number> {
  const words = await db.learnerItems.where('type').equals('word').toArray();
  if (!words.length) return 0;
  const entries = await db.dictionaryWords.bulkGet(words.map((w) => w.key));
  let n = 0;
  for (let i = 0; i < words.length; i++) {
    if (mainToneOf(words[i].key, entries[i] ?? undefined) !== null) n++;
  }
  return n;
}

/** Lessons carrying a grammar-bearing structure (formula block or grammarRefs). */
export function isGrammarLesson(l: LessonRow): boolean {
  return (l.grammarRefs?.length ?? 0) > 0 || l.blocks.some((b) => b.type === 'word-order-formula');
}

export async function countGrammarLessons(): Promise<number> {
  const lessons = await db.lessons.toArray();
  return lessons.filter(isGrammarLesson).length;
}

/** Distinct correctedTo chars in the handwriting ledger, else tracked hanzi items. */
export async function countHandwritingTargets(): Promise<number> {
  const rows = await db.hwCorrections.toArray();
  const distinct = new Set(rows.map((r) => r.correctedTo).filter(Boolean));
  if (distinct.size > 0) return distinct.size;
  return (await db.learnerItems.filter((i) => i.type === 'word' || i.type === 'character').count()) ?? 0;
}

/** All live counts; `undefined` means "still reading IndexedDB". */
export function usePracticeCounts(): DrillCounts {
  const weakVocab = useLiveQuery(countWeakVocabWords, []);
  const mistakes = useLiveQuery(countRecentMistakes, []);
  const tones = useLiveQuery(countToneWords, []);
  const grammar = useLiveQuery(countGrammarLessons, []);
  const listening = useLiveQuery(countLearnerWords, []);
  const reading = useLiveQuery(() => db.passages.count(), []);
  const handwriting = useLiveQuery(countHandwritingTargets, []);

  const parts = [weakVocab, mistakes, tones, grammar, listening, reading, weakVocab, handwriting];
  const mixed = parts.some((n) => n === undefined)
    ? undefined
    : parts.reduce<number>((sum, n) => sum + (n ?? 0), 0);

  return {
    'weak-vocab': weakVocab,
    mistakes,
    tones,
    grammar,
    listening,
    reading,
    production: weakVocab, // same pool as weak-vocab: learner words in 'learning' state
    handwriting,
    mixed,
  };
}

// ---------------------------------------------------------------------------
// Drill item builders — called on "Start Drill", never faked
// ---------------------------------------------------------------------------

async function learnerWordsInLearning(): Promise<LearnerItem[]> {
  return db.learnerItems
    .where('type')
    .equals('word')
    .filter((i) => i.dimensions.overall?.state === 'learning')
    .toArray();
}

async function buildWeakVocab(): Promise<DrillItem[]> {
  const pool = await learnerWordsInLearning();
  return Promise.all(
    sample(pool, SESSION_CAP).map(async (li) => {
      const entry = await db.dictionaryWords.get(li.key);
      const { marked, senses } = wordInfo(li.key, entry);
      const lines = senses.length
        ? senses
        : ['No local dictionary entry for this word — recall and self-assess honestly.'];
      return {
        uid: ulid(),
        source: 'weak-vocab' as const,
        itemId: li.id,
        dimension: 'meaning' as Dimension,
        kind: 'review' as const,
        mode: 'self' as const,
        promptText: 'Recall the pinyin and the meaning, then reveal.',
        promptHanzi: li.key,
        promptCaption: li.hsk ? `HSK ${li.hsk} · overall: learning` : 'overall: learning',
        revealPinyin: marked,
        revealLines: lines,
        expected: li.key,
      };
    }),
  );
}

async function buildMistakes(): Promise<DrillItem[]> {
  const rows = await db.attempts.orderBy('id').reverse().limit(500).toArray();
  const wrong = rows.filter((r) => r.correct === false && r.expected);
  // One target per distinct (dimension, expected) mistake — most recent first.
  const seen = new Set<string>();
  const unique: typeof wrong = [];
  for (const r of wrong) {
    const k = `${r.dimension}:${r.expected}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(r);
  }
  return sample(unique, SESSION_CAP).map((r) => ({
    uid: ulid(),
    source: 'mistakes' as const,
    itemId: r.itemId,
    dimension: r.dimension,
    kind: r.kind,
    mode: 'self' as const,
    promptText: 'Re-test this recent mistake — recall the associated knowledge, then reveal.',
    promptHanzi: r.expected,
    promptCaption: `${DIMENSION_LABELS[r.dimension]} · recorded ${new Date(r.ts).toLocaleDateString()}`,
    revealLines: [
      `you answered: ${r.response || '(empty response)'}`,
      `expected: ${r.expected}`,
    ],
    expected: r.expected,
  }));
}

async function buildTones(): Promise<DrillItem[]> {
  const words = await db.learnerItems.where('type').equals('word').toArray();
  const entries = await db.dictionaryWords.bulkGet(words.map((w) => w.key));
  const pool: { li: LearnerItem; tone: number; marked: string }[] = [];
  for (let i = 0; i < words.length; i++) {
    const tone = mainToneOf(words[i].key, entries[i] ?? undefined);
    if (tone === null) continue;
    pool.push({ li: words[i], tone, marked: wordInfo(words[i].key, entries[i] ?? undefined).marked });
  }
  return sample(pool, SESSION_CAP).map(({ li, tone, marked }) => ({
    uid: ulid(),
    source: 'tones' as const,
    itemId: li.id,
    dimension: 'tones' as Dimension,
    kind: 'tone-drill' as const,
    mode: 'tone' as const,
    promptText: 'Pick the main-syllable tone of this word.',
    promptHanzi: li.key,
    promptCaption: 'auto-graded from CC-CEDICT pinyin',
    tone,
    revealPinyin: marked,
    revealLines: [`main syllable: tone ${tone} — ${TONE_DESCRIPTIONS[tone]}`],
    expected: String(tone),
  }));
}

/** First real example sentence found in a lesson's content blocks (if any). */
function exampleFromLesson(l: LessonRow): { zh: string; detail: string } | null {
  for (const b of l.blocks) {
    if (b.type === 'examples' && b.items.length) {
      const it = b.items[0];
      return { zh: it.hanzi, detail: `${it.pinyin}${it.translation ? ` — ${it.translation}` : ''}` };
    }
  }
  for (const b of l.blocks) {
    if (b.type === 'dialogue' && b.lines.length) {
      const ln = b.lines[0];
      return { zh: ln.hanzi, detail: `${ln.pinyin}${ln.translation ? ` — ${ln.translation}` : ''}` };
    }
  }
  for (const b of l.blocks) {
    if (b.type === 'word-order-transformer' && b.steps.length) {
      const st = b.steps[0];
      return { zh: st.zh, detail: st.en };
    }
  }
  return null;
}

async function buildGrammar(): Promise<DrillItem[]> {
  const lessons = (await db.lessons.toArray()).filter(isGrammarLesson);
  return Promise.all(
    sample(lessons, SESSION_CAP).map(async (l) => {
      const formulaBlock: Extract<LessonBlock, { type: 'word-order-formula' }> | undefined = l.blocks.find(
        (b): b is Extract<LessonBlock, { type: 'word-order-formula' }> => b.type === 'word-order-formula',
      );
      const title = formulaBlock?.title ?? l.grammarRefs[0] ?? l.title;
      const formula = formulaBlock?.formula ?? l.grammarRefs[0] ?? '';
      const example = exampleFromLesson(l);
      const lines: string[] = [];
      if (example) {
        lines.push(example.detail);
      } else {
        lines.push('No example sentence recorded in this lesson — self-assess honestly.');
      }
      if (formulaBlock?.explanation) lines.push(formulaBlock.explanation);
      return {
        uid: ulid(),
        source: 'grammar' as const,
        lessonId: l.id,
        dimension: 'grammar' as Dimension,
        kind: 'review' as const,
        mode: 'self' as const,
        promptText: 'Recall the pattern, then reveal an example sentence.',
        promptHanzi: formula || title,
        promptCaption: `${title} · ${l.level}`,
        revealHanzi: example?.zh,
        revealLines: lines,
        expected: formula || title,
      };
    }),
  );
}

async function buildListening(): Promise<DrillItem[]> {
  const words = await db.learnerItems.where('type').equals('word').toArray();
  return Promise.all(
    sample(words, SESSION_CAP).map(async (li) => {
      const entry = await db.dictionaryWords.get(li.key);
      const { marked, senses } = wordInfo(li.key, entry);
      return {
        uid: ulid(),
        source: 'listening' as const,
        itemId: li.id,
        dimension: 'listening' as Dimension,
        kind: 'review' as const,
        mode: 'typed' as const,
        promptText: 'Listen, then type the word in hanzi.',
        promptCaption: 'Web Speech · zh-CN · rate 0.92',
        ttsText: li.key,
        audioSubstitute: marked,
        revealHanzi: li.key,
        revealPinyin: marked,
        revealLines: senses.length
          ? senses
          : ['No local dictionary entry — compare your spelling with the hanzi above.'],
        expected: li.key,
      };
    }),
  );
}

async function buildReading(): Promise<DrillItem[]> {
  const passages = await db.passages.toArray();
  return Promise.all(
    sample(passages, SESSION_CAP).map(async (p: PassageRow) => {
      const excerpt = p.text.slice(0, 60);
      const analysis = await db.passageAnalyses.where('passageId').equals(p.id).last();
      const lines: string[] = [];
      if (analysis?.payload.sentenceTranslations?.length) {
        for (const st of analysis.payload.sentenceTranslations.slice(0, 3)) {
          lines.push(`${st.zh} — ${st.en}`);
        }
      } else {
        lines.push('No translation recorded for this passage — the reveal shows the full text only.');
      }
      return {
        uid: ulid(),
        source: 'reading' as const,
        dimension: 'reading' as Dimension,
        kind: 'reader-quiz' as const,
        mode: 'self' as const,
        promptText: 'Read the excerpt aloud, then reveal the full passage.',
        promptHanzi: excerpt + (p.text.length > 60 ? '…' : ''),
        promptCaption: `${p.title} · ${p.text.length} chars`,
        revealHanzi: p.text,
        revealLines: lines,
        expected: p.title || excerpt,
      };
    }),
  );
}

async function buildProduction(): Promise<DrillItem[]> {
  const pool = await learnerWordsInLearning();
  return Promise.all(
    sample(pool, SESSION_CAP).map(async (li) => {
      const entry = await db.dictionaryWords.get(li.key);
      const { senses } = wordInfo(li.key, entry);
      const pairs = await getExamples(li.key);
      const gloss = senses[0] ?? 'meaning not recorded';
      return {
        uid: ulid(),
        source: 'production' as const,
        itemId: li.id,
        dimension: 'production' as Dimension,
        kind: 'review' as const,
        mode: 'self' as const,
        promptText: 'Compose a sentence with this word (say it or write it), then reveal.',
        promptHanzi: li.key,
        promptCaption: gloss,
        revealLines: pairs.length
          ? [pairs[0][0], pairs[0][1]]
          : ['No example sentence recorded for this word — self-assess your composition honestly.'],
        expected: li.key,
      };
    }),
  );
}

async function buildHandwriting(): Promise<DrillItem[]> {
  const corrections = await db.hwCorrections.toArray();
  const distinct = [...new Set(corrections.map((r) => r.correctedTo).filter(Boolean))];
  let pool: { hanzi: string; itemId?: string }[];
  if (distinct.length > 0) {
    pool = distinct.map((hanzi) => ({ hanzi }));
  } else {
    const items = await db.learnerItems
      .filter((i) => i.type === 'word' || i.type === 'character')
      .toArray();
    pool = items.map((i) => ({ hanzi: i.key, itemId: i.id }));
  }
  return Promise.all(
    sample(pool, SESSION_CAP).map(async ({ hanzi, itemId }) => {
      const chars = [...new Set([...hanzi])];
      const metas = await db.charMeta.bulkGet(chars);
      const lines = chars.map((ch, i) => {
        const meta = metas[i];
        if (!meta || meta.strokeCount == null) return `${ch} — not in local character data`;
        const radical = meta.radical ? ` · radical ${meta.radical}` : '';
        return `${ch} — ${meta.strokeCount} strokes${radical}`;
      });
      return {
        uid: ulid(),
        source: 'handwriting' as const,
        itemId,
        dimension: 'handwriting' as Dimension,
        kind: 'handwriting-quiz' as const,
        mode: 'self' as const,
        promptText: 'Write it by hand (paper or air-trace), then reveal the stroke reference.',
        promptHanzi: hanzi,
        promptCaption: distinct.length > 0 ? 'from your handwriting corrections' : 'from your tracked items',
        revealLines: lines,
        expected: hanzi,
      };
    }),
  );
}

/** Mixed — interleave items from whichever sources have data right now. */
async function buildMixed(): Promise<DrillItem[]> {
  const builders: Record<DrillSourceKey, () => Promise<DrillItem[]>> = {
    'weak-vocab': buildWeakVocab,
    mistakes: buildMistakes,
    tones: buildTones,
    grammar: buildGrammar,
    listening: buildListening,
    reading: buildReading,
    production: buildProduction,
    handwriting: buildHandwriting,
  };
  const lanes: DrillItem[][] = [];
  for (const key of shuffle(DRILL_SOURCES)) {
    try {
      const items = await builders[key]();
      if (items.length) lanes.push(items.slice(0, MIXED_PER_SOURCE));
    } catch {
      // one failing source must not sink the mixed run — skip it honestly
    }
  }
  const out: DrillItem[] = [];
  let i = 0;
  while (out.length < MIXED_CAP && lanes.some((lane) => lane.length)) {
    const lane = lanes[i % lanes.length];
    if (lane.length) out.push(lane.shift()!);
    i++;
  }
  return out;
}

export async function buildDrillItems(key: DrillKey): Promise<DrillItem[]> {
  switch (key) {
    case 'weak-vocab':
      return buildWeakVocab();
    case 'mistakes':
      return buildMistakes();
    case 'tones':
      return buildTones();
    case 'grammar':
      return buildGrammar();
    case 'listening':
      return buildListening();
    case 'reading':
      return buildReading();
    case 'production':
      return buildProduction();
    case 'handwriting':
      return buildHandwriting();
    case 'mixed':
      return buildMixed();
  }
}
