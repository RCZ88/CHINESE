/**
 * Curriculum hierarchy + index-builder + chapter-jobs tests (Stream C).
 *
 * Fake-IndexedDB world: db.hskWords holds a synthetic HSK-1 band (so
 * ensureCurriculumSeeded derives its hsk1-chNN chapters) and the dictionary
 * covers the words the chapter-job generator needs. Catalogue functions must
 * keep working untouched — these tests prove the hierarchy is ADDITIVE.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import { ensureCurriculumSeeded, getChapters } from '@/lib/curriculum/catalogue';
import {
  DEFAULT_PATH_ID,
  addSection,
  adoptChapter,
  attachLesson,
  createChapterInTrack,
  curriculumTree,
  ensureDefaultPaths,
  moveNode,
  renameNode,
} from '@/lib/curriculum/hierarchy';
import {
  buildCurriculumIndex,
  exportCurriculumPosition,
  retrievalFor,
} from '@/lib/curriculum/index-builder';
import {
  generateNextChild,
  getChapterJob,
  listChapterJobs,
  resumeChapterJob,
  startChapterJob,
} from '@/lib/curriculum/chapter-jobs';
import { lessonSchema } from '@/lib/lessons/schema';
import type { DictionaryWord, HskWord, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Synthetic world (identical seeding in every beforeEach)
// ---------------------------------------------------------------------------

/** HSK-1 style band — 30 words like tests/curriculum.test.ts so the seeder
 *  derives hsk1-ch01 (24 words) + hsk1-ch02 (6 words). */
const BAND1: [string, string][] = [
  ['我', 'wo3'], ['你', 'ni3'], ['他', 'ta1'], ['她', 'ta1'], ['我们', 'wo3 men5'],
  ['你们', 'ni3 men5'], ['他们', 'ta1 men5'], ['中国', 'Zhong1 guo2'], ['人', 'ren2'], ['朋友', 'peng2 you5'],
  ['学生', 'xue2 sheng1'], ['老师', 'lao3 shi1'], ['学校', 'xue2 xiao4'], ['家', 'jia1'], ['爸爸', 'ba4 ba5'],
  ['妈妈', 'ma1 ma5'], ['儿子', 'er2 zi5'], ['女儿', 'nv3 er2'], ['上午', 'shang4 wu3'], ['下午', 'xia4 wu3'],
  ['晚上', 'wan3 shang4'], ['时候', 'shi2 hou4'], ['年', 'nian2'], ['月', 'yue4'], ['日', 'ri4'],
  ['星期', 'xing1 qi1'], ['今天', 'jin1 tian1'], ['明天', 'ming2 tian1'], ['昨天', 'zuo2 tian1'], ['现在', 'xian4 zai4'],
];

const MEANINGS: Record<string, string> = {
  我们: 'we', 朋友: 'friend', 学生: 'student', 老师: 'teacher', 学校: 'school',
  学习: 'to study', 爸爸: 'dad', 妈妈: 'mom', 儿子: 'son',
};

/** Chapter-job target words that are not in BAND1 (kept dictionary-backed). */
const EXTRA_DICT: [string, string, string][] = [['学习', 'xue2 xi2', 'to study']];

function dictionaryRows(): DictionaryWord[] {
  return [
    ...BAND1.map(([s, p]) => ({ s, r: [{ p, d: [MEANINGS[s] ?? `sense of ${s}`] }], h: 1 })),
    ...EXTRA_DICT.map(([s, p, d]) => ({ s, r: [{ p, d: [d] }], h: 1 })),
  ];
}

function makeLesson(
  id: string,
  opts: { vocab?: string[]; grammarRefs?: string[]; chapterId?: string; at?: number } = {},
): LessonRow {
  const at = opts.at ?? 1_000;
  return {
    id,
    schemaVersion: 1,
    title: `Lesson ${id}`,
    level: 'HSK 1',
    source: 'manual-import',
    chapterId: opts.chapterId,
    objectives: ['Test objective'],
    prerequisites: [],
    targetVocab: (opts.vocab ?? ['学生']).map((w) => ({ word: w, pinyin: 'pīnyīn', meaning: MEANINGS[w] ?? w })),
    grammarRefs: opts.grammarRefs ?? [],
    blocks: [{ type: 'core-intuition', id: `${id}_core`, title: 'Core', body: 'body' }],
    createdAt: at,
    updatedAt: at,
  };
}

beforeEach(async () => {
  await Promise.all([
    db.hskWords.clear(),
    db.dictionaryWords.clear(),
    db.examples.clear(),
    db.curriculumChapters.clear(),
    db.curriculumNodes.clear(),
    db.lessonRelations.clear(),
    db.knowledgeEdges.clear(),
    db.lessons.clear(),
    db.lessonProgress.clear(),
    db.lessonGenHistory.clear(),
    db.learnerItems.clear(),
    db.attempts.clear(),
    db.meta.clear(),
    db.events.clear(),
  ]);
  await db.hskWords.bulkPut(BAND1.map(([word, pinyin]) => ({ word, band: 1, pinyin }) satisfies HskWord));
  await db.dictionaryWords.bulkPut(dictionaryRows());
  await db.examples.bulkPut([
    { word: '爸爸', pairs: [['我爸爸是老师。', 'My dad is a teacher.']] },
    { word: '妈妈', pairs: [['妈妈在学习。', 'Mom is studying.']] },
    { word: '儿子', pairs: [['儿子在学校。', 'The son is at school.']] },
    { word: '朋友', pairs: [['我的朋友很好。', 'My friend is very good.']] },
    { word: '老师', pairs: [['老师帮助我们。', 'The teacher helps us.']] },
    { word: '学生', pairs: [['学生在中国学习。', 'Students study in China.']] },
    { word: '学校', pairs: [['他的学校很大。', 'His school is very big.']] },
    { word: '学习', pairs: [['学习很难。', 'Studying is hard.']] },
    { word: '我们', pairs: [['我们学习汉语。', 'We study Chinese.']] },
  ]);
});

// ---------------------------------------------------------------------------
// ensureDefaultPaths — idempotent seed
// ---------------------------------------------------------------------------

describe('ensureDefaultPaths', () => {
  it('seeds path → tracks → adopted chapters; running twice changes nothing', async () => {
    await ensureCurriculumSeeded();
    const first = await ensureDefaultPaths();
    // path-everyday + track-hsk1 + track-grammar-structures + 4 adopted chapters
    expect(first).toEqual({ pathId: DEFAULT_PATH_ID, tracks: 2, chapters: 4, nodes: 7 });

    const second = await ensureDefaultPaths();
    expect(second.nodes).toBe(7);
    expect(second.chapters).toBe(4);

    const rows = await db.curriculumNodes.toArray();
    expect(rows).toHaveLength(7);
    expect(new Set(rows.map((r) => r.id)).size).toBe(7);
    expect(rows.map((r) => r.id).sort()).toEqual([
      'grammar-compare-01', 'grammar-sepverbs-01', 'hsk1-ch01', 'hsk1-ch02',
      'path-everyday', 'track-grammar-structures', 'track-hsk1',
    ]);

    const path = rows.find((r) => r.id === DEFAULT_PATH_ID);
    expect(path?.nodeType).toBe('path');
    expect(path?.parentId).toBeNull();
    expect(path?.title).toBe('Everyday Mandarin');

    const hsk1 = rows.find((r) => r.id === 'track-hsk1');
    expect(hsk1?.nodeType).toBe('track');
    expect(hsk1?.parentId).toBe(DEFAULT_PATH_ID);
    expect(hsk1?.title).toBe('HSK 1');

    const grammar = rows.find((r) => r.id === 'track-grammar-structures');
    expect(grammar?.title).toBe('Grammar Structures');
  });

  it('adopts chapters that appear LATER (additive, same-node-set next run)', async () => {
    await ensureCurriculumSeeded();
    await ensureDefaultPaths();
    // a new catalogue chapter appears (user creates one through the mirror API)
    const created = await createChapterInTrack('hsk1', { title: 'Custom chapter', words: ['学生', '学校'] });
    expect(created.ok).toBe(true);

    const afterAdoption = await ensureDefaultPaths();
    expect(afterAdoption.chapters).toBe(5);
    expect(afterAdoption.nodes).toBe(8);
    // idempotent again
    const again = await ensureDefaultPaths();
    expect(again.nodes).toBe(8);
    expect(new Set((await db.curriculumNodes.toArray()).map((r) => r.id)).size).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// adoptChapter
// ---------------------------------------------------------------------------

describe('adoptChapter', () => {
  it('preserves the chapter id exactly so existing lesson chapterIds still match', async () => {
    await ensureCurriculumSeeded();
    const chapter = await db.curriculumChapters.get('hsk1-ch01');
    expect(chapter).toBeDefined();
    if (!chapter) return;
    const node = await adoptChapter(chapter);
    expect(node.id).toBe('hsk1-ch01'); // SAME id as the chapter row
    expect(node.nodeType).toBe('chapter');
    expect(node.parentId).toBe('track-hsk1');
    expect(node.track).toBe('hsk1');
    expect(node.origin).toBe('catalogue');
    expect(node.objectives).toEqual(chapter.objectives);
    expect(node.wordCount).toBe(chapter.words.length);

    // re-adoption is a no-op (single node, untouched number)
    await adoptChapter(chapter);
    expect((await db.curriculumNodes.where('nodeType').equals('chapter').toArray()).map((n) => n.id))
      .toEqual(['hsk1-ch01']);
  });

  it('creates the parent track node on demand when the track is unknown', async () => {
    await ensureCurriculumSeeded();
    const chapter = await db.curriculumChapters.get('hsk1-ch01');
    expect(chapter).toBeDefined();
    if (!chapter) return;
    await db.curriculumNodes.clear(); // wipe the tree — adoption must rebuild lazily
    const node = await adoptChapter(chapter);
    const track = await db.curriculumNodes.get('track-hsk1');
    expect(track?.nodeType).toBe('track');
    expect(track?.parentId).toBe(DEFAULT_PATH_ID);
    expect(node.parentId).toBe('track-hsk1');
  });
});

// ---------------------------------------------------------------------------
// attachLesson + curriculumTree nesting
// ---------------------------------------------------------------------------

describe('attachLesson + curriculumTree', () => {
  it('attaches lessons to chapters and sections and nests the tree with completion counts', async () => {
    await ensureCurriculumSeeded();
    await ensureDefaultPaths();

    const lesson = makeLesson('lz1');
    await db.lessons.put(lesson);
    const attached = await attachLesson('lz1', { chapterId: 'hsk1-ch01' });
    expect(attached.ok).toBe(true);
    expect((await db.lessons.get('lz1'))?.chapterId).toBe('hsk1-ch01');

    const section = await addSection('hsk1-ch01', 'Part A');
    expect(section).toBeDefined();
    expect(section?.nodeType).toBe('section');
    expect(section?.parentId).toBe('hsk1-ch01');
    expect(section?.number).toBe(1);

    const lesson2 = makeLesson('lz2', { at: 1_100 });
    await db.lessons.put(lesson2);
    const attached2 = await attachLesson('lz2', { sectionId: section!.id });
    expect(attached2.ok).toBe(true);
    if (!attached2.ok) return;
    // chapterId derived from the section's parent chapter
    expect(attached2.chapterId).toBe('hsk1-ch01');
    const stored2 = await db.lessons.get('lz2');
    expect(stored2?.chapterId).toBe('hsk1-ch01');
    expect(stored2?.sectionId).toBe(section!.id);

    await db.lessonProgress.put({
      lessonId: 'lz2',
      startedAt: 1,
      updatedAt: 1,
      completedBlockIds: [],
      exerciseResults: {},
      completed: true,
    });

    const tree = await curriculumTree();
    expect(tree.map((n) => n.node.id)).toEqual([DEFAULT_PATH_ID]);
    const track = tree[0].childNodes.find((n) => n.node.id === 'track-hsk1');
    expect(track).toBeDefined();
    if (!track) return;
    const chapter = track.childNodes.find((n) => n.node.id === 'hsk1-ch01');
    expect(chapter).toBeDefined();
    if (!chapter) return;
    // lz2 lives under the SECTION, not directly under the chapter
    expect(chapter.lessons.map((l) => l.id)).toEqual(['lz1']);
    expect(chapter.completedCount).toBe(0);
    const sec = chapter.childNodes.find((n) => n.node.id === section!.id);
    expect(sec).toBeDefined();
    if (!sec) return;
    expect(sec.lessons.map((l) => l.id)).toEqual(['lz2']);
    expect(sec.completedCount).toBe(1);
  });

  it('refuses honest failures: missing lesson, unknown chapter, empty target', async () => {
    await ensureCurriculumSeeded();
    await ensureDefaultPaths();
    await db.lessons.put(makeLesson('lz3'));

    const missingLesson = await attachLesson('no-such-lesson', { chapterId: 'hsk1-ch01' });
    expect(missingLesson.ok).toBe(false);
    if (missingLesson.ok) return;
    expect(missingLesson.issues[0]).toContain('No lesson');

    const unknownChapter = await attachLesson('lz3', { chapterId: 'no-such-chapter' });
    expect(unknownChapter.ok).toBe(false);

    const nothing = await attachLesson('lz3', {});
    expect(nothing.ok).toBe(false);
    expect(nothing.ok ? '' : nothing.issues[0]).toContain('Nothing to attach');

    // nothing was written
    expect(await db.lessons.get('lz3')).toEqual(makeLesson('lz3'));
  });
});

// ---------------------------------------------------------------------------
// renameNode / moveNode
// ---------------------------------------------------------------------------

describe('renameNode + moveNode', () => {
  beforeEach(async () => {
    await ensureCurriculumSeeded();
    await ensureDefaultPaths();
  });

  it('renames without touching anything else', async () => {
    const renamed = await renameNode('hsk1-ch01', 'New title');
    expect(renamed?.title).toBe('New title');
    expect(renamed?.nodeType).toBe('chapter');
    expect((await db.curriculumNodes.get('hsk1-ch01'))?.id).toBe('hsk1-ch01');
    expect(await renameNode('no-such-node', 'x')).toBeUndefined();
  });

  it('moves a node to a new parent and number with CYCLE prevention', async () => {
    // legit move: renumber
    const renumbered = await moveNode('hsk1-ch02', { number: 9 });
    expect(renumbered.ok).toBe(true);
    expect((await db.curriculumNodes.get('hsk1-ch02'))?.number).toBe(9);

    // cycle: a track under its own chapter
    const cycle = await moveNode('track-hsk1', { parentId: 'hsk1-ch01' });
    expect(cycle.ok).toBe(false);
    if (cycle.ok) return;
    expect(cycle.issues[0]).toContain('cycle');

    // self-parenting is a cycle too
    const self = await moveNode('hsk1-ch01', { parentId: 'hsk1-ch01' });
    expect(self.ok).toBe(false);

    // structural guards: section under a track, chapter under a chapter
    const section = await addSection('hsk1-ch01', 'Part A');
    expect(section).toBeDefined();
    const badSection = await moveNode(section!.id, { parentId: 'track-hsk1' });
    expect(badSection.ok).toBe(false);
    const badChapter = await moveNode('hsk1-ch02', { parentId: 'hsk1-ch01' });
    expect(badChapter.ok).toBe(false);

    // path nodes are roots — cannot be moved under anything
    const badPath = await moveNode(DEFAULT_PATH_ID, { parentId: 'track-hsk1' });
    expect(badPath.ok).toBe(false);

    // nothing was mutated by the refused moves
    expect((await db.curriculumNodes.get('hsk1-ch01'))?.parentId).toBe('track-hsk1');
    expect((await db.curriculumNodes.get('track-hsk1'))?.parentId).toBe(DEFAULT_PATH_ID);
  });
});

// ---------------------------------------------------------------------------
// createChapterInTrack — node + catalogue mirror (BOTH tables)
// ---------------------------------------------------------------------------

describe('createChapterInTrack', () => {
  it('writes the curriculumNodes node AND the curriculumChapters mirror with the same id', async () => {
    await ensureCurriculumSeeded();
    const created = await createChapterInTrack('hsk1', {
      title: 'Custom chapter',
      objectives: ['Learn people words'],
      words: ['学生', '学校', '朋友'],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const { chapter, node } = created;
    expect(chapter.id).toBe(node.id);
    expect(node.nodeType).toBe('chapter');
    expect(node.parentId).toBe('track-hsk1');
    expect(node.origin).toBe('user');

    // the mirror row keeps the catalogue contract intact
    const mirror = await db.curriculumChapters.get(chapter.id);
    expect(mirror?.track).toBe('hsk1');
    expect(mirror?.words).toEqual(['学生', '学校', '朋友']);
    expect(mirror?.curated).toBe(false);
    expect(mirror?.plannedLessons).toBe(1);

    // catalogue's getChapters (untouched code path) lists the new chapter
    const hsk1Chapters = await getChapters('hsk1');
    expect(hsk1Chapters.map((c) => c.title)).toContain('Custom chapter');
    expect(hsk1Chapters.map((c) => c.id)).toContain(chapter.id);

    // track node id form also accepted ('track-hsk1')
    const created2 = await createChapterInTrack('track-hsk1', { title: 'Second custom' });
    expect(created2.ok).toBe(true);
    if (created2.ok) {
      expect(created2.chapter.track).toBe('hsk1');
      expect(created2.chapter.number).toBeGreaterThan(chapter.number);
    }

    // honest refusal: empty title
    const refused = await createChapterInTrack('hsk1', { title: '  ' });
    expect(refused.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// buildCurriculumIndex + retrievalFor + exportCurriculumPosition
// ---------------------------------------------------------------------------

describe('buildCurriculumIndex', () => {
  it('returns the bounded most-recent-first index with completion flags and chapter titles', async () => {
    await ensureCurriculumSeeded();
    await ensureDefaultPaths();
    for (let i = 0; i < 8; i++) {
      await db.lessons.put(makeLesson(`ix_${i}`, { at: 1_000 + i, chapterId: i === 7 ? 'hsk1-ch01' : undefined }));
    }
    await db.lessonProgress.put({
      lessonId: 'ix_3',
      startedAt: 1,
      updatedAt: 1,
      completedBlockIds: [],
      exerciseResults: {},
      completed: true,
    });

    const idx = await buildCurriculumIndex(5);
    expect(idx.lessons).toHaveLength(5); // bounded
    expect(idx.lessons.map((l) => l.id)).toEqual(['ix_7', 'ix_6', 'ix_5', 'ix_4', 'ix_3']); // most recent first
    expect(idx.lessons.find((l) => l.id === 'ix_3')?.completed).toBe(true);
    expect(idx.lessons.find((l) => l.id === 'ix_7')?.completed).toBe(false);
    expect(idx.lessons.find((l) => l.id === 'ix_7')?.chapterTitle).toBe('HSK 1 · Chapter 1');
    expect(idx.lessons[0].words).toEqual(['学生']); // words from targetVocab
    expect(idx.chapters.map((c) => c.id)).toContain('hsk1-ch01');

    // default cap is 120 and never exceeds the library
    const full = await buildCurriculumIndex();
    expect(full.lessons.length).toBe(8);
    expect(full.lessons.length).toBeLessThanOrEqual(120);
  });
});

describe('retrievalFor', () => {
  it('ranks vocab overlap above no overlap (and scores grammar + title matches)', async () => {
    await db.lessons.bulkPut([
      makeLesson('rv_a', { vocab: ['学生', '学校'] }),
      makeLesson('rv_b', { vocab: ['我们', '朋友'] }),
      makeLesson('rv_c', { vocab: ['我们', '朋友'], grammarRefs: ['G-geng'] }),
      makeLesson('rv_partial', { vocab: ['学生', '朋友'] }),
    ]);

    const out = await retrievalFor(['学生', '学校'], [], 8);
    expect(out.lessonIds[0]).toBe('rv_a'); // 2 vocab hits beat 1
    expect(out.lessonIds[1]).toBe('rv_partial');
    expect(out.lessonIds).not.toContain('rv_b'); // zero overlap — excluded
    const summary = out.summaries[0];
    expect(summary.score).toBe(4); // 2 words × +2
    expect(summary.words).toContain('学生');

    // grammar overlap finds the grammar-anchored lesson
    const grammar = await retrievalFor([], ['G-geng'], 8);
    expect(grammar.lessonIds).toEqual(['rv_c']);
    expect(grammar.summaries[0].score).toBe(3);

    // empty inputs → empty result
    expect(await retrievalFor([], [])).toEqual({ lessonIds: [], summaries: [] });
  });
});

describe('exportCurriculumPosition', () => {
  it('walks the breadcrumb path → track → chapter → section with the sibling index', async () => {
    await ensureCurriculumSeeded();
    await ensureDefaultPaths();
    await db.lessons.bulkPut([makeLesson('pz1', { at: 1_000 }), makeLesson('pz2', { at: 1_100 })]);
    await attachLesson('pz1', { chapterId: 'hsk1-ch01' });
    const section = await addSection('hsk1-ch01', 'Part A');
    expect(section).toBeDefined();
    await attachLesson('pz2', { sectionId: section!.id });

    const pos1 = await exportCurriculumPosition('pz1');
    expect(pos1).toBeDefined();
    if (!pos1) return;
    expect(pos1.path?.id).toBe(DEFAULT_PATH_ID);
    expect(pos1.track?.id).toBe('track-hsk1');
    expect(pos1.chapter?.id).toBe('hsk1-ch01');
    expect(pos1.section).toBeNull();
    expect(pos1.index).toBe(1); // first lesson directly under the chapter

    const pos2 = await exportCurriculumPosition('pz2');
    expect(pos2?.section?.id).toBe(section!.id);
    expect(pos2?.chapter?.id).toBe('hsk1-ch01');
    expect(pos2?.index).toBe(1); // first lesson under the section

    // an unattached lesson reports no anchors and index 0 — never invented
    await db.lessons.put(makeLesson('pz_orphan'));
    const orphan = await exportCurriculumPosition('pz_orphan');
    expect(orphan?.chapter).toBeNull();
    expect(orphan?.track).toBeNull();
    expect(orphan?.index).toBe(0);

    // a missing lesson is undefined
    expect(await exportCurriculumPosition('nope')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// chapter jobs — separate lessons, resume, never-merge
// ---------------------------------------------------------------------------

describe('chapter jobs', () => {
  const OUTLINE = [
    {
      title: 'Immediate family',
      summary: 'The words for the people closest to you.',
      objectives: ['Name immediate family members'],
      targetVocab: ['爸爸', '妈妈', '儿子'],
      grammarStructures: [] as string[],
    },
    {
      title: 'Friends and teachers',
      summary: 'People you study and spend time with.',
      objectives: ['Talk about friends and teachers'],
      targetVocab: ['朋友', '老师', '学生'],
      grammarStructures: [] as string[],
    },
    {
      title: 'Places and studying',
      summary: 'Where you study and what studying means.',
      objectives: ['Describe where you study'],
      targetVocab: ['学校', '学习', '我们'],
      grammarStructures: ['basic Chinese word order (Time → Place → Manner → Verb)'],
    },
  ];

  it('an outline of 3 becomes 3 SEPARATE stored lessons — resume after a simulated kill after 1', async () => {
    const started = await startChapterJob({ title: 'Family basics', trackId: 'hsk1', outline: OUTLINE });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const job = started.state;
    expect(job.status).toBe('planned');
    expect(job.chapterId).toBeDefined();

    // the chapter exists in BOTH the mirror and the node tree
    const mirror = await db.curriculumChapters.get(job.chapterId!);
    expect(mirror?.track).toBe('hsk1');
    expect(mirror?.words).toContain('爸爸');
    expect(mirror?.words).toContain('我们'); // union of all entry vocab
    const node = await db.curriculumNodes.get(job.chapterId!);
    expect(node?.nodeType).toBe('chapter');
    expect(node?.parentId).toBe('track-hsk1');

    // listChapterJobs sees it
    expect((await listChapterJobs()).map((j) => j.id)).toEqual([job.id]);

    // --- simulate a kill after ONE generated child ---
    const first = await generateNextChild(job.id);
    expect(first.ok).toBe(true);
    const afterFirst = await getChapterJob(job.id);
    expect(afterFirst?.status).toBe('partial');
    expect(afterFirst?.childLessonIds).toHaveLength(1);
    const firstId = afterFirst!.childLessonIds[0];
    const stored1 = await db.lessons.get(firstId);
    expect(stored1?.kind).toBe('curriculum');
    expect(stored1?.chapterId).toBe(job.chapterId);
    expect(stored1?.title).toBe('Family basics · Immediate family');
    expect(stored1?.targetVocab.map((v) => v.word)).toEqual(['爸爸', '妈妈', '儿子']);
    // knowledge links were derived for the stored child
    const teachEdges = await db.knowledgeEdges
      .where('[fromType+fromKey]')
      .equals(['lesson', firstId])
      .toArray();
    expect(teachEdges.filter((e) => e.relation === 'teaches' && e.toType === 'word')).toHaveLength(3);
    // history + event bookkeeping
    expect(await db.lessonGenHistory.where('lessonId').equals(firstId).count()).toBe(1);

    // --- resume: the remaining 2 entries, sequentially ---
    const resume = await resumeChapterJob(job.id);
    expect(resume.ok).toBe(true);
    expect(resume.complete).toBe(true);
    expect(resume.generated).toHaveLength(2);

    const finalState = await getChapterJob(job.id);
    expect(finalState?.status).toBe('complete');
    expect(finalState?.childLessonIds).toHaveLength(3);

    // NEVER-merge invariant: 3 distinct lesson ids, each its own bounded record
    const ids = finalState!.childLessonIds;
    expect(new Set(ids).size).toBe(3);
    const rows = await db.lessons.bulkGet(ids);
    expect(rows.every((r) => r?.id && ids.includes(r.id))).toBe(true);
    for (const row of rows) {
      expect(row).toBeDefined();
      if (!row) continue;
      expect(row.chapterId).toBe(job.chapterId);
      expect(row.blocks.length).toBeGreaterThanOrEqual(4); // core + vocab + exercises + recap
      expect(row.blocks.length).toBeLessThanOrEqual(12); // never a merged blob
      expect(row.kind).toBe('curriculum');
      // every child validates against the V1 lesson schema
      expect(lessonSchema.safeParse(row).success).toBe(true);
      // every child has its own exercises (not shared, not merged)
      expect(row.blocks.some((b) => b.type === 'exercise')).toBe(true);
    }
    // titles carry the distinct outline entry names
    expect(rows.map((r) => r?.title).sort()).toEqual([
      'Family basics · Friends and teachers',
      'Family basics · Immediate family',
      'Family basics · Places and studying',
    ]);

    // generation history: one row per child lesson, all anchored to the chapter
    const history = await db.lessonGenHistory.where('chapterId').equals(job.chapterId!).toArray();
    expect(history).toHaveLength(3);
    expect(new Set(history.map((h) => h.lessonId)).size).toBe(3);
    expect(history.every((h) => h.contentFingerprint && h.contentFingerprint.length === 16)).toBe(true);
    expect(new Set(history.map((h) => h.contentFingerprint)).size).toBe(3); // different content

    // events: exactly one LessonGenerated per generated child
    const events = await db.events.where('type').equals('LessonGenerated').toArray();
    expect(events).toHaveLength(3);
    expect(new Set(events.map((e) => (e.type === 'LessonGenerated' ? e.lessonId : ''))).size).toBe(3);

    // generating again is a no-op done
    const done = await generateNextChild(job.id);
    expect(done.ok).toBe(true);
    if (done.ok) {
      expect(done.done).toBe(true);
      expect(done.lessonId).toBeUndefined();
    }
    expect(await db.lessons.count()).toBe(3);
  });

  it('fails honestly when an entry has no dictionary-backed words, and the job records the error', async () => {
    const started = await startChapterJob({
      title: 'Impossible chapter',
      trackId: 'hsk1',
      outline: [{ title: 'Ghost words', summary: '', objectives: [], targetVocab: ['不存在的词'], grammarStructures: [] }],
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const out = await generateNextChild(started.state.id);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.issues[0]).toContain('failed');
    const state = await getChapterJob(started.state.id);
    expect(state?.status).toBe('failed');
    expect(state?.error).toContain('dictionary entries');
    // nothing was stored
    expect(await db.lessons.count()).toBe(0);
  });

  it('mode B: a given chapterId gains one new section per outline entry', async () => {
    await ensureCurriculumSeeded();
    await ensureDefaultPaths();
    const started = await startChapterJob({
      title: 'Expand hsk1-ch01',
      chapterId: 'hsk1-ch01',
      outline: OUTLINE.slice(0, 2),
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const job = started.state;
    expect(job.chapterId).toBe('hsk1-ch01');
    expect(job.sectionIds).toHaveLength(2);
    const sectionNode = await db.curriculumNodes.get(job.sectionIds![0]);
    expect(sectionNode?.nodeType).toBe('section');
    expect(sectionNode?.parentId).toBe('hsk1-ch01');
    expect(sectionNode?.title).toBe('Immediate family');

    const resume = await resumeChapterJob(job.id);
    expect(resume.ok).toBe(true);
    expect(resume.complete).toBe(true);
    expect(resume.generated).toHaveLength(2);

    const child1 = await db.lessons.where('sectionId').equals(job.sectionIds![0]).toArray();
    const child2 = await db.lessons.where('sectionId').equals(job.sectionIds![1]).toArray();
    expect(child1).toHaveLength(1);
    expect(child2).toHaveLength(1);
    expect(child1[0].chapterId).toBe('hsk1-ch01');
    expect(child1[0].id).not.toBe(child2[0].id); // separate records even in mode B
  });

  it('refuses to start without a track or chapter anchor, or with an empty outline', async () => {
    const noAnchor = await startChapterJob({ title: 'Floating', outline: OUTLINE });
    expect(noAnchor.ok).toBe(false);
    if (noAnchor.ok) return;
    expect(noAnchor.issues[0]).toContain('trackId');

    const noOutline = await startChapterJob({ title: 'Empty', trackId: 'hsk1', outline: [] });
    expect(noOutline.ok).toBe(false);

    const unknownChapter = await startChapterJob({ title: 'Ghost', chapterId: 'no-such', outline: OUTLINE });
    expect(unknownChapter.ok).toBe(false);
  });
});
