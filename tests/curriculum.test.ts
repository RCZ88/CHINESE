/**
 * Curriculum catalogue tests (WS-2, repair §3).
 *
 * Fake-IndexedDB world: db.hskWords holds a synthetic band of 30 HSK-1 words,
 * db.dictionaryWords minimal CC-CEDICT-shaped entries (the builder skips
 * dictionary-less words, so entries are required), db.examples a few Tatoeba
 * pairs. charMeta/charGraphics stay empty — the character plate degrades
 * honestly without them.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  buildStaticLesson,
  chapterProgress,
  createVariation,
  duplicateLesson,
  editLessonDraft,
  ensureCurriculumSeeded,
  generateFromGrammar,
  generatePracticeLesson,
  listTracks,
} from '@/lib/curriculum/catalogue';
import { assertNotDuplicate } from '@/lib/curriculum/dedupe';
import { SEPARABLE_VERBS } from '@/lib/curriculum/pedagogy';
import { LESSON_GEN_SPEC_VERSION } from '@/lib/lessons/genspec';
import type { DictionaryWord, HskWord } from '@/lib/domain/types';

/** 30 synthetic HSK-1 words (real headwords, real numbered pinyin). */
const BAND1: [string, string][] = [
  ['我', 'wo3'], ['你', 'ni3'], ['他', 'ta1'], ['她', 'ta1'], ['我们', 'wo3 men5'],
  ['你们', 'ni3 men5'], ['他们', 'ta1 men5'], ['中国', 'Zhong1 guo2'], ['人', 'ren2'], ['朋友', 'peng2 you5'],
  ['学生', 'xue2 sheng1'], ['老师', 'lao3 shi1'], ['学校', 'xue2 xiao4'], ['家', 'jia1'], ['爸爸', 'ba4 ba5'],
  ['妈妈', 'ma1 ma1'], ['儿子', 'er2 zi5'], ['女儿', 'nv3 er2'], ['上午', 'shang4 wu3'], ['下午', 'xia4 wu3'],
  ['晚上', 'wan3 shang4'], ['时候', 'shi2 hou4'], ['年', 'nian2'], ['月', 'yue4'], ['日', 'ri4'],
  ['星期', 'xing1 qi2'], ['今天', 'jin1 tian1'], ['明天', 'ming2 tian1'], ['昨天', 'zuo2 tian1'], ['现在', 'xian4 zai4'],
];

/** Pedagogy-module vocabulary that must resolve in the dictionary for grammar lessons. */
const GRAMMAR_WORDS: [string, string, string][] = [
  ['帮忙', 'bang1 mang2', 'to help; do a favor'],
  ['帮助', 'bang1 zhu4', 'to help (plain transitive)'],
  ['学', 'xue2', 'to learn'],
  ['汉字', 'han4 zi4', 'Chinese character'],
];

function dictionaryRows(): DictionaryWord[] {
  return [
    ...BAND1.map(([s, p]) => ({ s, r: [{ p, d: [`sense of ${s}`] }], h: 1 }) satisfies DictionaryWord),
    ...GRAMMAR_WORDS.map(([s, p, d]) => ({ s, r: [{ p, d: [d] }], h: 4 }) satisfies DictionaryWord),
  ];
}

beforeEach(async () => {
  await Promise.all([
    db.hskWords.clear(),
    db.dictionaryWords.clear(),
    db.examples.clear(),
    db.curriculumChapters.clear(),
    db.lessonGenHistory.clear(),
    db.lessons.clear(),
    db.meta.clear(),
    db.events.clear(),
    db.learnerItems.clear(),
    db.lessonProgress.clear(),
  ]);
  await db.hskWords.bulkPut(
    BAND1.map(([word, pinyin]) => ({ word, band: 1, pinyin }) satisfies HskWord),
  );
  await db.dictionaryWords.bulkPut(dictionaryRows());
  await db.examples.bulkPut([
    { word: '我', pairs: [['我是学生。', 'I am a student.'], ['我朋友在学校。', 'My friend is at school.']] },
    { word: '学生', pairs: [['学生在中国学习。', 'Students study in China.']] },
    { word: '今天', pairs: [['今天星期一。', 'Today is Monday.']] },
    { word: '帮忙', pairs: [['你能帮我个忙吗？', 'Can you do me a favor?']] },
    { word: '学校', pairs: [['他的学校很大。', 'His school is very big.']] },
  ]);
});

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

describe('ensureCurriculumSeeded', () => {
  it('is idempotent — two calls yield the same chapters, no duplicates', async () => {
    const first = await ensureCurriculumSeeded();
    // hsk1-ch01 (24 words) + hsk1-ch02 (6 words) + 2 curated grammar chapters
    expect(first.chapters).toBe(4);
    const second = await ensureCurriculumSeeded();
    expect(second.chapters).toBe(4);
    expect(second.seeded).toBe(false); // second call hit the signature guard

    const rows = await db.curriculumChapters.toArray();
    expect(rows.length).toBe(4);
    expect(new Set(rows.map((r) => r.id)).size).toBe(4);
    expect(rows.map((r) => r.id).sort()).toEqual(['grammar-compare-01', 'grammar-sepverbs-01', 'hsk1-ch01', 'hsk1-ch02']);

    const ch01 = await db.curriculumChapters.get('hsk1-ch01');
    expect(ch01?.words.length).toBe(24);
    expect(ch01?.track).toBe('hsk1');
    expect(ch01?.curated).toBe(false);
    expect(ch01?.plannedLessons).toBe(3); // ceil(24/10)
    const ch02 = await db.curriculumChapters.get('hsk1-ch02');
    expect(ch02?.words.length).toBe(6);
    expect(ch02?.plannedLessons).toBe(1); // max(1, ceil(6/10))
    const curated = await db.curriculumChapters.get('grammar-sepverbs-01');
    expect(curated?.curated).toBe(true);
    expect(curated?.words).toContain('帮忙');
  });

  it('lists tracks hsk-first with chapter counts', async () => {
    await ensureCurriculumSeeded();
    const tracks = await listTracks();
    expect(tracks.map((t) => t.track)).toEqual(['hsk1', 'grammar-structures']);
    expect(tracks.find((t) => t.track === 'hsk1')?.chapters).toBe(2);
    expect(tracks.find((t) => t.track === 'grammar-structures')?.chapters).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Rotation-aware practice generation
// ---------------------------------------------------------------------------

describe('generatePracticeLesson rotation', () => {
  it('successive chapters lessons use disjoint target slices and record history + events', async () => {
    await ensureCurriculumSeeded();
    const l1 = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(l1.ok).toBe(true);
    if (!l1.ok) return;
    expect(l1.targets.length).toBe(10);
    const row1 = await db.lessons.get(l1.lessonId);
    expect(row1?.kind).toBe('practice');
    expect(row1?.chapterId).toBe('hsk1-ch01');
    expect(row1?.version).toBe(1);
    expect(row1?.promptVersion).toBe(LESSON_GEN_SPEC_VERSION);

    const l2 = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(l2.ok).toBe(true);
    if (!l2.ok) return;
    expect(l2.targets.length).toBe(10);
    // rotation: disjoint slices
    const t1 = new Set(l1.targets);
    expect(l2.targets.every((w) => !t1.has(w))).toBe(true);

    // progress + history bookkeeping
    const prog = await chapterProgress('hsk1-ch01');
    expect(prog.lessonsGenerated).toBe(2);
    expect(prog.coverage).toBe(20 / 24);
    const hist = await db.lessonGenHistory.where('chapterId').equals('hsk1-ch01').toArray();
    expect(hist.length).toBe(2);
    expect(hist.every((h) => h.contentFingerprint && h.contentFingerprint.length === 16)).toBe(true);
    expect(new Set(hist.map((h) => h.contentFingerprint)).size).toBe(2); // different content ⇒ different fingerprints
    const events = await db.events.where('type').equals('LessonGenerated').toArray();
    expect(events.length).toBe(2);
  });

  it('wraps to the OLDEST-taught words after exhaustion — and dedupe blocks the wrapped copy unless overridden', async () => {
    await ensureCurriculumSeeded();
    const l1 = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    const l2 = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(l1.ok && l2.ok).toBe(true);
    if (!(l1.ok && l2.ok)) return;
    // third call: 4 fresh words remain (>= 4) — still disjoint from both
    const l3 = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(l3.ok).toBe(true);
    if (!l3.ok) return;
    const taught = new Set([...l1.targets, ...l2.targets]);
    expect(l3.targets.every((w) => !taught.has(w))).toBe(true);
    expect(l3.targets.length).toBe(4); // the remaining 4 words of the 24-word chapter
    expect((await chapterProgress('hsk1-ch01')).coverage).toBe(1);

    // fourth call: nothing fresh remains (< 4) → wrap to the OLDEST-taught words;
    // that is materially identical to lesson 1 → the save is BLOCKED
    const l4 = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(l4.ok).toBe(false);
    if (l4.ok) return;
    expect(l4.duplicate).toBeDefined();
    expect(l4.issues[0]).toContain('materially identical');
    // nothing was stored and no history row was written by the blocked attempt
    expect(await db.lessons.count()).toBe(3);
    expect(await db.lessonGenHistory.where('chapterId').equals('hsk1-ch01').count()).toBe(3);

    // explicit override stores the wrapped lesson with the oldest slice
    const l4b = await generatePracticeLesson({ chapterId: 'hsk1-ch01', force: true });
    expect(l4b.ok).toBe(true);
    if (!l4b.ok) return;
    expect([...new Set(l4b.targets)].sort()).toEqual([...l1.targets].sort());
  });

  it('weak-words path is honest when empty and rotation-aware when present', async () => {
    const empty = await generatePracticeLesson();
    expect(empty.ok).toBe(false);
    if (empty.ok) return;
    expect(empty.issues[0]).toBe('NO_WEAK_WORDS');

    const at = { state: 'learning' as const, updatedAt: 1, updatedBy: 'manual-override' as const };
    await db.learnerItems.bulkPut([
      { id: 'li1', type: 'word', key: '学生', hsk: 1, createdAt: 1, updatedAt: 1, sources: [], dimensions: { overall: at } },
      { id: 'li2', type: 'word', key: '老师', hsk: 1, createdAt: 1, updatedAt: 2, sources: [], dimensions: { overall: at } },
      { id: 'li3', type: 'word', key: '朋友', hsk: 1, createdAt: 1, updatedAt: 3, sources: [], dimensions: { overall: at } },
    ]);
    const out = await generatePracticeLesson();
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.targets.sort()).toEqual(['朋友', '学生', '老师'].sort());
    expect(out.targets.every((w) => BAND1.some(([s]) => s === w))).toBe(true);
    // globally recorded → the next weak-words lesson skips these words
    const again = await generatePracticeLesson();
    expect(again.ok).toBe(false); // all weak words were just taught → nothing fresh
  });
});

// ---------------------------------------------------------------------------
// Deterministic static lessons
// ---------------------------------------------------------------------------

describe('buildStaticLesson determinism', () => {
  it('rebuilds byte-identical targets + blocks and keeps a single history row', async () => {
    await ensureCurriculumSeeded();
    const a = await buildStaticLesson('hsk1-ch01');
    expect(a.ok).toBe(true);
    const first = await db.lessons.get('ch_hsk1-ch01_l01');
    expect(first?.id).toBe('ch_hsk1-ch01_l01');
    expect(first?.kind).toBe('curriculum');
    expect(first?.chapterId).toBe('hsk1-ch01');
    expect(first?.targetVocab.length).toBe(10);

    const b = await buildStaticLesson('hsk1-ch01');
    expect(b.ok).toBe(true);
    const second = await db.lessons.get('ch_hsk1-ch01_l01');
    expect(JSON.stringify({ t: first?.targetVocab, b: first?.blocks })).toBe(
      JSON.stringify({ t: second?.targetVocab, b: second?.blocks }),
    );
    expect(await db.lessons.count()).toBe(1); // same stable id — one row, never a second

    // exactly ONE history row for the stable id (rebuilds replace, never accumulate)
    expect(await db.lessonGenHistory.where('lessonId').equals('ch_hsk1-ch01_l01').count()).toBe(1);
    // first build logged exactly one LessonGenerated event (a rebuild is not a new generation)
    const evts = await db.events.where('type').equals('LessonGenerated').toArray();
    expect(evts.length).toBe(1);

    const prog = await chapterProgress('hsk1-ch01');
    expect(prog.lessonsGenerated).toBe(1);
    expect(prog.coverage).toBe(10 / 24);
  });

  it('static then practice do not overlap: rotation skips the static slice', async () => {
    await ensureCurriculumSeeded();
    const stat = await buildStaticLesson('hsk1-ch01');
    expect(stat.ok).toBe(true);
    const prac = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(prac.ok).toBe(true);
    if (!(stat.ok && prac.ok)) return;
    const staticWords = new Set(stat.targets);
    expect(prac.targets.every((w) => !staticWords.has(w))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Duplicate detection
// ---------------------------------------------------------------------------

describe('assertNotDuplicate', () => {
  it('flags a near-copy (same targets, different title) with reasons; passes a genuinely different lesson', async () => {
    await ensureCurriculumSeeded();
    const out = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const stored = await db.lessons.get(out.lessonId);
    expect(stored).toBeDefined();
    if (!stored) return;

    const nearCopy = { ...stored, id: 'near_copy_1', title: 'A completely different title' };
    const verdict = await assertNotDuplicate(nearCopy);
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.duplicate.reasons.length).toBeGreaterThan(0);
    expect(verdict.duplicate.sharedTargets).toBe(10);
    expect(verdict.message).toContain('materially identical');
    expect(verdict.message).toContain('targets overlap 10/10');

    // genuinely different: disjoint targets + different grammar refs → ok
    const different = {
      title: 'Separable verbs — focused lesson',
      targetVocab: [
        { word: '帮忙', pinyin: 'bāngmáng', meaning: 'to help; do a favor' },
        { word: '帮助', pinyin: 'bāngzhù', meaning: 'to help (plain transitive)' },
        { word: '学', pinyin: 'xué', meaning: 'to learn' },
        { word: '汉字', pinyin: 'Hànzì', meaning: 'Chinese character' },
      ],
      grammarRefs: ['separable-verbs'],
    };
    const okVerdict = await assertNotDuplicate(different);
    expect(okVerdict.ok).toBe(true);

    // the next disjoint slice of the same chapter also passes — and a stored
    // lesson can be re-checked without matching its own row
    const other = await generatePracticeLesson({ chapterId: 'hsk1-ch01' });
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    const otherRow = await db.lessons.get(other.lessonId);
    expect(otherRow).toBeDefined();
    if (!otherRow) return;
    const overlap = otherRow.targetVocab.filter((v) => stored.targetVocab.some((s) => s.word === v.word));
    expect(overlap.length).toBe(0);
    const selfExcluded = await assertNotDuplicate(otherRow, { excludeLessonId: other.lessonId });
    expect(selfExcluded.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Editing + duplication identity
// ---------------------------------------------------------------------------

describe('editLessonDraft + duplicateLesson + createVariation', () => {
  it('editLessonDraft bumps the version and does NOT touch a second lesson', async () => {
    await ensureCurriculumSeeded();
    const a = await buildStaticLesson('hsk1-ch01');
    const b = await buildStaticLesson('hsk1-ch02');
    expect(a.ok && b.ok).toBe(true);
    const beforeA = await db.lessons.get('ch_hsk1-ch01_l01');
    const beforeB = await db.lessons.get('ch_hsk1-ch02_l01');
    expect(beforeA && beforeB).toBeDefined();
    if (!beforeA || !beforeB) return;
    const blocksB = JSON.stringify(beforeB.blocks);

    const edit = await editLessonDraft('ch_hsk1-ch01_l01', {
      title: 'Edited title',
      objectives: ['New objective'],
    });
    expect(edit.ok).toBe(true);
    if (!edit.ok) return;
    expect(edit.version).toBe(2);

    const afterA = await db.lessons.get('ch_hsk1-ch01_l01');
    const afterB = await db.lessons.get('ch_hsk1-ch02_l01');
    expect(afterA?.title).toBe('Edited title');
    expect(afterA?.objectives).toEqual(['New objective']);
    expect(afterA?.version).toBe(2);
    expect(afterA?.blocks.length).toBe(beforeA.blocks.length); // untouched fields survive
    // the second lesson is byte-identical and still v1
    expect(JSON.stringify(afterB?.blocks)).toBe(blocksB);
    expect(afterB?.version ?? 1).toBe(1);
    expect(afterB?.title).toBe(beforeB.title);

    // an invalid patch is refused and stores nothing
    const bad = await editLessonDraft('ch_hsk1-ch01_l01', { objectives: [] });
    expect(bad.ok).toBe(false);
    expect((await db.lessons.get('ch_hsk1-ch01_l01'))?.objectives).toEqual(['New objective']);
  });

  it('duplicateLesson deep-copies into a NEW practice row linked via variationOf', async () => {
    await ensureCurriculumSeeded();
    const stat = await buildStaticLesson('hsk1-ch01');
    expect(stat.ok).toBe(true);
    const base = await db.lessons.get('ch_hsk1-ch01_l01');
    expect(base).toBeDefined();
    if (!base || !stat.ok) return;
    const dup = await duplicateLesson('ch_hsk1-ch01_l01');
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.lessonId).toMatch(/^cp_/);
    const copy = await db.lessons.get(dup.lessonId);
    expect(copy?.kind).toBe('practice');
    expect(copy?.variationOf).toBe('ch_hsk1-ch01_l01');
    expect(copy?.targetVocab.length).toBe(base.targetVocab.length);
    expect(JSON.stringify(copy?.blocks)).toBe(JSON.stringify(base.blocks));
    // the base row is untouched
    expect(await db.lessons.get('ch_hsk1-ch01_l01')).toEqual(base);
  });

  it('createVariation picks the next untaught slice; refuses an identical wrap', async () => {
    await ensureCurriculumSeeded();
    // static lesson on the small chapter teaches all 6 words → a variation of it
    // would wrap back to the identical slice → refused with the honest reason
    const stat = await buildStaticLesson('hsk1-ch02');
    expect(stat.ok).toBe(true);
    const refusal = await createVariation('ch_hsk1-ch02_l01');
    expect(refusal.ok).toBe(false);
    if (refusal.ok) return;
    expect(refusal.issues[0]).toBe('next slice identical — edit or duplicate instead');

    // on the big chapter the variation is the next untaught slice: a NEW row
    // with variationOf set, original untouched
    const base = await buildStaticLesson('hsk1-ch01');
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const variation = await createVariation('ch_hsk1-ch01_l01');
    expect(variation.ok).toBe(true);
    if (!variation.ok) return;
    const row = await db.lessons.get(variation.lessonId);
    expect(row?.kind).toBe('practice');
    expect(row?.variationOf).toBe('ch_hsk1-ch01_l01');
    expect(row?.chapterId).toBe('hsk1-ch01');
    const baseWords = new Set(base.targets);
    expect(variation.targets.every((w) => !baseWords.has(w))).toBe(true);
    // the base lesson row itself is untouched by the variation
    expect((await db.lessons.get('ch_hsk1-ch01_l01'))?.version ?? 1).toBe(1);
    expect((await db.lessons.get('ch_hsk1-ch01_l01'))?.targetVocab.length).toBe(base.targets.length);
  });
});

// ---------------------------------------------------------------------------
// Grammar generation from the pedagogy module
// ---------------------------------------------------------------------------

describe('generateFromGrammar', () => {
  it('builds a practice lesson from SEPARABLE_VERBS words + pattern example words', async () => {
    await ensureCurriculumSeeded();
    const out = await generateFromGrammar(['separable-verbs', 'G-dui-laishuo']);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const row = await db.lessons.get(out.lessonId);
    expect(row).toBeDefined();
    if (!row) return;
    expect(row.kind).toBe('practice');
    expect(row.grammarRefs).toEqual(['separable-verbs', 'G-dui-laishuo']);
    // separable-verb vocabulary from the module (works with the single exemplar)
    expect(row.targetVocab.map((v) => v.word)).toContain(SEPARABLE_VERBS[0].word);
    // pattern example words resolved through the dictionary
    const words = row.targetVocab.map((v) => v.word);
    expect(words.some((w) => ['我', '学', '汉字'].includes(w))).toBe(true);
    // pedagogy plates from the module (formula and/or contrast table)
    expect(row.blocks.some((b) => b.type === 'word-order-formula' || b.type === 'contrast-table')).toBe(true);
    // history + event recorded for the grammar generation
    expect(await db.lessonGenHistory.where('lessonId').equals(out.lessonId).count()).toBe(1);
    const evts = await db.events.where('type').equals('LessonGenerated').toArray();
    expect(evts.length).toBe(1);
    expect(evts[0]?.type === 'LessonGenerated' ? evts[0].grammarRefs : undefined).toEqual([
      'separable-verbs',
      'G-dui-laishuo',
    ]);
  });

  it('refuses with no pattern ids and tops up a thin pattern pool with separable verbs', async () => {
    await ensureCurriculumSeeded();
    const none = await generateFromGrammar([]);
    expect(none.ok).toBe(false);
    if (none.ok) return;
    expect(none.issues[0]).toBe('No grammar pattern ids given.');
    // a thin pattern pool still builds honestly: the separable-verb module
    // vocabulary tops it up (works with the single exemplar entry)
    const thin = await generateFromGrammar(['G-dui-laishuo']);
    expect(thin.ok).toBe(true);
    if (!thin.ok) return;
    const row = await db.lessons.get(thin.lessonId);
    expect(row?.targetVocab.map((v) => v.word)).toContain('帮忙');
  });
});
