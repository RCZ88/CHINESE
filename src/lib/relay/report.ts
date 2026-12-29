/**
 * HANZI LAB v5 — Relay Loop report builder + the tiered compression ladder.
 *
 * `buildRelayReport` assembles a `hanzi.report.v1` from executor state;
 * `compressRelayReport` walks the ladder when the serialized report exceeds
 * the token cap:
 *
 *   Tier 0 (NEVER elided)  format, taskGroupId, round, commitStatus,
 *                          sessionHistory, stateBlock, step headers,
 *                          changed[], stages, answers, escapeHatches and
 *                          EVERY step detail — and never on a failed/waiting
 *                          step (COMPRESS SUCCESS, NEVER COMPRESS FAILURE).
 *   Tier 1                 full read `data` rows until budget, then
 *                          `{ _elided, omittedRows, refetch }` + the refetch
 *                          op string appended to escapeHatches.
 *   Tier 2                 head+tail digest of oversized blobs:
 *                          `[DIGEST] N chars elided (cap 12,000). Re-fetch
 *                          with {"op":"report","round":R}.`
 *   Tier 3                 counts-only `{ _countsOnly, count, refetch }`.
 *
 * The ladder stops as soon as the serialized JSON is ≤ cap.
 *
 * Also hosts the pure READ-op view shaping (names/summary/meta/full) shared by
 * the executor's read runner. Node-safe.
 */
import type {
  RelayChanged,
  RelayCommitStatus,
  RelayReadView,
  RelayReport,
  ReportAnswer,
  ReportStage,
  ReportStep,
  ReportStepState,
} from './contracts';
import { isRecord, truncate } from './contracts';
import type { LessonRow, LearnerItem, NoteRow, AttemptRow, LearnerState } from '../domain/types';

export const RELAY_REPORT_CAP_DEFAULT = 12_000;

// ---------------------------------------------------------------------------
// buildRelayReport
// ---------------------------------------------------------------------------

export type BuildRelayReportInput = {
  taskGroupId: string;
  round: number;
  commitStatus: RelayCommitStatus;
  sessionHistory: string[];
  stateBlock: string[];
  steps: Array<Omit<ReportStep, 'detail'> & { detail: string }>;
  stages: ReportStage[];
  answers: ReportAnswer[];
  escapeHatches: string[];
};

/** Assemble a `hanzi.report.v1` (detail hard-capped at 220 chars). */
export function buildRelayReport(input: BuildRelayReportInput): RelayReport {
  return {
    format: 'hanzi.report.v1',
    taskGroupId: input.taskGroupId,
    round: input.round,
    commitStatus: input.commitStatus,
    sessionHistory: input.sessionHistory,
    stateBlock: input.stateBlock,
    steps: input.steps.map((s) => ({ ...s, detail: truncate(s.detail, 220) })),
    stages: input.stages,
    answers: input.answers,
    escapeHatches: [...new Set(input.escapeHatches)].slice(0, 40),
  };
}

// ---------------------------------------------------------------------------
// compressRelayReport — the ladder
// ---------------------------------------------------------------------------

/** Serialized JSON length of a value. */
function jsonSize(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/** True when a step's `data` may be compressed (success states only). */
function compressible(state: ReportStepState): boolean {
  return state === 'read' || state === 'done';
}

/** Tier 1: cut oversized read-data row arrays, keep head rows, mark elision. */
function tier1ElideDataRows(report: RelayReport, cap: number): RelayReport {
  const hatches = [...report.escapeHatches];
  const steps = report.steps.map((step) => {
    if (!compressible(step.state) || !Array.isArray(step.data)) return step;
    const rows = step.data as unknown[];
    if (rows.length < 4) return step;
    const total = jsonSize(rows);
    if (total <= cap / 4) return step;
    const rowBudget = Math.max(1, Math.floor((cap / 4 / total) * rows.length));
    const kept = rows.slice(0, rowBudget);
    const omitted = rows.length - kept.length;
    if (omitted <= 0) return step;
    const refetch = `{"op":"${step.op}","offset":${rowBudget}}`;
    const hatch = `Refetch full rows: ${refetch}`;
    if (!hatches.includes(hatch)) hatches.push(hatch);
    return {
      ...step,
      data: [...kept, { _elided: true, omittedRows: omitted, refetch }],
    };
  });
  return { ...report, steps, escapeHatches: hatches };
}

/** Tier 2: head+tail digest of any remaining oversized data blob. */
function tier2DigestBlobs(report: RelayReport, cap: number): RelayReport {
  const hatches = [...report.escapeHatches];
  const digestNote = `[DIGEST] {N} chars elided (cap ${cap.toLocaleString('en-US')}). Re-fetch with {"op":"report","round":${report.round}}.`;
  const perStepBudget = Math.max(400, Math.floor(cap / Math.max(1, report.steps.length)));
  const steps = report.steps.map((step) => {
    if (!compressible(step.state) || step.data === undefined) return step;
    const asText = typeof step.data === 'string' ? step.data : safeStringify(step.data);
    if (asText.length <= perStepBudget) return step;
    const head = asText.slice(0, Math.floor(perStepBudget * 0.6));
    const tail = asText.slice(-Math.floor(perStepBudget * 0.2));
    const elided = asText.length - head.length - tail.length;
    const line = digestNote.replace('{N}', String(elided));
    if (!hatches.includes(`Re-fetch round data: {"op":"report","round":${report.round}}`)) {
      hatches.push(`Re-fetch round data: {"op":"report","round":${report.round}}`);
    }
    return { ...step, data: `${head}\n${line}\n${tail}` };
  });
  return { ...report, steps, escapeHatches: hatches };
}

/** Tier 3: counts-only last resort. */
function tier3CountsOnly(report: RelayReport): RelayReport {
  const hatches = [...report.escapeHatches];
  const steps = report.steps.map((step) => {
    if (!compressible(step.state) || step.data === undefined) return step;
    const count = Array.isArray(step.data) ? step.data.length : 1;
    const refetch = `{"op":"${step.op}","offset":0}`;
    const hatch = `Refetch counts-only data: ${refetch}`;
    if (!hatches.includes(hatch)) hatches.push(hatch);
    return { ...step, data: { _countsOnly: true, count, refetch } };
  });
  return { ...report, steps, escapeHatches: hatches };
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'null';
  } catch {
    return '(unserializable)';
  }
}

/** Compress a report down to ≤ cap chars of serialized JSON (ladder above). */
export function compressRelayReport(report: RelayReport, cap = RELAY_REPORT_CAP_DEFAULT): RelayReport {
  if (jsonSize(report) <= cap) return report;
  let work: RelayReport = tier1ElideDataRows(report, cap);
  if (jsonSize(work) <= cap) return work;
  work = tier2DigestBlobs(work, cap);
  if (jsonSize(work) <= cap) return work;
  work = tier3CountsOnly(work);
  return work;
}

/**
 * Bound ONE step's read data to the step's own max_chars (inline digest —
 * the data is replaced by a head + DIGEST marker when oversized).
 */
export function boundData(data: unknown, maxChars?: number): unknown {
  if (maxChars === undefined) return data;
  const s = safeStringify(data);
  if (s.length <= maxChars) return data;
  const head = s.slice(0, Math.floor(maxChars * 0.7));
  return `${head}\n[DIGEST] ${s.length - head.length} chars elided (step max_chars ${maxChars}). Re-fetch with a narrower view or fields list.`;
}

// ---------------------------------------------------------------------------
// Pure READ view shaping (used by the executor on raw store rows)
// ---------------------------------------------------------------------------

export type ViewControls = {
  view: RelayReadView;
  fields?: string[];
  limit?: number;
  offset?: number;
  maxChars?: number;
};

/** Keep only requested fields (when a fields list was given). */
export function pickFields<T extends Record<string, unknown>>(obj: T, fields?: string[]): Record<string, unknown> {
  if (!fields || fields.length === 0) return { ...obj };
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f in obj) out[f] = obj[f];
  }
  return out;
}

/** Apply offset/limit paging to a row list. */
export function pageRows<T>(rows: T[], controls: Pick<ViewControls, 'limit' | 'offset'>): T[] {
  const offset = controls.offset ?? 0;
  const sliced = rows.slice(offset);
  return controls.limit === undefined ? sliced : sliced.slice(0, controls.limit);
}

/** One lesson projected by view. */
export function shapeLessonRow(row: LessonRow, view: RelayReadView): Record<string, unknown> {
  switch (view) {
    case 'names':
      return { id: row.id, title: row.title };
    case 'summary':
      return {
        id: row.id,
        title: row.title,
        level: row.level,
        difficulty: row.difficulty,
        kind: row.kind,
        chapterId: row.chapterId,
        source: row.source,
        targetVocab: (row.targetVocab ?? []).slice(0, 8).map((v) => v.word),
        grammarRefs: (row.grammarRefs ?? []).slice(0, 4),
        blocks: (row.blocks ?? []).length,
      };
    case 'meta':
      return {
        id: row.id,
        title: row.title,
        level: row.level,
        difficulty: row.difficulty,
        kind: row.kind,
        chapterId: row.chapterId,
        source: row.source,
        version: row.version,
        batchId: row.batchId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        targetVocab: (row.targetVocab ?? []).map((v) => v.word),
        grammarRefs: row.grammarRefs,
        blocks: (row.blocks ?? []).map((b) => b.type),
      };
    case 'full':
      return { ...row };
  }
}

/** Shape a lessons result set (paging + view + fields). */
export function shapeLessonsView(
  rows: LessonRow[],
  controls: ViewControls,
  extras?: { total?: number; completedIds?: string[] },
): unknown[] {
  return pageRows(rows, controls).map((row) => {
    const shaped = shapeLessonRow(row, controls.view);
    if (controls.view === 'meta' && extras?.completedIds) {
      shaped.completed = extras.completedIds.includes(row.id);
    }
    return pickFields(shaped, controls.fields);
  });
}

/** One learner item projected by view (paged). */
export function shapeLearnerItem(item: LearnerItem): Record<string, unknown> {
  return {
    key: item.key,
    type: item.type,
    hsk: item.hsk,
    overall: item.dimensions.overall?.state ?? 'unseen',
    updatedAt: item.updatedAt,
  };
}

/** weak_clusters view: group weak items (learning/encountered) by dimension. */
export function weakClusters(items: LearnerItem[]): Array<{ dimension: string; items: string[] }> {
  const buckets = new Map<string, string[]>();
  for (const item of items) {
    for (const [dim, rec] of Object.entries(item.dimensions ?? {})) {
      const state = (rec as { state?: string } | undefined)?.state;
      if (state === 'learning' || state === 'encountered') {
        const list = buckets.get(dim) ?? [];
        list.push(item.key);
        buckets.set(dim, list);
      }
    }
  }
  return [...buckets.entries()].map(([dimension, keys]) => ({ dimension, items: keys.slice(0, 40) }));
}

/** recent_mistakes view rows from raw attempt rows. */
export function shapeMistake(a: AttemptRow): Record<string, unknown> {
  return {
    dimension: a.dimension,
    itemId: a.itemId,
    lessonId: a.lessonId,
    exerciseId: a.exerciseId,
    response: a.response,
    expected: a.expected,
    ts: a.ts,
  };
}

/** One note projected by view. */
export function shapeNoteRow(row: NoteRow, view: RelayReadView): Record<string, unknown> {
  const preview = (row.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  switch (view) {
    case 'names':
      return { id: row.id, title: row.title };
    case 'summary':
      return { id: row.id, title: row.title, tags: row.tags, preview };
    case 'meta':
      return { id: row.id, title: row.title, tags: row.tags, preview, createdAt: row.createdAt, updatedAt: row.updatedAt, size: (row.body ?? '').length };
    case 'full':
      return { ...row };
  }
}

// ---------------------------------------------------------------------------
// sessionHistory / stateBlock line builders (pure)
// ---------------------------------------------------------------------------

/** One line per prior round: `R1 · committed · <summary (≤80 chars)>`. */
export function sessionHistoryLines(rounds: ReadonlyArray<{ round: number; plan: unknown; report: unknown }>): string[] {
  const lines: string[] = [];
  for (const r of rounds) {
    const report = isRecord(r.report) ? r.report : {};
    const status = typeof report.commitStatus === 'string' ? report.commitStatus : 'unknown';
    const plan = isRecord(r.plan) ? r.plan : {};
    const session = isRecord(plan.session) ? plan.session : {};
    const summary = typeof session.summary === 'string' ? session.summary : '';
    lines.push(`R${r.round} · ${status}${summary ? ` · ${truncate(summary, 80)}` : ''}`);
  }
  return lines;
}

/** The touched-entity ledger entry (mutable accumulator for the executor). */
export type EntityLedgerEntry = { id: string; title: string; status: string; nErr: number; firstErr: string; links: number };

export class EntityLedger {
  private readonly map = new Map<string, EntityLedgerEntry>();

  touch(id: string, title: string, status: string): void {
    const cur = this.map.get(id) ?? { id, title, status, nErr: 0, firstErr: '', links: 0 };
    cur.status = status;
    cur.title = title || cur.title;
    this.map.set(id, cur);
  }

  error(id: string, message: string): void {
    const cur = this.map.get(id);
    if (!cur) return;
    cur.nErr += 1;
    if (!cur.firstErr) cur.firstErr = truncate(message, 60);
  }

  link(id: string, count = 1): void {
    const cur = this.map.get(id);
    if (cur) cur.links += count;
  }

  /** stateBlock lines: "id | title | status | n_err | first_err | links" */
  lines(): string[] {
    return [...this.map.values()].map(
      (e) => `${e.id} | ${truncate(e.title, 40)} | ${e.status} | ${e.nErr} | ${e.firstErr || '-'} | ${e.links}`,
    );
  }
}

/** Learner-state ordering used by weak-cluster ranking (documentation only). */
export const WEAK_STATES: readonly LearnerState[] = ['unseen', 'encountered', 'learning'];
