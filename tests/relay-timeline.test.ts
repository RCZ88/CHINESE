/**
 * tests/relay-timeline.test.ts — the PURE timeline model behind the V5
 * chronological round-by-round relay timeline (灵枢 Relay · 回合) in
 * RelayPasteDoor.tsx.
 *
 * Covered: empty session → Round 1 active; 2 completed rounds → next is
 * Round 3; chronological ordering; canUndoRound (read-only false, already
 * undone false, committed true); per-step summary pills; per-round undo batch
 * resolution; ask_human pending blocks auto-advance until answered.
 */
import { describe, expect, it } from 'vitest';
import {
  canUndoRound,
  nextSlotFocusTarget,
  resolveRoundBatch,
  roundKindOf,
  roundSummaryPills,
  roundTimelineModel,
  undoLedgerLabel,
  type RoundTimelineEntry,
} from '@/components/aibridge/RelayPasteDoor';
import type { RelayReport, ReportStep } from '@/lib/relay/contracts';
import type { AiActionBatch, RelayRoundLog, RelaySessionRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixtures (schema-valid hanzi.report.v1 payloads — the model coerces them)
// ---------------------------------------------------------------------------

type StepOver = Partial<ReportStep> & { step: number; op: string };

function step(s: StepOver): ReportStep {
  return { state: 'read', ms: 10, detail: 'ok', ...s } as ReportStep;
}

function report(over: {
  round: number;
  commitStatus: RelayReport['commitStatus'];
  steps?: ReportStep[];
  taskGroupId?: string;
}): RelayReport {
  return {
    format: 'hanzi.report.v1',
    taskGroupId: over.taskGroupId ?? 'grp_test_01',
    round: over.round,
    commitStatus: over.commitStatus,
    sessionHistory: [],
    stateBlock: [],
    steps: over.steps ?? [step({ step: 1, op: 'query_lessons', state: 'read', detail: '1,042 total / 18 in Aspect' })],
    stages: [],
    answers: [],
    escapeHatches: [],
  };
}

function planRecord(over: { taskTitle?: string; asks?: number } = {}): Record<string, unknown> {
  const steps: Record<string, unknown>[] = [
    { op: 'query_lessons', view: 'summary' },
    { op: 'selfcheck' },
  ];
  if (over.asks) {
    steps.push({ op: 'ask_human', questionId: 'q1', kind: 'creative-fork', prompt: 'Pick a direction', options: ['A', 'B'] });
  }
  return {
    format: 'hanzi.plan.v1',
    taskGroupId: 'grp_test_01',
    taskTitle: over.taskTitle ?? 'HSK 3 Aspect Expansion',
    session: { status: 'continue', summary: 'round fixture' },
    steps,
  };
}

function writePlanRecord(): Record<string, unknown> {
  return {
    format: 'hanzi.plan.v1',
    taskGroupId: 'grp_test_01',
    taskTitle: 'HSK 3 Aspect Expansion',
    session: { status: 'continue', summary: 'write round fixture' },
    steps: [
      { op: 'create_lesson', ref: '$l_zhe', title: '持续状态 着' },
      { op: 'link_lessons', from: 'lt_x', to: '$l_zhe', relationType: 'continuation' },
    ],
  };
}

function roundLog(over: {
  round: number;
  report: RelayReport;
  plan?: Record<string, unknown>;
  at?: number;
}): RelayRoundLog {
  return { round: over.round, plan: over.plan ?? planRecord(), report: over.report, at: over.at ?? 1_700_000_000_000 + over.round * 1000 };
}

function session(rounds: RelayRoundLog[], over: Partial<RelaySessionRow> = {}): RelaySessionRow {
  return {
    id: 'grp_test_01',
    taskTitle: 'HSK 3 Aspect Expansion',
    status: 'active',
    refMap: {},
    stepHashes: {},
    rounds,
    createdAt: 1,
    updatedAt: 2,
    ...over,
  };
}

function batch(over: {
  summary: string;
  appliedAt?: number;
  undone?: boolean;
  ids?: string[];
  id?: string;
}): AiActionBatch {
  return {
    id: over.id ?? 'bat_1',
    mutationBatchId: 'mb_1',
    task: 'autonomous-bundle',
    transport: 'manual',
    summary: over.summary,
    appliedAt: over.appliedAt ?? 1_700_000_000_000 + 2500,
    undone: over.undone ?? false,
    undoOps: (over.ids ?? ['lt_zhe_new', 'rel_1']).map((id) => ({ op: 'delete-row' as const, table: 'lessons' as const, id })),
  };
}

function committedReport(round: number, ids: string[]): RelayReport {
  return report({
    round,
    commitStatus: 'committed',
    steps: [
      step({ step: 1, op: 'query_lessons', state: 'read', detail: '1,042 total / 18 in Aspect' }),
      ...ids.map((id, i) =>
        step({ step: i + 2, op: 'create_lesson', state: 'done', target: id, detail: 'created', changed: [{ ref: '$l', id, status: 'created' }] }),
      ),
      step({ step: ids.length + 2, op: 'link_lessons', state: 'done', detail: 'linked 1 edge', changed: [{ id: 'rel_1', status: 'created' }] }),
    ],
  });
}

// ---------------------------------------------------------------------------
// Timeline model
// ---------------------------------------------------------------------------

describe('roundTimelineModel — slot numbering and ordering', () => {
  it('an empty session (or none) leaves Round 1 active with nothing completed', () => {
    const none = roundTimelineModel(null);
    expect(none.entries).toEqual([]);
    expect(none.completed).toEqual([]);
    expect(none.lastCompleted).toBeNull();
    expect(none.nextSlotNumber).toBe(1);
    expect(none.blockedReason).toBeNull();
    expect(nextSlotFocusTarget(none)).not.toBeNull();

    const empty = roundTimelineModel(session([]));
    expect(empty.nextSlotNumber).toBe(1);
    expect(empty.completed).toEqual([]);
    expect(nextSlotFocusTarget(empty)).not.toBeNull();
  });

  it('after 2 completed rounds the next slot is Round 3', () => {
    const s = session([
      roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) }),
      roundLog({
        round: 2,
        report: committedReport(2, ['lt_zhe_new']),
        plan: writePlanRecord(),
      }),
    ]);
    const m = roundTimelineModel(s, [
      batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 2', ids: ['lt_zhe_new', 'rel_1'] }),
    ]);
    expect(m.completed).toHaveLength(2);
    expect(m.lastCompleted?.round).toBe(2);
    expect(m.nextSlotNumber).toBe(3);
    expect(nextSlotFocusTarget(m)).not.toBeNull();
  });

  it('renders rounds in chronological order even when stored out of order', () => {
    const s = session([
      roundLog({ round: 3, report: committedReport(3, ['lt_b']) }),
      roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) }),
      roundLog({ round: 2, report: committedReport(2, ['lt_a']) }),
    ]);
    const m = roundTimelineModel(s);
    expect(m.entries.map((e) => e.round)).toEqual([1, 2, 3]);
    expect(m.completed.map((e) => e.round)).toEqual([1, 2, 3]);
    expect(m.nextSlotNumber).toBe(4);
  });

  it('a stored report that fails validation degrades honestly instead of throwing', () => {
    const broken = roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) });
    broken.report = { nope: true } as unknown as RelayReport;
    const m = roundTimelineModel(session([broken]));
    expect(m.entries).toHaveLength(1);
    expect(m.entries[0]!.report).toBeNull();
    expect(m.entries[0]!.commitStatus).toBeNull();
    expect(m.entries[0]!.pills).toEqual([]);
    expect(m.completed).toHaveLength(1); // an unreadable round never blocks the door forever
    expect(m.nextSlotNumber).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Undo predicate + batch resolution
// ---------------------------------------------------------------------------

describe('canUndoRound / resolveRoundBatch — per-round undo', () => {
  it('is false for read-only rounds (nothing was written)', () => {
    const m = roundTimelineModel(session([roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) })]));
    const readEntry = m.entries[0]!;
    expect(readEntry.kind).toBe('READ');
    expect(canUndoRound(readEntry)).toBe(false);
    expect(readEntry.undoable).toBe(false);
  });

  it('is false for a committed round whose batch is already undone (marked Undone, disabled)', () => {
    const m = roundTimelineModel(
      session([roundLog({ round: 2, report: committedReport(2, ['lt_zhe_new']), plan: writePlanRecord() })]),
      [batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 2', undone: true })],
    );
    const e = m.entries[0]!;
    expect(e.commitStatus).toBe('committed');
    expect(e.undone).toBe(true);
    expect(canUndoRound(e)).toBe(false);
    expect(m.undoLedger).toHaveLength(1); // still listed — as Undone, not undoable
  });

  it('is false for committed rounds with no resolvable batch, true for committed writes with one', () => {
    const s = session([roundLog({ round: 2, report: committedReport(2, ['lt_zhe_new']), plan: writePlanRecord() })]);
    const withoutBatch = roundTimelineModel(s, []);
    expect(withoutBatch.entries[0]!.batchId).toBeNull();
    expect(canUndoRound(withoutBatch.entries[0]!)).toBe(false);

    const withBatch = roundTimelineModel(s, [
      batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 2', ids: ['lt_zhe_new', 'rel_1'] }),
    ]);
    expect(withBatch.entries[0]!.batchId).toBe('bat_1');
    expect(canUndoRound(withBatch.entries[0]!)).toBe(true);
    expect(withBatch.entries[0]!.undoable).toBe(true);
  });

  it('is false for staged (waiting-human) write rounds — they have not finished', () => {
    const staged = report({
      round: 2,
      commitStatus: 'waiting-human',
      steps: [step({ step: 1, op: 'create_lesson', state: 'waiting', target: 'lt_zhe_new', detail: 'staged for review' })],
    });
    const m = roundTimelineModel(session([roundLog({ round: 2, report: staged, plan: writePlanRecord() })]));
    const e = m.entries[0]!;
    expect(e.finished).toBe(false);
    expect(e.kind).toBe('WRITE');
    expect(canUndoRound(e)).toBe(false);
  });

  it('resolves the batch by the frozen executor summary (round suffix + title) and rejects near-misses', () => {
    const log = roundLog({ round: 2, report: committedReport(2, ['lt_zhe_new']), plan: writePlanRecord() });
    const hit = batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 2', ids: ['lt_zhe_new', 'rel_1'] });
    const wrongRound = batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 3', id: 'bat_2' });
    const wrongTitle = batch({ summary: 'Other Task — 2 write(s), round 2', id: 'bat_3', ids: ['lt_other_1', 'lt_other_2'] });
    const legacy = batch({ summary: 'Autonomous bundle — 2 lesson(s), 1 link(s), 0 exclusion update(s)', id: 'bat_4' });

    expect(resolveRoundBatch(log, [wrongRound, wrongTitle, legacy])).toBeNull();
    expect(resolveRoundBatch(log, [hit, wrongRound, legacy])?.id).toBe('bat_1');
    // round 12 must not match a "round 1" suffix (digit boundary)
    const log12 = roundLog({ round: 12, report: committedReport(12, ['lt_x']), plan: writePlanRecord() });
    expect(resolveRoundBatch(log12, [batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 1', id: 'bat_5' })])).toBeNull();
  });

  it('labels ledger rows as "Round N: <first pill>"', () => {
    const m = roundTimelineModel(
      session([roundLog({ round: 2, report: committedReport(2, ['lt_zhe_new']), plan: writePlanRecord() })]),
      [batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 2', ids: ['lt_zhe_new', 'rel_1'] })],
    );
    expect(m.undoLedger).toHaveLength(1);
    expect(undoLedgerLabel(m.undoLedger[0]!)).toMatch(/^Round 2: query_lessons/);
  });
});

// ---------------------------------------------------------------------------
// Pills + round kind
// ---------------------------------------------------------------------------

describe('roundSummaryPills — one pill per step/op', () => {
  it('renders a pill per executed step with its op and compact detail', () => {
    const r = committedReport(2, ['lt_zhe_new']);
    const pills = roundSummaryPills(r);
    expect(pills).toHaveLength(3);
    expect(pills[0]).toContain('query_lessons');
    expect(pills[0]).toContain('1,042 total / 18 in Aspect');
    expect(pills[1]).toContain('create_lesson');
    expect(pills[1]).toContain('lt_zhe_new');
    expect(pills[2]).toContain('link_lessons');
  });

  it('marks failed and skipped steps in the pill and drops structural stage/note/role ops', () => {
    const r = report({
      round: 3,
      commitStatus: 'rejected',
      steps: [
        step({ step: 1, op: 'stage', state: 'done', detail: 'stage "draft"' }),
        step({ step: 2, op: 'note', state: 'done', detail: 'a note' }),
        step({ step: 3, op: 'create_lesson', state: 'failed', detail: 'L2: pinyin mismatch (2)' }),
        step({ step: 4, op: 'archive_lesson', state: 'skipped-by-user', detail: 'unchecked $l_2' }),
      ],
    });
    const pills = roundSummaryPills(r);
    expect(pills).toHaveLength(2);
    expect(pills[0]).toContain('create_lesson');
    expect(pills[0]).toContain('[failed]');
    expect(pills[1]).toContain('archive_lesson');
    expect(pills[1]).toContain('[skipped]');
  });

  it('caps the pill row honestly with a "+N more" tail', () => {
    const many = Array.from({ length: 20 }, (_, i) => step({ step: i + 1, op: 'query_notes', state: 'read', detail: 'note' }));
    const pills = roundSummaryPills(report({ round: 1, commitStatus: 'read-only', steps: many }));
    expect(pills).toHaveLength(15);
    expect(pills[14]).toBe('+6 more step(s)');
  });

  it('classifies the round kind: READ / WRITE / STOP', () => {
    expect(roundKindOf(report({ round: 1, commitStatus: 'read-only' }))).toBe('READ');
    expect(roundKindOf(committedReport(2, ['lt_zhe_new']))).toBe('WRITE');
    const stopped = report({
      round: 3,
      commitStatus: 'waiting-human',
      steps: [
        step({ step: 1, op: 'query_lessons', state: 'read', detail: 'read' }),
        step({ step: 2, op: 'ask_human', state: 'waiting', detail: 'Pick a direction' }),
      ],
    });
    expect(roundKindOf(stopped)).toBe('STOP');
  });
});

// ---------------------------------------------------------------------------
// ask_human blocking — no new slot until answered or skipped
// ---------------------------------------------------------------------------

describe('roundTimelineModel — ask_human pending blocks auto-advance', () => {
  const askReport = report({
    round: 2,
    commitStatus: 'waiting-human',
    steps: [
      step({ step: 1, op: 'query_lessons', state: 'read', detail: '18 in Aspect' }),
      step({ step: 2, op: 'ask_human', state: 'waiting', detail: 'Pick a direction' }),
      step({ step: 3, op: 'link_lessons', state: 'not-run', detail: 'halted' }),
    ],
  });

  it('a pending ask is the blocked, reconstructable ask round — no fresh slot spawns', () => {
    const m = roundTimelineModel(session([roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) }), roundLog({ round: 2, report: askReport, plan: planRecord({ asks: 1 }) })]));
    expect(m.blockedReason).toBe('ask');
    expect(m.askPending?.round).toBe(2);
    expect(m.askPending?.kind).toBe('STOP');
    expect(m.askPending?.plan).not.toBeNull(); // the ask panel reconstructs from the persisted plan
    expect(nextSlotFocusTarget(m)).toBeNull();
    // the finished READ round still renders as a card; the ask round does not
    expect(m.completed.map((e) => e.round)).toEqual([1]);
    expect(m.nextSlotNumber).toBe(3); // the resend will carry Round 3
  });

  it('once answered (the resend logs a finished Round 3) the next slot spawns again', () => {
    const answered = report({
      round: 3,
      commitStatus: 'read-only',
      steps: [
        step({ step: 1, op: 'ask_human', state: 'done', detail: 'answered: A' }),
        step({ step: 2, op: 'query_lessons', state: 'read', detail: '18 in Aspect' }),
      ],
    });
    const m = roundTimelineModel(
      session([
        roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) }),
        roundLog({ round: 2, report: askReport, plan: planRecord({ asks: 1 }) }),
        roundLog({ round: 3, report: answered, plan: planRecord() }),
      ]),
    );
    expect(m.blockedReason).toBeNull();
    expect(m.askPending).toBeNull();
    expect(nextSlotFocusTarget(m)).not.toBeNull();
    expect(m.completed.map((e) => e.round)).toEqual([1, 3]); // the waiting STOP round stays as history
    expect(m.nextSlotNumber).toBe(4);
  });

  it('a staged write round also blocks (approval pending), and unblocks on the commit flip', () => {
    const staged = report({
      round: 2,
      commitStatus: 'waiting-human',
      steps: [step({ step: 1, op: 'create_lesson', state: 'waiting', target: 'lt_zhe_new', detail: 'staged for review' })],
    });
    const waiting = roundTimelineModel(
      session([
        roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) }),
        roundLog({ round: 2, report: staged, plan: writePlanRecord() }),
      ]),
    );
    expect(waiting.blockedReason).toBe('staged');
    expect(nextSlotFocusTarget(waiting)).toBeNull();

    // commitStagedPreview REPLACES the round log with the committed report —
    // same round number, now finished, rounds.length unchanged
    const committed = committedReport(2, ['lt_zhe_new']);
    const after = roundTimelineModel(
      session([
        roundLog({ round: 1, report: report({ round: 1, commitStatus: 'read-only' }) }),
        roundLog({ round: 2, report: committed, plan: writePlanRecord() }),
      ]),
      [batch({ summary: 'HSK 3 Aspect Expansion — 2 write(s), round 2', ids: ['lt_zhe_new', 'rel_1'] })],
    );
    expect(after.blockedReason).toBeNull();
    expect(nextSlotFocusTarget(after)).not.toBeNull();
    expect(after.nextSlotNumber).toBe(3); // rounds.length is unchanged — the NEXT round is 3
    expect(after.completed.map((e) => e.round)).toEqual([1, 2]);
    expect(canUndoRound(after.entries[1]! as RoundTimelineEntry)).toBe(true);
  });
});
