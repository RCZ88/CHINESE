/**
 * Dexie schema tests (originally WS-DATA-LAYER v7; extended for v8 + v9):
 * the version(7) upgrade created the 4 knowledge-layer tables — noteSections,
 * vocabGroups, aiEnrichments, passageAnalyses; version(8) added the lesson
 * network graph (curriculumNodes, lessonRelations, new lesson indexes);
 * version(9) added the AI orchestration tables (aiChatSessions,
 * exclusionConfig). Every upgrade is append-only — nothing from v1..v8 is
 * dropped — and the new row types round-trip. fake-indexeddb + window
 * global per tests/setup.ts.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import type {
  AiChatSessionRow,
  AiEnrichmentRow,
  CurriculumNodeRow,
  ExclusionConfigRow,
  LessonRelationRow,
  NoteSectionRow,
  PassageAnalysisRow,
  VocabGroupRow,
} from '@/lib/domain/types';

const NOW = 1_700_000_000_000;

/** Tables introduced by version(7) — the knowledge layer. */
const NEW_V7_TABLES = ['noteSections', 'vocabGroups', 'aiEnrichments', 'passageAnalyses'] as const;

/** Tables introduced by version(8) — the lesson network graph. */
const NEW_V8_TABLES = ['curriculumNodes', 'lessonRelations'] as const;

/** Tables introduced by version(9) — AI orchestration. */
const NEW_V9_TABLES = ['aiChatSessions', 'exclusionConfig'] as const;

/** Every table that existed after v6 — the upgrade must keep them all. */
const PRE_V7_TABLES = [
  // v1
  'dictionaryWords',
  'charMeta',
  'charGraphics',
  'hskWords',
  'learnerItems',
  'reviewCards',
  'reviewLogs',
  'attempts',
  'auditEvents',
  'passages',
  'documents',
  'notes',
  'extractions',
  'lessons',
  'lessonProgress',
  'sessions',
  'settings',
  'meta',
  // v2
  'examples',
  'events',
  // v3
  'hskTracks',
  // v4
  'stagedChangesets',
  'aiActions',
  'examRuns',
  // v5
  'curriculumChapters',
  'lessonGenHistory',
  'hwCorrections',
  // v6
  'speakingExercises',
] as const;

beforeEach(async () => {
  await Promise.all([
    db.noteSections.clear(),
    db.vocabGroups.clear(),
    db.aiEnrichments.clear(),
    db.passageAnalyses.clear(),
    db.curriculumNodes.clear(),
    db.lessonRelations.clear(),
    db.aiChatSessions.clear(),
    db.exclusionConfig.clear(),
  ]);
});

describe('db schema — upgrade creates every layer table (v7 + v8 + v9 + v10 + v11)', () => {
  it('opens at version 11 (V5.9 restoration ladder)', async () => {
    await db.open();
    expect(db.isOpen()).toBe(true);
    expect(db.verno).toBe(11);
  });

  it('creates every new table and drops none of the v1..v8 tables', async () => {
    await db.open();
    const names = db.tables.map((t) => t.name).sort();
    for (const t of NEW_V7_TABLES) expect(names).toContain(t);
    for (const t of PRE_V7_TABLES) expect(names).toContain(t);
    for (const t of NEW_V8_TABLES) expect(names).toContain(t);
    for (const t of NEW_V9_TABLES) expect(names).toContain(t);
    // v10 (V5 relay loop + v5.5 handwriting scoring): 2 additive tables
    const NEW_V10_TABLES = ['aiRelaySessions', 'hwAttempts'];
    for (const t of NEW_V10_TABLES) expect(names).toContain(t);
    // v8 (V5.8 lineage): the intelligent-learning-environment tables
    const NEW_V8B_TABLES = ['knowledgeEdges', 'tutorPlans', 'completionSummaries', 'practiceSessions'];
    for (const t of NEW_V8B_TABLES) expect(names).toContain(t);
    expect(names).toHaveLength(
      PRE_V7_TABLES.length + NEW_V7_TABLES.length + NEW_V8_TABLES.length + NEW_V9_TABLES.length +
        NEW_V10_TABLES.length + NEW_V8B_TABLES.length,
    );
  });

  it('declares the contracted indexes on the v8/v9 tables', async () => {
    await db.open();
    expect(db.curriculumNodes.schema.primKey.keyPath).toBe('id');
    expect(db.lessonRelations.schema.primKey.keyPath).toBe('id');
    expect(db.aiChatSessions.schema.primKey.keyPath).toBe('id');
    expect(db.exclusionConfig.schema.primKey.keyPath).toBe('key');

    const idx = (t: (typeof db.tables)[number]) => t.schema.indexes.map((i) => i.name).sort();
    // v11 union ladder: both lineage index sets coexist on one table
    expect(idx(db.curriculumNodes)).toEqual([
      '[nodeType+parentId]', 'kind', 'nodeType', 'number', 'order', 'parentId', 'track', 'updatedAt',
    ]);
    expect(idx(db.lessonRelations)).toEqual([
      '[fromLessonId+relation]', '[fromLessonId+toLessonId]', '[toLessonId+relation]',
      'fromLessonId', 'relation', 'relationType', 'toLessonId',
    ]);
    expect(idx(db.aiChatSessions)).toEqual(['createdAt', 'lastSyncedAt', 'providerLabel']);
    expect(idx(db.exclusionConfig)).toEqual([]);
    // v10: relay sessions + handwriting attempts
    expect(db.aiRelaySessions.schema.primKey.keyPath).toBe('id');
    expect(db.hwAttempts.schema.primKey.keyPath).toBe('id');
    expect(idx(db.aiRelaySessions)).toEqual(['status', 'updatedAt']);
    expect(idx(db.hwAttempts)).toEqual(['char', 'timestamp']);
    // v8/v11: difficulty/batchId (network filters) + sectionId (hierarchy)
    expect(idx(db.lessons)).toContain('difficulty');
    expect(idx(db.lessons)).toContain('batchId');
    expect(idx(db.lessons)).toContain('sectionId');
  });

  it('round-trips v8/v9 rows: curriculum node, lesson relation, chat session, exclusion config', async () => {
    const node: CurriculumNodeRow = {
      id: 'node-1',
      parentId: null,
      nodeType: 'chapter',

      kind: 'chapter',
      title: 'Chapter 1 — Directions',
      track: 'ai-path',
      order: 1,

      number: 1,
      attachLessonIds: ['lt_1'],
      createdAt: 1,
      updatedAt: 2,
    };
    await db.curriculumNodes.put(node);
    expect(await db.curriculumNodes.get('node-1')).toEqual(node);

    const rel: LessonRelationRow = {
      id: 'rel-1',
      fromLessonId: 'lt_1',
      toLessonId: 'lt_2',
      relation: 'prerequisite',

      relationType: 'prerequisite',
      batchId: 'batch-1',
      createdAt: 3,
    };
    await db.lessonRelations.put(rel);
    expect(await db.lessonRelations.get('rel-1')).toEqual(rel);
    expect(await db.lessonRelations.where('fromLessonId').equals('lt_1').count()).toBe(1);

    const session: AiChatSessionRow = {
      id: 'chat-1',
      name: 'ChatGPT Main',
      providerLabel: 'ChatGPT',
      isActive: true,
      isInitialized: false,
      createdAt: 4,
    };
    await db.aiChatSessions.put(session);
    expect(await db.aiChatSessions.get('chat-1')).toEqual(session);
    // boolean flags are row fields (not IndexedDB-indexable) — filter in JS
    const all = await db.aiChatSessions.toArray();
    expect(all.filter((s) => s.isActive).length).toBe(1);

    const excl: ExclusionConfigRow = {
      key: 'do-not-reteach',
      enabled: true,
      autoIncludeMastered: true,
      items: [{ id: 'ex-1', key: '对…来说', kind: 'grammar', enabled: true, addedBy: 'user', addedAt: 5 }],
    };
    await db.exclusionConfig.put(excl);
    expect(await db.exclusionConfig.get('do-not-reteach')).toEqual(excl);
  });
});

describe('db v7 — row round-trips', () => {
  it('noteSections: put/get round-trips a NoteSectionRow', async () => {
    const row: NoteSectionRow = {
      id: 'ns-1',
      name: 'Travel',
      description: 'Words from the travel unit',
      colorAccent: 'jade',
      createdAt: NOW,
      updatedAt: NOW + 1,
    };
    await db.noteSections.put(row);
    expect(await db.noteSections.get('ns-1')).toEqual(row);
    // updatedAt index query
    expect(await db.noteSections.where('updatedAt').above(NOW).count()).toBe(1);
  });

  it('vocabGroups: put/get round-trips a VocabGroupRow with mixed items', async () => {
    const row: VocabGroupRow = {
      id: 'vg-1',
      name: 'HSK 2 travel set',
      sectionId: 'ns-1',
      description: ' nouns + one structure',
      colorAccent: 'cinnabar',
      items: [
        { entityType: 'word', key: '旅行', personalNote: 'lü3 xing2 — watch the ü', sourceLessonId: 'lt_1', addedAt: NOW },
        { entityType: 'character', key: '行', addedAt: NOW + 2 },
        { entityType: 'structure', key: '一边…一边…', personalNote: 'two simultaneous actions', addedAt: NOW + 3 },
      ],
      createdAt: NOW,
      updatedAt: NOW + 3,
    };
    const unsectioned: VocabGroupRow = {
      id: 'vg-2',
      name: 'Unfiled odds and ends',
      sectionId: null,
      items: [],
      createdAt: NOW,
      updatedAt: NOW,
    };
    await db.vocabGroups.bulkPut([row, unsectioned]);
    expect(await db.vocabGroups.get('vg-1')).toEqual(row);
    expect(await db.vocabGroups.get('vg-2')).toEqual(unsectioned);
    // sectionId index query (null sectionId is not indexed)
    expect(await db.vocabGroups.where('sectionId').equals('ns-1').count()).toBe(1);
  });

  it('aiEnrichments: put/get round-trips an AiEnrichmentRow; compound index resolves [targetType+targetKey]', async () => {
    const wordRow: AiEnrichmentRow = {
      id: 'ae-1',
      targetType: 'word',
      targetKey: '了解',
      payload: {
        usageGuide: '了解 gains understanding through exposure; 理解 implies deeper comprehension.',
        synonymComparison: {
          focus: '了解 vs 知道',
          pairs: [{ a: '了解', b: '知道', whenToUse: '了解 for processes and cultures; 知道 for facts.' }],
        },
        collocations: ['了解情况', '了解文化', '深入了解'],
        commonMistakes: [
          { wrong: '我很了解这件事。', right: '我很清楚这件事。', why: '了解 describes progressive understanding, not instant clarity about a specific matter.' },
        ],
        personalizedExamples: [
          { zh: '我想更多地了解中国文化。', pinyin: 'wo3 xiang3 geng4 duo1 de2 liao3jie3 Zhong1guo2 wen2hua4.', en: 'I want to understand Chinese culture more deeply.' },
        ],
        generatedAt: NOW,
        edited: true,
      },
      createdAt: NOW,
      updatedAt: NOW + 1,
    };
    const charRow: AiEnrichmentRow = {
      id: 'ae-2',
      targetType: 'character',
      targetKey: '行',
      payload: { generatedAt: NOW },
      createdAt: NOW,
      updatedAt: NOW,
    };
    await db.aiEnrichments.bulkPut([wordRow, charRow]);
    expect(await db.aiEnrichments.get('ae-1')).toEqual(wordRow);
    expect(await db.aiEnrichments.get('ae-2')).toEqual(charRow);
    // compound [targetType+targetKey] lookups — same key, different target type
    expect(await db.aiEnrichments.where('[targetType+targetKey]').equals(['word', '了解']).count()).toBe(1);
    expect(await db.aiEnrichments.where('[targetType+targetKey]').equals(['character', '行']).count()).toBe(1);
    expect(
      (await db.aiEnrichments.where('[targetType+targetKey]').equals(['word', '了解']).first())?.targetKey,
    ).toBe('了解');
  });

  it('passageAnalyses: put/get round-trips a PassageAnalysisRow; passageId index resolves', async () => {
    const row: PassageAnalysisRow = {
      id: 'pa-1',
      passageId: 'psg-1',
      payload: {
        sentenceTranslations: [
          { zh: '我每天学习汉语。', en: 'I study Chinese every day.' },
          { zh: '学习很难，但是很有意思。', en: 'Studying is hard, but it is very interesting.' },
        ],
        grammarStructures: [
          { pattern: '很 + adjective', spans: [{ start: 11, end: 14 }], explanation: 'plain adjectival predicate with intensifying 很.' },
          { pattern: 'A，但是 B', spans: [{ start: 5, end: 7 }, { start: 0, end: 2 }], explanation: 'contrastive conjunction joining two clauses.' },
        ],
        vocabNotes: [{ word: '有意思', note: 'colloquial "interesting" — warmer than 有趣 in speech.' }],
        generatedAt: NOW,
      },
      createdAt: NOW,
      updatedAt: NOW + 1,
    };
    await db.passageAnalyses.put(row);
    expect(await db.passageAnalyses.get('pa-1')).toEqual(row);
    expect(await db.passageAnalyses.where('passageId').equals('psg-1').count()).toBe(1);
    expect(await db.passageAnalyses.where('updatedAt').above(NOW).count()).toBe(1);
  });
});
