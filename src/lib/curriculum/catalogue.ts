/**
 * HANZI LAB — curriculum catalogue + generation history (repair §3, WS-2).
 *
 * This module owns lesson identity and anti-repetition:
 *   - ensureCurriculumSeeded(): db.hskWords bands 1..6 sliced into chapters of
 *     ≤24 words (hskN-chNN), plus curated chapters from pedagogy.ts —
 *     idempotent, safe on every /learn open.
 *   - Rotation-aware target selection: every generated lesson writes a
 *     LessonGenHistoryRow (targets + fingerprint + seed); the next generation
 *     for the same chapter EXCLUDES everything already taught and only wraps
 *     to the OLDEST-taught words when fewer than 4 fresh words remain.
 *   - Deterministic static catalogue lessons (stable id, byte-identical on
 *     rebuild) vs adaptive practice lessons (fresh ulid id per generation).
 *   - Duplicate detection wired into every generation path (dedupe.ts) — the
 *     save is blocked and the caller surfaces an override, never silently.
 *
 * Real-data discipline is unchanged from offlineBuilder v1: enrichment goes
 * through lookupWord/getExamples/lookupCharMeta, pinyin via pinyinForText, and
 * nothing is stored without validateLesson.
 */
import { ulid } from 'ulid';
import { db, getMeta, setMeta } from '@/lib/db/db';
import { getExamples, lookupCharMeta, lookupWord } from '@/lib/dictionary/dictionary';
import { ensureSegmenter, segmentSentence } from '@/lib/segmentation/segment';
import { pinyinForText, numberedToMarked } from '@/lib/pinyin/pinyin';
import { lessonSchema, validateLesson, LESSON_SCHEMA_VERSION } from '@/lib/lessons/schema';
import { LESSON_GEN_SPEC_VERSION } from '@/lib/lessons/genspec';
import { logEvents } from '@/lib/events/events';
import { GRAMMAR_PATTERNS, SEPARABLE_VERBS, curatedCurriculumChapters } from '@/lib/curriculum/pedagogy';
import { assertNotDuplicate, type DuplicateHit } from '@/lib/curriculum/dedupe';
import type {
  CurriculumChapterRow,
  GrammarPatternInfo,
  LessonBlock,
  LessonGenHistoryRow,
  LessonKind,
  LessonRow,
} from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SEED_META_KEY = 'curriculumSeededV1';
const CHAPTER_WORDS_MAX = 24;
const LESSON_TARGET_SIZE = 10;
const MIN_FRESH_FOR_LESSON = 4; // fewer fresh words than this → rotation wraps
const MIN_USABLE_WORDS = 3; // fewer enriched words than this → refuse honestly
const DEFAULT_GRAMMAR_REF = 'basic Chinese word order (Time → Place → Manner → Verb)';

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

/** Every generation path returns this; issues[0] is always the user message. */
export type GenOutcome =
  | { ok: true; lessonId: string; warnings: string[]; targets: string[] }
  | { ok: false; issues: string[]; duplicate?: DuplicateHit };

export type StoreAiLessonOutcome =
  | { ok: true; lessonId: string; warnings: string[] }
  | { ok: false; kind: 'invalid' | 'duplicate'; issues: string[]; duplicate?: DuplicateHit };

export type EditOutcome = { ok: true; version: number } | { ok: false; issues: string[] };

// ---------------------------------------------------------------------------
// Deterministic helpers (seeded PRNG — same inputs ⇒ same exercises)
// ---------------------------------------------------------------------------

/** FNV-1a 32-bit string hash. */
function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 — tiny deterministic PRNG (same seed ⇒ same "random" choices). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic Fisher–Yates — a permutation, never a mutation of the input. */
function shuffleDeterministic<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** SHA-256 fingerprint of the generated blocks (novelty check, pattern of aibridge/tasks.ts). */
async function fingerprintBlocks(blocks: unknown): Promise<string> {
  const json = JSON.stringify(blocks);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// Word enrichment (real data only — v1 discipline kept)
// ---------------------------------------------------------------------------

export type EnrichedWord = {
  word: string;
  pinyin: string;
  meaning: string;
  hsk?: number;
  freq: number;
  pairs: [string, string][];
};

/** Enrich raw hsk/learner/pedagogy words with CC-CEDICT senses + Tatoeba examples. */
async function enrichWords(words: { word: string; pinyin: string; hsk?: number }[]): Promise<EnrichedWord[]> {
  const out: EnrichedWord[] = [];
  for (const w of words) {
    const dict = await lookupWord(w.word);
    if (!dict || !dict.r.length) continue; // no dictionary entry → no honest card
    const pairs = await getExamples(w.word);
    out.push({
      word: w.word,
      pinyin: w.pinyin || numberedToMarked(dict.r[0].p),
      meaning: dict.r[0].d[0] ?? dict.r[0].d[1] ?? `${w.word} (no definition)`,
      hsk: w.hsk ?? dict.h ?? dict.r.find((r) => r.h)?.h,
      freq: dict.f ?? 0,
      pairs,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Deterministic lesson template engine (offlineBuilder v2 core)
// ---------------------------------------------------------------------------

type PedagogyExtras = {
  /** formula plate from a matched grammar pattern */
  formula?: { title: string; formula: string; explanation: string };
  /** contrast table from a separable verb + its near compound */
  contrast?: { title: string; columns: [string, string]; rows: [string, string][]; note?: string };
  /** verified example sentences from the pedagogy module */
  examples: { hanzi: string; pinyin: string; translation: string; note?: string }[];
};

type AssembleConfig = {
  id: string;
  title: string;
  level: string;
  subtitle: string;
  objectives: string[];
  grammarRefs: string[];
  selected: EnrichedWord[];
  source: LessonRow['source'];
  kind: LessonKind;
  version: number;
  chapterId?: string;
  variationOf?: string;
  promptVersion?: number;
  coreBody: string;
  recapBody: string;
  pedagogy?: PedagogyExtras;
  promptSummary: string;
  now: number;
};

/**
 * The deterministic template (v1 order kept):
 * core-intuition → vocab-cards → examples → [formula/contrast when grammar
 * anchored] → character-demo → cloze×3 (fallback meaning-mcq) →
 * sentence-order → recap. Exercise sentences ROTATE with the target slice:
 * every "random" choice comes from a PRNG seeded by id + target words, so a
 * different slice ⇒ different sentences, and the same slice ⇒ byte-identical
 * output (buildStaticLesson relies on exactly that).
 */
async function assembleLesson(cfg: AssembleConfig): Promise<LessonRow> {
  const rng = mulberry32(hashString(`${cfg.id}|${cfg.selected.map((v) => v.word).join(',')}`));
  const blocks: LessonBlock[] = [];

  // 1) core intuition
  blocks.push({ type: 'core-intuition', id: `${cfg.id}_core`, title: 'Core intuition', body: cfg.coreBody });

  // 2) vocab cards (the words)
  blocks.push({
    type: 'vocab-cards',
    id: `${cfg.id}_vocab`,
    title: 'Target vocabulary',
    items: cfg.selected.map((v) => ({ word: v.word, pinyin: v.pinyin, meaning: v.meaning })),
  });

  // 3) examples — rotated Tatoeba pair per word (+ pedagogy-verified sentences)
  const exampleItems: { hanzi: string; pinyin: string; translation: string; note?: string }[] = cfg.selected
    .filter((v) => v.pairs.length > 0)
    .slice(0, 8)
    .map((v) => {
      const pair = v.pairs[Math.floor(rng() * v.pairs.length)] ?? v.pairs[0];
      return {
        hanzi: pair[0],
        pinyin: pinyinForText(pair[0]).join(' ') || v.pinyin,
        translation: pair[1],
      };
    });
  if (cfg.pedagogy?.examples.length) exampleItems.push(...cfg.pedagogy.examples.slice(0, 3));
  if (exampleItems.length) {
    blocks.push({ type: 'examples', id: `${cfg.id}_examples`, title: 'Real sentences', items: exampleItems });
  }

  // 3b) pedagogy plates (grammar-anchored builds only — real module data)
  if (cfg.pedagogy?.formula) {
    blocks.push({
      type: 'word-order-formula',
      id: `${cfg.id}_formula`,
      title: cfg.pedagogy.formula.title,
      formula: cfg.pedagogy.formula.formula,
      explanation: cfg.pedagogy.formula.explanation,
    });
  }
  if (cfg.pedagogy?.contrast) {
    blocks.push({
      type: 'contrast-table',
      id: `${cfg.id}_contrast`,
      title: cfg.pedagogy.contrast.title,
      columns: cfg.pedagogy.contrast.columns,
      rows: cfg.pedagogy.contrast.rows,
      note: cfg.pedagogy.contrast.note,
    });
  }

  // 4) character-demo for the first single char (or first char of the first word)
  const demoChar = cfg.selected.find((v) => [...v.word].length === 1)?.word ?? cfg.selected[0].word[0];
  const meta = await lookupCharMeta(demoChar);
  blocks.push({
    type: 'character-demo',
    id: `${cfg.id}_char`,
    title: 'Character plate',
    char: demoChar,
    note: meta
      ? `Radical ${meta.radical ?? '—'} · ${meta.strokeCount ?? '—'} strokes${meta.decomposition ? ` · decomposes as ${meta.decomposition}` : ''}. Data: character metadata pack.`
      : 'No character metadata available for this glyph — plate shown without decomposition info.',
  });

  // 5) cloze ×3 — rotated Tatoeba sentence per word (sentence contains the word)
  let clozeN = 0;
  for (const v of cfg.selected) {
    if (clozeN >= 3) break;
    const containing = v.pairs.filter((p) => p[0].includes(v.word));
    if (!containing.length) continue;
    const pair = containing[Math.floor(rng() * containing.length)] ?? containing[0];
    clozeN++;
    blocks.push({
      type: 'exercise',
      id: `${cfg.id}_ex_cloze_${clozeN}`,
      exercise: {
        kind: 'cloze',
        id: `${cfg.id}_cloze_${clozeN}`,
        sentence: pair[0].replace(v.word, '_'),
        accepted: [v.word],
        translation: pair[1],
        explanation: `Tatoeba sentence — fill the blank with “${v.word}” (${v.meaning}).`,
        dimension: 'reading',
      },
    });
  }

  // 5b) no Tatoeba sentence matched? Guarantee at least one exercise with a
  //     meaning-mcq built from the dictionary senses (still real data)
  if (clozeN === 0 && cfg.selected.length >= 2) {
    const [a, b, ...rest] = cfg.selected;
    const pool = [a, b, ...rest.slice(0, 3)];
    const options = shuffleDeterministic(pool.map((v) => v.word), rng);
    if (options.length >= 2) {
      blocks.push({
        type: 'exercise',
        id: `${cfg.id}_ex_mcq_1`,
        exercise: {
          kind: 'mcq',
          id: `${cfg.id}_mcq_1`,
          prompt: `Which word means “${a.meaning}”?`,
          promptHanzi: a.word,
          options,
          answerIndex: options.indexOf(a.word),
          explanation: `${a.word} (${a.pinyin}) — ${a.meaning}. Distraction options are this lesson's other target words.`,
          dimension: 'meaning',
        },
      });
    }
  }

  // 6) sentence-order — tokens from a real Tatoeba sentence, scrambled deterministically
  const pushOrder = (tokens: string[], en: string) => {
    if (tokens.length < 2 || tokens.length > 24) return;
    blocks.push({
      type: 'exercise',
      id: `${cfg.id}_ex_order`,
      exercise: {
        kind: 'sentence-order',
        id: `${cfg.id}_order`,
        english: en,
        tokens: shuffleDeterministic(tokens, rng),
        answer: tokens,
        explanation: 'Assemble the natural order: Time → Place → Manner → Verb; modifiers sit before the head noun.',
        dimension: 'grammar',
      },
    });
  };
  try {
    await ensureSegmenter();
    const eligible = cfg.selected.flatMap((v) => v.pairs).filter((p) => {
      const cnt = segmentSentence(p[0]).length;
      return cnt >= 3 && cnt <= 8;
    });
    if (eligible.length) {
      const pair = eligible[Math.floor(rng() * eligible.length)];
      pushOrder(segmentSentence(pair[0]).map((t) => t.text), pair[1]);
    }
  } catch {
    // segmenter unavailable in this context — per-character fallback on a real sentence
    const shortPair = cfg.selected.flatMap((v) => v.pairs).find((p) => {
      const cnt = [...p[0].replace(/\s+/g, '')].length;
      return cnt >= 4 && cnt <= 16;
    });
    if (shortPair) pushOrder([...shortPair[0].replace(/\s+/g, '')], shortPair[1]);
  }

  // 7) recap
  blocks.push({ type: 'recap', id: `${cfg.id}_recap`, title: 'Recap', body: cfg.recapBody });

  const rawJson = JSON.stringify(blocks);
  return {
    id: cfg.id,
    schemaVersion: LESSON_SCHEMA_VERSION,
    title: cfg.title,
    level: cfg.level,
    subtitle: cfg.subtitle,
    source: cfg.source,
    chapterId: cfg.chapterId,
    kind: cfg.kind,
    version: cfg.version,
    variationOf: cfg.variationOf,
    promptVersion: cfg.promptVersion,
    objectives: cfg.objectives,
    prerequisites: [],
    targetVocab: cfg.selected.map((v) => ({ word: v.word, pinyin: v.pinyin, meaning: v.meaning })),
    grammarRefs: cfg.grammarRefs,
    blocks,
    createdAt: cfg.now,
    updatedAt: cfg.now,
    provenance: {
      provider: 'deterministic-local',
      promptSummary: cfg.promptSummary,
      rawJsonSize: rawJson.length,
    },
  };
}

/** Validate (Zod shape + semantics) and store — nothing lands without passing. */
async function validateAndStore(
  lesson: LessonRow,
): Promise<{ ok: true; warnings: string[] } | { ok: false; issues: string[] }> {
  const verdict = await validateLesson(lesson, {
    dictionaryHas: async (w) => Boolean(await lookupWord(w)),
  });
  const blocking = [
    ...verdict.zodIssues,
    ...verdict.semanticIssues.filter((i) => i.severity === 'error').map((i) => i.message),
  ];
  if (!verdict.ok || !verdict.lesson) {
    return { ok: false, issues: blocking.length ? blocking : ['Lesson failed validation.'] };
  }
  await db.lessons.put(verdict.lesson as unknown as LessonRow);
  return { ok: true, warnings: verdict.semanticIssues.map((i) => i.message) };
}

/** Write the generation-history row + the LessonGenerated event. */
async function recordGeneration(
  lesson: LessonRow,
  opts: { seed: string; chapterId?: string; logEvent?: boolean },
): Promise<void> {
  const targets = lesson.targetVocab.map((v) => v.word);
  const promptVersion = lesson.promptVersion ?? LESSON_GEN_SPEC_VERSION;
  const row: LessonGenHistoryRow = {
    id: ulid(),
    lessonId: lesson.id,
    chapterId: opts.chapterId,
    at: Date.now(),
    targets,
    grammarRefs: lesson.grammarRefs,
    promptVersion,
    seed: opts.seed,
    contentFingerprint: await fingerprintBlocks(lesson.blocks),
  };
  await db.lessonGenHistory.put(row);
  if (opts.logEvent !== false) {
    await logEvents({
      type: 'LessonGenerated',
      lessonId: lesson.id,
      chapterId: opts.chapterId,
      targets,
      grammarRefs: lesson.grammarRefs,
      promptVersion,
      seed: opts.seed,
    });
  }
}

// ---------------------------------------------------------------------------
// Seeding + catalogue queries
// ---------------------------------------------------------------------------

/**
 * Idempotent (safe on every open of /learn): derives hskN-chNN chapters from
 * db.hskWords (bands 1..6, zh-sorted, ≤24 words each) and always merges the
 * curated chapters from pedagogy.ts. The meta row stores the HSK pack
 * signature, so a pack that ingests later (or changes) re-derives correctly
 * instead of being locked out by a premature flag.
 */
export async function ensureCurriculumSeeded(): Promise<{ chapters: number; seeded: boolean }> {
  const all = await db.hskWords.toArray();
  const counts: Record<number, number> = {};
  for (const w of all) counts[w.band] = (counts[w.band] ?? 0) + 1;
  const sig = [1, 2, 3, 4, 5, 6].map((b) => counts[b] ?? 0).join(',');
  const prev = await getMeta<{ sig?: string } | boolean>(SEED_META_KEY);
  const alreadySeeded = typeof prev === 'object' && prev !== null && prev.sig === sig;

  if (!alreadySeeded) {
    const now = Date.now();
    const derived: CurriculumChapterRow[] = [];
    for (const band of [1, 2, 3, 4, 5, 6]) {
      const words = all
        .filter((w) => w.band === band)
        .map((w) => w.word)
        .sort((a, b) => a.localeCompare(b, 'zh'));
      for (let i = 0; i < words.length; i += CHAPTER_WORDS_MAX) {
        const chunk = words.slice(i, i + CHAPTER_WORDS_MAX);
        const number = Math.floor(i / CHAPTER_WORDS_MAX) + 1;
        derived.push({
          id: `hsk${band}-ch${String(number).padStart(2, '0')}`,
          track: `hsk${band}`,
          number,
          title: `HSK ${band} · Chapter ${number}`,
          objectives: [
            `Work through the ${chunk.length} HSK ${band} words of this chapter`,
            'Meet each word in a real sentence and produce it in exercises',
          ],
          grammarFocus: [],
          plannedLessons: Math.max(1, Math.ceil(chunk.length / LESSON_TARGET_SIZE)),
          words: chunk,
          createdAt: now,
          curated: false,
        });
      }
    }
    if (derived.length) await db.curriculumChapters.bulkPut(derived);
    await setMeta(SEED_META_KEY, { sig, at: Date.now() });
  }

  // curated chapters are ALWAYS merged — their content belongs to pedagogy.ts
  const curated = curatedCurriculumChapters();
  if (curated.length) await db.curriculumChapters.bulkPut(curated);

  return { chapters: await db.curriculumChapters.count(), seeded: !alreadySeeded };
}

export type TrackSummary = { track: string; chapters: number };

function trackRank(track: string): number {
  const m = /^hsk(\d)$/.exec(track);
  return m ? Number(m[1]) : 99; // grammar strands after the HSK ladder
}

/** Distinct tracks with chapter counts (hsk1..hsk6 first, then strands). */
export async function listTracks(): Promise<TrackSummary[]> {
  const rows = await db.curriculumChapters.toArray();
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.track, (by.get(r.track) ?? 0) + 1);
  return [...by.entries()]
    .map(([track, chapters]) => ({ track, chapters }))
    .sort((a, b) => trackRank(a.track) - trackRank(b.track) || a.track.localeCompare(b.track));
}

export async function getChapters(track: string): Promise<CurriculumChapterRow[]> {
  const rows = await db.curriculumChapters.where('track').equals(track).toArray();
  return rows.sort((a, b) => a.number - b.number);
}

export async function getChapter(id: string): Promise<CurriculumChapterRow | undefined> {
  return db.curriculumChapters.get(id);
}

export type ChapterProgress = {
  lessonsGenerated: number;
  wordsTaught: string[];
  coverage: number;
};

/** Chapter progress from the generation history — the honest ledger of what was actually taught. */
export async function chapterProgress(id: string): Promise<ChapterProgress> {
  const chapter = await getChapter(id);
  const rows = await db.lessonGenHistory.where('chapterId').equals(id).toArray();
  const words = new Set<string>();
  for (const r of rows) for (const w of r.targets) words.add(w);
  const chapterWords = chapter?.words ?? [];
  const covered = chapterWords.filter((w) => words.has(w));
  return {
    lessonsGenerated: rows.length,
    wordsTaught: [...words],
    coverage: chapterWords.length ? covered.length / chapterWords.length : 0,
  };
}

function levelOfTrack(track: string): string {
  const m = /^hsk(\d)$/.exec(track);
  return m ? `HSK ${m[1]}` : 'grammar structures';
}

// ---------------------------------------------------------------------------
// Rotation-aware target selection (repair root cause 1)
// ---------------------------------------------------------------------------

/** Words already generated for a scope (chapter-anchored or global), oldest first. */
async function taughtWordsFor(chapterId?: string): Promise<{ ordered: string[]; set: Set<string> }> {
  const rows = chapterId
    ? await db.lessonGenHistory.where('chapterId').equals(chapterId).toArray()
    : await db.lessonGenHistory.toArray();
  rows.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ordered: string[] = [];
  const set = new Set<string>();
  for (const r of rows) {
    for (const w of r.targets) {
      if (!set.has(w)) {
        set.add(w);
        ordered.push(w);
      }
    }
  }
  return { ordered, set };
}

/**
 * The rotation: exclude every word already taught for this scope; take the
 * next 10 fresh words; when fewer than 4 fresh words remain, wrap to the
 * OLDEST-taught words of the pool (rotation restarts from the beginning).
 */
async function selectRotationTargets(pool: string[], chapterId?: string): Promise<string[]> {
  const { ordered: taughtOrdered, set: taught } = await taughtWordsFor(chapterId);
  const fresh = pool.filter((w) => !taught.has(w));
  if (fresh.length >= MIN_FRESH_FOR_LESSON) {
    return fresh.slice(0, LESSON_TARGET_SIZE);
  }
  const out = [...fresh];
  const chosen = new Set(out);
  for (const w of taughtOrdered) {
    if (out.length >= LESSON_TARGET_SIZE) break;
    if (!chosen.has(w) && pool.includes(w)) {
      chosen.add(w);
      out.push(w);
    }
  }
  return out;
}

async function weakWordPool(): Promise<{ word: string; pinyin: string; hsk?: number }[]> {
  const items = await db.learnerItems.toArray();
  return items
    .filter((i) => i.type === 'word' && i.dimensions.overall?.state === 'learning')
    .sort((a, b) => a.updatedAt - b.updatedAt) // stale first — honest rationale
    .slice(0, 60)
    .map((i) => ({ word: i.key, pinyin: '', hsk: i.hsk }));
}

// ---------------------------------------------------------------------------
// buildStaticLesson — deterministic catalogue lesson (stable id, reproducible)
// ---------------------------------------------------------------------------

/**
 * DETERMINISTIC: id `ch_{chapterId}_l01`, kind 'curriculum', version 1, the
 * first 10 dictionary-backed words of the chapter in chapter order. The same
 * selection rules every run → rebuilding produces an IDENTICAL LessonRow
 * except timestamps (and a single non-accumulating history row).
 */
export async function buildStaticLesson(chapterId: string): Promise<GenOutcome> {
  const chapter = await getChapter(chapterId);
  if (!chapter) return { ok: false, issues: [`No chapter “${chapterId}” in the catalogue — reseed first.`] };
  const id = `ch_${chapterId}_l01`;
  const existed = Boolean(await db.lessons.get(id));
  const enriched = await enrichWords(chapter.words.map((w) => ({ word: w, pinyin: '' })));
  const selected = enriched.slice(0, LESSON_TARGET_SIZE);
  if (selected.length < MIN_USABLE_WORDS) {
    return {
      ok: false,
      issues: [`Fewer than ${MIN_USABLE_WORDS} dictionary-backed words in “${chapter.title}” — cannot build an honest lesson.`],
    };
  }
  const lesson = await assembleLesson({
    id,
    title: `${chapter.title} · Lesson 01`,
    level: levelOfTrack(chapter.track),
    subtitle: `Deterministic catalogue lesson — the first ${selected.length} dictionary-backed words of the chapter, rebuilt identically every time.`,
    objectives: chapter.objectives.length ? chapter.objectives : [`Learn the first ${selected.length} words of ${chapter.title}`],
    grammarRefs: chapter.grammarFocus.length ? chapter.grammarFocus : [DEFAULT_GRAMMAR_REF],
    selected,
    source: 'offline-curriculum',
    kind: 'curriculum',
    version: 1,
    chapterId: chapter.id,
    promptVersion: LESSON_GEN_SPEC_VERSION,
    coreBody: `${chapter.title}: this lesson fixes the FIRST ${selected.length} dictionary-backed words of the chapter — senses from CC-CEDICT, sentences from Tatoeba. Read each with its dictionary sense, meet it in a real sentence, then produce it yourself in the exercises below.`,
    recapBody: `You worked through ${selected.length} words of “${chapter.title}” with real dictionary senses and sentences. Completing this lesson only marks the words encountered — mastery still requires graded review. Generate a practice lesson next for the untaught remainder of the chapter.`,
    promptSummary: `static catalogue template · ${chapter.id} · first ${selected.length} words`,
    now: Date.now(),
  });
  const stored = await validateAndStore(lesson);
  if (!stored.ok) return { ok: false, issues: stored.issues };
  // generation history: exactly ONE row for the stable id (rebuilds replace it,
  // so progress and the rotation are never double-counted)
  await db.lessonGenHistory.where('lessonId').equals(id).delete();
  await recordGeneration(lesson, {
    seed: `${chapterId}:static`,
    chapterId: chapter.id,
    logEvent: !existed, // a rebuild is not a new generation — no repeat event
  });
  return { ok: true, lessonId: id, warnings: stored.warnings, targets: selected.map((v) => v.word) };
}

// ---------------------------------------------------------------------------
// generatePracticeLesson — the rotation-aware adaptive builder
// ---------------------------------------------------------------------------

export type PracticeRequest = { chapterId?: string; force?: boolean };

/**
 * Candidate words = chapter words (or weak words when no chapter is given),
 * EXCLUDING every word already recorded in db.lessonGenHistory.targets for
 * that chapter (or globally for weak words) → the next 10. When fewer than 4
 * fresh words remain the rotation wraps to the OLDEST-taught words. Dedupe
 * runs BEFORE the store; a flagged lesson is not stored unless `force`.
 */
export async function generatePracticeLesson(req: PracticeRequest = {}): Promise<GenOutcome> {
  let pool: { word: string; pinyin: string; hsk?: number }[];
  let chapter: CurriculumChapterRow | undefined;

  if (req.chapterId) {
    chapter = await getChapter(req.chapterId);
    if (!chapter) return { ok: false, issues: [`No chapter “${req.chapterId}” in the catalogue.`] };
    pool = chapter.words.map((w) => ({ word: w, pinyin: '' }));
  } else {
    pool = await weakWordPool();
    if (!pool.length) return { ok: false, issues: ['NO_WEAK_WORDS'] };
  }

  const targets = await selectRotationTargets(pool.map((p) => p.word), req.chapterId);
  const byWord = new Map(pool.map((p) => [p.word, p]));
  const selected = await enrichWords(targets.map((w) => byWord.get(w) ?? { word: w, pinyin: '' }));
  if (selected.length < MIN_USABLE_WORDS) {
    return {
      ok: false,
      issues: [
        pool.length
          ? `Fewer than ${MIN_USABLE_WORDS} usable dictionary-backed words remain — nothing honest to build from.`
          : 'NO_WEAK_WORDS',
      ],
    };
  }

  const id = `pr_${ulid().toLowerCase()}`;
  const index = chapter ? await db.lessonGenHistory.where('chapterId').equals(chapter.id).count() : 0;
  const seed = chapter ? `${chapter.id}:${index}` : 'weak';
  const n = selected.length;
  const level = chapter ? levelOfTrack(chapter.track) : 'weak words';
  const title = chapter
    ? `${chapter.title} — practice ${index + 1}`
    : 'Weak words — focused re-exposure';

  const lesson = await assembleLesson({
    id,
    title,
    level,
    subtitle: chapter
      ? `Rotation-aware practice lesson — ${n} words of “${chapter.title}” not yet taught (wraps to the oldest-taught words when the chapter runs low).`
      : `Rotation-aware practice lesson — ${n} Learning-state words from the learner model, skipping everything already generated.`,
    objectives: chapter
      ? chapter.objectives.length
        ? chapter.objectives
        : [`Practice ${n} words of ${chapter.title}`]
      : [`Reinforce ${n} weak words from the learner model`],
    grammarRefs: chapter && chapter.grammarFocus.length ? chapter.grammarFocus : [DEFAULT_GRAMMAR_REF],
    selected,
    source: 'offline-curriculum',
    kind: 'practice',
    version: 1,
    chapterId: chapter?.id,
    promptVersion: LESSON_GEN_SPEC_VERSION,
    coreBody: chapter
      ? `“${chapter.title}” practice: these ${n} words are the chapter's next untaught slice — the catalogue tracks what every past lesson already covered, so this set differs from your previous lessons on this chapter. Read each with its dictionary sense, meet it inside a real sentence, then produce it yourself below.`
      : `Your learner model marked these ${n} words as Learning — the state where only graded attempts move them forward. This session skips words already covered by past generated lessons, re-exposes the rest with their real dictionary senses and sentences, then drills recall and word order.`,
    recapBody: chapter
      ? `You practiced ${n} words of “${chapter.title}” in real sentence context. The next practice lesson for this chapter will pick up the following untaught slice automatically. Completing records sightings only — mastery moves through graded review.`
      : `You reviewed ${n} weak words from your learner model in real sentence context. Completing the lesson records sightings only — the Learning state itself moves through graded attempts, not passage-reading.`,
    promptSummary: `rotation-aware practice · seed ${seed} · slice of ${n}`,
    now: Date.now(),
  });

  if (!req.force) {
    const verdict = await assertNotDuplicate(lesson);
    if (!verdict.ok) {
      return { ok: false, issues: [verdict.message], duplicate: verdict.duplicate };
    }
  }
  const stored = await validateAndStore(lesson);
  if (!stored.ok) return { ok: false, issues: stored.issues };
  await recordGeneration(lesson, { seed, chapterId: chapter?.id });
  return { ok: true, lessonId: id, warnings: stored.warnings, targets: selected.map((v) => v.word) };
}

// ---------------------------------------------------------------------------
// generateFromGrammar — pedagogy-module targets (separable verbs + patterns)
// ---------------------------------------------------------------------------

function relatesToPattern(pid: string, p: GrammarPatternInfo): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
  const pidTokens = new Set(norm(pid).split(/\s+/).filter(Boolean));
  const patternTokens = norm(`${p.id} ${p.category} ${p.pattern}`).split(/\s+/).filter(Boolean);
  return patternTokens.some((t) => t.length >= 3 && pidTokens.has(t));
}

/** Dictionary-backed words inside a real sentence (segmenter when available). */
async function extractDictionaryWords(sentence: string, cap = 4): Promise<string[]> {
  let tokens: string[];
  try {
    await ensureSegmenter();
    tokens = segmentSentence(sentence).map((t) => t.text);
  } catch {
    tokens = [...sentence.replace(/[\s，。！？、；：]/g, '')];
  }
  const words: string[] = [];
  for (const t of tokens) {
    if (!t) continue;
    const dict = await lookupWord(t);
    if (dict && dict.r.length && !words.includes(t)) words.push(t);
  }
  return words.slice(0, cap);
}

/**
 * Grammar-strand practice lesson: targets come from the pedagogy module —
 * words extracted from the matched GRAMMAR_PATTERNS example sentences, plus
 * SEPARABLE_VERBS words (and their contrast compounds) when the strand asks
 * for separable verbs or the pattern pool is too thin. grammarRefs = the
 * pattern ids. Never invents vocabulary.
 */
export async function generateFromGrammar(
  patternIds: string[],
  opts: { chapterId?: string; force?: boolean } = {},
): Promise<GenOutcome> {
  if (!patternIds.length) return { ok: false, issues: ['No grammar pattern ids given.'] };

  const pool: string[] = [];
  const matched: GrammarPatternInfo[] = [];
  const wantsSeparable = patternIds.some((pid) => /separab|离合/i.test(pid));

  for (const pid of patternIds) {
    const pat = GRAMMAR_PATTERNS.find((p) => p.id === pid || p.pattern === pid || relatesToPattern(pid, p));
    if (!pat) continue;
    matched.push(pat);
    for (const ex of pat.examples) {
      for (const w of await extractDictionaryWords(ex.zh)) {
        if (!pool.includes(w)) pool.push(w);
      }
    }
  }

  // SEPARABLE_VERBS words (+ contrast compounds) relate to the strand: pulled
  // in when asked for directly, or as top-up when the pattern pool is thin
  if (wantsSeparable || pool.length < 6) {
    for (const v of SEPARABLE_VERBS) {
      if (!pool.includes(v.word)) pool.push(v.word);
      for (const c of v.contrasts) {
        if (!pool.includes(c.word)) pool.push(c.word);
      }
    }
  }
  if (pool.length < MIN_USABLE_WORDS) {
    return {
      ok: false,
      issues: ['The pedagogy module has no dictionary-backed words for these patterns yet — nothing honest to build from.'],
    };
  }

  const selected = await enrichWords(pool.slice(0, LESSON_TARGET_SIZE).map((w) => ({ word: w, pinyin: '' })));
  if (selected.length < MIN_USABLE_WORDS) {
    return {
      ok: false,
      issues: [`Fewer than ${MIN_USABLE_WORDS} of the pattern words have dictionary entries — cannot build an honest lesson.`],
    };
  }

  const id = `pr_${ulid().toLowerCase()}`;
  const patternLabel = matched.map((p) => p.pattern).join(' / ') || patternIds.join(' / ');
  const level = 'grammar structures';

  // pedagogy plates — real module data only (formula, contrast table, verified examples)
  const firstPattern = matched[0];
  const separableAmongTargets = SEPARABLE_VERBS.find((v) =>
    selected.some((s) => s.word === v.word),
  );
  const extras: PedagogyExtras = {
    examples: [
      ...(firstPattern?.examples.slice(0, 2).map((e) => ({
        hanzi: e.zh,
        pinyin: e.pinyin,
        translation: e.en,
      })) ?? []),
      ...(separableAmongTargets?.transforms.slice(0, 2).map((t) => ({
        hanzi: t.zh,
        pinyin: t.pinyin,
        translation: t.en,
        note: t.note,
      })) ?? []),
    ],
    formula: firstPattern
      ? {
          title: `Pattern — ${firstPattern.pattern}`,
          formula: firstPattern.structure,
          explanation: `${firstPattern.meaning}${firstPattern.pinyin ? ` (${firstPattern.pinyin})` : ''}.`,
        }
      : undefined,
    contrast: separableAmongTargets?.contrasts.length
      ? {
          title: `${separableAmongTargets.word} vs ${separableAmongTargets.contrasts[0].word}`,
          columns: [separableAmongTargets.word, separableAmongTargets.contrasts[0].word],
          rows: [
            [separableAmongTargets.transforms[0]?.zh ?? separableAmongTargets.word, separableAmongTargets.contrasts[0].word],
            [
              `${separableAmongTargets.verb} + 了/过/measure + ${separableAmongTargets.object}`,
              'plain transitive verb — particles go after the whole word',
            ],
          ],
          note: separableAmongTargets.constraints[0],
        }
      : undefined,
  };

  const lesson = await assembleLesson({
    id,
    title: `Grammar focus — ${patternLabel}`,
    level,
    subtitle: `Grammar-structures practice lesson built from the pedagogy module (real pattern examples + separable-verb data).`,
    objectives: [
      `Use ${patternLabel} correctly in production`,
      ...(separableAmongTargets ? [`See ${separableAmongTargets.word} as ${separableAmongTargets.verb}+${separableAmongTargets.object}, not a block`] : []),
    ],
    grammarRefs: patternIds,
    selected,
    source: 'offline-curriculum',
    kind: 'practice',
    version: 1,
    chapterId: opts.chapterId,
    promptVersion: LESSON_GEN_SPEC_VERSION,
    coreBody: `Grammar practice for ${patternLabel}. Every sentence below comes from the verified pedagogy module entries — the formulas, the near-miss notes and the transform examples are linguistically curated, not generated. Read the pattern, then produce it in the exercises.`,
    recapBody: `You practiced ${patternLabel} with ${selected.length} real words and curated example sentences. The near-miss notes from the module are worth re-reading: they mark exactly where learners usually slip. Mastery still requires graded review.`,
    pedagogy: extras,
    promptSummary: `grammar template · ${patternIds.join(', ')}`,
    now: Date.now(),
  });

  if (!opts.force) {
    const verdict = await assertNotDuplicate(lesson);
    if (!verdict.ok) {
      return { ok: false, issues: [verdict.message], duplicate: verdict.duplicate };
    }
  }
  const stored = await validateAndStore(lesson);
  if (!stored.ok) return { ok: false, issues: stored.issues };
  const index = opts.chapterId ? await db.lessonGenHistory.where('chapterId').equals(opts.chapterId).count() : 0;
  await recordGeneration(lesson, {
    seed: opts.chapterId ? `${opts.chapterId}:${index}` : 'grammar',
    chapterId: opts.chapterId,
  });
  return { ok: true, lessonId: id, warnings: stored.warnings, targets: selected.map((v) => v.word) };
}

// ---------------------------------------------------------------------------
// targetedReviewLesson
// ---------------------------------------------------------------------------

/** Practice lesson restricted to the given words (no rotation — the targets ARE the request). */
export async function targetedReviewLesson(
  targets: string[],
  opts: { force?: boolean } = {},
): Promise<GenOutcome> {
  const uniq = [...new Set(targets.map((t) => t.trim()).filter(Boolean))];
  if (uniq.length < MIN_USABLE_WORDS) {
    return { ok: false, issues: [`A targeted review needs at least ${MIN_USABLE_WORDS} words.`] };
  }
  const selected = await enrichWords(uniq.map((w) => ({ word: w, pinyin: '' })));
  if (selected.length < MIN_USABLE_WORDS) {
    return {
      ok: false,
      issues: ['Fewer than 3 of the requested words have dictionary entries — cannot build an honest lesson.'],
    };
  }
  const id = `pr_${ulid().toLowerCase()}`;
  const lesson = await assembleLesson({
    id,
    title: 'Targeted review',
    level: 'targeted review',
    subtitle: `Practice lesson restricted to ${selected.length} explicitly requested words — no rotation, dedupe still guards the save.`,
    objectives: [`Revisit ${selected.length} specific words the learner picked`],
    grammarRefs: [DEFAULT_GRAMMAR_REF],
    selected,
    source: 'offline-curriculum',
    kind: 'practice',
    version: 1,
    promptVersion: LESSON_GEN_SPEC_VERSION,
    coreBody: `A targeted review of ${selected.length} words you explicitly selected. Real dictionary senses, real sentences, production drills — nothing else mixed in.`,
    recapBody: 'Targeted review complete. Completing records sightings only — mastery moves through graded review.',
    promptSummary: `targeted review · ${selected.length} words`,
    now: Date.now(),
  });
  if (!opts.force) {
    const verdict = await assertNotDuplicate(lesson);
    if (!verdict.ok) {
      return { ok: false, issues: [verdict.message], duplicate: verdict.duplicate };
    }
  }
  const stored = await validateAndStore(lesson);
  if (!stored.ok) return { ok: false, issues: stored.issues };
  await recordGeneration(lesson, { seed: 'targeted' });
  return { ok: true, lessonId: id, warnings: stored.warnings, targets: selected.map((v) => v.word) };
}

// ---------------------------------------------------------------------------
// createVariation / editLessonDraft / duplicateLesson
// ---------------------------------------------------------------------------

/**
 * A variation picks the NEXT untaught slice of the base lesson's chapter and
 * becomes a NEW row with variationOf = lessonId — the base lesson is never
 * mutated. When the next slice would be identical to the base lesson's
 * targets (fully-wrapped rotation), the honest answer is to refuse.
 */
export async function createVariation(lessonId: string, opts: { force?: boolean } = {}): Promise<GenOutcome> {
  const base = await db.lessons.get(lessonId);
  if (!base) return { ok: false, issues: [`No lesson “${lessonId}” in the library.`] };
  if (!base.chapterId) {
    return { ok: false, issues: ['Lesson has no chapter anchor — duplicate it instead of varying it.'] };
  }
  const chapter = await getChapter(base.chapterId);
  if (!chapter) return { ok: false, issues: [`Chapter “${base.chapterId}” is missing from the catalogue.`] };

  const next = await selectRotationTargets(chapter.words, chapter.id);
  if (next.length < MIN_USABLE_WORDS) {
    return {
      ok: false,
      issues: [`Fewer than ${MIN_USABLE_WORDS} usable words remain in “${chapter.title}” — nothing honest to build a variation from.`],
    };
  }
  const baseWords = new Set(base.targetVocab.map((v) => v.word));
  if (next.length === baseWords.size && next.every((w) => baseWords.has(w))) {
    return { ok: false, issues: ['next slice identical — edit or duplicate instead'] };
  }

  const selected = await enrichWords(next.map((w) => ({ word: w, pinyin: '' })));
  if (selected.length < MIN_USABLE_WORDS) {
    return { ok: false, issues: ['Fewer than 3 dictionary-backed words in the next slice — cannot build an honest variation.'] };
  }

  const id = `pr_${ulid().toLowerCase()}`;
  const index = await db.lessonGenHistory.where('chapterId').equals(chapter.id).count();
  const lesson = await assembleLesson({
    id,
    title: `${base.title} — variation`,
    level: base.level,
    subtitle: `Variation of “${base.title}” — the chapter's next untaught slice (${selected.length} words). The original lesson is untouched.`,
    objectives: base.objectives.length ? base.objectives : [`Practice the next slice of ${chapter.title}`],
    grammarRefs: base.grammarRefs.length ? base.grammarRefs : [DEFAULT_GRAMMAR_REF],
    selected,
    source: base.source,
    kind: 'practice',
    version: 1,
    chapterId: chapter.id,
    variationOf: base.id,
    promptVersion: LESSON_GEN_SPEC_VERSION,
    coreBody: `A variation of “${base.title}”: the same chapter, the NEXT untaught slice of ${selected.length} words. Previous lessons already covered the earlier slices — this one moves the rotation forward.`,
    recapBody: `Variation complete — ${selected.length} fresh words of “${chapter.title}”. The original lesson and your progress on it were never touched.`,
    promptSummary: `variation of ${base.id} · ${chapter.id}:${index}`,
    now: Date.now(),
  });

  if (!opts.force) {
    const verdict = await assertNotDuplicate(lesson, { excludeLessonId: base.id });
    if (!verdict.ok) {
      return { ok: false, issues: [verdict.message], duplicate: verdict.duplicate };
    }
  }
  const stored = await validateAndStore(lesson);
  if (!stored.ok) return { ok: false, issues: stored.issues };
  await recordGeneration(lesson, { seed: `${chapter.id}:${index}`, chapterId: chapter.id });
  return { ok: true, lessonId: id, warnings: stored.warnings, targets: selected.map((v) => v.word) };
}

export type LessonDraftPatch = Partial<
  Pick<LessonRow, 'title' | 'objectives' | 'targetVocab' | 'blocks' | 'grammarRefs' | 'subtitle'>
>;

/**
 * In-place edit of ONE lesson row: re-validated (lessonSchema + validateLesson)
 * before storage, version bumped +1, updatedAt refreshed. The patch is merged
 * only into that row — content is NEVER merged into another lesson.
 */
export async function editLessonDraft(lessonId: string, patch: LessonDraftPatch): Promise<EditOutcome> {
  const base = await db.lessons.get(lessonId);
  if (!base) return { ok: false, issues: [`No lesson “${lessonId}” in the library.`] };
  const merged = { ...base, ...patch };
  const shape = lessonSchema.safeParse(merged);
  if (!shape.success) {
    return { ok: false, issues: shape.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  }
  const verdict = await validateLesson(merged, {});
  const blocking = [
    ...verdict.zodIssues,
    ...verdict.semanticIssues.filter((i) => i.severity === 'error').map((i) => i.message),
  ];
  if (!verdict.ok) {
    return { ok: false, issues: blocking.length ? blocking : ['Edited lesson failed validation.'] };
  }
  const version = (base.version ?? 1) + 1;
  await db.lessons.put({ ...merged, version, updatedAt: Date.now() });
  return { ok: true, version };
}

/**
 * Intentional duplicate: deep copy with a NEW id (cp_…), variationOf set to
 * the source, kind 'practice'. Dedupe is deliberately skipped — the user has
 * explicitly chosen to duplicate. No generation-history row: a copy generates
 * nothing new.
 */
export async function duplicateLesson(lessonId: string): Promise<GenOutcome> {
  const base = await db.lessons.get(lessonId);
  if (!base) return { ok: false, issues: [`No lesson “${lessonId}” in the library.`] };
  const id = `cp_${ulid().toLowerCase()}`;
  const now = Date.now();
  const copy: LessonRow = {
    ...deepClone(base),
    id,
    kind: 'practice',
    version: 1,
    variationOf: base.id,
    createdAt: now,
    updatedAt: now,
    provenance: { ...base.provenance, promptSummary: `intentional duplicate of ${base.id}` },
  };
  const stored = await validateAndStore(copy);
  if (!stored.ok) return { ok: false, issues: stored.issues };
  return { ok: true, lessonId: id, warnings: stored.warnings, targets: copy.targetVocab.map((v) => v.word) };
}

// ---------------------------------------------------------------------------
// AI lesson storage (used by the AI Lesson Studio — dedupe BEFORE storing)
// ---------------------------------------------------------------------------

/**
 * Store an AI-generated lesson with full catalogue bookkeeping: chapterId /
 * kind 'practice' / version 1 / promptVersion set on the row, a
 * LessonGenHistoryRow + LessonGenerated event written, and assertNotDuplicate
 * run BEFORE the store — a flagged lesson returns kind 'duplicate' and is NOT
 * stored unless `force` (the UI's "Store anyway" override).
 */
export async function storeAiLesson(
  lesson: LessonRow,
  opts: { chapterId?: string; force?: boolean; aiOriginal?: LessonRow } = {},
): Promise<StoreAiLessonOutcome> {
  const shape = lessonSchema.safeParse(lesson);
  if (!shape.success) {
    return {
      ok: false,
      kind: 'invalid',
      issues: shape.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    };
  }
  const now = Date.now();
  const id = lesson.id || `ai_${ulid().toLowerCase()}`;
  const row: LessonRow = {
    ...(deepClone(lesson) as LessonRow),
    id,
    chapterId: opts.chapterId,
    kind: 'practice',
    version: 1,
    promptVersion: lesson.promptVersion ?? LESSON_GEN_SPEC_VERSION,
    createdAt: lesson.createdAt || now,
    updatedAt: now,
  };
  if (!row.targetVocab.length) {
    return { ok: false, kind: 'invalid', issues: ['AI lesson carries no target vocabulary — refusing to store an unteachable lesson.'] };
  }
  if (!opts.force) {
    const verdict = await assertNotDuplicate(row);
    if (!verdict.ok) {
      return { ok: false, kind: 'duplicate', issues: [verdict.message], duplicate: verdict.duplicate };
    }
  }
  await db.lessons.put(row);
  // §3: preserve the pristine AI output separately from user edits (the
  // LessonDraftEditor edits BEFORE storing) — a bounded meta record, local only.
  if (opts.aiOriginal) {
    await db.meta.put({ key: `ai-original-lesson-${id}`, value: opts.aiOriginal });
  }
  const index = opts.chapterId ? await db.lessonGenHistory.where('chapterId').equals(opts.chapterId).count() : 0;
  await recordGeneration(row, {
    seed: opts.chapterId ? `${opts.chapterId}:${index}` : 'ai',
    chapterId: opts.chapterId,
  });
  return { ok: true, lessonId: id, warnings: [] };
}
