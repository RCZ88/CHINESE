/**
 * HANZI LAB — Tutor context packet v2 (V4 continuity, Stream D).
 *
 * The bounded, itemized learner-state packet every tutor request carries:
 * what is known, what is weak, recent mistakes, mastered structures, the
 * 11-dimension snapshot, recent lessons joined with their completion
 * summaries, the compact curriculum index and the learner's tutor
 * preferences.
 *
 * HARD RULES (same as every packet surface):
 * - NEVER fabricate: an empty/unavailable collection is marked 'missing' —
 *   a count is never proof of anything.
 * - Everything is bounded (known 120 / weak 24 / mistakes 12 / grammar 40 /
 *   recent lessons 8 / summaries 6 / curriculum chapters 20).
 * - Only evidenced learner state is packed — mirrors the aibridge packet
 *   builders (re-implemented locally; packets.ts stays untouched).
 */
import { db, getSetting } from '../db/db';
import { lookupWord } from '../dictionary/dictionary';
import { dimensionStateCounts } from '../learner/model';
import { completionSummariesFor, recentCompletionSummaries } from '../learner/summary';
import { segmentSentence, segmenterReady } from '../segmentation/segment';
import type { LearnerItem, TutorPreferences } from '../domain/types';
import type { TutorPlan } from '../planner/types';

// bounded collection sizes (aibridge parity where the collections overlap)
const KNOWN_LIMIT = 120;
const WEAK_LIMIT = 24;
const MISTAKE_LIMIT = 12;
const GRAMMAR_LIMIT = 40;
const RECENT_LESSONS_LIMIT = 8;
const SUMMARIES_LIMIT = 6;
const CHAPTERS_LIMIT = 20;
const CHAPTER_TITLES_LIMIT = 12;
const TOPIC_KEY_LIMIT = 12;
const MEANING_LESSON_SCAN = 50;
const ATTEMPT_SCAN_LIMIT = 300;

// packetLines budget
const PACKET_CHAR_BUDGET = 2400;
const VALUE_MAX = 48;
const ITEMS_PER_SECTION = 10;

// ---------------------------------------------------------------------------
// The packet contract
// ---------------------------------------------------------------------------

export type TutorContextPacket = {
  version: 2;
  generatedAt: number;
  /** verified-known / familiar vocabulary — the DO-NOT-RETEACH list */
  knownVocab: { word: string; meaning?: string; state?: string }[] | 'missing';
  /** weak (learning/dormant) items, prioritized for the AI */
  weakItems: { word: string; dimension: string; state: string }[] | 'missing';
  /** recent wrong attempts with the actual expected answers */
  recentMistakes: { prompt: string; response: string; expected: string }[] | 'missing';
  /** grammar structures with evidence of having been taught/mastered */
  masteredGrammar: string[] | 'missing';
  /** 11-dimension state snapshot flattened to `${dimension}:${state}` → count */
  dimensionCounts: Record<string, number>;
  /** recent lessons joined with their completion narratives */
  recentLessons:
    | { id: string; title: string; completed: boolean; updatedAt: number; narrative?: string }[]
    | 'missing';
  /** compact completion summaries (concepts + errors), matching-first */
  completionSummaries:
    | { lessonTitle: string; concepts: string[]; errors?: { prompt: string; response: string; expected: string }[] }[]
    | 'missing';
  /** the compact curriculum chapter → lesson-titles index */
  curriculumIndex?: { chapterTitle: string; lessonTitles: string[] }[] | 'missing';
  /** learner preferences steering AI teaching behaviour (when configured) */
  tutorPreferences?: TutorPreferences;
  /** keys the request is about (explicit planner keys or extracted CJK) */
  requestTopicKeys: string[];
};

/** The raw learner request the packet is being assembled for. */
export type TutorPacketRequest = {
  /** raw request text — CJK runs are extracted as topic keys when no
   *  explicit keys are given */
  text?: string;
  /** topic keys already computed by the interpreter (heuristic or provider) */
  topicKeys?: string[];
  /** vocabulary the request mentions */
  vocab?: string[];
};

export type TutorPacketOpts = {
  /** an interpreted TutorPlan (Stream A) — topicKeys/targetVocab/grammar
   *  structures refine the summary filter and topic keys */
  plan?: TutorPlan;
  /** include the curriculum index (default true) */
  includeCurriculumIndex?: boolean;
  /** per-collection bounds — bounded defaults; tests may shrink them */
  knownLimit?: number;
  weakLimit?: number;
  mistakeLimit?: number;
  grammarLimit?: number;
  recentLessonLimit?: number;
  summaryLimit?: number;
};

/** A TutorPlan always carries schemaVersion + intent; TutorPacketOpts never
 *  does — lets callers pass the plan directly (doc signature) or full opts. */
function normalizeOpts(opts?: TutorPacketOpts | TutorPlan): TutorPacketOpts {
  if (!opts) return {};
  if ('intent' in opts && 'schemaVersion' in opts) return { plan: opts };
  return opts as TutorPacketOpts;
}

// ---------------------------------------------------------------------------
// Bounded db lookups (local re-implementations — packets.ts stays untouched)
// ---------------------------------------------------------------------------

/** word → meaning map from recent lessons' target vocabulary. */
async function meaningsFromLessons(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    // lessons has no updatedAt INDEX — toArray + sort, mirroring packets.ts
    const lessons = await db.lessons.toArray();
    for (const l of lessons.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MEANING_LESSON_SCAN)) {
      for (const v of l.targetVocab) if (!out.has(v.word)) out.set(v.word, v.meaning);
    }
  } catch {
    // lessons unavailable — meanings stay absent, never fabricated
  }
  return out;
}

/** Best-effort meaning for a known word: lesson targetVocab → dictionary. */
async function meaningOf(word: string, fromLessons: Map<string, string>): Promise<string | undefined> {
  const cached = fromLessons.get(word);
  if (cached) return cached;
  try {
    const dict = await lookupWord(word);
    return dict?.r[0]?.d[0]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

async function knownVocabFromDb(
  limit: number,
  meanings: Map<string, string>,
): Promise<NonNullable<TutorContextPacket['knownVocab']>> {
  try {
    const items = await db.learnerItems.toArray();
    const known = items
      .filter((i) => i.type === 'word')
      .filter((i) => {
        const s = i.dimensions.overall?.state;
        return s === 'mastered' || s === 'familiar';
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
    const out: NonNullable<TutorContextPacket['knownVocab']> = [];
    for (const i of known) {
      const meaning = await meaningOf(i.key, meanings);
      out.push({
        word: i.key,
        ...(meaning ? { meaning } : {}),
        state: i.dimensions.overall?.state,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** The first non-overall learning/dormant dimension of an item, overall as fallback. */
function weakestDimension(item: LearnerItem): { dimension: string; state: string } {
  for (const [dim, rec] of Object.entries(item.dimensions)) {
    if (dim === 'overall') continue;
    if (rec.state === 'learning' || rec.state === 'dormant') return { dimension: dim, state: rec.state };
  }
  return { dimension: 'overall', state: item.dimensions.overall?.state ?? 'learning' };
}

async function weakItemsFromDb(limit: number): Promise<NonNullable<TutorContextPacket['weakItems']>> {
  try {
    const items = await db.learnerItems.toArray();
    return items
      .filter((i) => {
        const states = Object.values(i.dimensions).map((d) => d.state);
        return states.includes('learning') || states.includes('dormant');
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((i) => ({ word: i.key, ...weakestDimension(i) }));
  } catch {
    return [];
  }
}

async function recentMistakesFromDb(limit: number): Promise<NonNullable<TutorContextPacket['recentMistakes']>> {
  try {
    const rows = await db.attempts.orderBy('ts').reverse().limit(ATTEMPT_SCAN_LIMIT).toArray();
    return rows
      .filter((r) => !r.correct)
      .slice(0, limit)
      .map((r) => ({
        prompt: r.exerciseId ? `${r.kind} · ${r.exerciseId}` : `${r.kind} · ${r.dimension}`,
        response: r.response || '(blank)',
        expected: r.expected || '—',
      }));
  } catch {
    return [];
  }
}

async function masteredGrammarFromDb(limit: number): Promise<string[]> {
  const out: string[] = [];
  try {
    const items = await db.learnerItems.where('type').equals('grammar').toArray();
    for (const i of items) {
      const s = i.dimensions.overall?.state;
      if (s === 'mastered' || s === 'familiar') out.push(i.key);
    }
  } catch {
    // grammar items unavailable — fall through to lesson-derived structures
  }
  try {
    // lessons has no updatedAt INDEX — toArray + sort, mirroring packets.ts
    const lessons = await db.lessons.toArray();
    for (const l of lessons.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12)) {
      out.push(...(l.grammarRefs ?? []));
    }
  } catch {
    // lessons unavailable — keep the learner-item structures only
  }
  return [...new Set(out)].slice(0, limit);
}

/** 11-dimension snapshot flattened to `${dimension}:${state}` → count. */
async function dimensionCountsFromDb(): Promise<Record<string, number>> {
  try {
    const counts = await dimensionStateCounts();
    const out: Record<string, number> = {};
    for (const [dim, states] of Object.entries(counts)) {
      for (const [state, n] of Object.entries(states)) {
        if (n > 0) out[`${dim}:${state}`] = n;
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function recentLessonsFromDb(
  limit: number,
): Promise<NonNullable<TutorContextPacket['recentLessons']>> {
  try {
    // lessons has no updatedAt INDEX — toArray + sort, mirroring packets.ts
    const lessons = await db.lessons.toArray();
    const recent = lessons.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
    const out: NonNullable<TutorContextPacket['recentLessons']> = [];
    for (const l of recent) {
      let completed = false;
      let narrative: string | undefined;
      try {
        completed = (await db.lessonProgress.get(l.id))?.completed ?? false;
        narrative = (await db.completionSummaries.get(l.id))?.narrative;
      } catch {
        // progress/summary unavailable — honest defaults (in-progress, no narrative)
      }
      out.push({
        id: l.id,
        title: l.title,
        completed,
        updatedAt: l.updatedAt,
        ...(narrative ? { narrative } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Compact curriculum index: chapter title → its lesson titles (bounded). */
async function curriculumIndexFromDb(): Promise<NonNullable<TutorContextPacket['curriculumIndex']>> {
  try {
    const chapters = await db.curriculumChapters.toArray();
    if (!chapters.length) return [];
    const sorted = chapters
      .sort((a, b) => a.track.localeCompare(b.track) || a.number - b.number)
      .slice(0, CHAPTERS_LIMIT);
    const out: { chapterTitle: string; lessonTitles: string[] }[] = [];
    for (const c of sorted) {
      const rows = await db.lessons.where('chapterId').equals(c.id).toArray();
      out.push({
        chapterTitle: c.title,
        lessonTitles: rows
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(0, CHAPTER_TITLES_LIMIT)
          .map((l) => l.title),
      });
    }
    return out;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Topic key extraction (explicit keys win; CJK runs extracted from text)
// ---------------------------------------------------------------------------

const CJK_RUN_RE = /[\u4e00-\u9fff]+/g;
const HAS_CJK_RE = /[\u4e00-\u9fff]/;

function extractTopicKeys(request: TutorPacketRequest, plan?: TutorPlan): string[] {
  const out: string[] = [];
  const push = (k: string | undefined) => {
    const t = k?.trim();
    if (t && !out.includes(t)) out.push(t);
  };
  for (const k of request.topicKeys ?? []) push(k);
  for (const k of plan?.topicKeys ?? []) push(k);
  for (const v of request.vocab ?? []) push(v);
  for (const v of plan?.targetVocab ?? []) push(v.word);
  for (const g of plan?.grammarStructures ?? []) push(g);
  if (!out.length && request.text) {
    if (segmenterReady()) {
      for (const tok of segmentSentence(request.text)) {
        if (!tok.isPunct && HAS_CJK_RE.test(tok.text)) push(tok.text);
      }
    } else {
      for (const run of request.text.match(CJK_RUN_RE) ?? []) push(run);
    }
  }
  return out.slice(0, TOPIC_KEY_LIMIT);
}

// ---------------------------------------------------------------------------
// buildTutorContextPacket
// ---------------------------------------------------------------------------

/**
 * Assemble the full tutor context packet from the local db. Every collection
 * is bounded; empty/unavailable collections are marked 'missing' honestly —
 * nothing is ever fabricated. A bare string request is treated as its text;
 * the second argument accepts full opts or a TutorPlan directly.
 */
export async function buildTutorContextPacket(
  request: string | TutorPacketRequest = {},
  opts: TutorPacketOpts | TutorPlan = {},
): Promise<TutorContextPacket> {
  const req: TutorPacketRequest = typeof request === 'string' ? { text: request } : request;
  const o: TutorPacketOpts = normalizeOpts(opts);
  const knownLimit = o.knownLimit ?? KNOWN_LIMIT;
  const weakLimit = o.weakLimit ?? WEAK_LIMIT;
  const mistakeLimit = o.mistakeLimit ?? MISTAKE_LIMIT;
  const grammarLimit = o.grammarLimit ?? GRAMMAR_LIMIT;
  const recentLessonLimit = o.recentLessonLimit ?? RECENT_LESSONS_LIMIT;
  const summaryLimit = o.summaryLimit ?? SUMMARIES_LIMIT;

  const requestTopicKeys = extractTopicKeys(req, o.plan);

  // lesson-derived meanings first — the known-vocab builder needs them resolved
  const meanings = await meaningsFromLessons();
  const [known, weak, mistakes, grammar, dims, lessons, matchingSummaries, recentSummaries, chapters, settings] =
    await Promise.all([
      knownVocabFromDb(knownLimit, meanings).catch(() => [] as NonNullable<TutorContextPacket['knownVocab']>),
      weakItemsFromDb(weakLimit),
      recentMistakesFromDb(mistakeLimit),
      masteredGrammarFromDb(grammarLimit),
      dimensionCountsFromDb(),
      recentLessonsFromDb(recentLessonLimit),
      // matching-first: summaries that overlap the request's topic keys/vocab
      completionSummariesFor({ topicKeys: requestTopicKeys }, summaryLimit).catch(() => []),
      // continuity fallback: the most recent summaries when nothing matches
      recentCompletionSummaries(summaryLimit).catch(() => []),
      curriculumIndexFromDb(),
      getSetting().catch(() => undefined),
    ]);

  const sourceSummaries = matchingSummaries.length ? matchingSummaries : recentSummaries;
  const completionSummaries: NonNullable<TutorContextPacket['completionSummaries']> = sourceSummaries.map((r) => ({
    lessonTitle: r.lessonTitle,
    concepts: r.conceptsIntroduced.slice(0, 6),
    ...(r.errors.length
      ? { errors: r.errors.slice(0, 4).map((e) => ({ prompt: e.prompt, response: e.response, expected: e.expected })) }
      : {}),
  }));

  return {
    version: 2,
    generatedAt: Date.now(),
    knownVocab: known.length ? known : 'missing',
    weakItems: weak.length ? weak : 'missing',
    recentMistakes: mistakes.length ? mistakes : 'missing',
    masteredGrammar: grammar.length ? grammar : 'missing',
    dimensionCounts: dims,
    recentLessons: lessons.length ? lessons : 'missing',
    completionSummaries: completionSummaries.length ? completionSummaries : 'missing',
    ...(o.includeCurriculumIndex === false
      ? {}
      : { curriculumIndex: chapters.length ? chapters : 'missing' }),
    ...(settings?.tutor ? { tutorPreferences: settings.tutor } : {}),
    requestTopicKeys,
  };
}

// ---------------------------------------------------------------------------
// packetLines — token-budgeted plain-text rendering for prompt embedding
// ---------------------------------------------------------------------------

function truncate(s: string, max = VALUE_MAX): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * Render the packet as compact labeled lines for prompt embedding. Char-budget
 * aware: sections are emitted in priority order; once the budget is reached,
 * further sections are skipped (the header and the request topic keys always
 * render). Values are truncated; collections show their true count first.
 */
export function packetLines(packet: TutorContextPacket, budget = PACKET_CHAR_BUDGET): string[] {
  const lines: string[] = [];
  let used = 0;
  const push = (line: string): void => {
    if (lines.length > 0 && used + line.length > budget) return; // over budget — skip section
    lines.push(line);
    used += line.length;
  };

  push('HANZI LAB LEARNER CONTEXT v2 — local evidenced state, never fabricated:');

  if (packet.knownVocab === 'missing') {
    push('KNOWN VOCABULARY: missing (no mastered/familiar words recorded yet)');
  } else {
    const all = packet.knownVocab;
    const shown = all
      .slice(0, ITEMS_PER_SECTION)
      .map((v) => truncate(`${v.word}${v.meaning ? ` (${v.meaning})` : ''}${v.state ? ` [${v.state}]` : ''}`))
      .join(', ');
    push(`KNOWN VOCABULARY (${all.length}): ${shown}${all.length > ITEMS_PER_SECTION ? `, +${all.length - ITEMS_PER_SECTION} more` : ''}`);
  }

  if (packet.weakItems === 'missing') {
    push('WEAK ITEMS: missing (no learning/dormant items recorded yet)');
  } else {
    const all = packet.weakItems;
    const shown = all
      .slice(0, ITEMS_PER_SECTION)
      .map((v) => truncate(`${v.word} [${v.dimension}: ${v.state}]`))
      .join(', ');
    push(`WEAK ITEMS (${all.length}): ${shown}${all.length > ITEMS_PER_SECTION ? `, +${all.length - ITEMS_PER_SECTION} more` : ''}`);
  }

  if (packet.recentMistakes === 'missing') {
    push('RECENT MISTAKES: missing (no wrong attempts recorded yet)');
  } else {
    const all = packet.recentMistakes;
    const shown = all
      .slice(0, ITEMS_PER_SECTION)
      .map((m) => `${truncate(m.prompt, 32)} → “${truncate(m.response, 24)}” (expected “${truncate(m.expected, 24)}”)`)
      .join('; ');
    push(`RECENT MISTAKES (${all.length}): ${shown}`);
  }

  if (packet.masteredGrammar === 'missing') {
    push('MASTERED GRAMMAR: missing (no evidenced grammar structures yet)');
  } else {
    const all = packet.masteredGrammar;
    push(`MASTERED GRAMMAR (${all.length}): ${all.slice(0, ITEMS_PER_SECTION).map((g) => truncate(g, 32)).join(', ')}${all.length > ITEMS_PER_SECTION ? `, +${all.length - ITEMS_PER_SECTION} more` : ''}`);
  }

  const dims = Object.entries(packet.dimensionCounts);
  if (dims.length) {
    push(`DIMENSION SNAPSHOT (dimension:state=count): ${dims.slice(0, 22).map(([k, n]) => `${k}=${n}`).join(' ')}`);
  } else {
    push('DIMENSION SNAPSHOT: missing (no dimension records yet)');
  }

  if (packet.recentLessons === 'missing') {
    push('RECENT LESSONS: missing (no lessons stored yet)');
  } else {
    const all = packet.recentLessons;
    const shown = all
      .slice(0, ITEMS_PER_SECTION)
      .map((l) => {
        const status = l.completed ? 'completed' : 'in-progress';
        const when = new Date(l.updatedAt).toISOString().slice(0, 10);
        return `“${truncate(l.title, 32)}” (${status} ${when})${l.narrative ? ` — ${truncate(l.narrative, 72)}` : ''}`;
      })
      .join('; ');
    push(`RECENT LESSONS (${all.length}): ${shown}`);
  }

  if (packet.completionSummaries === 'missing') {
    push('COMPLETION SUMMARIES: missing (no completed lessons summarized yet)');
  } else {
    const all = packet.completionSummaries;
    const shown = all
      .slice(0, 4)
      .map((s) => {
        const concepts = s.concepts.length ? s.concepts.slice(0, 3).map((c) => truncate(c, 24)).join(', ') : 'none';
        const errors = s.errors?.length
          ? ` · errors: ${s.errors.map((e) => `${truncate(e.prompt, 20)}→“${truncate(e.expected, 20)}”`).join(' | ')}`
          : '';
        return `“${truncate(s.lessonTitle, 28)}” — concepts: ${concepts}${errors}`;
      })
      .join('; ');
    push(`COMPLETION SUMMARIES (${all.length}): ${shown}`);
  }

  if (packet.curriculumIndex !== undefined) {
    if (packet.curriculumIndex === 'missing') {
      push('CURRICULUM INDEX: missing (no catalogue chapters yet)');
    } else {
      const all = packet.curriculumIndex;
      const shown = all
        .slice(0, 6)
        .map((c) => `${truncate(c.chapterTitle, 28)} [${c.lessonTitles.slice(0, 4).map((t) => truncate(t, 20)).join(', ')}]`)
        .join('; ');
      push(`CURRICULUM INDEX (${all.length} chapter(s)): ${shown}`);
    }
  }

  if (packet.tutorPreferences) {
    const p = packet.tutorPreferences;
    const prefs = [
      `explanationLanguage=${p.explanationLanguage}`,
      `zh/en=${Math.round(p.chineseToEnglishRatio * 100)}%`,
      `pinyin=${p.pinyinVisibility}`,
      `difficulty=${p.exerciseDifficulty}`,
      `depth=${p.explanationDepth}`,
      `responseLength=${p.responseLength}`,
      p.preferredModalities.length ? `modalities=${p.preferredModalities.join('/')}` : undefined,
    ]
      .filter((x): x is string => x !== undefined)
      .join(' · ');
    push(`TUTOR PREFERENCES: ${prefs}`);
  }

  // always rendered last (short by construction) — even past the budget
  lines.push(
    packet.requestTopicKeys.length
      ? `REQUEST TOPIC KEYS: ${packet.requestTopicKeys.map((k) => truncate(k, 24)).join('、')}`
      : 'REQUEST TOPIC KEYS: (none identified)',
  );

  return lines;
}
