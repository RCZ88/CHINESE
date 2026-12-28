/**
 * HANZI LAB V4 — chapter jobs: a planned chapter outline materialized as
 * SEPARATE stored lessons, deterministically, offline.
 *
 * A ChapterJobState is persisted at db.meta key `chapter-job:<id>`. Each
 * outline entry produces exactly ONE LessonRow (fresh `cj_<ulid>` id, kind
 * 'curriculum', chapterId set) — NEVER a merged multi-lesson record. Every
 * child is:
 *   1. assembled deterministically from real data only (dictionary senses via
 *      lookupWord, Tatoeba sentences via getExamples, GRAMMAR_PATTERNS plates
 *      for grammar-anchored entries — same discipline as the catalogue),
 *   2. validated with validateLesson (nothing lands without passing),
 *   3. stored, linked into the knowledge graph (linkLessonContent), and
 *      recorded in lessonGenHistory + the LessonGenerated event.
 *
 * Partial completion is a first-class state: the job persists after EACH
 * child, so an interrupted job resumes exactly where it stopped.
 */
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { getExamples, lookupWord } from '@/lib/dictionary/dictionary';
import { pinyinForText, numberedToMarked } from '@/lib/pinyin/pinyin';
import { ensureSegmenter, segmentSentence } from '@/lib/segmentation/segment';
import { lessonSchema, validateLesson, LESSON_SCHEMA_VERSION } from '@/lib/lessons/schema';
import { LESSON_GEN_SPEC_VERSION } from '@/lib/lessons/genspec';
import { logEvents } from '@/lib/events/events';
import { GRAMMAR_PATTERNS } from '@/lib/curriculum/pedagogy';
import { addSection, adoptChapter, createChapterInTrack } from '@/lib/curriculum/hierarchy';
import { linkLessonContent } from '@/lib/knowledge/relations';
import type { CurriculumNodeRow, LessonBlock, LessonGenHistoryRow, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Job state
// ---------------------------------------------------------------------------

export type ChapterOutlineEntry = {
  title: string;
  summary: string;
  objectives: string[];
  targetVocab: string[];
  grammarStructures: string[];
};

export type ChapterJobState = {
  id: string;
  title: string;
  trackId?: string;
  /** the chapter node/catalogue id children anchor to (created by startChapterJob in mode A) */
  chapterId?: string;
  /** mode B only: one section per outline entry, aligned by index */
  sectionIds?: string[];
  outline: ChapterOutlineEntry[];
  childLessonIds: string[];
  status: 'planned' | 'generating' | 'partial' | 'complete' | 'failed';
  error?: string;
  createdAt: number;
  updatedAt: number;
};

export type ChapterJobInput = {
  id?: string;
  title: string;
  /** track key ('hsk2', 'grammar-structures') — required unless chapterId is given */
  trackId?: string;
  /** when given, the job expands an EXISTING chapter (one new section per outline entry) */
  chapterId?: string;
  outline: ChapterOutlineEntry[];
};

export const CHAPTER_JOB_META_PREFIX = 'chapter-job:';

function jobKey(id: string): string {
  return `${CHAPTER_JOB_META_PREFIX}${id}`;
}

export async function getChapterJob(id: string): Promise<ChapterJobState | undefined> {
  const row = await db.meta.get(jobKey(id));
  return row?.value as ChapterJobState | undefined;
}

async function persistJob(state: ChapterJobState): Promise<void> {
  await db.meta.put({ key: jobKey(state.id), value: state });
}

/** All chapter jobs, most recently updated first. */
export async function listChapterJobs(): Promise<ChapterJobState[]> {
  const rows = await db.meta.where('key').startsWith(CHAPTER_JOB_META_PREFIX).toArray();
  return rows
    .map((r) => r.value as ChapterJobState)
    .filter((s) => s && typeof s.id === 'string')
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

// ---------------------------------------------------------------------------
// startChapterJob
// ---------------------------------------------------------------------------

export type StartJobOutcome = { ok: true; state: ChapterJobState } | { ok: false; issues: string[] };

/**
 * Register a chapter job. Persists the state at `chapter-job:<id>` and creates
 * the target structure:
 *   - mode A (no chapterId): a NEW chapter via createChapterInTrack(trackId, …)
 *     — node + catalogue mirror row, so getChapters/chapterProgress work.
 *   - mode B (chapterId given): the existing chapter (adopted as a node when
 *     needed) gains one new SECTION per outline entry; each child lesson then
 *     anchors to its section.
 */
export async function startChapterJob(input: ChapterJobInput): Promise<StartJobOutcome> {
  const issues: string[] = [];
  const title = input.title?.trim();
  if (!title) issues.push('A chapter job needs a non-empty title.');
  const outline = input.outline ?? [];
  if (!outline.length) issues.push('A chapter job needs at least one outline entry.');
  for (const [i, entry] of outline.entries()) {
    if (!entry?.title?.trim()) issues.push(`Outline entry ${i + 1} has no title.`);
  }
  if (!input.chapterId && !input.trackId) {
    issues.push('A chapter job needs either a trackId (new chapter) or a chapterId (existing chapter).');
  }
  if (issues.length) return { ok: false, issues };

  const now = Date.now();
  const state: ChapterJobState = {
    id: input.id?.trim() || `cj_${ulid().toLowerCase()}`,
    title,
    trackId: input.trackId,
    chapterId: input.chapterId,
    outline: outline.map((e) => ({
      title: e.title.trim(),
      summary: e.summary ?? '',
      objectives: e.objectives ?? [],
      targetVocab: [...new Set((e.targetVocab ?? []).map((w) => w.trim()).filter(Boolean))],
      grammarStructures: e.grammarStructures ?? [],
    })),
    childLessonIds: [],
    status: 'planned',
    createdAt: now,
    updatedAt: now,
  };

  if (state.chapterId) {
    // mode B: existing chapter — adopt as node when only the catalogue row exists
    let node: CurriculumNodeRow | undefined = await db.curriculumNodes.get(state.chapterId);
    if (!node) {
      const row = await db.curriculumChapters.get(state.chapterId);
      if (row) node = await adoptChapter(row);
    }
    if (!node || node.nodeType !== 'chapter') {
      return { ok: false, issues: [`No chapter “${state.chapterId}” to expand — unknown id.`] };
    }
    const sectionIds: string[] = [];
    for (const entry of state.outline) {
      const section = await addSection(node.id, entry.title);
      if (!section) {
        return { ok: false, issues: [`Could not create a section for “${entry.title}” under chapter “${node.title}”.`] };
      }
      sectionIds.push(section.id);
    }
    state.sectionIds = sectionIds;
    state.trackId = state.trackId ?? node.track;
  } else {
    // mode A: create the chapter (node + catalogue mirror)
    const created = await createChapterInTrack(state.trackId as string, {
      title: state.title,
      objectives: state.outline.flatMap((e) => e.objectives).slice(0, 6),
      words: [...new Set(state.outline.flatMap((e) => e.targetVocab))],
      origin: 'ai',
    });
    if (!created.ok) return { ok: false, issues: created.issues };
    state.chapterId = created.chapter.id;
  }

  await persistJob(state);
  return { ok: true, state };
}

// ---------------------------------------------------------------------------
// Deterministic assembly (catalogue discipline, focused re-implementation)
// ---------------------------------------------------------------------------

const MIN_USABLE_WORDS = 3;
const CLOZE_TARGET = 2;

/** FNV-1a 32-bit string hash (same algorithm as the catalogue). */
function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 — tiny deterministic PRNG. */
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

function shuffleDeterministic<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function fingerprintBlocks(blocks: unknown): Promise<string> {
  const json = JSON.stringify(blocks);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

type EnrichedWord = {
  word: string;
  pinyin: string;
  meaning: string;
  pairs: [string, string][];
};

/** Dictionary-enriched targets (real senses + Tatoeba pairs only). */
async function enrichWords(words: string[]): Promise<EnrichedWord[]> {
  const out: EnrichedWord[] = [];
  for (const word of words) {
    const dict = await lookupWord(word);
    if (!dict || !dict.r.length) continue; // no dictionary entry → no honest card
    const pairs = await getExamples(word);
    out.push({
      word,
      pinyin: numberedToMarked(dict.r[0].p),
      meaning: dict.r[0].d[0] ?? `${word} (no definition)`,
      pairs,
    });
  }
  return out;
}

function levelOfTrack(trackKey: string | undefined): string {
  if (!trackKey) return 'curriculum chapter';
  const m = /^hsk(\d)$/.exec(trackKey);
  return m ? `HSK ${m[1]}` : trackKey === 'grammar-structures' ? 'grammar structures' : trackKey;
}

/** Find the pedagogy pattern for a grammar ref (exact id/pattern, then fuzzy). */
function matchGrammarPattern(ref: string) {
  const exact = GRAMMAR_PATTERNS.find((p) => p.id === ref || p.pattern === ref);
  if (exact) return exact;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
  const refTokens = new Set(norm(ref).split(/\s+/).filter(Boolean));
  if (!refTokens.size) return undefined;
  return GRAMMAR_PATTERNS.find((p) => {
    const tokens = norm(`${p.id} ${p.category} ${p.pattern}`).split(/\s+/).filter(Boolean);
    return tokens.some((t) => t.length >= 3 && refTokens.has(t));
  });
}

/**
 * The focused deterministic assembler for one outline entry:
 * core-intuition (from summary) → vocab-cards → examples → word-order-formula
 * (when grammarStructures present) → up to 2 cloze + 1 mcq + 1 sentence-order
 * → recap. Same inputs ⇒ same lesson (PRNG seeded by job id + entry + words).
 */
async function assembleChildLesson(
  job: ChapterJobState,
  index: number,
  selected: EnrichedWord[],
  trackKey: string | undefined,
): Promise<LessonRow> {
  const entry = job.outline[index];
  const lessonId = `cj_${ulid().toLowerCase()}`;
  const rng = mulberry32(hashString(`${job.id}|${index}|${selected.map((v) => v.word).join(',')}`));
  const blocks: LessonBlock[] = [];
  const n = selected.length;

  // 1) core intuition — from the outline summary
  blocks.push({
    type: 'core-intuition',
    id: `${lessonId}_core`,
    title: 'Core intuition',
    body:
      entry.summary?.trim() ||
      `This lesson works through ${n} dictionary-backed words${entry.objectives.length ? ` towards: ${entry.objectives[0]}` : ''}. Read each with its real sense, meet it in a real sentence, then produce it yourself below.`,
  });

  // 2) vocab cards — dictionary-enriched targets
  blocks.push({
    type: 'vocab-cards',
    id: `${lessonId}_vocab`,
    title: 'Target vocabulary',
    items: selected.map((v) => ({ word: v.word, pinyin: v.pinyin, meaning: v.meaning })),
  });

  // 3) examples — rotated real Tatoeba pairs
  const exampleItems = selected
    .filter((v) => v.pairs.length > 0)
    .slice(0, 6)
    .map((v) => {
      const pair = v.pairs[Math.floor(rng() * v.pairs.length)] ?? v.pairs[0];
      return {
        hanzi: pair[0],
        pinyin: pinyinForText(pair[0]).join(' ') || v.pinyin,
        translation: pair[1],
      };
    })
    .filter((item) => item.hanzi && item.pinyin && item.translation);
  if (exampleItems.length) {
    blocks.push({ type: 'examples', id: `${lessonId}_examples`, title: 'Real sentences', items: exampleItems });
  }

  // 4) word-order formula — grammar-anchored entries only
  if (entry.grammarStructures.length) {
    const pattern = matchGrammarPattern(entry.grammarStructures[0]);
    blocks.push({
      type: 'word-order-formula',
      id: `${lessonId}_formula`,
      title: `Pattern — ${pattern?.pattern ?? entry.grammarStructures[0]}`,
      formula: pattern?.structure ?? entry.grammarStructures[0],
      explanation: pattern
        ? `${pattern.meaning}${pattern.pinyin ? ` (${pattern.pinyin})` : ''}.`
        : 'The chapter plan’s declared grammar focus — no pedagogy-module entry matched it yet.',
    });
  }

  // 5) exercises — 2 cloze (real sentences containing the word)
  let clozeN = 0;
  for (const v of selected) {
    if (clozeN >= CLOZE_TARGET) break;
    const containing = v.pairs.filter((p) => p[0].includes(v.word));
    if (!containing.length) continue;
    const pair = containing[Math.floor(rng() * containing.length)] ?? containing[0];
    clozeN++;
    blocks.push({
      type: 'exercise',
      id: `${lessonId}_ex_cloze_${clozeN}`,
      exercise: {
        kind: 'cloze',
        id: `${lessonId}_cloze_${clozeN}`,
        sentence: pair[0].replace(v.word, '_'),
        accepted: [v.word],
        translation: pair[1],
        explanation: `Fill the blank with “${v.word}” (${v.meaning}).`,
        dimension: 'reading',
      },
    });
  }

  // 5b) meaning-mcq — always present (options are this lesson's own targets)
  const [first, ...rest] = selected;
  const optionPool = shuffleDeterministic([first, ...rest.slice(0, 3)].map((v) => v.word), rng).filter(
    (w, i, arr) => arr.indexOf(w) === i,
  );
  if (optionPool.length >= 2) {
    blocks.push({
      type: 'exercise',
      id: `${lessonId}_ex_mcq_1`,
      exercise: {
        kind: 'mcq',
        id: `${lessonId}_mcq_1`,
        prompt: `Which word means “${first.meaning}”?`,
        promptHanzi: first.word,
        options: optionPool,
        answerIndex: optionPool.indexOf(first.word),
        explanation: `${first.word} (${first.pinyin}) — ${first.meaning}. The other options are this lesson's target words.`,
        dimension: 'meaning',
      },
    });
  }

  // 5c) sentence-order — tokens from a real Tatoeba sentence
  const pushOrder = (tokens: string[], en: string) => {
    const clean = tokens.filter((t) => t && t.trim());
    if (clean.length < 2 || clean.length > 24) return;
    blocks.push({
      type: 'exercise',
      id: `${lessonId}_ex_order`,
      exercise: {
        kind: 'sentence-order',
        id: `${lessonId}_order`,
        english: en,
        tokens: shuffleDeterministic(clean, rng),
        answer: clean,
        explanation: 'Assemble the natural order: Time → Place → Manner → Verb; modifiers sit before the head noun.',
        dimension: 'grammar',
      },
    });
  };
  const allPairs = selected.flatMap((v) => v.pairs);
  let ordered = false;
  try {
    await ensureSegmenter();
    const eligible = allPairs.filter((p) => {
      const cnt = segmentSentence(p[0]).length;
      return cnt >= 3 && cnt <= 8;
    });
    if (eligible.length) {
      const pair = eligible[Math.floor(rng() * eligible.length)];
      pushOrder(segmentSentence(pair[0]).map((t) => t.text), pair[1]);
      ordered = blocks.some((b) => b.id === `${lessonId}_ex_order`);
    }
  } catch {
    // segmenter unavailable in this context — per-character fallback below
  }
  if (!ordered) {
    const shortPair = allPairs.find((p) => {
      const cnt = [...p[0].replace(/\s+/g, '')].length;
      return cnt >= 4 && cnt <= 16;
    });
    if (shortPair) pushOrder([...shortPair[0].replace(/\s+/g, '')], shortPair[1]);
  }

  // 6) recap
  blocks.push({
    type: 'recap',
    id: `${lessonId}_recap`,
    title: 'Recap',
    body: `You worked through ${n} words of “${job.title} · ${entry.title}” with real dictionary senses and sentences. Completing records sightings only — mastery still moves through graded review.`,
  });

  const rawJson = JSON.stringify(blocks);
  return {
    id: lessonId,
    schemaVersion: LESSON_SCHEMA_VERSION,
    title: `${job.title} · ${entry.title}`,
    level: levelOfTrack(trackKey),
    subtitle: entry.summary?.trim() || `Chapter lesson ${index + 1} of “${job.title}”.`,
    source: 'offline-curriculum',
    chapterId: job.chapterId,
    sectionId: job.sectionIds?.[index],
    kind: 'curriculum',
    version: 1,
    objectives: entry.objectives.length ? entry.objectives : [`Learn ${n} words: ${selected.map((v) => v.word).join('、')}`],
    prerequisites: [],
    targetVocab: selected.map((v) => ({ word: v.word, pinyin: v.pinyin, meaning: v.meaning })),
    grammarRefs: entry.grammarStructures,
    blocks,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    provenance: {
      provider: 'deterministic-local',
      promptSummary: `chapter job ${job.id} · entry ${index + 1}`,
      rawJsonSize: rawJson.length,
    },
  };
}

// ---------------------------------------------------------------------------
// generateNextChild
// ---------------------------------------------------------------------------

export type GenerateChildOutcome =
  | { ok: true; lessonId?: string; index: number; remaining: number; done: boolean }
  | { ok: false; issues: string[] };

/**
 * Generate (at most) ONE child lesson: the next outline entry without a stored
 * lesson. Persists the job after every child, so a crash/resume never loses
 * progress and lessons are NEVER merged into one record.
 */
export async function generateNextChild(jobId: string): Promise<GenerateChildOutcome> {
  const job = await getChapterJob(jobId);
  if (!job) return { ok: false, issues: [`No chapter job “${jobId}”.`] };

  const index = job.childLessonIds.length;
  if (index >= job.outline.length) {
    if (job.status !== 'complete') {
      await persistJob({ ...job, status: 'complete', updatedAt: Date.now() });
    }
    return { ok: true, index, remaining: 0, done: true };
  }

  const entry = job.outline[index];
  await persistJob({ ...job, status: 'generating', updatedAt: Date.now() });

  try {
    const selected = await enrichWords(entry.targetVocab);
    if (selected.length < MIN_USABLE_WORDS) {
      throw new Error(
        `Fewer than ${MIN_USABLE_WORDS} of the entry's words have dictionary entries — cannot build an honest lesson.`,
      );
    }

    const trackKey = job.trackId ?? (job.chapterId ? (await db.curriculumChapters.get(job.chapterId))?.track : undefined);
    const lesson = await assembleChildLesson(job, index, selected, trackKey);

    // nothing lands without passing validation
    const shape = lessonSchema.safeParse(lesson);
    const verdict = await validateLesson(shape.success ? shape.data : lesson, {
      dictionaryHas: async (w) => Boolean(await lookupWord(w)),
    });
    const blocking = [
      ...(!shape.success ? shape.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) : []),
      ...verdict.zodIssues,
      ...verdict.semanticIssues.filter((i) => i.severity === 'error').map((i) => i.message),
    ];
    if (blocking.length || !verdict.ok) {
      throw new Error(blocking[0] ?? 'Lesson failed validation.');
    }

    await db.lessons.put(lesson);
    await linkLessonContent(lesson);

    // generation history + event (the recordGeneration contract)
    const history: LessonGenHistoryRow = {
      id: ulid(),
      lessonId: lesson.id,
      chapterId: job.chapterId,
      at: Date.now(),
      targets: lesson.targetVocab.map((v) => v.word),
      grammarRefs: lesson.grammarRefs,
      promptVersion: LESSON_GEN_SPEC_VERSION,
      seed: `${job.id}:${index}`,
      contentFingerprint: await fingerprintBlocks(lesson.blocks),
    };
    await db.lessonGenHistory.put(history);
    await logEvents({
      type: 'LessonGenerated',
      lessonId: lesson.id,
      chapterId: job.chapterId,
      targets: history.targets,
      grammarRefs: lesson.grammarRefs,
      promptVersion: LESSON_GEN_SPEC_VERSION,
      seed: history.seed,
    });

    const childLessonIds = [...job.childLessonIds, lesson.id];
    const done = childLessonIds.length >= job.outline.length;
    await persistJob({
      ...job,
      childLessonIds,
      status: done ? 'complete' : 'partial',
      error: undefined,
      updatedAt: Date.now(),
    });
    return { ok: true, lessonId: lesson.id, index, remaining: job.outline.length - childLessonIds.length, done };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await persistJob({ ...job, status: 'failed', error: message, updatedAt: Date.now() });
    return { ok: false, issues: [`Chapter job “${jobId}” entry ${index + 1} (“${entry.title}”) failed: ${message}`] };
  }
}

// ---------------------------------------------------------------------------
// resumeChapterJob
// ---------------------------------------------------------------------------

export type ResumeOutcome = {
  ok: boolean;
  /** lesson ids generated during THIS resume call */
  generated: string[];
  /** empty on success */
  issues: string[];
  /** true when the job reached status 'complete' */
  complete: boolean;
};

/**
 * Resume a (partial/failed/planned) job: sequentially generate every remaining
 * outline entry, bounded by `max` per call. Stops at the first honest failure
 * — the job state records exactly where it stopped.
 */
export async function resumeChapterJob(jobId: string, opts: { max?: number } = {}): Promise<ResumeOutcome> {
  const job = await getChapterJob(jobId);
  if (!job) return { ok: false, generated: [], issues: [`No chapter job “${jobId}”.`], complete: false };

  const max = Math.max(1, Math.min(24, opts.max ?? 12));
  const generated: string[] = [];
  const issues: string[] = [];

  for (let step = 0; step < max; step++) {
    const current = (await getChapterJob(jobId)) as ChapterJobState; // freshest state
    if (current.childLessonIds.length >= current.outline.length) break;
    const out = await generateNextChild(jobId);
    if (!out.ok) {
      issues.push(...out.issues);
      break;
    }
    if (out.done && !out.lessonId) break; // outline was already exhausted
    if (out.lessonId) generated.push(out.lessonId);
    if (out.done) break;
  }

  const finalState = (await getChapterJob(jobId)) as ChapterJobState;
  return {
    ok: issues.length === 0,
    generated,
    issues,
    complete: finalState.status === 'complete' || finalState.childLessonIds.length >= finalState.outline.length,
  };
}
