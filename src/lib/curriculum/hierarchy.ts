/**
 * HANZI LAB V4 — curriculum hierarchy (db v8 curriculumNodes).
 *
 * The persistent Learning Path → Track → Chapter → Section tree:
 *   - ensureDefaultPaths(): idempotent seed — path "Everyday Mandarin"
 *     (fixed id 'path-everyday') → track nodes adapted from the catalogue's
 *     listTracks() (`track-<track>`) → chapter nodes ADOPTED from existing
 *     curriculumChapters rows with the SAME id as the chapter row, so lessons'
 *     existing chapterId values still match.
 *   - adoptChapter(chapterRow): additive adoption of a catalogue chapter.
 *   - attachLesson(lessonId, {chapterId|sectionId}): writes the lesson row's
 *     anchor fields after ensuring the parent nodes exist.
 *   - addSection / renameNode / moveNode (cycle-safe) / createChapterInTrack
 *     (writes BOTH the db.curriculumChapters mirror row AND the
 *     db.curriculumNodes node, so the catalogue's getChapters keeps working).
 *   - curriculumTree(): the fully nested tree with per-node lesson membership
 *     and completion counts (db.lessonProgress).
 *
 * Everything here is idempotent, additive and never destructive: no existing
 * row is ever removed, and re-running a seed produces the same node set.
 */
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { listTracks } from '@/lib/curriculum/catalogue';
import type { CurriculumChapterRow, CurriculumNodeRow, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixed ids + helpers
// ---------------------------------------------------------------------------

/** The single default learning path node — stable id so tests/links can rely on it. */
export const DEFAULT_PATH_ID = 'path-everyday';

export function trackNodeId(track: string): string {
  return `track-${track}`;
}

function trackNodeTitle(track: string): string {
  const m = /^hsk(\d)$/.exec(track);
  if (m) return `HSK ${m[1]}`;
  return track
    .split(/[-_]/)
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

function now(): number {
  return Date.now();
}

/** The track key from either a track node id ('track-hsk1') or the raw key. */
function normalizeTrackKey(trackId: string): string {
  return trackId.startsWith('track-') ? trackId.slice('track-'.length) : trackId;
}

async function childrenNodesOfType(parentId: string, nodeType: CurriculumNodeRow['nodeType']): Promise<CurriculumNodeRow[]> {
  return db.curriculumNodes.where('[nodeType+parentId]').equals([nodeType, parentId]).toArray();
}

async function nextNumber(parentId: string, nodeType: CurriculumNodeRow['nodeType']): Promise<number> {
  const siblings = await childrenNodesOfType(parentId, nodeType);
  return siblings.reduce((max, n) => Math.max(max, n.number), 0) + 1;
}

// ---------------------------------------------------------------------------
// ensureDefaultPaths — idempotent seed
// ---------------------------------------------------------------------------

export type DefaultPathsResult = {
  pathId: string;
  tracks: number;
  chapters: number;
  nodes: number;
};

/**
 * Idempotent: creates (or confirms) the default path node, one track node per
 * catalogue track, and adopts every existing catalogue chapter as a chapter
 * node. Safe to run on every app open — stable ids mean re-runs change nothing.
 */
export async function ensureDefaultPaths(): Promise<DefaultPathsResult> {
  // 1) the path node
  const path = await db.curriculumNodes.get(DEFAULT_PATH_ID);
  if (!path) {
    await db.curriculumNodes.put({
      id: DEFAULT_PATH_ID,
      nodeType: 'path',
      parentId: null,
      number: 1,
      title: 'Everyday Mandarin',
      summary: 'The default learning path — HSK ladder plus curated grammar strands.',
      origin: 'catalogue',
      createdAt: now(),
      updatedAt: now(),
    });
  }

  // 2) track nodes from the catalogue's live track list
  const tracks = await listTracks();
  let trackNumber = 0;
  for (const { track } of tracks) {
    trackNumber++;
    const id = trackNodeId(track);
    const existing = await db.curriculumNodes.get(id);
    if (!existing) {
      await db.curriculumNodes.put({
        id,
        nodeType: 'track',
        parentId: DEFAULT_PATH_ID,
        track,
        number: trackNumber,
        title: trackNodeTitle(track),
        origin: 'catalogue',
        createdAt: now(),
        updatedAt: now(),
      });
    }
  }

  // 3) adopt existing catalogue chapters (same id as the chapter row)
  const chapters = await db.curriculumChapters.toArray();
  for (const chapter of chapters) {
    await adoptChapter(chapter);
  }

  const total = await db.curriculumNodes.count();
  const byType = await db.curriculumNodes.where('nodeType').equals('chapter').count();
  return { pathId: DEFAULT_PATH_ID, tracks: tracks.length, chapters: byType, nodes: total };
}

// ---------------------------------------------------------------------------
// adoptChapter
// ---------------------------------------------------------------------------

/**
 * Adopt a catalogue chapter row as a curriculum node — the node keeps the SAME
 * id as the chapter row so lessons anchored via chapterId still resolve.
 * Ensures the parent track node exists first. Additive and idempotent: an
 * existing node is refreshed (never deleted) only when its content drifted.
 */
export async function adoptChapter(chapter: CurriculumChapterRow): Promise<CurriculumNodeRow> {
  const trackId = trackNodeId(chapter.track);
  let trackNode = await db.curriculumNodes.get(trackId);
  if (!trackNode) {
    trackNode = {
      id: trackId,
      nodeType: 'track',
      parentId: DEFAULT_PATH_ID,
      track: chapter.track,
      number: await nextNumber(DEFAULT_PATH_ID, 'track'),
      title: trackNodeTitle(chapter.track),
      origin: 'catalogue',
      createdAt: now(),
      updatedAt: now(),
    };
    await db.curriculumNodes.put(trackNode);
  }

  const existing = await db.curriculumNodes.get(chapter.id);
  const node: CurriculumNodeRow = {
    id: chapter.id,
    nodeType: 'chapter',
    parentId: trackId,
    track: chapter.track,
    number: chapter.number,
    title: chapter.title,
    summary: chapter.objectives[0],
    objectives: chapter.objectives,
    wordCount: chapter.words.length,
    origin: 'catalogue',
    createdAt: chapter.createdAt,
    updatedAt: existing?.updatedAt ?? chapter.createdAt,
  };
  const drifted =
    !existing ||
    existing.nodeType !== 'chapter' ||
    existing.parentId !== node.parentId ||
    existing.track !== node.track ||
    existing.number !== node.number ||
    existing.title !== node.title ||
    JSON.stringify(existing.objectives ?? []) !== JSON.stringify(node.objectives ?? []);
  if (drifted) {
    await db.curriculumNodes.put({ ...node, updatedAt: now() });
    return { ...node, updatedAt: now() };
  }
  return existing ?? node;
}

/** Adopt any catalogue chapters that do not have a node yet (additive sync). */
export async function adoptCatalogueChapters(): Promise<number> {
  const chapters = await db.curriculumChapters.toArray();
  let adopted = 0;
  for (const chapter of chapters) {
    const existing = await db.curriculumNodes.get(chapter.id);
    if (!existing) {
      await adoptChapter(chapter);
      adopted++;
    }
  }
  return adopted;
}

// ---------------------------------------------------------------------------
// attachLesson
// ---------------------------------------------------------------------------

export type AttachOutcome =
  | { ok: true; chapterId?: string; sectionId?: string }
  | { ok: false; issues: string[] };

/**
 * Anchor a lesson in the hierarchy. Writes ONLY the fields provided; when a
 * sectionId is given without an explicit chapterId, the section's parent
 * chapter is used. Parent nodes are ensured to exist first (chapter rows are
 * adopted on demand).
 */
export async function attachLesson(
  lessonId: string,
  target: { chapterId?: string; sectionId?: string },
): Promise<AttachOutcome> {
  const lesson = await db.lessons.get(lessonId);
  if (!lesson) return { ok: false, issues: [`No lesson “${lessonId}” in the library.`] };

  let { chapterId } = target;
  const { sectionId } = target;

  if (sectionId) {
    const section = await db.curriculumNodes.get(sectionId);
    if (!section || section.nodeType !== 'section') {
      return { ok: false, issues: [`No section node “${sectionId}” — create it with addSection() first.`] };
    }
    if (!chapterId && section.parentId) {
      const parent = await db.curriculumNodes.get(section.parentId);
      if (parent?.nodeType === 'chapter') chapterId = parent.id;
    }
  }

  if (chapterId) {
    const node = await db.curriculumNodes.get(chapterId);
    if (!node) {
      const chapterRow = await db.curriculumChapters.get(chapterId);
      if (chapterRow) {
        await adoptChapter(chapterRow);
      } else {
        return { ok: false, issues: [`No chapter “${chapterId}” exists (neither node nor catalogue row).`] };
      }
    }
  }

  if (!chapterId && !sectionId) {
    return { ok: false, issues: ['Nothing to attach — provide chapterId and/or sectionId.'] };
  }

  const patch: { chapterId?: string; sectionId?: string } = {};
  if (chapterId) patch.chapterId = chapterId;
  if (sectionId) patch.sectionId = sectionId;
  // put (not Table.update) — the recursive LessonSectionNode type in the
  // update() patch mapped type trips TS2615; get+put is the codebase pattern.
  await db.lessons.put({ ...lesson, ...patch });
  return { ok: true, chapterId, sectionId };
}

// ---------------------------------------------------------------------------
// sections / rename / move
// ---------------------------------------------------------------------------

/**
 * Create a section under a chapter node. The parent must be an existing
 * chapter node; returns undefined when it is not (honest refusal — sections
 * only ever live under chapters).
 */
export async function addSection(parentChapterId: string, title: string): Promise<CurriculumNodeRow | undefined> {
  const parent = await db.curriculumNodes.get(parentChapterId);
  if (!parent || parent.nodeType !== 'chapter') return undefined;
  const node: CurriculumNodeRow = {
    id: `sec_${ulid().toLowerCase()}`,
    nodeType: 'section',
    parentId: parentChapterId,
    track: parent.track,
    number: await nextNumber(parentChapterId, 'section'),
    title: title.trim() || `Section`,
    origin: 'user',
    createdAt: now(),
    updatedAt: now(),
  };
  await db.curriculumNodes.put(node);
  return node;
}

/** Rename a node (title only). Returns the updated node, or undefined when missing. */
export async function renameNode(nodeId: string, title: string): Promise<CurriculumNodeRow | undefined> {
  const node = await db.curriculumNodes.get(nodeId);
  if (!node) return undefined;
  const updated: CurriculumNodeRow = { ...node, title: title.trim() || node.title, updatedAt: now() };
  await db.curriculumNodes.put(updated);
  return updated;
}

export type MoveOutcome = { ok: true; node: CurriculumNodeRow } | { ok: false; issues: string[] };

/**
 * Move a node under a new parent and/or to a new position. Cycle prevention:
 * the new parent's ancestor chain must not contain the node itself. Path nodes
 * cannot be moved under anything (they are roots by definition).
 */
export async function moveNode(nodeId: string, target: { parentId?: string; number?: number }): Promise<MoveOutcome> {
  const node = await db.curriculumNodes.get(nodeId);
  if (!node) return { ok: false, issues: [`No node “${nodeId}”.`] };
  if (node.nodeType === 'path' && target.parentId !== undefined) {
    return { ok: false, issues: ['A learning path is a root — it cannot be moved under another node.'] };
  }

  let parentId = node.parentId;
  if (target.parentId !== undefined) {
    const parent = await db.curriculumNodes.get(target.parentId);
    if (!parent) return { ok: false, issues: [`No parent node “${target.parentId}”.`] };
    // cycle prevention: walk up from the candidate parent
    let cursor: CurriculumNodeRow | undefined = parent;
    const guard = new Set<string>();
    while (cursor) {
      if (cursor.id === nodeId) {
        return { ok: false, issues: [`Moving “${node.title}” under “${parent.title}” would create a cycle.`] };
      }
      if (guard.has(cursor.id)) break; // defensive: corrupted chain
      guard.add(cursor.id);
      cursor = cursor.parentId ? await db.curriculumNodes.get(cursor.parentId) : undefined;
    }
    // structural sanity: sections only under chapters; chapters only under tracks
    if (node.nodeType === 'chapter' && parent.nodeType !== 'track') {
      return { ok: false, issues: ['A chapter node can only be moved under a track node.'] };
    }
    if (node.nodeType === 'section' && parent.nodeType !== 'chapter') {
      return { ok: false, issues: ['A section node can only be moved under a chapter node.'] };
    }
    if (node.nodeType === 'track' && parent.nodeType !== 'path') {
      return { ok: false, issues: ['A track node can only be moved under a path node.'] };
    }
    parentId = parent.id;
  }

  const number = target.number ?? node.number;
  const updated: CurriculumNodeRow = {
    ...node,
    parentId,
    number,
    // keep the mirrored track key in sync when a chapter moves to another track
    ...(node.nodeType === 'chapter' && parentId
      ? { track: (await db.curriculumNodes.get(parentId))?.track ?? node.track }
      : {}),
    updatedAt: now(),
  };
  await db.curriculumNodes.put(updated);
  return { ok: true, node: updated };
}

// ---------------------------------------------------------------------------
// createChapterInTrack — node + catalogue mirror (BOTH tables)
// ---------------------------------------------------------------------------

export type CreateChapterInput = {
  title: string;
  objectives?: string[];
  words?: string[];
  grammarFocus?: string[];
  origin?: 'user' | 'ai';
};

export type CreateChapterOutcome =
  | { ok: true; chapter: CurriculumChapterRow; node: CurriculumNodeRow }
  | { ok: false; issues: string[] };

/**
 * Create a chapter under a track. Writes BOTH the db.curriculumNodes node AND
 * the db.curriculumChapters mirror row (same id) — so the catalogue's
 * getChapters()/chapterProgress() keep working unchanged. The track node is
 * created on demand when it does not exist yet.
 */
export async function createChapterInTrack(trackId: string, input: CreateChapterInput): Promise<CreateChapterOutcome> {
  const title = input.title.trim();
  if (!title) return { ok: false, issues: ['A chapter needs a non-empty title.'] };
  const trackKey = normalizeTrackKey(trackId);

  // ensure the path + track node exist
  const path = await db.curriculumNodes.get(DEFAULT_PATH_ID);
  if (!path) await ensureDefaultPaths();
  const trackNode = await db.curriculumNodes.get(trackNodeId(trackKey));
  if (!trackNode) {
    await db.curriculumNodes.put({
      id: trackNodeId(trackKey),
      nodeType: 'track',
      parentId: DEFAULT_PATH_ID,
      track: trackKey,
      number: await nextNumber(DEFAULT_PATH_ID, 'track'),
      title: trackNodeTitle(trackKey),
      origin: 'user',
      createdAt: now(),
      updatedAt: now(),
    });
  }

  const words = input.words ?? [];
  const objectives = input.objectives?.length
    ? input.objectives
    : [`Work through the ${words.length} words of ${title}`];

  // next number across BOTH the mirror rows and any chapter nodes of this track
  const mirrorRows = await db.curriculumChapters.where('track').equals(trackKey).toArray();
  const chapterNodes = await db.curriculumNodes.where('track').equals(trackKey).toArray();
  const number = Math.max(0, ...mirrorRows.map((r) => r.number), ...chapterNodes.map((n) => n.number)) + 1;

  const id = `ch_${ulid().toLowerCase()}`;
  const createdAt = now();
  const chapter: CurriculumChapterRow = {
    id,
    track: trackKey,
    number,
    title,
    objectives,
    grammarFocus: input.grammarFocus ?? [],
    plannedLessons: Math.max(1, Math.ceil(words.length / 10)),
    words,
    createdAt,
    curated: false,
  };
  const node: CurriculumNodeRow = {
    id,
    nodeType: 'chapter',
    parentId: trackNodeId(trackKey),
    track: trackKey,
    number,
    title,
    summary: objectives[0],
    objectives,
    wordCount: words.length,
    origin: input.origin ?? 'user',
    createdAt,
    updatedAt: createdAt,
  };
  await db.curriculumChapters.put(chapter);
  await db.curriculumNodes.put(node);
  return { ok: true, chapter, node };
}

// ---------------------------------------------------------------------------
// curriculumTree
// ---------------------------------------------------------------------------

export type CurriculumTreeNode = {
  node: CurriculumNodeRow;
  /** lessons anchored DIRECTLY to this node (chapter: no section; section: its own) */
  lessons: LessonRow[];
  /** how many of those lessons are completed (db.lessonProgress.completed) */
  completedCount: number;
  childNodes: CurriculumTreeNode[];
};

/**
 * The nested curriculum tree. Roots are path nodes (plus any orphan nodes so
 * nothing is ever hidden). Lesson membership comes from db.lessons by
 * chapterId/sectionId; completion from db.lessonProgress. Catalogue chapters
 * missing a node are adopted first (additive, idempotent).
 */
export async function curriculumTree(): Promise<CurriculumTreeNode[]> {
  await adoptCatalogueChapters();

  const [nodes, allLessons, progressRows] = await Promise.all([
    db.curriculumNodes.toArray(),
    db.lessons.toArray(),
    db.lessonProgress.toArray(),
  ]);
  const completed = new Set(progressRows.filter((p) => p.completed).map((p) => p.lessonId));

  const byParent = new Map<string, CurriculumNodeRow[]>();
  for (const node of nodes) {
    const list = byParent.get(node.parentId ?? '') ?? [];
    list.push(node);
    byParent.set(node.parentId ?? '', list);
  }
  const byNumberTitle = (a: CurriculumNodeRow, b: CurriculumNodeRow) =>
    a.number - b.number || a.title.localeCompare(b.title);

  const directLessons = (node: CurriculumNodeRow): LessonRow[] => {
    const lessons = allLessons.filter((l) =>
      node.nodeType === 'section' ? l.sectionId === node.id : l.chapterId === node.id && !l.sectionId,
    );
    return lessons.sort((a, b) => a.createdAt - b.createdAt);
  };

  const build = (node: CurriculumNodeRow): CurriculumTreeNode => {
    const lessons = directLessons(node);
    const children = (byParent.get(node.id) ?? []).sort(byNumberTitle);
    return {
      node,
      lessons,
      completedCount: lessons.filter((l) => completed.has(l.id)).length,
      childNodes: children.map(build),
    };
  };

  const roots = nodes
    .filter((n) => n.parentId === null || !nodes.some((other) => other.id === n.parentId))
    .sort(byNumberTitle);
  return roots.map(build);
}
