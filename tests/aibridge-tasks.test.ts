/**
 * AIBridge task-registry tests (structure-formula pass).
 *
 * Covers the five new AI tasks end-to-end at the lib level:
 *  - each new Zod result schema: valid sample passes, malformed fails with issues
 *  - TASK_SCHEMAS registration + JSON-contract parity (Mode A/B/C share one contract)
 *  - diffForTask summaries keep the deletions-ALWAYS-empty guardrail
 *  - lesson prompt (manual compile) embeds the DO-NOT-RETEACH exclusion list
 *    content AND the structure-first requirement text
 *  - lessonSchema accepts segments/slots/spans/pinyinSpans/enSpans + pedagogy;
 *    a legacy lesson (no new fields) still validates (backward compat)
 *  - validateLessonArtifact returns friendly bracket-style issues
 *  - stage → apply → 1-click undo roundtrips for the new apply paths
 *    (meta swaps, note-body additive appends, draft lesson rows)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  passageAnalysisSchema,
  wordEnrichmentSchema,
  hskAssignmentSchema,
  notesOrganizeSchema,
  noteLessonSchema,
  TASK_SCHEMAS,
  parseTaskArtifact,
  jsonContractFor,
  diffForTask,
  compileBridgePrompt,
} from '@/lib/aibridge/tasks';
import { compileManualPrompt, stageManualPasted, stageValidated, applyChangeset, undoBatch } from '@/lib/aibridge/bridge';
import { STRUCTURE_FORMULA_TASKS } from '@/lib/aibridge/types';
import { lessonSchema, validateLessonArtifact } from '@/lib/lessons/schema';
import { buildGenerationSpec, STRUCTURE_FIRST_MARKER, DO_NOT_RETEACH_MARKER } from '@/lib/lessons/genspec';
import type { LessonRow, NoteRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Minimal-but-valid legacy lesson (NO new structure-formula fields). */
const LEGACY_LESSON = {
  id: 'lesson_legacy_1',
  schemaVersion: 1,
  title: 'Connectors 101',
  level: 'HSK 2',
  source: 'ai-generated',
  objectives: ['Use 虽然…但是'],
  prerequisites: [],
  targetVocab: [{ word: '虽然', pinyin: 'sui1 ran2', meaning: 'although' }],
  grammarRefs: [],
  blocks: [
    { type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'Contrast pairs.' },
    {
      type: 'exercise',
      id: 'b2',
      exercise: {
        kind: 'mcq',
        id: 'e1',
        prompt: 'Pick the connector',
        options: ['虽然', '因为', '而且'],
        answerIndex: 0,
        explanation: '虽然 = although.',
        dimension: 'grammar',
      },
    },
  ],
  createdAt: 1,
  updatedAt: 1,
} as const;

/** Lesson with the FULL structure-formula field set (segments/slots/spans/pedagogy). */
const STRUCTURE_LESSON = {
  ...LEGACY_LESSON,
  id: 'lesson_structure_1',
  title: '对…来说 — from whose standpoint',
  pedagogy: {
    coreIntuition: '对…来说 marks WHOSE standpoint a judgement holds from — the stance-holder is not the subject of the sentence.',
    focusStructure: '对…来说',
  },
  grammarRefs: ['对…来说 frame'],
  blocks: [
    {
      type: 'word-order-formula',
      id: 'sf1',
      title: '对…来说 formula',
      formula: '对 + [Slot A: stance-holder] + 来说 + [Slot B: comment]',
      explanation: 'The frame sets the standpoint; the comment is judged from it.',
      segments: [
        { text: '对', role: 'frame', label: 'frame opener' },
        { text: '我', role: 'slotA', label: 'stance-holder' },
        { text: '来说', role: 'frame', label: 'frame closer' },
        { text: '汉语很有意思。', role: 'slotB', label: 'comment' },
      ],
      slots: [
        { role: 'slotA', label: 'Stance-holder (person/topic)' },
        { role: 'slotB', label: 'Comment / judgement' },
      ],
    },
    {
      type: 'examples',
      id: 'sf2',
      title: 'Annotated real usage',
      items: [
        {
          hanzi: '对我来说，汉语很有意思。',
          pinyin: 'duì wǒ lái shuō, hàn yǔ hěn yǒu yìsi.',
          translation: 'For me, Chinese is really interesting.',
          spans: [
            { start: 0, end: 1, role: 'frame', label: '对' },
            { start: 1, end: 2, role: 'slotA', label: '我' },
            { start: 2, end: 4, role: 'frame', label: '来说' },
            { start: 5, end: 12, role: 'slotB', label: '汉语很有意思。' },
          ],
          pinyinSpans: [
            { start: 0, end: 3, role: 'frame' },
            { start: 4, end: 6, role: 'slotA' },
          ],
          enSpans: [
            { start: 0, end: 6, role: 'slotA' },
            { start: 8, end: 38, role: 'slotB' },
          ],
        },
      ],
    },
    {
      type: 'dialogue',
      id: 'sf3',
      title: 'Same structure, different vocabularies',
      lines: [
        {
          speaker: 'A',
          hanzi: '对我来说，汉语很难。',
          pinyin: 'duì wǒ lái shuō, hàn yǔ hěn nán.',
          translation: 'For me, Chinese is hard.',
          spans: [{ start: 0, end: 1, role: 'frame', label: '对' }],
        },
        {
          speaker: 'B',
          hanzi: '对老师来说，这门课很容易。',
          pinyin: 'duì lǎoshī lái shuō, zhè mén kè hěn róngyì.',
          translation: 'For the teacher, this course is easy.',
        },
      ],
    },
    {
      type: 'contrast-table',
      id: 'sf4',
      title: '❌ Learner error vs ✅ Natural native Chinese',
      columns: ['❌ error', '✅ natural'],
      rows: [
        ['我帮忙了他。', '我帮了他一个忙。'],
        { left: '对我来说很难', right: '对我来说，很难', why: 'a comma breath after the frame is the native rhythm' },
      ],
    },
    ...LEGACY_LESSON.blocks,
  ],
};

const VALID_PASSAGE_ANALYSIS = {
  passageId: 'psg_1',
  sentenceTranslations: [{ zh: '对我来说，汉语很有意思。', en: 'For me, Chinese is really interesting.' }],
  grammarStructures: [
    {
      pattern: '对…来说',
      spans: [{ start: 0, end: 4 }],
      explanation: 'perspective frame: the comment holds from the stance-holder’s standpoint',
    },
  ],
  vocabNotes: [{ word: '意思', note: '有意思 = interesting; 意思 never counts alone as a predicate' }],
};

const VALID_WORD_ENRICHMENT = {
  word: '帮忙',
  usageGuide:
    '帮忙 is a separable verb-object compound: aspects and measure phrases sit between 帮 and 忙 (帮个忙 / 帮了他一个忙). It takes no direct object — the beneficiary goes after 帮.',
  synonymComparison: {
    focus: '帮忙 vs 帮助',
    pairs: [{ a: '帮忙', b: '帮助', whenToUse: '帮忙 separates and stays colloquial; 帮助 is a plain transitive verb and can take abstract objects' }],
  },
  collocations: ['帮个忙 (do a small favor)', '帮大忙 (be a big help)'],
  commonMistakes: [
    { wrong: '我帮忙了他。', right: '我帮了他一个忙。', why: '了 belongs between the verb half and the object half' },
  ],
  personalizedExamples: [
    { zh: '你能帮我个忙吗？', pinyin: 'néng bāng wǒ ge máng ma?', en: 'Can you do me a favor?' },
  ],
};

const VALID_HSK_ASSIGNMENT = {
  hskLevel: 3,
  unitTopic: '对…来说 perspective frame',
  rationale: 'L1 coverage 62% but only 14% mastered; 对…来说 unattempted in graded work while recent reader sightings show it twice.',
  structures: [
    { pattern: '对…来说', note: 'frame: 对 + stance-holder + 来说 + comment' },
    { pattern: '更 + adj', note: 'degree upgrade inside the comment slot' },
  ],
  vocabulary: [
    { word: '来说', pinyin: 'láishuō', meaning: 'as far as … is concerned' },
    { word: '难', pinyin: 'nán', meaning: 'difficult' },
    { word: '容易', pinyin: 'róngyì', meaning: 'easy' },
    { word: '重要', pinyin: 'zhòngyào', meaning: 'important' },
    { word: '标准', pinyin: 'biāozhǔn', meaning: 'standard' },
    { word: '普通话', pinyin: 'pǔtōnghuà', meaning: 'Mandarin' },
  ],
  textbookRef: 'HSK标准教程3 第12课',
  lessonPlan: {
    title: '对…来说 — from whose standpoint',
    focus: 'the perspective frame across multiple vocabularies',
    outline: ['core intuition', 'formula + named slots', 'annotated examples', 'production drills'],
  },
};

const VALID_NOTES_ORGANIZE = {
  groups: [
    { name: '对-structures', description: 'perspective frames from class notes', itemKeys: ['word:对', 'grammar:对…来说'] },
    { name: 'aspect particles', itemKeys: ['grammar:着了过'] },
  ],
  noteEnrichments: [{ noteId: 'note_1', markdownAppend: '## AI enrichment\n对…来说 spans found in this note twice — see lesson 对…来说.' }],
};

beforeEach(async () => {
  await Promise.all([
    db.stagedChangesets.clear(),
    db.aiActions.clear(),
    db.lessons.clear(),
    db.meta.clear(),
    db.notes.clear(),
    db.auditEvents.clear(),
    db.learnerItems.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// 1. New task schemas — valid passes, malformed fails with issues
// ---------------------------------------------------------------------------

describe('passage-analysis schema', () => {
  it('accepts a valid artifact and defaults generatedAt to now', () => {
    const res = passageAnalysisSchema.safeParse(VALID_PASSAGE_ANALYSIS);
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.generatedAt).toBeGreaterThan(0);
  });
  it('rejects an empty sentenceTranslations list with a path-tagged issue', () => {
    const res = parseTaskArtifact('passage-analysis', { ...VALID_PASSAGE_ANALYSIS, sentenceTranslations: [] });
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('sentenceTranslations');
  });
  it('rejects a grammar structure without spans', () => {
    const bad = {
      ...VALID_PASSAGE_ANALYSIS,
      grammarStructures: [{ pattern: '对…来说', explanation: 'x' }],
    };
    const res = parseTaskArtifact('passage-analysis', bad);
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('grammarStructures');
  });
});

describe('word-enrichment schema', () => {
  it('accepts a valid artifact', () => {
    const res = wordEnrichmentSchema.safeParse(VALID_WORD_ENRICHMENT);
    expect(res.success).toBe(true);
  });
  it('rejects a missing usageGuide with a path-tagged issue', () => {
    const res = parseTaskArtifact('word-enrichment', { word: '帮忙' });
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.startsWith('usageGuide'))).toBe(true);
  });
  it('rejects commonMistakes entries missing why', () => {
    const bad = { ...VALID_WORD_ENRICHMENT, commonMistakes: [{ wrong: 'x', right: 'y' }] };
    const res = parseTaskArtifact('word-enrichment', bad);
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('commonMistakes');
  });
});

describe('hsk-assignment schema', () => {
  it('accepts a valid assignment with lessonPlan', () => {
    const res = hskAssignmentSchema.safeParse(VALID_HSK_ASSIGNMENT);
    expect(res.success).toBe(true);
  });
  it('accepts an assignment carrying a FULL lesson instead', () => {
    const res = hskAssignmentSchema.safeParse({ ...VALID_HSK_ASSIGNMENT, lessonPlan: undefined, lesson: LEGACY_LESSON });
    expect(res.success).toBe(true);
  });
  it('rejects neither-lesson-nor-lessonPlan with a friendly custom issue', () => {
    const bad = { ...VALID_HSK_ASSIGNMENT, lessonPlan: undefined };
    const res = parseTaskArtifact('hsk-assignment', bad);
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('lesson');
    expect(res.issues.join('\n')).toContain('at least one');
  });
  it('rejects vocabulary below the 6-word floor and hskLevel out of range', () => {
    const bad = { ...VALID_HSK_ASSIGNMENT, vocabulary: [{ word: '来说' }], hskLevel: 12 };
    const res = parseTaskArtifact('hsk-assignment', bad);
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('vocabulary');
    expect(res.issues.join('\n')).toContain('hskLevel');
  });
});

describe('notes-organize schema', () => {
  it('accepts a valid organization', () => {
    const res = notesOrganizeSchema.safeParse(VALID_NOTES_ORGANIZE);
    expect(res.success).toBe(true);
  });
  it('rejects an empty groups list', () => {
    const res = parseTaskArtifact('notes-organize', { groups: [] });
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('groups');
  });
  it('rejects enrichment entries missing markdownAppend', () => {
    const bad = { ...VALID_NOTES_ORGANIZE, noteEnrichments: [{ noteId: 'note_1' }] };
    const res = parseTaskArtifact('notes-organize', bad);
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('noteEnrichments');
  });
});

describe('note-lesson schema', () => {
  it('is the lesson contract and accepts a full lesson built from notes', () => {
    expect(noteLessonSchema).toBe(lessonSchema);
    const res = parseTaskArtifact('note-lesson', LEGACY_LESSON);
    expect(res.ok).toBe(true);
  });
  it('rejects a malformed lesson with issues', () => {
    const res = parseTaskArtifact('note-lesson', { id: 'x' });
    expect(res.ok).toBe(false);
    expect(res.issues.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Registry + contract parity (all three transports share these)
// ---------------------------------------------------------------------------

describe('task registry (structure-formula tasks)', () => {
  it('registers all five new tasks with their schemas', () => {
    expect(TASK_SCHEMAS['passage-analysis']).toBe(passageAnalysisSchema);
    expect(TASK_SCHEMAS['word-enrichment']).toBe(wordEnrichmentSchema);
    expect(TASK_SCHEMAS['hsk-assignment']).toBe(hskAssignmentSchema);
    expect(TASK_SCHEMAS['notes-organize']).toBe(notesOrganizeSchema);
    expect(TASK_SCHEMAS['note-lesson']).toBe(noteLessonSchema);
  });

  it('exports the five task names as the STRUCTURE_FORMULA_TASKS contract', () => {
    expect([...STRUCTURE_FORMULA_TASKS]).toEqual([
      'passage-analysis',
      'word-enrichment',
      'hsk-assignment',
      'notes-organize',
      'note-lesson',
    ]);
  });

  it('names every key field of each new task JSON contract (parity)', () => {
    const pa = jsonContractFor('passage-analysis');
    for (const f of ['sentenceTranslations', 'grammarStructures', 'spans', 'explanation', 'vocabNotes', 'passageId', 'generatedAt', 'zh', 'en']) {
      expect(pa).toContain(`"${f}"`);
    }
    const we = jsonContractFor('word-enrichment');
    for (const f of ['usageGuide', 'synonymComparison', 'whenToUse', 'collocations', 'commonMistakes', 'personalizedExamples', 'wrong', 'right', 'why']) {
      expect(we).toContain(`"${f}"`);
    }
    const ha = jsonContractFor('hsk-assignment');
    for (const f of ['hskLevel', 'unitTopic', 'rationale', 'structures', 'vocabulary', 'textbookRef', 'lessonPlan', 'title', 'focus', 'outline']) {
      expect(ha).toContain(`"${f}"`);
    }
    const no = jsonContractFor('notes-organize');
    for (const f of ['groups', 'itemKeys', 'noteEnrichments', 'noteId', 'markdownAppend', 'description']) {
      expect(no).toContain(`"${f}"`);
    }
  });

  it('diffForTask renders each new task with ZERO deletions (guardrail)', () => {
    const cases: [string, unknown][] = [
      ['passage-analysis', VALID_PASSAGE_ANALYSIS],
      ['word-enrichment', VALID_WORD_ENRICHMENT],
      ['hsk-assignment', VALID_HSK_ASSIGNMENT],
      ['notes-organize', VALID_NOTES_ORGANIZE],
      ['note-lesson', LEGACY_LESSON],
    ] as const;
    for (const [task, artifact] of cases) {
      const d = diffForTask(task as never, artifact);
      expect(d.deletions).toEqual([]);
      expect(d.summary.length).toBeGreaterThan(0);
      expect(d.additions.length).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Lesson prompt — DO-NOT-RETEACH exclusion list + structure-first text
// ---------------------------------------------------------------------------

describe('lesson manual prompt carries the pedagogy contracts', () => {
  const compiled = compileManualPrompt({
    task: 'lesson',
    intent: 'Generate the next structure-first lesson',
    context: {
      version: 2,
      level: 'HSK 3',
      knownVocab: [
        { word: '帮忙', state: 'mastered' },
        { word: '虽然', state: 'familiar' },
      ],
      masteredGrammar: ['对…来说', '把-construction', '越…越…'],
      hskReadiness: 'HSK3: L1 62% covered, 14% mastered · next gap: L2',
      focus: 'connectors',
    },
  });

  it('contains the DO-NOT-RETEACH exclusion list content (mastered structures + verified-known words)', () => {
    expect(compiled.prompt).toContain('DO-NOT-RETEACH EXCLUSION LIST');
    expect(compiled.prompt).toContain('对…来说');
    expect(compiled.prompt).toContain('把-construction');
    expect(compiled.prompt).toContain('越…越…');
    expect(compiled.prompt).toContain('帮忙'); // verified-known word, never a teaching target
    expect(compiled.prompt).toContain('DO-NOT-RETEACH — already-known/mastered grammar structures');
  });

  it('contains the structure-first requirement text and the priority structure sources', () => {
    expect(compiled.prompt).toContain(STRUCTURE_FIRST_MARKER);
    expect(compiled.prompt).toContain('REUSABLE FUNCTIONAL STRUCTURES');
    expect(compiled.prompt).toContain('着'); // aspect/state particles
    expect(compiled.prompt).toContain('起来');
    expect(compiled.prompt).toContain('当…的时候');
    expect(compiled.prompt).toContain('之所以…是因为');
    expect(compiled.prompt).toContain('MANDATORY LESSON SECTIONS');
    expect(compiled.prompt).toContain('Core Linguistic Intuition');
    expect(compiled.prompt).toContain('Color-Coded Structure Formula');
    expect(compiled.prompt).toContain('EXPLICIT SPAN ALIGNMENT');
    expect(compiled.prompt).toContain(DO_NOT_RETEACH_MARKER);
  });

  it('still embeds the learner packet fields (level, readiness, known vocab states)', () => {
    expect(compiled.prompt).toContain('HSK 3');
    expect(compiled.prompt).toContain('HSK readiness');
    expect(compiled.estimatedTokens).toBeGreaterThan(100);
  });

  it('note-lesson prompts carry the same lesson contract plus the notes-source addendum', () => {
    const p = compileBridgePrompt({
      task: 'note-lesson',
      intent: 'Build a full lesson from the learner\u2019s notes',
      context: { version: 2, level: 'HSK 3', noteExcerpts: ['"对 notes" [tags: grammar] — id note_1'] },
    });
    expect(p.prompt).toContain(STRUCTURE_FIRST_MARKER);
    expect(p.prompt).toContain(DO_NOT_RETEACH_MARKER);
    expect(p.prompt).toContain('NOTES-SOURCE ADDENDUM');
  });

  it('hsk-assignment prompts are self-contained (embed the full lesson sub-contract)', () => {
    const p = compileBridgePrompt({
      task: 'hsk-assignment',
      intent: 'Decide the next HSK study step',
      context: { version: 2, level: 'HSK 3', hskReadiness: 'L1 62% covered' },
    });
    expect(p.prompt).toContain('hskLevel');
    expect(p.prompt).toContain('LESSON SUB-CONTRACT');
    expect(p.prompt).toContain('HANZI LAB LESSON GENERATION CONTRACT');
  });
});

// ---------------------------------------------------------------------------
// 4. Lesson schema — structure-formula fields + backward compat
// ---------------------------------------------------------------------------

describe('lessonSchema structure-formula extensions', () => {
  it('validates a lesson with segments/slots/spans/pinyinSpans/enSpans + pedagogy', () => {
    const res = lessonSchema.safeParse(STRUCTURE_LESSON);
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.pedagogy?.coreIntuition).toContain('standpoint');
      const formula = res.data.blocks.find((b) => b.type === 'word-order-formula');
      expect(formula && 'segments' in formula ? formula.segments?.length : 0).toBe(4);
    }
  });

  it('still validates a LEGACY lesson with none of the new fields (backward compat)', () => {
    const res = lessonSchema.safeParse(LEGACY_LESSON);
    expect(res.success).toBe(true);
    const legacyBlock = res.success ? res.data.blocks[0] : null;
    expect(legacyBlock && 'type' in legacyBlock ? legacyBlock.type : null).toBe('core-intuition');
  });

  it('rejects an invalid slot role', () => {
    const bad = {
      ...STRUCTURE_LESSON,
      blocks: [
        {
          type: 'word-order-formula',
          id: 'sf_bad',
          title: 't',
          formula: 'f',
          explanation: 'e',
          segments: [{ text: '对', role: 'slotZ' as never }],
        },
        ...STRUCTURE_LESSON.blocks.slice(1),
      ],
    };
    const res = lessonSchema.safeParse(bad);
    expect(res.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5. validateLessonArtifact — friendly issues
// ---------------------------------------------------------------------------

describe('validateLessonArtifact', () => {
  it('returns ok + the typed lesson for a valid artifact', () => {
    const out = validateLessonArtifact(LEGACY_LESSON);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.lesson.title).toBe('Connectors 101');
  });

  it('returns friendly bracket-style issues for a malformed lesson', () => {
    const bad = {
      ...STRUCTURE_LESSON,
      blocks: [
        {
          type: 'examples',
          id: 'b_bad',
          title: 't',
          items: [{ hanzi: 'x', pinyin: 'y', translation: 'z', spans: [{ start: 0, end: 'nope', role: 'frame' }] }],
        },
        ...STRUCTURE_LESSON.blocks.slice(1),
      ],
    };
    const out = validateLessonArtifact(bad);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      const spanIssue = out.issues.find((i) => i.includes('spans'));
      expect(spanIssue).toBeDefined();
      expect(spanIssue).toMatch(/blocks\[0\]\.items\[0\]\.spans\[0\]\.end: /);
      expect(out.issues.every((i) => !i.startsWith('blocks.0'))).toBe(true); // bracket style, not dot-numeric
    }
  });

  it('reports a missing required field plainly', () => {
    const out = validateLessonArtifact({ id: 'x' });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.issues.some((i) => i.includes('title') || i.includes('object'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 6. Stage → apply → undo roundtrips for the new apply paths
// ---------------------------------------------------------------------------

async function seedNote(id: string, body: string): Promise<NoteRow> {
  const note: NoteRow = {
    id,
    title: `Note ${id}`,
    body,
    tags: ['grammar'],
    createdAt: 1,
    updatedAt: 1,
  };
  await db.notes.put(note);
  return note;
}

describe('new task apply/undo roundtrips (guardrails preserved)', () => {
  it('passage-analysis: meta swap + undo restores prior (or removes when none)', async () => {
    const staged = await stageValidated('passage-analysis', VALID_PASSAGE_ANALYSIS, 'manual');
    expect(staged.ok).toBe(true);
    const applied = await applyChangeset(staged.changeset!.id);
    expect(applied.ok).toBe(true);
    const after = await db.meta.get('passageAnalysis:psg_1');
    expect(after?.value).toBeTruthy();
    const batches = await db.aiActions.toArray();
    expect(await undoBatch(batches[0].id)).toEqual({ ok: true });
    expect(await db.meta.get('passageAnalysis:psg_1')).toBeUndefined();
  });

  it('word-enrichment: meta swap keyed by word + undo', async () => {
    const staged = await stageValidated('word-enrichment', VALID_WORD_ENRICHMENT, 'api');
    expect(staged.ok).toBe(true);
    expect(await applyChangeset(staged.changeset!.id)).toMatchObject({ ok: true });
    expect(await db.meta.get('wordEnrichment:帮忙')).toBeTruthy();
    const batches = await db.aiActions.toArray();
    await undoBatch(batches[0].id);
    expect(await db.meta.get('wordEnrichment:帮忙')).toBeUndefined();
  });

  it('hsk-assignment: assignment meta + attached full lesson row (fresh id via the shared save helper), both undone', async () => {
    const withLesson = { ...VALID_HSK_ASSIGNMENT, lessonPlan: undefined, lesson: LEGACY_LESSON };
    const staged = await stageValidated('hsk-assignment', withLesson, 'manual');
    expect(staged.ok).toBe(true);
    expect(await applyChangeset(staged.changeset!.id)).toMatchObject({ ok: true });
    expect(await db.meta.get('hskNextAssignment')).toBeTruthy();
    // WS-3: the lesson apply-path writes through saveLessonArtifact — a FRESH
    // uuid id is assigned, so the row is found by content, not by artifact id.
    const lessonsAfter = await db.lessons.toArray();
    expect(lessonsAfter.length).toBe(1);
    expect(lessonsAfter.some((l: LessonRow) => l.title === 'Connectors 101')).toBe(true);
    expect(lessonsAfter.every((l: LessonRow) => l.id !== 'lesson_legacy_1')).toBe(true);
    const batches = await db.aiActions.toArray();
    expect(await undoBatch(batches[0].id)).toEqual({ ok: true });
    expect(await db.meta.get('hskNextAssignment')).toBeUndefined();
    expect((await db.lessons.toArray()).length).toBe(0);
  });

  it('notes-organize: groups meta + ADDITIVE note append; undo restores the exact prior body', async () => {
    const before = await seedNote('note_1', '对…来说 twice in class notes.');
    const staged = await stageValidated('notes-organize', VALID_NOTES_ORGANIZE, 'mcp'); // MCP transport, same path
    expect(staged.ok).toBe(true);
    expect(staged.changeset?.diff.deletions).toEqual([]);
    expect(await applyChangeset(staged.changeset!.id)).toMatchObject({ ok: true });

    const after = await db.notes.get('note_1');
    expect(after?.body.startsWith(before.body)).toBe(true); // pure append
    expect(after?.body).toContain('## AI enrichment');
    expect(await db.meta.get('noteGroups')).toBeTruthy();

    const batches = await db.aiActions.toArray();
    expect(await undoBatch(batches[0].id)).toEqual({ ok: true });
    const restored = await db.notes.get('note_1');
    expect(restored?.body).toBe(before.body); // exact prior body restored
    expect(await db.meta.get('noteGroups')).toBeUndefined();
  });

  it('note-lesson: ONE additive lessons row; undo deletes exactly it', async () => {
    await db.lessons.put({ ...(LEGACY_LESSON as unknown as Record<string, unknown>), id: 'existing_manual', createdAt: 1, updatedAt: 1 } as never);
    const pasted = `Here is the lesson:\n\`\`\`json\n${JSON.stringify({ ...STRUCTURE_LESSON, id: 'note_lesson_1' })}\n\`\`\``;
    const staged = await stageManualPasted('note-lesson', pasted); // Mode A paste end-to-end
    expect(staged.ok).toBe(true);
    expect(staged.issues).toEqual([]);
    expect(await applyChangeset(staged.changeset!.id)).toMatchObject({ ok: true });
    const countBefore = await db.lessons.count();
    const batches = await db.aiActions.toArray();
    await undoBatch(batches[0].id);
    expect(await db.lessons.count()).toBe(countBefore - 1); // only the AI draft row gone
    expect(await db.lessons.get('existing_manual')).toBeTruthy(); // user data intact
  });

  it('rejects schema-invalid pastes for the new tasks without staging anything', async () => {
    const before = await db.stagedChangesets.count();
    expect((await stageManualPasted('passage-analysis', '{"sentenceTranslations": []}')).ok).toBe(false);
    expect((await stageManualPasted('hsk-assignment', '{"hskLevel": 3}')).ok).toBe(false);
    expect((await stageManualPasted('notes-organize', 'not json at all')).ok).toBe(false);
    expect(await db.stagedChangesets.count()).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// 7. Generation spec — pedagogy sections present, coverage intact
// ---------------------------------------------------------------------------

describe('buildGenerationSpec pedagogy sections', () => {
  const spec = buildGenerationSpec();
  it('embeds structure-first, DO-NOT-RETEACH and the six mandatory sections', () => {
    expect(spec).toContain(STRUCTURE_FIRST_MARKER);
    expect(spec).toContain(DO_NOT_RETEACH_MARKER);
    expect(spec).toContain('MANDATORY LESSON SECTIONS');
    expect(spec).toContain('"segments"');
    expect(spec).toContain('"spans"');
    expect(spec).toContain('"pinyinSpans"');
    expect(spec).toContain('"enSpans"');
    expect(spec).toContain('"pedagogy"');
    expect(spec).toContain('"why"');
  });
});
