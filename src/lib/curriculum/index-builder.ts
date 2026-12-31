/**
 * HANZI LAB V4 — curriculum index builder (the COMPACT view the AI receives).
 *
 * buildCurriculumIndex(limit): a bounded, packet-friendly index — chapter
 *   summaries plus lessons (most-recent-first) with {id, title, level,
 *   chapterTitle, objectives, words, grammarRefs, completed, updatedAt}.
 *   This is what Stream D's context packets embed; it must stay small and
 *   honest (completed comes from db.lessonProgress, never guessed).
 *
 * retrievalFor(topicKeys, grammarStructures, limit): relevance-ranked lessons
 *   for continuation — vocab overlap dominates (+2 per word), grammar overlap
 *   (+3 per structure), title mentions (+1). Returns {lessonIds, summaries}.
 *
 * exportCurriculumPosition(lessonId): the human breadcrumb —
 *   {path, track, chapter, section, index} — for lesson headers and packets.
 */
import { db } from '@/lib/db/db';
import { adoptCatalogueChapters, trackNodeId, DEFAULT_PATH_ID } from '@/lib/curriculum/hierarchy';
import type { CurriculumChapterRow, CurriculumNodeRow, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/** Default lesson cap for the index (Stream D's packet contract). */
export const CURRICULUM_INDEX_DEFAULT_LIMIT = 120;
/** Chapter summaries cap. */
const CHAPTER_CAP = 60;
/** Lessons scanned when scoring retrieval. */
const RETRIEVAL_SCAN_CAP = 200;

// ---------------------------------------------------------------------------
// buildCurriculumIndex
// ---------------------------------------------------------------------------

export type CurriculumIndexChapter = {
  id: string;
  track: string;
  title: string;
  objectives: string[];
  wordCount: number;
};

export type CurriculumIndexLesson = {
  id: string;
  title: string;
  level: string;
  chapterId?: string;
  chapterTitle?: string;
  objectives: string[];
  words: string[];
  grammarRefs: string[];
  completed: boolean;
  createdAt: number;
  updatedAt: number;
};

export type CurriculumIndex = {
  generatedAt: number;
  chapters: CurriculumIndexChapter[];
  lessons: CurriculumIndexLesson[];
};

function indexLessonFromRow(
  row: LessonRow,
  chapterTitle: string | undefined,
  completed: boolean,
): CurriculumIndexLesson {
  return {
    id: row.id,
    title: row.title,
    level: row.level,
    chapterId: row.chapterId,
    chapterTitle,
    objectives: row.objectives.slice(0, 6),
    words: row.targetVocab.map((v) => v.word),
    grammarRefs: row.grammarRefs,
    completed,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * The compact curriculum index for AI packets. Lessons are most-recent-first
 * (by updatedAt, then createdAt — updatedAt has no Dexie index, so the sort
 * happens in memory) and bounded to `limit`.
 */
export async function buildCurriculumIndex(limit = CURRICULUM_INDEX_DEFAULT_LIMIT): Promise<CurriculumIndex> {
  const cap = Math.max(1, Math.floor(limit));

  const [chapterRows, lessons, progressRows] = await Promise.all([
    db.curriculumChapters.toArray(),
    db.lessons.toArray(),
    db.lessonProgress.toArray(),
  ]);
  const completed = new Set(progressRows.filter((p) => p.completed).map((p) => p.lessonId));
  const chapterTitles = new Map(chapterRows.map((c) => [c.id, c.title] as const));

  const trackRank = (track: string): number => {
    const m = /^hsk(\d)$/.exec(track);
    return m ? Number(m[1]) : 99;
  };
  const chapters: CurriculumIndexChapter[] = chapterRows
    .slice()
    .sort((a, b) => trackRank(a.track) - trackRank(b.track) || a.track.localeCompare(b.track) || a.number - b.number)
    .slice(0, CHAPTER_CAP)
    .map((c: CurriculumChapterRow) => ({
      id: c.id,
      track: c.track,
      title: c.title,
      objectives: c.objectives.slice(0, 6),
      wordCount: c.words.length,
    }));

  const indexedLessons = lessons
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt)
    .slice(0, cap)
    .map((row) => indexLessonFromRow(row, row.chapterId ? chapterTitles.get(row.chapterId) : undefined, completed.has(row.id)));

  return { generatedAt: Date.now(), chapters, lessons: indexedLessons };
}

// ---------------------------------------------------------------------------
// retrievalFor — relevance-ranked lessons for continuation
// ---------------------------------------------------------------------------

export type RetrievalSummary = CurriculumIndexLesson & { score: number };

export type RetrievalResult = {
  lessonIds: string[];
  summaries: RetrievalSummary[];
};

function overlapScore(lesson: CurriculumIndexLesson, topicKeys: string[], grammarStructures: string[]): number {
  let score = 0;
  for (const key of topicKeys) {
    if (!key) continue;
    if (lesson.words.includes(key)) score += 2;
    const title = lesson.title.toLowerCase();
    if (title.includes(key.toLowerCase())) score += 1;
  }
  for (const grammar of grammarStructures) {
    if (grammar && lesson.grammarRefs.includes(grammar)) score += 3;
  }
  return score;
}

/**
 * Relevance-ranked lessons for a plan's topicKeys/grammarStructures: vocab
 * overlap beats grammar overlap beats a title mention; zero-overlap lessons
 * are excluded (nothing fabricated to fill the limit). Deduped by lesson id.
 */
export async function retrievalFor(
  topicKeys: string[],
  grammarStructures: string[],
  limit = 8,
): Promise<RetrievalResult> {
  const cap = Math.max(1, Math.floor(limit));
  const keys = [...new Set(topicKeys.filter(Boolean))];
  const grammars = [...new Set(grammarStructures.filter(Boolean))];
  if (!keys.length && !grammars.length) return { lessonIds: [], summaries: [] };

  const index = await buildCurriculumIndex(RETRIEVAL_SCAN_CAP);
  const scored: RetrievalSummary[] = [];
  const seen = new Set<string>();
  for (const lesson of index.lessons) {
    if (seen.has(lesson.id)) continue;
    seen.add(lesson.id);
    const score = overlapScore(lesson, keys, grammars);
    if (score > 0) scored.push({ ...lesson, score });
  }
  scored.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  const top = scored.slice(0, cap);
  return { lessonIds: top.map((s) => s.id), summaries: top };
}

// ---------------------------------------------------------------------------
// exportCurriculumPosition — the breadcrumb
// ---------------------------------------------------------------------------

export type CurriculumPositionCrumb = { id: string; title: string };

export type CurriculumPosition = {
  lessonId: string;
  path: CurriculumPositionCrumb | null;
  track: CurriculumPositionCrumb | null;
  chapter: CurriculumPositionCrumb | null;
  section: CurriculumPositionCrumb | null;
  /** 1-based position among the lessons anchored to the same section/chapter */
  index: number;
};

/**
 * Where a lesson sits in the hierarchy: {path, track, chapter, section, index}.
 * Returns undefined when the lesson does not exist; missing anchors are null
 * (honest) — the position never invents nodes.
 */
export async function exportCurriculumPosition(lessonId: string): Promise<CurriculumPosition | undefined> {
  const lesson = await db.lessons.get(lessonId);
  if (!lesson) return undefined;
  await adoptCatalogueChapters();

  const nodes = await db.curriculumNodes.toArray();
  const nodeById = new Map<string, CurriculumNodeRow>(nodes.map((n) => [n.id, n] as const));

  const section = lesson.sectionId ? nodeById.get(lesson.sectionId) : undefined;
  const sectionValid = section && section.nodeType === 'section' ? section : undefined;
  const chapterNode = sectionValid?.parentId
    ? nodeById.get(sectionValid.parentId)
    : lesson.chapterId
      ? nodeById.get(lesson.chapterId)
      : undefined;
  const chapterValid = chapterNode && chapterNode.nodeType === 'chapter' ? chapterNode : undefined;

  // chapter fallback: the lesson's chapterId may still be catalogue-only
  let chapterCrumb: CurriculumPositionCrumb | null = chapterValid
    ? { id: chapterValid.id, title: chapterValid.title }
    : null;
  if (!chapterCrumb && lesson.chapterId) {
    const row = await db.curriculumChapters.get(lesson.chapterId);
    if (row) chapterCrumb = { id: row.id, title: row.title };
  }

  const trackKey = chapterValid?.track ?? (chapterCrumb ? (await db.curriculumChapters.get(chapterCrumb.id))?.track : undefined);
  const trackNode = trackKey ? nodeById.get(trackNodeId(trackKey)) : undefined;
  const trackCrumb: CurriculumPositionCrumb | null = trackNode
    ? { id: trackNode.id, title: trackNode.title }
    : null;
  const pathNode = trackNode?.parentId ? nodeById.get(trackNode.parentId) : nodeById.get(DEFAULT_PATH_ID);

  // index among siblings anchored to the same container
  const siblings = await db.lessons
    .toArray()
    .then((rows) =>
      rows
        .filter((l) =>
          sectionValid
            ? l.sectionId === sectionValid.id
            : chapterCrumb
              ? l.chapterId === chapterCrumb.id && !l.sectionId
              : false,
        )
        .sort((a, b) => a.createdAt - b.createdAt),
    );
  const index = siblings.findIndex((l) => l.id === lessonId);

  return {
    lessonId,
    path: pathNode ? { id: pathNode.id, title: pathNode.title } : null,
    track: trackCrumb,
    chapter: chapterCrumb,
    section: sectionValid ? { id: sectionValid.id, title: sectionValid.title } : null,
    index: index >= 0 ? index + 1 : 0,
  };
}
