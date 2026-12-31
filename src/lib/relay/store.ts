/**
 * HANZI LAB v5 — the isomorphic RelayStore (V5 Scalable AI Relay, core).
 *
 * ONE storage abstraction behind the relay executor:
 *
 *  - `RelayStore`           — the interface: one method per READ op, the
 *                              write primitives (putLesson, putRelations, …),
 *                              session ops (getRelaySession, putRelaySession,
 *                              recordAudit, putActionBatch) and the atomic
 *                              commit entry point `commitAtomic`.
 *  - `DexieRelayStore`      — the browser implementation. The ONLY module in
 *                              the relay allowed to touch the Dexie `db`; it
 *                              imports it LAZILY (dynamic import inside
 *                              methods) so this file stays Node-importable
 *                              for the McpBridgeStore consumer.
 *  - `McpBridgeStore`       — Node-safe: READ ops read from an injected
 *                              plain snapshot; WRITE ops never touch
 *                              IndexedDB — `commitAtomic` converts the write
 *                              set into a staged payload (legacy
 *                              autonomous-bundle shape + a `relayStagedWrites`
 *                              extension) delivered through the injected
 *                              `stageFn` (the existing `stageValidated`
 *                              signature) so the browser applies it after
 *                              review.
 *
 * Also hosts the PURE filter/shape helpers both stores share (filterLessons,
 * filterLearnerItems, graphNeighborhood, relayDeltaSince …) so the Dexie and
 * snapshot implementations cannot drift apart. Everything is
 * constructor-injected for unit tests.
 */
import { ulid } from 'ulid';
import type { Table } from 'dexie';
import type { HanziLabDB } from '../db/db';
import type {
  AiActionBatch,
  AiTransport,
  AuditEventRow,
  AttemptRow,
  CurriculumNodeRow,
  DictionaryWord,
  ExamRunRow,
  ExclusionConfig,
  CharacterMeta,
  HskTrack,
  LearnerItem,
  LessonRelationRow,
  LessonRow,
  NoteRow,
  PassageAnalysisRow,
  PassageRow,
  RelaySessionRow,
  VocabGroupRow,
  AiEnrichmentRow,
} from '../domain/types';
import { EXCLUSION_CONFIG_KEY } from '../domain/types';
import type { StagedChangeset } from '../aibridge/types';
import type { z } from 'zod';
import type { RelayStepInput } from './registry';
import type { RelayUndoOp } from './contracts';
import { isRecord } from './contracts';
import { compressRelayReport, RELAY_REPORT_CAP_DEFAULT } from './report';
import type { RelayReport } from './contracts';
import { relType } from '@/lib/curriculum/compat';

// ---------------------------------------------------------------------------
// Read-op parameter types (derived from the registry — no drift)
// ---------------------------------------------------------------------------

/** Input-side params (defaults optional) so callers may pass partial queries.
 * Derived from RelayStepInput (z.input of the registry union) — applying
 * z.input<> to an already-inferred type is meaningless and drops all fields. */
type OpParams<O extends RelayStepInput['op']> = Omit<Extract<RelayStepInput, { op: O }>, 'op'>;

export type RelayQueryLessonsParams = OpParams<'query_lessons'>;
export type RelayQueryLearnerParams = OpParams<'query_learner'>;
export type RelayQueryGraphParams = OpParams<'query_graph'>;
export type RelayCoverageBy = 'hskTrack' | 'level' | 'dimension';

// ---------------------------------------------------------------------------
// Write vocabulary — the write primitives as DATA (what commitAtomic applies)
// ---------------------------------------------------------------------------

export type RelayWriteOp =
  | { kind: 'putLesson'; row: LessonRow }
  | { kind: 'putRelations'; rows: LessonRelationRow[] }
  | { kind: 'upsertCurriculumNode'; row: CurriculumNodeRow }
  | { kind: 'setRecommended'; ids: string[] }
  | { kind: 'putExam'; row: ExamRunRow }
  | { kind: 'putNote'; row: NoteRow }
  | { kind: 'upsertVocabGroup'; row: VocabGroupRow }
  | { kind: 'applyPassageAnalysis'; row: PassageAnalysisRow }
  | { kind: 'putEnrichment'; row: AiEnrichmentRow }
  | { kind: 'updateExclusions'; config: ExclusionConfig }
  | { kind: 'archiveLesson'; id: string };

export type RelayAuditInput = Omit<AuditEventRow, 'id' | 'ts'>;

/**
 * The atomic commit payload: every row write, the undo ledger batch, the
 * relay session row and the audit event — applied by the store in ONE
 * IndexedDB transaction (Dexie) or staged as one changeset (MCP bridge).
 */
export type RelayCommit = {
  writes: RelayWriteOp[];
  /** one AiActionBatch per committed plan round (mutationBatchId = round ulid) */
  batch?: AiActionBatch;
  /** the updated relay session (rounds/refMap/stepHashes) */
  session: RelaySessionRow;
  audit?: RelayAuditInput;
};

// ---------------------------------------------------------------------------
// Read result shapes
// ---------------------------------------------------------------------------

export type RelayLessonSlice = {
  rows: LessonRow[];
  completedIds: string[];
  inProgressIds: string[];
  total: number;
};

export type RelayGraphSlice = {
  lessons: LessonRow[];
  relations: LessonRelationRow[];
  recommended: string[];
  archived: string[];
};

export type RelayDictionaryLookup = {
  entries: { word: string; pinyin: string; definitions: string[]; hsk?: number }[];
  misses: string[];
};

export type RelaySelfcheck = {
  lessons: number;
  notes: number;
  relations: number;
  orphanRelations: number;
  archivedLessons: number;
  pendingStagedChangesets: number;
  relaySessions: number;
  undoBatches: number;
  danglingRefs: { taskGroupId: string; ref: string; missingId: string }[];
};

// ---------------------------------------------------------------------------
// The interface
// ---------------------------------------------------------------------------

export interface RelayStore {
  // ---- READ ops (one method per READ op; raw rows — the executor shapes views)
  queryLessons(q: RelayQueryLessonsParams): Promise<RelayLessonSlice>;
  inspectLesson(id: string): Promise<LessonRow | undefined>;
  queryLearner(q: RelayQueryLearnerParams): Promise<{ items: LearnerItem[]; mistakes: AttemptRow[] }>;
  queryGraph(q: RelayQueryGraphParams): Promise<RelayGraphSlice>;
  queryDictionary(terms: string[], limit?: number): Promise<RelayDictionaryLookup>;
  queryNotes(noteIds?: string[]): Promise<NoteRow[]>;
  getExclusions(): Promise<ExclusionConfig>;
  getDelta(session: RelaySessionRow, sinceRound: number): Promise<unknown>;
  selfcheck(): Promise<RelaySelfcheck>;
  coverage(by: RelayCoverageBy, track?: HskTrack): Promise<unknown>;
  relayReport(session: RelaySessionRow, round: number, maxChars?: number): Promise<unknown>;

  // ---- session ops
  getRelaySession(taskGroupId: string): Promise<RelaySessionRow | undefined>;
  putRelaySession(session: RelaySessionRow): Promise<void>;
  recordAudit(event: RelayAuditInput): Promise<void>;
  putActionBatch(batch: AiActionBatch): Promise<void>;

  // ---- before-snapshot readers + raw lookups (Phase 1 / L2 support)
  getLesson(id: string): Promise<LessonRow | undefined>;
  getNote(id: string): Promise<NoteRow | undefined>;
  /** by id first, then by exact group name */
  getVocabGroup(idOrName: string): Promise<VocabGroupRow | undefined>;
  getCurriculumNode(id: string): Promise<CurriculumNodeRow | undefined>;
  getPassage(passageId: string): Promise<PassageRow | undefined>;
  getPassageAnalysis(passageId: string): Promise<PassageAnalysisRow | undefined>;
  getEnrichment(targetKey: string): Promise<AiEnrichmentRow | undefined>;
  getMetaValue(key: string): Promise<unknown>;
  lookupDictionaryWord(word: string): Promise<DictionaryWord | undefined>;
  lookupCharMeta(char: string): Promise<CharacterMeta | undefined>;

  // ---- write primitives (immediate, NON-transactional — direct callers/tests;
  //      the executor's atomic path goes through commitAtomic)
  putLesson(row: LessonRow): Promise<void>;
  putRelations(rows: LessonRelationRow[]): Promise<void>;
  upsertCurriculumNode(row: CurriculumNodeRow): Promise<void>;
  setRecommended(ids: string[]): Promise<void>;
  putPractice(row: LessonRow): Promise<void>;
  putExam(row: ExamRunRow): Promise<void>;
  putNote(row: NoteRow): Promise<void>;
  appendNote(id: string, markdown: string): Promise<NoteRow | undefined>;
  setNote(id: string, patch: { title?: string; body?: string; tags?: string[] }, mode: 'merge' | 'replace'): Promise<NoteRow | undefined>;
  upsertVocabGroup(row: VocabGroupRow): Promise<void>;
  applyPassageAnalysis(row: PassageAnalysisRow): Promise<void>;
  putEnrichment(row: AiEnrichmentRow): Promise<void>;
  updateExclusions(config: ExclusionConfig): Promise<void>;
  archiveLesson(id: string): Promise<boolean>;

  // ---- the two-phase atomic commit (Phase 2)
  commitAtomic(commit: RelayCommit): Promise<void>;

  // ---- undo (full RelayUndoOp set incl. the relay-extended variants)
  applyUndoOp(op: RelayUndoOp): Promise<void>;
}

// ---------------------------------------------------------------------------
// Pure shared helpers (both stores + tests)
// ---------------------------------------------------------------------------

/** Filter lessons by the query_lessons predicates (pure). */
export function filterLessons(
  rows: LessonRow[],
  q: RelayQueryLessonsParams,
  ctx: { archivedIds: string[]; completedIds: string[]; inProgressIds: string[]; trackChapterIds: string[] },
): LessonRow[] {
  const archived = new Set(ctx.archivedIds);
  const completed = new Set(ctx.completedIds);
  const inProgress = new Set(ctx.inProgressIds);
  const trackChapters = new Set(ctx.trackChapterIds);
  const out: LessonRow[] = [];
  for (const row of rows) {
    if (q.status === 'archived') {
      if (!archived.has(row.id)) continue;
    } else if (archived.has(row.id)) {
      continue;
    }
    if (q.status === 'completed' && !completed.has(row.id)) continue;
    if (q.status === 'in-progress' && !inProgress.has(row.id)) continue;
    if (q.status === 'not-started' && (completed.has(row.id) || inProgress.has(row.id))) continue;
    if (q.chapterId && row.chapterId !== q.chapterId) continue;
    if (q.trackId && !(row.chapterId && trackChapters.has(row.chapterId))) continue;
    if (q.hskLevel !== undefined && !new RegExp(`hsk\\s*${q.hskLevel}($|[^0-9])`, 'i').test(row.level ?? '')) continue;
    if (q.difficulty && (row.difficulty ?? 'standard') !== q.difficulty) continue;
    if (q.source && row.source !== q.source) continue;
    const vocabQ = q.vocabContains;
    if (vocabQ && !(row.targetVocab ?? []).some((v) => v.word.includes(vocabQ))) continue;
    const grammarQ = q.grammarContains;
    if (grammarQ && !(row.grammarRefs ?? []).some((g) => g.includes(grammarQ))) continue;
    if (q.search) {
      const needle = q.search.toLowerCase();
      const hay = `${row.title}\n${(row.targetVocab ?? []).map((v) => v.word).join('、')}\n${(row.grammarRefs ?? []).join('、')}`.toLowerCase();
      if (!hay.includes(needle)) continue;
    }
    out.push(row);
  }
  return out;
}

/** Filter learner items by the query_learner predicates (pure). */
export function filterLearnerItems(items: LearnerItem[], q: RelayQueryLearnerParams): LearnerItem[] {
  const out: LearnerItem[] = [];
  for (const item of items) {
    if (q.type && item.type !== q.type) continue;
    if (q.hskLevel !== undefined && item.hsk !== q.hskLevel) continue;
    if (q.state && (item.dimensions.overall?.state ?? 'unseen') !== q.state) continue;
    const dimQ = q.dimension as keyof LearnerItem['dimensions'] | undefined;
    if (dimQ && !item.dimensions[dimQ]) continue;
    out.push(item);
  }
  return out;
}

/** BFS neighborhood of a lesson over the relation rows (depth 1|2, pure). */
export function graphNeighborhood(
  relations: LessonRelationRow[],
  rootId: string,
  depth: 1 | 2,
): { lessonIds: string[]; relations: LessonRelationRow[] } {
  const frontier = new Set<string>([rootId]);
  const seen = new Set<string>([rootId]);
  const rels: LessonRelationRow[] = [];
  for (let d = 0; d < depth; d++) {
    const next = new Set<string>();
    for (const r of relations) {
      if (frontier.has(r.fromLessonId) || frontier.has(r.toLessonId)) {
        rels.push(r);
        next.add(r.fromLessonId);
        next.add(r.toLessonId);
      }
    }
    for (const id of next) seen.add(id);
    for (const id of next) frontier.add(id);
  }
  return { lessonIds: [...seen], relations: rels };
}

/** Pure get_delta: what changed in the session since a round. */
export function relayDeltaSince(session: RelaySessionRow, sinceRound: number): unknown {
  const rounds = session.rounds
    .filter((r) => r.round > sinceRound)
    .map((r) => {
      const report = isRecord(r.report) ? r.report : {};
      const steps = Array.isArray(report.steps) ? report.steps : [];
      const changed = steps
        .map((s) => (isRecord(s) && Array.isArray(s.changed) ? s.changed : []))
        .flat()
        .map((c) => (isRecord(c) ? c : undefined))
        .filter((c): c is Record<string, unknown> => !!c)
        .map((c) => ({
          id: typeof c.id === 'string' ? c.id : '',
          status: typeof c.status === 'string' ? c.status : '',
        }));
      return {
        round: r.round,
        commitStatus: typeof report.commitStatus === 'string' ? report.commitStatus : 'unknown',
        changed,
      };
    });
  return { sinceRound, rounds, refMap: session.refMap };
}

/** Read the recommended-next lesson ids from a raw meta value (pure). */
export function readRecommendedIds(metaValue: unknown): string[] {
  return Array.isArray(metaValue) ? metaValue.filter((x): x is string => typeof x === 'string') : [];
}

/** Read the archived lesson id list from a raw meta value (pure). */
export function readArchivedIds(metaValue: unknown): string[] {
  return Array.isArray(metaValue) ? metaValue.filter((x): x is string => typeof x === 'string') : [];
}

// ---------------------------------------------------------------------------
// DexieRelayStore — the browser implementation (LAZY db import)
// ---------------------------------------------------------------------------

export class DexieRelayStore implements RelayStore {
  private dbPromise: Promise<HanziLabDB> | null = null;

  /** An existing Dexie instance may be injected (fake-indexeddb tests). */
  constructor(private readonly injectedDb?: HanziLabDB) {}

  /** Lazily resolve the shared Dexie instance (dynamic import keeps Node safe). */
  private db(): Promise<HanziLabDB> {
    if (this.injectedDb) return Promise.resolve(this.injectedDb);
    if (!this.dbPromise) {
      this.dbPromise = import('../db/db').then((m) => {
        if (!m.db) {
          throw new Error('DexieRelayStore requires a browser/IndexedDB environment (db is unavailable in Node — use McpBridgeStore).');
        }
        return m.db;
      });
    }
    return this.dbPromise;
  }

  // ---- READ ops -----------------------------------------------------------

  async queryLessons(q: RelayQueryLessonsParams): Promise<RelayLessonSlice> {
    const d = await this.db();
    const [allRows, progressRows, archivedIds, chapters] = await Promise.all([
      d.lessons.toArray(),
      d.lessonProgress.toArray(),
      d.meta.get('archivedLessonIds'),
      q.trackId ? d.curriculumChapters.where('track').equals(q.trackId).toArray() : Promise.resolve([]),
    ]);
    const archived = readArchivedIds(archivedIds?.value);
    const completedIds: string[] = [];
    const inProgressIds: string[] = [];
    for (const p of progressRows) {
      if (p.completed) completedIds.push(p.lessonId);
      else inProgressIds.push(p.lessonId);
    }
    const rows = filterLessons(allRows, q, {
      archivedIds: archived,
      completedIds,
      inProgressIds,
      trackChapterIds: chapters.map((c) => c.id),
    });
    return { rows, completedIds, inProgressIds, total: rows.length };
  }

  async inspectLesson(id: string): Promise<LessonRow | undefined> {
    const d = await this.db();
    return d.lessons.get(id);
  }

  async queryLearner(q: RelayQueryLearnerParams): Promise<{ items: LearnerItem[]; mistakes: AttemptRow[] }> {
    const d = await this.db();
    const [items, recentAttempts] = await Promise.all([
      d.learnerItems.toArray(),
      d.attempts.orderBy('ts').reverse().limit(300).toArray(),
    ]);
    const filtered = filterLearnerItems(items, q);
    const mistakes = q.view === 'recent_mistakes' ? recentAttempts.filter((a) => !a.correct).slice(0, q.limit ?? 20) : [];
    return { items: filtered, mistakes };
  }

  async queryGraph(q: RelayQueryGraphParams): Promise<RelayGraphSlice> {
    const d = await this.db();
    const [allLessons, relations, archivedRow, recommendedRow] = await Promise.all([
      d.lessons.toArray(),
      d.lessonRelations.toArray(),
      d.meta.get('archivedLessonIds'),
      d.meta.get('recommendedNextLessonIds'),
    ]);
    const archived = readArchivedIds(archivedRow?.value);
    const recommended = readRecommendedIds(recommendedRow?.value);
    let lessons = allLessons;
    let rels = relations;
    if (q.orphansOnly) {
      const linked = new Set<string>();
      for (const r of relations) {
        linked.add(r.fromLessonId);
        linked.add(r.toLessonId);
      }
      lessons = lessons.filter((l) => !linked.has(l.id));
      rels = [];
    } else if (q.lessonId) {
      const n = graphNeighborhood(relations, q.lessonId, q.depth ?? 1);
      const ids = new Set(n.lessonIds);
      lessons = lessons.filter((l) => ids.has(l.id));
      rels = n.relations;
    }
    if (q.recommended) {
      lessons = lessons.filter((l) => recommended.includes(l.id));
    }
    return { lessons, relations: rels, recommended, archived };
  }

  async queryDictionary(terms: string[], limit = 30): Promise<RelayDictionaryLookup> {
    const d = await this.db();
    const wanted = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].slice(0, limit);
    const entries: RelayDictionaryLookup['entries'] = [];
    const misses: string[] = [];
    for (const w of wanted) {
      let row: DictionaryWord | undefined = await d.dictionaryWords.get(w);
      if (!row) {
        row = (await d.dictionaryWords.where('s').startsWith(w).first()) as DictionaryWord | undefined;
      }
      if (row && row.r?.length) {
        entries.push({
          word: row.s,
          pinyin: row.r[0]?.p ?? '',
          definitions: (row.r[0]?.d ?? []).slice(0, 3),
          hsk: row.h,
        });
      } else {
        misses.push(w);
      }
    }
    return { entries, misses };
  }

  async queryNotes(noteIds?: string[]): Promise<NoteRow[]> {
    const d = await this.db();
    if (noteIds?.length) return d.notes.bulkGet(noteIds).then((rows) => rows.filter((r): r is NoteRow => !!r));
    return d.notes.orderBy('updatedAt').reverse().limit(200).toArray();
  }

  async getExclusions(): Promise<ExclusionConfig> {
    const d = await this.db();
    try {
      const row = await d.exclusionConfig.get(EXCLUSION_CONFIG_KEY);
      if (!row) return { enabled: true, autoIncludeMastered: true, items: [] };
      return { enabled: row.enabled, autoIncludeMastered: row.autoIncludeMastered ?? true, items: row.items ?? [] };
    } catch {
      return { enabled: true, autoIncludeMastered: true, items: [] };
    }
  }

  async getDelta(session: RelaySessionRow, sinceRound: number): Promise<unknown> {
    return relayDeltaSince(session, sinceRound);
  }

  async selfcheck(): Promise<RelaySelfcheck> {
    const d = await this.db();
    const [lessons, notes, relations, archivedRow, relaySessions, pendingStaged, batches] = await Promise.all([
      d.lessons.toArray(),
      d.notes.count(),
      d.lessonRelations.toArray(),
      d.meta.get('archivedLessonIds'),
      d.aiRelaySessions.toArray(),
      d.stagedChangesets.where('status').equals('pending').count(),
      d.aiActions.count(),
    ]);
    const lessonIds = new Set(lessons.map((l) => l.id));
    const orphanRelations = relations.filter((r) => !lessonIds.has(r.fromLessonId) || !lessonIds.has(r.toLessonId)).length;
    const danglingRefs: RelaySelfcheck['danglingRefs'] = [];
    for (const s of relaySessions) {
      for (const [ref, id] of Object.entries(s.refMap ?? {})) {
        if (!lessonIds.has(id)) danglingRefs.push({ taskGroupId: s.id, ref, missingId: id });
      }
    }
    return {
      lessons: lessons.length,
      notes,
      relations: relations.length,
      orphanRelations,
      archivedLessons: readArchivedIds(archivedRow?.value).length,
      pendingStagedChangesets: pendingStaged,
      relaySessions: relaySessions.length,
      undoBatches: batches,
      danglingRefs,
    };
  }

  async coverage(by: RelayCoverageBy, track?: HskTrack): Promise<unknown> {
    const d = await this.db();
    if (by === 'level') {
      const rows = await d.lessons.toArray();
      const byLevel: Record<string, number> = {};
      for (const r of rows) byLevel[r.level] = (byLevel[r.level] ?? 0) + 1;
      return { by: 'level', levels: byLevel };
    }
    if (by === 'dimension') {
      const items = await d.learnerItems.toArray();
      const byDimension: Record<string, Record<string, number>> = {};
      for (const item of items) {
        for (const [dim, rec] of Object.entries(item.dimensions ?? {})) {
          const state = (rec as { state?: string } | undefined)?.state ?? 'unseen';
          const bucket = (byDimension[dim] ?? {});
          bucket[state] = (bucket[state] ?? 0) + 1;
          byDimension[dim] = bucket;
        }
      }
      return { by: 'dimension', dimensions: byDimension };
    }
    const tracks: HskTrack[] = track ? [track] : ['2', '3', '26'];
    const out: Record<string, unknown> = {};
    const [allTrackRows, learnerItems] = await Promise.all([
      d.hskTracks.toArray(),
      d.learnerItems.where('type').equals('word').toArray(),
    ]);
    const stateByKey = new Map<string, string>();
    for (const it of learnerItems) stateByKey.set(it.key, it.dimensions.overall?.state ?? 'unseen');
    for (const t of tracks) {
      const rows = allTrackRows.filter((r) => r.track === t);
      const perLevel: Record<number, { syllabus: number; covered: number; mastered: number }> = {};
      for (const r of rows) {
        const bucket = (perLevel[r.band] ?? { syllabus: 0, covered: 0, mastered: 0 });
        bucket.syllabus += 1;
        const st = stateByKey.get(r.word);
        if (st && st !== 'unseen') {
          bucket.covered += 1;
          if (st === 'mastered') bucket.mastered += 1;
        }
        perLevel[r.band] = bucket;
      }
      out[t] = perLevel;
    }
    return { by: 'hskTrack', tracks: out };
  }

  async relayReport(session: RelaySessionRow, round: number, maxChars?: number): Promise<unknown> {
    const log = session.rounds.find((r) => r.round === round);
    if (!log) return { found: false, maxRound: session.rounds.length };
    const cap = maxChars ?? RELAY_REPORT_CAP_DEFAULT;
    const report = log.report as RelayReport;
    return { found: true, report: compressRelayReport(report, cap), compressedTo: cap };
  }

  // ---- session ops ---------------------------------------------------------

  async getRelaySession(taskGroupId: string): Promise<RelaySessionRow | undefined> {
    const d = await this.db();
    return d.aiRelaySessions.get(taskGroupId);
  }

  async putRelaySession(session: RelaySessionRow): Promise<void> {
    const d = await this.db();
    await d.aiRelaySessions.put(session);
  }

  async recordAudit(event: RelayAuditInput): Promise<void> {
    const d = await this.db();
    await d.auditEvents.put({ id: ulid(), ts: Date.now(), ...event });
  }

  async putActionBatch(batch: AiActionBatch): Promise<void> {
    const d = await this.db();
    await d.aiActions.put(batch);
  }

  // ---- before-readers + raw lookups ----------------------------------------

  async getLesson(id: string): Promise<LessonRow | undefined> {
    const d = await this.db();
    return d.lessons.get(id);
  }

  async getNote(id: string): Promise<NoteRow | undefined> {
    const d = await this.db();
    return d.notes.get(id);
  }

  async getVocabGroup(idOrName: string): Promise<VocabGroupRow | undefined> {
    const d = await this.db();
    const byId = await d.vocabGroups.get(idOrName);
    if (byId) return byId;
    const rows = await d.vocabGroups.toArray();
    return rows.find((g) => g.name === idOrName);
  }

  async getCurriculumNode(id: string): Promise<CurriculumNodeRow | undefined> {
    const d = await this.db();
    return d.curriculumNodes.get(id);
  }

  async getPassage(passageId: string): Promise<PassageRow | undefined> {
    const d = await this.db();
    return d.passages.get(passageId);
  }

  async getPassageAnalysis(passageId: string): Promise<PassageAnalysisRow | undefined> {
    const d = await this.db();
    const rows = await d.passageAnalyses.where('passageId').equals(passageId).toArray();
    return rows.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }

  async getEnrichment(targetKey: string): Promise<AiEnrichmentRow | undefined> {
    const d = await this.db();
    const rows = await d.aiEnrichments.where('[targetType+targetKey]').equals(['word', targetKey]).toArray();
    return rows.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }

  async getMetaValue(key: string): Promise<unknown> {
    const d = await this.db();
    return (await d.meta.get(key))?.value;
  }

  async lookupDictionaryWord(word: string): Promise<DictionaryWord | undefined> {
    const d = await this.db();
    return d.dictionaryWords.get(word);
  }

  async lookupCharMeta(char: string): Promise<CharacterMeta | undefined> {
    const d = await this.db();
    return d.charMeta.get(char);
  }

  // ---- write primitives (immediate) -----------------------------------------

  async putLesson(row: LessonRow): Promise<void> {
    const d = await this.db();
    await d.lessons.put(row);
  }

  async putRelations(rows: LessonRelationRow[]): Promise<void> {
    const d = await this.db();
    await d.lessonRelations.bulkPut(rows);
  }

  async upsertCurriculumNode(row: CurriculumNodeRow): Promise<void> {
    const d = await this.db();
    await d.curriculumNodes.put(row);
  }

  async setRecommended(ids: string[]): Promise<void> {
    const d = await this.db();
    await d.meta.put({ key: 'recommendedNextLessonIds', value: ids });
  }

  async putPractice(row: LessonRow): Promise<void> {
    if (row.kind && row.kind !== 'practice') {
      throw new Error('putPractice: the row must be a practice lesson (kind "practice").');
    }
    await this.putLesson(row);
  }

  async putExam(row: ExamRunRow): Promise<void> {
    const d = await this.db();
    await d.examRuns.put(row);
  }

  async putNote(row: NoteRow): Promise<void> {
    const d = await this.db();
    await d.notes.put(row);
  }

  async appendNote(id: string, markdown: string): Promise<NoteRow | undefined> {
    const note = await this.getNote(id);
    if (!note) return undefined;
    const next: NoteRow = { ...note, body: `${note.body}\n\n---\n\n${markdown}`, updatedAt: Date.now() };
    await this.putNote(next);
    return next;
  }

  async setNote(
    id: string,
    patch: { title?: string; body?: string; tags?: string[] },
    mode: 'merge' | 'replace',
  ): Promise<NoteRow | undefined> {
    const note = await this.getNote(id);
    if (!note) return undefined;
    const next: NoteRow = {
      ...note,
      title: patch.title ?? note.title,
      body: patch.body ?? note.body,
      tags: mode === 'replace' && patch.tags ? patch.tags : patch.tags ? [...new Set([...note.tags, ...patch.tags])] : note.tags,
      updatedAt: Date.now(),
    };
    await this.putNote(next);
    return next;
  }

  async upsertVocabGroup(row: VocabGroupRow): Promise<void> {
    const d = await this.db();
    await d.vocabGroups.put(row);
  }

  async applyPassageAnalysis(row: PassageAnalysisRow): Promise<void> {
    const d = await this.db();
    await d.passageAnalyses.put(row);
  }

  async putEnrichment(row: AiEnrichmentRow): Promise<void> {
    const d = await this.db();
    await d.aiEnrichments.put(row);
  }

  async updateExclusions(config: ExclusionConfig): Promise<void> {
    const d = await this.db();
    const clean: ExclusionConfig = {
      enabled: !!config.enabled,
      autoIncludeMastered: config.autoIncludeMastered !== false,
      items: (config.items ?? []).filter((i) => i && typeof i.key === 'string' && i.key.length > 0),
    };
    await d.exclusionConfig.put({ key: EXCLUSION_CONFIG_KEY, ...clean });
  }

  async archiveLesson(id: string): Promise<boolean> {
    const d = await this.db();
    if (!(await d.lessons.get(id))) return false;
    const row = await d.meta.get('archivedLessonIds');
    const ids = readArchivedIds(row?.value);
    if (ids.includes(id)) return true;
    await d.meta.put({ key: 'archivedLessonIds', value: [...ids, id] });
    return true;
  }

  // ---- Phase 2: ONE atomic Dexie transaction -------------------------------
  //
  // The transaction callback contains ONLY Dexie reads/writes — every other
  // await (validation, dictionary fetches, ULID minting, SHA-256 hashing,
  // before-snapshot reads, report building) happened in Phase 1 OUTSIDE this
  // boundary. That discipline prevents Dexie's TransactionInactiveError.

  async commitAtomic(commit: RelayCommit): Promise<void> {
    const d = await this.db();
    // The transaction scope MUST list every touched table (Dexie only makes
    // writes atomic for tables in the list) — the write set's tables plus the
    // three ledger tables every commit touches.
    const tables = affectedTables(d, commit.writes);
    const scope = [...new Set([...tables, d.aiActions, d.aiRelaySessions, d.auditEvents])];
    const auditId = ulid();
    const auditTs = Date.now();
    await d.transaction('rw', scope, async () => {
      for (const w of commit.writes) {
        await this.applyWrite(w);
      }
      if (commit.batch) await d.aiActions.put(commit.batch);
      await d.aiRelaySessions.put(commit.session);
      if (commit.audit) {
        await d.auditEvents.put({ id: auditId, ts: auditTs, ...commit.audit });
      }
    });
  }

  /** Apply one data write (Dexie-only; called inside the transaction). */
  private async applyWrite(w: RelayWriteOp): Promise<void> {
    switch (w.kind) {
      case 'putLesson':
        await this.putLesson(w.row);
        break;
      case 'putRelations':
        await this.putRelations(w.rows);
        break;
      case 'upsertCurriculumNode':
        await this.upsertCurriculumNode(w.row);
        break;
      case 'setRecommended':
        await this.setRecommended(w.ids);
        break;
      case 'putExam':
        await this.putExam(w.row);
        break;
      case 'putNote':
        await this.putNote(w.row);
        break;
      case 'upsertVocabGroup':
        await this.upsertVocabGroup(w.row);
        break;
      case 'applyPassageAnalysis':
        await this.applyPassageAnalysis(w.row);
        break;
      case 'putEnrichment':
        await this.putEnrichment(w.row);
        break;
      case 'updateExclusions':
        await this.updateExclusions(w.config);
        break;
      case 'archiveLesson':
        await this.archiveLesson(w.id);
        break;
    }
  }

  // ---- undo -----------------------------------------------------------------

  async applyUndoOp(op: RelayUndoOp): Promise<void> {
    const d = await this.db();
    if (op.op === 'delete-row') {
      if (op.table === 'lessons') await d.lessons.delete(op.id);
      else if (op.table === 'examRuns') await d.examRuns.delete(op.id);
      else if (op.table === 'extractions') await d.extractions.delete(op.id);
      else if (op.table === 'speakingExercises') await d.speakingExercises.delete(op.id);
      else if (op.table === 'lessonRelations') await d.lessonRelations.delete(op.id);
      else if (op.table === 'curriculumNodes') await d.curriculumNodes.delete(op.id);
      else if (op.table === 'notes') await d.notes.delete(op.id);
      else if (op.table === 'vocabGroups') await d.vocabGroups.delete(op.id);
      return;
    }
    if (op.op === 'restore-meta') {
      if (op.before === null || op.before === undefined) await d.meta.delete(op.key);
      else await d.meta.put({ key: op.key, value: op.before });
      return;
    }
    if (op.op === 'restore-note') {
      await d.notes.put(op.before);
      return;
    }
    if (op.op === 'restore-exclusions') {
      const before = op.before as { enabled?: boolean; autoIncludeMastered?: boolean; items?: unknown[] } | null;
      if (!before) await d.exclusionConfig.delete(EXCLUSION_CONFIG_KEY);
      else
        await d.exclusionConfig.put({
          key: EXCLUSION_CONFIG_KEY,
          enabled: before.enabled ?? true,
          autoIncludeMastered: before.autoIncludeMastered ?? true,
          items: (before.items ?? []) as never,
        });
      return;
    }
    if (op.op === 'restore-curriculum-node') {
      if (op.before === null || op.before === undefined) await d.curriculumNodes.delete(op.id);
      else await d.curriculumNodes.put(op.before as CurriculumNodeRow);
      return;
    }
    if (op.op === 'restore-row') {
      // relay-extended: before === null → the row was created (undo deletes)
      if (op.before === null || op.before === undefined) {
        if (op.table === 'lessons') await d.lessons.delete(op.id);
        else if (op.table === 'vocabGroups') await d.vocabGroups.delete(op.id);
        else if (op.table === 'passageAnalyses') await d.passageAnalyses.delete(op.id);
        else if (op.table === 'aiEnrichments') await d.aiEnrichments.delete(op.id);
      } else if (op.table === 'lessons') {
        await d.lessons.put(op.before as LessonRow);
      } else if (op.table === 'vocabGroups') {
        await d.vocabGroups.put(op.before as VocabGroupRow);
      } else if (op.table === 'passageAnalyses') {
        await d.passageAnalyses.put(op.before as PassageAnalysisRow);
      } else if (op.table === 'aiEnrichments') {
        await d.aiEnrichments.put(op.before as AiEnrichmentRow);
      }
      return;
    }
    // 'append-events' (legacy): the event log is append-only by contract —
    // relay rounds never append events, so this is a no-op here.
  }
}

/** The affected-table set of a write list (Phase-2 transaction scope). */
function affectedTables(d: HanziLabDB, writes: RelayWriteOp[]): Table<unknown, string>[] {
  const names = new Set<string>();
  for (const w of writes) {
    switch (w.kind) {
      case 'putLesson':
        names.add('lessons');
        break;
      case 'putRelations':
        names.add('lessonRelations');
        break;
      case 'upsertCurriculumNode':
        names.add('curriculumNodes');
        break;
      case 'setRecommended':
      case 'archiveLesson':
        names.add('meta');
        break;
      case 'putExam':
        names.add('examRuns');
        break;
      case 'putNote':
        names.add('notes');
        break;
      case 'upsertVocabGroup':
        names.add('vocabGroups');
        break;
      case 'applyPassageAnalysis':
        names.add('passageAnalyses');
        break;
      case 'putEnrichment':
        names.add('aiEnrichments');
        break;
      case 'updateExclusions':
        names.add('exclusionConfig');
        break;
    }
  }
  const get = (name: string): Table<unknown, string> | undefined => {
    const tables = d as unknown as Record<string, Table<unknown, string>>;
    return tables[name];
  };
  const out: Table<unknown, string>[] = [];
  for (const name of names) {
    const t = get(name);
    if (t) out.push(t);
  }
  return out;
}

/** Browser factory (lazy — safe to call from any environment entry). */
export function dexieRelayStore(db?: HanziLabDB): DexieRelayStore {
  return new DexieRelayStore(db);
}

// ---------------------------------------------------------------------------
// McpBridgeStore — Node-safe, snapshot reads + stageFn writes
// ---------------------------------------------------------------------------

/** The staged-changeset staging callback (existing `stageValidated` signature). */
export type RelayStageFn = (
  task: 'autonomous-bundle',
  artifactJson: unknown,
  transport: AiTransport,
  meta?: { stagedBy?: string; contextRef?: string },
) => Promise<{ ok: boolean; changeset?: StagedChangeset; issues: string[] }>;

/** A plain, serializable snapshot of the local data the MCP server holds. */
export type RelaySnapshot = {
  lessons?: LessonRow[];
  lessonProgress?: { lessonId: string; completed: boolean }[];
  learnerItems?: LearnerItem[];
  attempts?: AttemptRow[];
  relations?: LessonRelationRow[];
  curriculumChapters?: { id: string; track: string }[];
  notes?: NoteRow[];
  vocabGroups?: VocabGroupRow[];
  curriculumNodes?: CurriculumNodeRow[];
  passageAnalyses?: PassageAnalysisRow[];
  enrichments?: AiEnrichmentRow[];
  exclusions?: ExclusionConfig;
  dictionary?: Record<string, DictionaryWord>;
  charMeta?: Record<string, CharacterMeta>;
  hskTracks?: { word: string; band: number; track: string }[];
  meta?: Record<string, unknown>;
  passages?: PassageRow[];
  relaySessions?: RelaySessionRow[];
};

const STAGING_ONLY = 'McpBridgeStore: single-row write primitives are Dexie-only; relay writes stage atomically via commitAtomic → stageFn (the browser applies them after review).';

export class McpBridgeStore implements RelayStore {
  constructor(
    private readonly snapshot: RelaySnapshot,
    private readonly stageFn: RelayStageFn,
    private readonly meta: { stagedBy?: string } = {},
  ) {}

  private lessons(): LessonRow[] {
    return this.snapshot.lessons ?? [];
  }

  private metaValue(key: string): unknown {
    return this.snapshot.meta?.[key];
  }

  // ---- READ ops (snapshot-filtered, same pure helpers as Dexie) -------------

  async queryLessons(q: RelayQueryLessonsParams): Promise<RelayLessonSlice> {
    const archived = readArchivedIds(this.metaValue('archivedLessonIds'));
    const completedIds = (this.snapshot.lessonProgress ?? []).filter((p) => p.completed).map((p) => p.lessonId);
    const inProgressIds = (this.snapshot.lessonProgress ?? []).filter((p) => !p.completed).map((p) => p.lessonId);
    const trackChapterIds = q.trackId
      ? (this.snapshot.curriculumChapters ?? []).filter((c) => c.track === q.trackId).map((c) => c.id)
      : [];
    const rows = filterLessons(this.lessons(), q, { archivedIds: archived, completedIds, inProgressIds, trackChapterIds });
    return { rows, completedIds, inProgressIds, total: rows.length };
  }

  async inspectLesson(id: string): Promise<LessonRow | undefined> {
    return this.lessons().find((l) => l.id === id);
  }

  async queryLearner(q: RelayQueryLearnerParams): Promise<{ items: LearnerItem[]; mistakes: AttemptRow[] }> {
    const filtered = filterLearnerItems(this.snapshot.learnerItems ?? [], q);
    const mistakes =
      q.view === 'recent_mistakes'
        ? [...(this.snapshot.attempts ?? [])].sort((a, b) => b.ts - a.ts).filter((a) => !a.correct).slice(0, q.limit ?? 20)
        : [];
    return { items: filtered, mistakes };
  }

  async queryGraph(q: RelayQueryGraphParams): Promise<RelayGraphSlice> {
    const relations = this.snapshot.relations ?? [];
    const archived = readArchivedIds(this.metaValue('archivedLessonIds'));
    const recommended = readRecommendedIds(this.metaValue('recommendedNextLessonIds'));
    let lessons = this.lessons();
    let rels = relations;
    if (q.orphansOnly) {
      const linked = new Set<string>();
      for (const r of relations) {
        linked.add(r.fromLessonId);
        linked.add(r.toLessonId);
      }
      lessons = lessons.filter((l) => !linked.has(l.id));
      rels = [];
    } else if (q.lessonId) {
      const n = graphNeighborhood(relations, q.lessonId, q.depth ?? 1);
      const ids = new Set(n.lessonIds);
      lessons = lessons.filter((l) => ids.has(l.id));
      rels = n.relations;
    }
    if (q.recommended) lessons = lessons.filter((l) => recommended.includes(l.id));
    return { lessons, relations: rels, recommended, archived };
  }

  async queryDictionary(terms: string[], limit = 30): Promise<RelayDictionaryLookup> {
    const entries: RelayDictionaryLookup['entries'] = [];
    const misses: string[] = [];
    for (const w of [...new Set(terms.map((t) => t.trim()).filter(Boolean))].slice(0, limit)) {
      const row = this.snapshot.dictionary?.[w];
      if (row && row.r?.length) {
        entries.push({ word: row.s, pinyin: row.r[0]?.p ?? '', definitions: (row.r[0]?.d ?? []).slice(0, 3), hsk: row.h });
      } else {
        misses.push(w); // honest — no prefix fallback in a plain snapshot
      }
    }
    return { entries, misses };
  }

  async queryNotes(noteIds?: string[]): Promise<NoteRow[]> {
    const rows = [...(this.snapshot.notes ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
    return noteIds?.length ? rows.filter((n) => noteIds.includes(n.id)) : rows.slice(0, 200);
  }

  async getExclusions(): Promise<ExclusionConfig> {
    return this.snapshot.exclusions ?? { enabled: true, autoIncludeMastered: true, items: [] };
  }

  async getDelta(session: RelaySessionRow, sinceRound: number): Promise<unknown> {
    return relayDeltaSince(session, sinceRound);
  }

  async selfcheck(): Promise<RelaySelfcheck> {
    const lessons = this.lessons();
    const lessonIds = new Set(lessons.map((l) => l.id));
    const relations = this.snapshot.relations ?? [];
    const sessions = this.snapshot.relaySessions ?? [];
    const danglingRefs: RelaySelfcheck['danglingRefs'] = [];
    for (const s of sessions) {
      for (const [ref, id] of Object.entries(s.refMap ?? {})) {
        if (!lessonIds.has(id)) danglingRefs.push({ taskGroupId: s.id, ref, missingId: id });
      }
    }
    return {
      lessons: lessons.length,
      notes: (this.snapshot.notes ?? []).length,
      relations: relations.length,
      orphanRelations: relations.filter((r) => !lessonIds.has(r.fromLessonId) || !lessonIds.has(r.toLessonId)).length,
      archivedLessons: readArchivedIds(this.metaValue('archivedLessonIds')).length,
      pendingStagedChangesets: 0,
      relaySessions: sessions.length,
      undoBatches: 0,
      danglingRefs,
    };
  }

  async coverage(by: RelayCoverageBy, track?: HskTrack): Promise<unknown> {
    if (by === 'level') {
      const byLevel: Record<string, number> = {};
      for (const r of this.lessons()) byLevel[r.level] = (byLevel[r.level] ?? 0) + 1;
      return { by: 'level', levels: byLevel };
    }
    if (by === 'dimension') {
      const byDimension: Record<string, Record<string, number>> = {};
      for (const item of this.snapshot.learnerItems ?? []) {
        for (const [dim, rec] of Object.entries(item.dimensions ?? {})) {
          const state = (rec as { state?: string } | undefined)?.state ?? 'unseen';
          const bucket = (byDimension[dim] ?? {});
          bucket[state] = (bucket[state] ?? 0) + 1;
          byDimension[dim] = bucket;
        }
      }
      return { by: 'dimension', dimensions: byDimension };
    }
    const tracks: HskTrack[] = track ? [track] : ['2', '3', '26'];
    const stateByKey = new Map<string, string>();
    for (const it of this.snapshot.learnerItems ?? []) stateByKey.set(it.key, it.dimensions.overall?.state ?? 'unseen');
    const out: Record<string, unknown> = {};
    for (const t of tracks) {
      const perLevel: Record<number, { syllabus: number; covered: number; mastered: number }> = {};
      for (const r of this.snapshot.hskTracks ?? []) {
        if (r.track !== t) continue;
        const bucket = (perLevel[r.band] ?? { syllabus: 0, covered: 0, mastered: 0 });
        bucket.syllabus += 1;
        const st = stateByKey.get(r.word);
        if (st && st !== 'unseen') {
          bucket.covered += 1;
          if (st === 'mastered') bucket.mastered += 1;
        }
        perLevel[r.band] = bucket;
      }
      out[t] = perLevel;
    }
    return { by: 'hskTrack', tracks: out };
  }

  async relayReport(session: RelaySessionRow, round: number, maxChars?: number): Promise<unknown> {
    const log = session.rounds.find((r) => r.round === round);
    if (!log) return { found: false, maxRound: session.rounds.length };
    const cap = maxChars ?? RELAY_REPORT_CAP_DEFAULT;
    return { found: true, report: compressRelayReport(log.report as RelayReport, cap), compressedTo: cap };
  }

  // ---- session ops: read from snapshot; writes are staging-only -------------

  async getRelaySession(taskGroupId: string): Promise<RelaySessionRow | undefined> {
    return (this.snapshot.relaySessions ?? []).find((s) => s.id === taskGroupId);
  }

  async putRelaySession(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async recordAudit(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async putActionBatch(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  // ---- before-readers + raw lookups ----------------------------------------

  async getLesson(id: string): Promise<LessonRow | undefined> {
    return this.lessons().find((l) => l.id === id);
  }

  async getNote(id: string): Promise<NoteRow | undefined> {
    return (this.snapshot.notes ?? []).find((n) => n.id === id);
  }

  async getVocabGroup(idOrName: string): Promise<VocabGroupRow | undefined> {
    const rows = this.snapshot.vocabGroups ?? [];
    return rows.find((g) => g.id === idOrName) ?? rows.find((g) => g.name === idOrName);
  }

  async getCurriculumNode(id: string): Promise<CurriculumNodeRow | undefined> {
    return (this.snapshot.curriculumNodes ?? []).find((n) => n.id === id);
  }

  async getPassage(passageId: string): Promise<PassageRow | undefined> {
    return (this.snapshot.passages ?? []).find((p) => p.id === passageId);
  }

  async getPassageAnalysis(passageId: string): Promise<PassageAnalysisRow | undefined> {
    const rows = this.snapshot.passageAnalyses ?? [];
    return rows.filter((r) => r.passageId === passageId).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }

  async getEnrichment(targetKey: string): Promise<AiEnrichmentRow | undefined> {
    const rows = this.snapshot.enrichments ?? [];
    return rows.filter((r) => r.targetType === 'word' && r.targetKey === targetKey).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }

  async getMetaValue(key: string): Promise<unknown> {
    return this.metaValue(key);
  }

  async lookupDictionaryWord(word: string): Promise<DictionaryWord | undefined> {
    return this.snapshot.dictionary?.[word];
  }

  async lookupCharMeta(char: string): Promise<CharacterMeta | undefined> {
    return this.snapshot.charMeta?.[char];
  }

  // ---- write primitives: staging-only ---------------------------------------

  async putLesson(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async putRelations(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async upsertCurriculumNode(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async setRecommended(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async putPractice(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async putExam(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async putNote(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async appendNote(): Promise<NoteRow | undefined> {
    throw new Error(STAGING_ONLY);
  }

  async setNote(): Promise<NoteRow | undefined> {
    throw new Error(STAGING_ONLY);
  }

  async upsertVocabGroup(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async applyPassageAnalysis(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async putEnrichment(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async updateExclusions(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }

  async archiveLesson(): Promise<boolean> {
    throw new Error(STAGING_ONLY);
  }

  // ---- Phase 2: stage the whole write set through stageFn ------------------

  async commitAtomic(commit: RelayCommit): Promise<void> {
    if (commit.writes.length === 0) {
      // read-only rounds have nothing to stage; the browser session row is
      // refreshed by the next snapshot sync (documented MCP limit).
      return;
    }
    const artifact = relayCommitToStagedBundle(commit);
    const res = await this.stageFn('autonomous-bundle', artifact, 'mcp', { stagedBy: this.meta.stagedBy });
    if (!res.ok) {
      throw new Error(`McpBridgeStore staging failed: ${res.issues[0] ?? 'unknown issue'}`);
    }
  }

  async applyUndoOp(): Promise<void> {
    throw new Error(STAGING_ONLY);
  }
}

// ---------------------------------------------------------------------------
// RelayCommit → staged bundle artifact (legacy-compatible + relay extension)
// ---------------------------------------------------------------------------

/**
 * Convert a relay commit into a staged payload:
 *  - every op with a 1:1 legacy `ai-autonomous-bundle` action maps onto it
 *    (so `applyAutonomousBundle` can apply the browser-side review as-is);
 *  - ops with no legacy equivalent (passage analyses, enrichments, archive,
 *    exclusion set_enabled) ride along verbatim under `relayStagedWrites`
 *    (format `hanzi.relay.writes.v1`) — non-strict legacy parsers strip the
 *    key, but `rawJson` preserves it for the relay-aware applier.
 */
export function relayCommitToStagedBundle(commit: RelayCommit): Record<string, unknown> {
  const createLessons: Record<string, unknown>[] = [];
  const links: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];
  const exams: Record<string, unknown>[] = [];
  const notesOrGroups: Record<string, unknown>[] = [];
  const recommended: string[] = [];
  const exclusionUpdates: Record<string, unknown>[] = [];
  const unmapped: string[] = [];

  for (const w of commit.writes) {
    switch (w.kind) {
      case 'putLesson': {
        const { id: _id, createdAt: _c, updatedAt: _u, source: _s, schemaVersion: _v, kind: _k, batchId: _b, ...payload } = w.row;
        createLessons.push({ ...payload, refId: w.row.id, difficulty: w.row.difficulty });
        break;
      }
      case 'putRelations':
        for (const r of w.rows) links.push({ fromRef: r.fromLessonId, toRef: r.toLessonId, relation: relType(r), relationType: relType(r), note: r.note });
        break;
      case 'upsertCurriculumNode':
        nodes.push({
          id: w.row.id,
          parentId: w.row.parentId ?? null,
          kind: w.row.kind,
          title: w.row.title,
          track: w.row.track,
          order: w.row.order,
          attachLessonRefs: w.row.attachLessonIds ?? [],
        });
        break;
      case 'setRecommended':
        recommended.push(...w.ids);
        break;
      case 'putExam': {
        const { id: _id, status: _st, createdAt: _c, integrity: _i, items, ...exam } = w.row;
        exams.push({ ...exam, items });
        break;
      }
      case 'putNote':
        notesOrGroups.push({ kind: 'note', title: w.row.title, body: w.row.body });
        break;
      case 'upsertVocabGroup':
        notesOrGroups.push({ kind: 'group', title: w.row.name, items: w.row.items.map((i) => i.key) });
        break;
      case 'updateExclusions': {
        // diff against the undo op's `before` when available → add/remove pairs
        const beforeOp = commit.batch?.undoOps.find(
          (o) => o.op === 'restore-exclusions',
        ) as { before?: { items?: { key: string; kind: string }[] } } | undefined;
        const beforeKeys = new Set((beforeOp?.before?.items ?? []).map((i) => i.key));
        for (const item of w.config.items) {
          if (!beforeKeys.has(item.key)) exclusionUpdates.push({ action: 'add', key: item.key, kind: item.kind, reason: item.reason });
        }
        for (const key of beforeKeys) {
          if (!w.config.items.some((i) => i.key === key)) exclusionUpdates.push({ action: 'remove', key, kind: 'word' });
        }
        break;
      }
      default:
        unmapped.push(w.kind);
        break;
    }
  }

  const artifact: Record<string, unknown> = {
    bundleVersion: 1,
    rationale: `Relay round staged writes (taskGroup ${commit.session.id}, round ${commit.session.rounds.length})${unmapped.length ? ` — ${unmapped.length} op kind(s) need the relay-aware applier` : ''}`,
  };
  if (createLessons.length) artifact.create_lessons = createLessons;
  if (links.length) artifact.link_lessons = links;
  if (nodes.length) artifact.upsert_curriculum_nodes = nodes;
  if (exams.length) artifact.create_exam = exams;
  if (notesOrGroups.length) artifact.create_notes_or_groups = notesOrGroups;
  if (recommended.length) artifact.set_recommended_next = recommended;
  if (exclusionUpdates.length) artifact.update_exclusions = exclusionUpdates;
  // relay-native extension: the full, lossless write set (applied by the
  // browser relay surface after review)
  artifact.relayStagedWrites = { format: 'hanzi.relay.writes.v1', taskGroupId: commit.session.id, writes: commit.writes };
  return artifact;
}
