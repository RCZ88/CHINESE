/**
 * HANZI LAB — local persistence (Dexie / IndexedDB).
 * Offline-first: all learner data lives locally; Supabase sync is optional.
 */
import Dexie, { type Table } from 'dexie';
import type {
  AiEnrichmentRow,
  AppSettings,
  AttemptRow,
  AuditEventRow,
  CharGraphic,
  CharacterMeta,
  CurriculumChapterRow,
  DictionaryWord,
  DocumentRow,
  EventRow,
  ExamplePair,
  ExtractionRow,
  HskTrackRow,
  HskWord,
  HwCorrectionRow,
  HwAttemptRow,
  RelaySessionRow,
  KnowledgeEdgeRow,
  LessonCompletionSummaryRow,
  PracticeSessionRow,
  TutorPlanRow,
  LearnerItem,
  LessonGenHistoryRow,
  LessonProgressRow,
  LessonRow,
  MetaRow,
  NoteRow,
  NoteSectionRow,
  PassageAnalysisRow,
  PassageRow,
  ReviewCardRow,
  ReviewLogRow,
  SessionRow,
  SpeakingExerciseRow,
  StagedChangeset,
  AiActionBatch,
  ExamRunRow,
  TextbookReferenceRow,
  VocabGroupRow,
  CurriculumNodeRow,
  LessonRelationRow,
  AiChatSessionRow,
  ExclusionConfigRow,
} from '../domain/types';

export class HanziLabDB extends Dexie {
  // dictionary packs (ingested from public/data on first run)
  dictionaryWords!: Table<DictionaryWord, string>;
  charMeta!: Table<CharacterMeta & { char: string }, string>;
  charGraphics!: Table<CharGraphic, string>;
  hskWords!: Table<HskWord, string>;
  examples!: Table<{ word: string; pairs: ExamplePair[] }, string>;
  hskTracks!: Table<HskTrackRow, string>;

  // learner model
  learnerItems!: Table<LearnerItem, string>;
  reviewCards!: Table<ReviewCardRow, string>;
  reviewLogs!: Table<ReviewLogRow, string>;
  attempts!: Table<AttemptRow, string>;
  auditEvents!: Table<AuditEventRow, string>;
  events!: Table<EventRow, string>;

  // AI bridge (expansion §1): staged changesets + undoable action batches
  stagedChangesets!: Table<StagedChangeset, string>;
  aiActions!: Table<AiActionBatch, string>;

  // exams (expansion §3)
  examRuns!: Table<ExamRunRow, string>;

  // reader & notes
  passages!: Table<PassageRow, string>;
  documents!: Table<DocumentRow, string>;
  notes!: Table<NoteRow, string>;
  extractions!: Table<ExtractionRow, string>;

  // lessons & sessions
  lessons!: Table<LessonRow, string>;
  lessonProgress!: Table<LessonProgressRow, string>;
  sessions!: Table<SessionRow, string>;

  // curriculum catalogue + generation history + hw corrections (v5, repair pass)
  curriculumChapters!: Table<CurriculumChapterRow, string>;
  lessonGenHistory!: Table<LessonGenHistoryRow, string>;
  hwCorrections!: Table<HwCorrectionRow, string>;
  speakingExercises!: Table<SpeakingExerciseRow, string>;

  // knowledge layer (db v7): note sections, curated vocab groups,
  // cached AI enrichments, passage analyses
  noteSections!: Table<NoteSectionRow, string>;
  vocabGroups!: Table<VocabGroupRow, string>;
  aiEnrichments!: Table<AiEnrichmentRow, string>;
  passageAnalyses!: Table<PassageAnalysisRow, string>;

  // lesson network graph (db v8): curriculum tree nodes + typed lesson edges
  curriculumNodes!: Table<CurriculumNodeRow, string>;
  lessonRelations!: Table<LessonRelationRow, string>;

  // AI chat registry + exclusion config (db v9)
  aiChatSessions!: Table<AiChatSessionRow, string>;
  exclusionConfig!: Table<ExclusionConfigRow, string>;

  // V5 relay loop sessions + v5.5 handwriting scoring ledger (db v10)
  aiRelaySessions!: Table<RelaySessionRow, string>;
  hwAttempts!: Table<HwAttemptRow, string>;

  // V4/V5.8 intelligent-learning-environment tables (db v8; see ladder)
  knowledgeEdges!: Table<KnowledgeEdgeRow, string>;
  tutorPlans!: Table<TutorPlanRow, string>;
  completionSummaries!: Table<LessonCompletionSummaryRow, string>;
  practiceSessions!: Table<PracticeSessionRow, string>;

  // misc
  settings!: Table<AppSettings & { key: string }, string>;
  meta!: Table<MetaRow, string>;

  constructor() {
    super('hanzi_lab');
    this.version(1).stores({
      // dictionary
      dictionaryWords: 's, h',
      charMeta: 'char',
      charGraphics: 'char',
      hskWords: 'word, band',
      // learner model
      learnerItems: 'id, &key, type, updatedAt, hsk',
      reviewCards: 'id, itemId, dimension, due, suspended, state',
      reviewLogs: 'id, cardId, ts, [cardId+ts]',
      attempts: 'id, ts, itemId, dimension, lessonId, [dimension+correct]',
      auditEvents: 'id, ts, category, subject',
      // reader & notes
      passages: 'id, createdAt, updatedAt, source',
      documents: 'id, createdAt, kind',
      notes: 'id, createdAt, updatedAt, documentId',
      extractions: 'id, documentId, value, provenance, state, [documentId+provenance]',
      // lessons & sessions
      lessons: 'id, createdAt, source, level',
      lessonProgress: 'lessonId, updatedAt',
      sessions: 'id, startedAt, kind',
      // misc
      settings: 'key',
      meta: 'key',
    });
    this.version(2).stores({
      // v2: examples pack (Tatoeba), unified append-only event log,
      // review cards keyed by track with burying index
      examples: 'word',
      events: 'id, ts, type',
      reviewCards: 'id, itemId, track, dimension, due, suspended, state, buriedUntil',
      reviewLogs: 'id, cardId, ts, track, [cardId+ts]',
    });
    this.version(3).stores({
      // v3: learner items keyed uniquely by [type+key] — the primary key is a
      // ULID, so a prefixed primary-key get() never matched; a unique index on
      // the raw key alone also collided between word:学 and character:学.
      learnerItems: 'id, &[type+key], type, key, updatedAt, hsk',
      hskTracks: 'word, track, band, [track+band]',
    });
    this.version(4).stores({
      // v4: universal AI bridge — staged changeset queue + undo ledger + exams
      stagedChangesets: 'id, createdAt, task, status, [task+status]',
      aiActions: 'id, appliedAt, undone',
      examRuns: 'id, createdAt, completedAt, track, level',
    });
    this.version(5).stores({
      // v5 (repair pass): curriculum catalogue, lesson generation history,
      // handwriting correction ledger (local-only). Lesson identity fields are
      // plain columns on the existing lessons table — additive, no data move.
      curriculumChapters: 'id, track, number, createdAt, [track+number]',
      lessonGenHistory: 'id, lessonId, chapterId, at',
      hwCorrections: 'id, ts, correctedTo',
      lessons: 'id, createdAt, source, level, chapterId, kind',
    });
    this.version(6).stores({
      // v6 (refinement pass): AI speaking-practice exercises (§4). Additive —
      // new table only; every existing table/index untouched, no data moves.
      speakingExercises: 'id, createdAt, lessonId, dimension',
    });
    this.version(7).stores({
      // v7 (knowledge layer): note sections, curated vocab groups, cached AI
      // enrichments + passage analyses. Additive — new tables only; every
      // existing table/index untouched, no data moves.
      noteSections: 'id, updatedAt',
      vocabGroups: 'id, sectionId, updatedAt',
      aiEnrichments: 'id, [targetType+targetKey], updatedAt',
      passageAnalyses: 'id, passageId, updatedAt',
    });
    this.version(8).stores({
      // v8 (intelligent learning environment): hierarchical curriculum
      // (path → track → chapter → section), persistent lesson relationships,
      // the knowledge graph, tutor request/plan records, structured
      // completion summaries and targeted practice sessions. Additive — new
      // tables + new index on lessons.sectionId only; no data moves.
      curriculumNodes: 'id, nodeType, parentId, track, number, [nodeType+parentId], updatedAt',
      lessonRelations: 'id, fromLessonId, toLessonId, relation, [fromLessonId+relation], [toLessonId+relation]',
      knowledgeEdges:
        'id, fromType, fromKey, toType, toKey, relation, [fromType+fromKey], [toType+toKey], createdAt',
      tutorPlans: 'id, createdAt, status, intent',
      completionSummaries: 'lessonId, generatedAt',
      practiceSessions: 'id, kind, startedAt, completed',
      lessons: 'id, createdAt, source, level, chapterId, kind, sectionId',
    });
    this.version(9).stores({
      // v9 (autonomous AI orchestration): AI chat session registry (lean
      // continuation prompts + cross-AI context transfer) and the editable
      // do-not-reteach exclusion config. Additive — new tables only.
      // NOTE: isActive/isInitialized stay booleans on rows (NOT indexes —
      // IndexedDB cannot index booleans); active lookups filter in JS.
      aiChatSessions: 'id, providerLabel, lastSyncedAt, createdAt',
      exclusionConfig: 'key',
    });
    this.version(10).stores({
      // v10 (V5 relay loop + v5.5 handwriting scoring): persistent relay
      // sessions keyed by taskGroupId ($ref alias map, step-hash idempotence
      // index, verbatim round log) and the per-attempt handwriting score
      // ledger. Additive — new tables only; no data moves. rounds/refMap/
      // stepHashes stay plain columns (objects are not indexable).
      aiRelaySessions: 'id, updatedAt, status',
      hwAttempts: 'id, char, timestamp',
    });
    this.version(11).stores({
      // v11 (V5.9 restoration): the v5.7 lesson-network index set joins the
      // v5.8 hierarchy indexes — one table serves both lineages (kind/order
      // aliases for the network graph, relationType alias + composite for the
      // graph edges, difficulty/batchId lesson filters). Additive only.
      curriculumNodes: 'id, nodeType, parentId, track, number, [nodeType+parentId], updatedAt, kind, order',
      lessonRelations:
        'id, fromLessonId, toLessonId, relation, [fromLessonId+relation], [toLessonId+relation], relationType, [fromLessonId+toLessonId]',
      lessons: 'id, createdAt, source, level, chapterId, kind, sectionId, difficulty, batchId',
    });
  }
}

export const db = typeof window !== 'undefined' ? new HanziLabDB() : (undefined as unknown as HanziLabDB);

/**
 * Typed lesson patch helper. `Table.update` instantiates Dexie's KeyPaths<T>
 * mapped type, which is circular for the recursive LessonSectionNode tree
 * (sections → sections → …). Dexie never needs nested paths here, so this
 * wrapper widens the table view and keeps every call site fully typed.
 */
export async function updateLesson(lessonId: string, changes: Partial<LessonRow>): Promise<number> {
  const wide = db.lessons as unknown as import('dexie').Table<Record<string, unknown>, string>;
  return wide.update(lessonId, changes as Record<string, unknown>);
}

export const DATA_PACKS_VERSION = 'v1';

export async function getSetting(): Promise<AppSettings> {
  const row = await db.settings.get('app');
  const defaults: AppSettings = {
    theme: 'day', // v5.5 default: Day (宣纸素笺)
    uiSkin: 'v3', // V5 default: Living Sanctuary
    navMode: 'atlas',
    chromePinyinMode: 'micro',
    reducedMotion: false,
    difficultyDefault: 'auto', // Auto (AI Decides)
    sessionLength: 18,
    aiSpendCapUsd: 10,
    fspDesiredRetention: 0.9,
    motionOn: true, // V5.8 alias of !reducedMotion (kept for zip-import compat)
  };
  if (!row) return defaults;
  const { key: _key, ...rest } = row;
  // legacy rows written by v4/v5.0 stored 'light' | 'dark' | 'system'
  const merged = { ...defaults, ...rest };
  if (merged.theme === ('light' as AppSettings['theme'])) merged.theme = 'day';
  if (merged.theme === ('dark' as AppSettings['theme'])) merged.theme = 'night';
  return merged;
}

export async function saveSetting(patch: Partial<AppSettings>): Promise<void> {
  const current = await getSetting();
  await db.settings.put({ key: 'app', ...current, ...patch });
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
