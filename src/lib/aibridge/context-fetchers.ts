/**
 * HANZI LAB v5 — local data fetchers for the multi-step agentic loop (WS-2/3).
 *
 * When an AI response is a `request_more_context` bundle (the AI asking for
 * more local data before it decides), these fetchers read the local Dexie
 * database and answer EVERY fetch kind with BOTH:
 *   - structured data (for the UI review card), and
 *   - a compact, token-bounded markdown text block ready to paste back.
 *
 * `answerContextRequests` dispatches a whole request array into ONE
 * "## REQUESTED LOCAL DATA" block; `buildStep2Prompt` wraps that block in the
 * "Step 2" prompt the user copies back into the SAME chat.
 *
 * HARD RULES (same as every packet surface):
 * - everything bounded/token-budgeted, never a full dump;
 * - misses reported honestly (an unknown word is listed as a miss, never
 *   fabricated);
 * - never reads db.hwCorrections or any hw/* table (handwriting privacy).
 */
import { db } from '../db/db';
import { readinessForTrack } from '../hsk/tracks';
import type { HskTrack } from '../domain/types';
import type { BundleContextRequest } from './bundle-schema';

// ---------------------------------------------------------------------------
// Lesson details
// ---------------------------------------------------------------------------

export type FetchedLessonDetails = {
  id: string;
  title: string;
  level: string;
  difficulty?: string;
  grammarRefs: string[];
  targetVocab: string[];
  completed: boolean;
  completedPct: number;
  /** block-type → count census (never the block bodies themselves) */
  blockCensus: Record<string, number>;
  blockCount: number;
};

const LESSON_DETAILS_CAP = 6;

/** Expand up to 6 lessons by id: identity, targets, completion + block census. */
export async function fetchLessonDetails(lessonIds: string[]): Promise<{ lessons: FetchedLessonDetails[]; text: string }> {
  const ids = [...new Set(lessonIds)].slice(0, LESSON_DETAILS_CAP);
  const lessons: FetchedLessonDetails[] = [];
  for (const id of ids) {
    try {
      const l = await db.lessons.get(id);
      if (!l) continue;
      const progress = await db.lessonProgress.get(id);
      const census: Record<string, number> = {};
      for (const b of l.blocks ?? []) census[b.type] = (census[b.type] ?? 0) + 1;
      const blockCount = (l.blocks ?? []).length;
      const doneBlocks = progress?.completedBlockIds?.length ?? 0;
      const completedPct = blockCount > 0 ? Math.round((doneBlocks / blockCount) * 100) : 0;
      lessons.push({
        id: l.id,
        title: l.title,
        level: l.level,
        difficulty: l.difficulty,
        grammarRefs: l.grammarRefs ?? [],
        targetVocab: (l.targetVocab ?? []).map((v) => v.word),
        completed: !!progress?.completed,
        completedPct,
        blockCensus: census,
        blockCount,
      });
    } catch {
      // lesson unreadable — skip honestly, never fabricate
    }
  }
  const lines: string[] = [];
  if (lessons.length) {
    lines.push(`### Lesson details (${lessons.length})`);
    for (const l of lessons) {
      const census = Object.entries(l.blockCensus)
        .map(([t, n]) => `${t}×${n}`)
        .join(', ');
      lines.push(
        `- ${l.id} "${l.title}" · ${l.level}${l.difficulty ? ` · ${l.difficulty}` : ''} · ${
          l.completed ? 'completed' : `${l.completedPct}% complete`
        }${l.grammarRefs.length ? ` · grammar: ${l.grammarRefs.join('、')}` : ''}${
          l.targetVocab.length ? ` · targets: ${l.targetVocab.slice(0, 12).join('、')}` : ''
        } · blocks: ${census || 'none'}`,
      );
    }
  }
  if (ids.length > lessons.length) {
    lines.push(`(note: ${ids.length - lessons.length} requested lesson id(s) not found locally — unknown to this system)`);
  }
  return { lessons, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Weak attempts
// ---------------------------------------------------------------------------

export type FetchedWeakAttempt = {
  dimension: string;
  exerciseId?: string;
  response: string;
  expected: string;
  itemKey?: string;
  lessonId?: string;
  ts: number;
};

/** Recent WRONG attempts (dimension + item + response vs expected), bounded. */
export async function fetchWeakAttempts(limit = 20): Promise<{ attempts: FetchedWeakAttempt[]; text: string }> {
  let wrong: FetchedWeakAttempt[] = [];
  try {
    const rows = await db.attempts.orderBy('ts').reverse().limit(300).toArray();
    const wrongRows = rows.filter((r) => !r.correct).slice(0, limit);
    for (const r of wrongRows) {
      let itemKey: string | undefined;
      if (r.itemId) {
        try {
          const item = await db.learnerItems.get(r.itemId);
          itemKey = item?.key;
        } catch {
          itemKey = undefined;
        }
      }
      wrong.push({
        dimension: r.dimension,
        exerciseId: r.exerciseId,
        response: r.response || '(blank)',
        expected: r.expected || '—',
        itemKey,
        lessonId: r.lessonId,
        ts: r.ts,
      });
    }
  } catch {
    wrong = [];
  }
  const lines: string[] = [];
  if (wrong.length) {
    lines.push(`### Recent weak attempts (${wrong.length})`);
    for (const a of wrong) {
      lines.push(
        `- [${a.dimension}]${a.itemKey ? ` ${a.itemKey}` : ''} · Q:${a.exerciseId ?? a.lessonId ?? '—'} · answered: ${a.response} · expected: ${a.expected}`,
      );
    }
  } else {
    lines.push('### Recent weak attempts — none recorded (no wrong answers in the recent attempt log)');
  }
  return { attempts: wrong, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Dictionary entries
// ---------------------------------------------------------------------------

export type FetchedDictionaryEntry = {
  word: string;
  pinyin: string;
  definitions: string[];
};

/** Exact + prefix CC-CEDICT lookup for a bounded word list, with honest misses. */
export async function fetchDictionaryEntries(
  words: string[],
  limit = 12,
): Promise<{ entries: FetchedDictionaryEntry[]; misses: string[]; text: string }> {
  const wanted = [...new Set(words.map((w) => w.trim()).filter(Boolean))].slice(0, limit);
  const entries: FetchedDictionaryEntry[] = [];
  const misses: string[] = [];
  for (const w of wanted) {
    if (entries.length >= limit) {
      misses.push(w);
      continue;
    }
    let row: { s: string; r: { p: string; d: string[] }[] } | undefined;
    try {
      row = (await db.dictionaryWords.get(w)) as typeof row;
      if (!row) {
        // prefix fallback — first headword starting with the query
        const pref = await db.dictionaryWords.where('s').startsWith(w).first();
        row = pref as typeof row;
      }
    } catch {
      row = undefined;
    }
    if (row && row.r?.length) {
      entries.push({
        word: row.s,
        pinyin: row.r[0]?.p ?? '',
        definitions: (row.r[0]?.d ?? []).slice(0, 3),
      });
    } else {
      misses.push(w); // honest — no dictionary hit, never fabricate a definition
    }
  }
  const lines: string[] = [`### Dictionary entries (${entries.length} hit${entries.length === 1 ? '' : 's'})`];
  for (const e of entries) {
    lines.push(`- ${e.word} (${e.pinyin}) — ${e.definitions.join('; ')}`);
  }
  if (misses.length) lines.push(`- (not found in the local dictionary: ${misses.join('、')} — treat as unknown or proper nouns)`);
  return { entries, misses, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Notes by tag
// ---------------------------------------------------------------------------

export type FetchedNoteSummary = {
  id: string;
  title: string;
  tags: string[];
  bodyPreview: string;
};

/** Notes whose title OR body contains any of the given tags (bounded previews). */
export async function fetchNotesByTag(tags: string[], limit = 12): Promise<{ notes: FetchedNoteSummary[]; text: string }> {
  const wanted = tags.map((t) => t.trim().toLowerCase()).filter(Boolean);
  const notes: FetchedNoteSummary[] = [];
  if (wanted.length) {
    try {
      const rows = await db.notes.orderBy('updatedAt').reverse().limit(200).toArray();
      for (const n of rows) {
        if (notes.length >= limit) break;
        const hay = `${n.title}\n${n.body}`.toLowerCase();
        if (wanted.some((t) => hay.includes(t))) {
          notes.push({
            id: n.id,
            title: n.title,
            tags: n.tags ?? [],
            bodyPreview: (n.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
          });
        }
      }
    } catch {
      // notes unavailable — return empty honestly
    }
  }
  const lines: string[] = [];
  if (notes.length) {
    lines.push(`### Notes matching [${tags.join(', ')}] (${notes.length})`);
    for (const n of notes) {
      lines.push(`- "${n.title}"${n.tags.length ? ` [${n.tags.slice(0, 6).join('、')}]` : ''} — ${n.bodyPreview}${(n.bodyPreview ?? '').length >= 80 ? '…' : ''}`);
    }
  } else {
    lines.push(`### Notes matching [${tags.join(', ')}] — none found locally`);
  }
  return { notes, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// HSK gaps
// ---------------------------------------------------------------------------

/** Compact per-level coverage lines for the HSK 3.0 track (readiness model). */
export async function fetchHskGaps(track: HskTrack = '3'): Promise<{ text: string }> {
  let lines: string[] = [];
  try {
    const levels = await readinessForTrack(track);
    const covered = levels.filter((l) => l.covered > 0);
    if (covered.length) {
      lines = [
        `### HSK ${track === '3' ? '3.0' : track === '2' ? '2.0' : '2026 syllabus'} readiness gaps`,
        ...covered.map(
          (l) =>
            `- L${l.level}: ${Math.round((l.covered / Math.max(1, l.syllabusSize)) * 100)}% covered, ${Math.round(
              (l.mastered / Math.max(1, l.syllabusSize)) * 100,
            )}% mastered (of ${l.syllabusSize} syllabus words)`,
        ),
      ];
    } else {
      lines = [`### HSK ${track === '3' ? '3.0' : track} readiness — no tracked coverage yet (the syllabus model starts empty)`];
    }
  } catch {
    lines = ['### HSK readiness — the readiness model is unavailable right now'];
  }
  return { text: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Dispatch: answer a bundle's request_more_context array
// ---------------------------------------------------------------------------

/**
 * Answer every context request in a bundle: dispatches by `fetch` kind,
 * returns ONE paste-ready "## REQUESTED LOCAL DATA" block plus the structured
 * results (aligned by index with the requests array).
 */
export async function answerContextRequests(requests: BundleContextRequest[]): Promise<{ text: string; data: unknown[] }> {
  const data: unknown[] = [];
  const blocks: string[] = [];
  for (const req of requests.slice(0, 10)) {
    switch (req.fetch) {
      case 'fetch_lesson_details': {
        const res = await fetchLessonDetails(req.lessonIds ?? []);
        data.push(res.lessons);
        if (res.text) blocks.push(res.text);
        break;
      }
      case 'fetch_weak_attempts': {
        const res = await fetchWeakAttempts();
        data.push(res.attempts);
        if (res.text) blocks.push(res.text);
        break;
      }
      case 'fetch_dictionary_entries': {
        const res = await fetchDictionaryEntries(req.words ?? []);
        data.push({ entries: res.entries, misses: res.misses });
        if (res.text) blocks.push(res.text);
        break;
      }
      case 'fetch_notes_by_tag': {
        const res = await fetchNotesByTag(req.tags ?? []);
        data.push(res.notes);
        if (res.text) blocks.push(res.text);
        break;
      }
      case 'fetch_hsk_gaps': {
        const res = await fetchHskGaps();
        data.push(null);
        if (res.text) blocks.push(res.text);
        break;
      }
    }
  }
  const text = ['## REQUESTED LOCAL DATA', ...(blocks.length ? blocks : ['(no fetchable data for these requests)'])].join('\n\n');
  return { text, data };
}

/**
 * The "Step 2" prompt: the local data the AI asked for, plus the reminder to
 * now return the COMPLETE ai-autonomous-bundle JSON per the established
 * contract. Paste back into the SAME chat.
 */
export function buildStep2Prompt(requests: BundleContextRequest[], answerText: string): string {
  const wanted = requests
    .slice(0, 10)
    .map((r) => `- ${r.fetch}${r.why ? ` — you said: ${r.why}` : ''}`)
    .join('\n');
  return [
    'HANZI LAB — Step 2: the local data you requested (read it, then decide).',
    '',
    'You asked for:',
    wanted,
    '',
    answerText,
    '',
    'Now that you have this local data, return the COMPLETE ai-autonomous-bundle JSON — the full object per our established',
    'contract (root keys create_lessons / link_lessons / upsert_curriculum_nodes / update_exclusions / create_practice /',
    'create_exam / create_notes_or_groups / set_recommended_next). Return ONLY the JSON object — no prose.',
  ].join('\n');
}
