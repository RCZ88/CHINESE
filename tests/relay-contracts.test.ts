/**
 * Relay Loop unit baselines — the three VERSIONED wire contracts, the op
 * registry, the L6 canonical hash and the report tier ladder:
 *  - hanzi.plan.v1 L0 shape validation (validatePlanInput): valid minimal plan,
 *    soft/hard step caps, strict envelopes/ops, Tier-0 detail lines.
 *  - canonicalJson + relayStepHash: key-order-insensitive hashing.
 *  - the 31-op registry (opListSummary / opJsonSchemas / opMeta / opKind).
 *  - buildRelayReport + compressRelayReport: Tier-1 row elision + refetch
 *    escape hatch, Tier-2 digest, Tier-0 fields NEVER elided (failed/waiting
 *    step data survives verbatim), sessionHistoryLines, shapeLessonsView.
 *  - the pure store helpers (filterLessons, graphNeighborhood,
 *    relayCommitToStagedBundle) — no Dexie here, fake-indexeddb only powers
 *    the executor suite (tests/relay-executor.test.ts).
 */
import { describe, it, expect } from 'vitest';
import {
  RELAY_PLAN_FORMAT,
  RELAY_REPORT_FORMAT,
  RELAY_REF_FORMAT,
  MAX_STEPS_PER_PHASE,
  MAX_STEPS_HARD,
  sameTarget,
  isRef,
  truncate,
  type ReportStep,
} from '@/lib/relay/contracts';
import {
  OP_COUNT,
  opJsonSchemas,
  opListSummary,
  opMeta,
  opKind,
  FLOW_OP_NAMES,
  READ_OP_NAMES,
  WRITE_OP_NAMES,
  STOP_OP_NAMES,
} from '@/lib/relay/registry';
import { validatePlanInput } from '@/lib/relay/compiler';
import { canonicalJson, relayStepHash } from '@/lib/relay/hash';
import {
  buildRelayReport,
  compressRelayReport,
  sessionHistoryLines,
  shapeLessonsView,
  EntityLedger,
  RELAY_REPORT_CAP_DEFAULT,
} from '@/lib/relay/report';
import { filterLessons, graphNeighborhood, relayCommitToStagedBundle } from '@/lib/relay/store';
import type { LessonRow, LessonRelationRow, NoteRow, PassageAnalysisRow, RelaySessionRow, AiActionBatch } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

/** A minimal envelope with the given steps (validated through the L0 gate). */
function planJson(steps: unknown[], extra: Record<string, unknown> = {}) {
  return {
    format: RELAY_PLAN_FORMAT,
    taskGroupId: 'tg-contracts',
    taskTitle: 'Contract test task',
    session: { status: 'continue', summary: 'unit baseline' },
    steps,
    ...extra,
  };
}

/** A minimal schema-valid LessonRow (no optional dressing). */
function lessonRow(id: string, title: string): LessonRow {
  return {
    id,
    schemaVersion: 1,
    title,
    level: 'HSK 3',
    source: 'ai-generated',
    objectives: ['Use the structure'],
    prerequisites: [],
    targetVocab: [{ word: '学', pinyin: 'xué', meaning: 'to learn' }],
    grammarRefs: ['把 frame'],
    blocks: [{ type: 'core-intuition', id: `${id}_b1`, title: 'Intuition', body: 'What the frame does.' }],
    createdAt: 1,
    updatedAt: 1,
  };
}

/** One report step for the ladder fixtures. */
function reportStep(n: number, state: ReportStep['state'], data?: unknown, detail = 'ok'): Omit<ReportStep, 'detail'> & { detail: string } {
  return { step: n, op: 'query_lessons', state, ms: 1, detail, data };
}

// ---------------------------------------------------------------------------
// L0 — plan shape validation
// ---------------------------------------------------------------------------

describe('relay L0 — validatePlanInput (hanzi.plan.v1 envelope + registry ops)', () => {
  it('accepts a minimal valid plan', () => {
    const res = validatePlanInput(planJson([{ op: 'note', text: 'hello relay' }]));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('unexpected L0 failure');
    expect(res.plan.taskGroupId).toBe('tg-contracts');
    expect(res.plan.taskTitle).toBe('Contract test task');
    expect(res.plan.steps[0]!.op).toBe('note');
    expect(res.notes).toEqual([]);
  });

  it('accepts a read-only query step and applies the view default', () => {
    const res = validatePlanInput(planJson([{ op: 'query_lessons' }]));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('unexpected L0 failure');
    expect(res.plan.steps[0]).toMatchObject({ op: 'query_lessons', view: 'meta' });
  });

  it('rejects an unknown op with a Tier-0 detail line at the step path', () => {
    const res = validatePlanInput(planJson([{ op: 'teleport_lesson' }]));
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected L0 success');
    expect(res.details.length).toBeGreaterThanOrEqual(1);
    expect(res.details[0]!.startsWith('steps[0]')).toBe(true);
    // every detail line carries the fix-hint suffix (Tier-0 contract)
    expect(res.details[0]!.includes(' — ')).toBe(true);
    expect(res.prettified.length).toBeGreaterThan(0);
  });

  it('rejects more than 60 steps (hard cap) but keeps the soft cap advisory', () => {
    const tooMany = validatePlanInput(planJson(Array.from({ length: MAX_STEPS_HARD + 1 }, () => ({ op: 'note', text: 'x' }))));
    expect(tooMany.ok).toBe(false);
    if (tooMany.ok) throw new Error('unexpected L0 success');
    expect(tooMany.details[0]!.startsWith('steps')).toBe(true);

    // 31 steps (past the soft cap, under the hard cap) passes with a note
    const soft = validatePlanInput(planJson(Array.from({ length: MAX_STEPS_PER_PHASE + 1 }, () => ({ op: 'note', text: 'x' }))));
    expect(soft.ok).toBe(true);
    if (!soft.ok) throw new Error('unexpected L0 failure');
    expect(soft.notes).toEqual(['Plan carries 31 steps (soft cap 30) — consider splitting the round.']);
  });

  it('rejects an empty steps array', () => {
    const res = validatePlanInput(planJson([]));
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected L0 success');
    expect(res.details[0]!.startsWith('steps')).toBe(true);
  });

  it('rejects a missing taskGroupId with a field-level detail', () => {
    const raw = planJson([{ op: 'note', text: 'x' }] as { op: string; text: string }[]);
    delete (raw as Record<string, unknown>).taskGroupId;
    const res = validatePlanInput(raw);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected L0 success');
    expect(res.details[0]!.startsWith('taskGroupId')).toBe(true);
  });

  it('rejects a missing session block', () => {
    const raw = planJson([{ op: 'note', text: 'x' }]) as Record<string, unknown>;
    delete raw.session;
    const res = validatePlanInput(raw);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected L0 success');
    expect(res.details[0]!.startsWith('session')).toBe(true);
  });

  it('rejects an unknown envelope key (strict contract)', () => {
    const res = validatePlanInput(planJson([{ op: 'note', text: 'x' }], { extraKey: true }));
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected L0 success');
    expect(res.details.join(' ')).toContain('extraKey');
  });

  it('rejects an unknown key inside a step op (strict per-op objects)', () => {
    const res = validatePlanInput(planJson([{ op: 'note', text: 'x', bogus: 1 }]));
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected L0 success');
    expect(res.details.join(' ')).toContain('bogus');
  });

  it('rejects a wrong format literal', () => {
    const res = validatePlanInput(planJson([{ op: 'note', text: 'x' }], { format: 'hanzi.plan.v2' }));
    expect(res.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// L6 — canonical JSON + step hashing
// ---------------------------------------------------------------------------

describe('relay hash — canonicalJson + relayStepHash (L6)', () => {
  it('canonicalJson sorts object keys recursively', () => {
    expect(canonicalJson({ b: { d: 2, c: 1 }, a: 1 })).toBe('{"a":1,"b":{"c":1,"d":2}}');
  });

  it('canonicalJson drops undefined members and preserves array order', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson([2, 1])).toBe('[2,1]');
    expect(canonicalJson(null)).toBe('null');
  });

  it('two plans differing only in key order hash identically', async () => {
    const a = [{ op: 'note', text: 'a' }, { op: 'create_lesson', version: 1, lesson: { title: 'T', level: 'HSK 3', objectives: ['o'], prerequisites: [], targetVocab: [], grammarRefs: [], blocks: [] } }];
    const b = [{ text: 'a', op: 'note' }, { lesson: { blocks: [], grammarRefs: [], targetVocab: [], prerequisites: [], objectives: ['o'], level: 'HSK 3', title: 'T' }, version: 1, op: 'create_lesson' }];
    const [ha, hb] = await Promise.all([relayStepHash('tg-1', a), relayStepHash('tg-1', b)]);
    expect(ha).toBe(hb);
    expect(ha).toMatch(/^[0-9a-f]{64}$/);
  });

  it('different steps or a different taskGroupId produce a different hash', async () => {
    const h1 = await relayStepHash('tg-1', [{ op: 'note', text: 'a' }]);
    const h2 = await relayStepHash('tg-1', [{ op: 'note', text: 'b' }]);
    const h3 = await relayStepHash('tg-2', [{ op: 'note', text: 'a' }]);
    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

// ---------------------------------------------------------------------------
// The op registry
// ---------------------------------------------------------------------------

describe('relay registry — the 31-op taxonomy', () => {
  it('enumerates exactly 31 ops (3 flow + 11 read + 15 write + 2 stop)', () => {
    expect(OP_COUNT).toBe(31);
    expect(FLOW_OP_NAMES.length + READ_OP_NAMES.length + WRITE_OP_NAMES.length + STOP_OP_NAMES.length).toBe(31);
    expect(new Set([...FLOW_OP_NAMES, ...READ_OP_NAMES, ...WRITE_OP_NAMES, ...STOP_OP_NAMES]).size).toBe(31);
  });

  it('opJsonSchemas() carries a JSON Schema for every op', () => {
    const schemas = opJsonSchemas();
    expect(Object.keys(schemas).length).toBe(31);
    for (const name of [...WRITE_OP_NAMES, ...READ_OP_NAMES, ...FLOW_OP_NAMES, ...STOP_OP_NAMES]) {
      expect(schemas[name]).toBeTruthy();
      expect(schemas[name]!.type).toBe('object');
    }
  });

  it('opListSummary() lists the four kind sections and every op with its risk', () => {
    const text = opListSummary();
    expect(text).toContain('# Relay op registry (31 ops)');
    for (const section of ['## flow', '## read', '## write', '## stop']) expect(text).toContain(section);
    for (const name of ['stage', 'query_lessons', 'create_lesson', 'archive_lesson', 'ask_human', 'fixbatch']) {
      expect(text).toContain(`- ${name} —`);
    }
    expect(text).toContain('[risk: high]'); // archive_lesson
  });

  it('opMeta / opKind answer metadata and kind for every name', () => {
    expect(opMeta('query_lessons')?.kind).toBe('read');
    expect(opMeta('archive_lesson')?.risk).toBe('high');
    expect(opKind('create_lesson')).toBe('write');
    expect(opKind('stage')).toBe('flow');
    expect(opKind('ask_human')).toBe('stop');
    expect(opKind('teleport_lesson')).toBeUndefined();
    expect(opMeta('teleport_lesson')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// contracts primitives
// ---------------------------------------------------------------------------

describe('relay contracts — primitives', () => {
  it('sameTarget matches raw ids, ref aliases and ref↔id pairs', () => {
    const map = { $l_1: 'les_a' };
    expect(sameTarget('les_a', 'les_a', map)).toBe(true);
    expect(sameTarget('$l_1', '$l_1', map)).toBe(true);
    // the ref side resolves through the session refMap
    expect(sameTarget('$l_1', 'les_a', map)).toBe(true);
    expect(sameTarget('les_a', '$l_1', map)).toBe(false); // ids are never map keys
    expect(sameTarget('les_a', 'les_b', map)).toBe(false);
  });

  it('isRef narrows $-prefixed aliases only', () => {
    expect(isRef('$l_1')).toBe(true);
    expect(isRef('les_1')).toBe(false);
  });

  it('truncate caps honestly at the limit with an ellipsis marker', () => {
    expect(truncate('abcdef', 10)).toBe('abcdef');
    const out = truncate('x'.repeat(300), 220);
    expect(out.length).toBe(220);
    expect(out.endsWith('…')).toBe(true);
  });

  it('exposes the three format literals and the step caps', () => {
    expect(RELAY_PLAN_FORMAT).toBe('hanzi.plan.v1');
    expect(RELAY_REPORT_FORMAT).toBe('hanzi.report.v1');
    expect(RELAY_REF_FORMAT).toBe('hanzi.ref.v1');
    expect(MAX_STEPS_PER_PHASE).toBe(30);
    expect(MAX_STEPS_HARD).toBe(60);
  });
});

// ---------------------------------------------------------------------------
// buildRelayReport + the tier ladder
// ---------------------------------------------------------------------------

describe('relay report — buildRelayReport', () => {
  const base = {
    taskGroupId: 'tg-r',
    round: 1,
    commitStatus: 'committed' as const,
    sessionHistory: ['R0 · read-only · prior'],
    stateBlock: ['les_a | T | created | 0 | - | 0'],
    stages: [],
    answers: [],
    escapeHatches: ['{"op":"query_lessons","offset":50}'],
  };

  it('assembles a hanzi.report.v1 with detail hard-capped at 220 and deduped hatches', () => {
    const report = buildRelayReport({
      ...base,
      steps: [reportStep(1, 'done', undefined, 'x'.repeat(300))],
      escapeHatches: ['h1', 'h1', 'h2'],
    });
    expect(report.format).toBe('hanzi.report.v1');
    expect(report.taskGroupId).toBe('tg-r');
    expect(report.round).toBe(1);
    expect(report.commitStatus).toBe('committed');
    expect(report.steps[0]!.detail.length).toBe(220);
    expect(report.steps[0]!.detail.endsWith('…')).toBe(true);
    expect(report.escapeHatches).toEqual(['h1', 'h2']);
    expect(report.sessionHistory).toEqual(['R0 · read-only · prior']);
  });

  it('sessionHistoryLines renders one line per prior round with an 80-char summary cap', () => {
    const lines = sessionHistoryLines([
      { round: 1, plan: { session: { summary: 'S'.repeat(100) } }, report: { commitStatus: 'committed' } },
      { round: 2, plan: {}, report: { commitStatus: 'waiting-human' } },
    ]);
    expect(lines[0]).toBe(`R1 · committed · ${'S'.repeat(79)}…`);
    expect(lines[1]).toBe('R2 · waiting-human');
  });

  it('EntityLedger renders stateBlock lines: id | title | status | n_err | first_err | links', () => {
    const ledger = new EntityLedger();
    ledger.touch('les_a', 'Title', 'created');
    ledger.error('les_a', 'first error message that is quite long and will be truncated at sixty characters');
    ledger.error('les_a', 'second error');
    ledger.link('les_a', 3);
    const [line] = ledger.lines();
    expect(line!.startsWith('les_a | Title | created | 2 | ')).toBe(true);
    expect(line!.endsWith(' | 3')).toBe(true);
  });

  it('shapeLessonsView projects names/summary/meta/full with paging, fields and the completed flag', () => {
    const rows = [lessonRow('lt_1', 'One'), lessonRow('lt_2', 'Two'), lessonRow('lt_3', 'Three')];
    expect(shapeLessonsView(rows, { view: 'names' })).toEqual([
      { id: 'lt_1', title: 'One' },
      { id: 'lt_2', title: 'Two' },
      { id: 'lt_3', title: 'Three' },
    ]);
    const summary = shapeLessonsView(rows, { view: 'summary' }) as Record<string, unknown>[];
    expect(summary[0]!.targetVocab).toEqual(['学']);
    expect(summary[0]!.blocks).toBe(1);
    const meta = shapeLessonsView(rows, { view: 'meta', offset: 1, limit: 1 }, { completedIds: ['lt_2'] }) as Record<string, unknown>[];
    expect(meta.length).toBe(1);
    expect(meta[0]!.id).toBe('lt_2');
    expect(meta[0]!.completed).toBe(true);
    const full = shapeLessonsView(rows, { view: 'full' }) as Record<string, unknown>[];
    expect(full[0]!.objectives).toEqual(['Use the structure']);
    const fields = shapeLessonsView(rows, { view: 'meta', fields: ['id'] }) as Record<string, unknown>[];
    expect(fields[0]).toEqual({ id: 'lt_1' });
  });
});

describe('relay report — compressRelayReport (the tier ladder)', () => {
  const CAP = RELAY_REPORT_CAP_DEFAULT;

  function baseReport(steps: Array<Omit<ReportStep, 'detail'> & { detail: string }>) {
    return buildRelayReport({
      taskGroupId: 'tg-c',
      round: 1,
      commitStatus: 'read-only',
      sessionHistory: ['R0 · read-only · prior round'],
      stateBlock: ['les_a | Title | created | 0 | - | 0'],
      steps,
      stages: [{ stage: '1', title: '(implicit)', steps: [1], state: 'ran' }],
      answers: [{ questionId: 'q1', answer: 'approve' }],
      escapeHatches: [],
    });
  }

  it('returns the same report object when already under the cap', () => {
    const report = baseReport([reportStep(1, 'read', [{ id: 'lt_1' }], '1/1 lessons')]);
    expect(compressRelayReport(report, CAP)).toBe(report);
  });

  it('Tier 1: cuts oversized read rows, marks _elided, and appends the refetch escape hatch', () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ id: `lt_${i}`, title: `L${i} 时间→地点` }));
    const report = baseReport([reportStep(1, 'read', rows, '50/1200 lessons')]);
    expect(JSON.stringify(report).length).toBeGreaterThan(CAP);

    const out = compressRelayReport(report, CAP);
    const serialized = JSON.stringify(out);
    expect(serialized.length).toBeLessThanOrEqual(CAP);

    const step = out.steps[0]!;
    // Tier-0 step headers + detail survive verbatim
    expect(step.step).toBe(1);
    expect(step.op).toBe('query_lessons');
    expect(step.state).toBe('read');
    expect(step.detail).toBe('50/1200 lessons');
    // rows were cut — the data array is head rows + exactly one _elided marker
    expect(Array.isArray(step.data)).toBe(true);
    const data = step.data as unknown[];
    const kept = data.length - 1;
    expect(kept).toBeGreaterThanOrEqual(1);
    const marker = data[data.length - 1] as { _elided: boolean; omittedRows: number; refetch: string };
    expect(marker._elided).toBe(true);
    expect(marker.omittedRows).toBe(500 - kept);
    expect(marker.refetch).toBe(`{"op":"query_lessons","offset":${kept}}`);
    expect(out.escapeHatches).toContain(`Refetch full rows: {"op":"query_lessons","offset":${kept}}`);
    // Tier-0 report fields are never elided
    expect(out.commitStatus).toBe('read-only');
    expect(out.sessionHistory).toEqual(['R0 · read-only · prior round']);
    expect(out.stateBlock).toEqual(['les_a | Title | created | 0 | - | 0']);
    expect(out.answers).toEqual([{ questionId: 'q1', answer: 'approve' }]);
    expect(out.stages).toEqual([{ stage: '1', title: '(implicit)', steps: [1], state: 'ran' }]);
    expect(out.escapeHatches.length).toBeGreaterThanOrEqual(1);
  });

  it('Tier 2: digests a single huge non-array blob with a re-fetch hatch', () => {
    const report = baseReport([reportStep(1, 'done', 'X'.repeat(30_000), 'blob')]);
    expect(JSON.stringify(report).length).toBeGreaterThan(CAP);
    const out = compressRelayReport(report, CAP);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(CAP);
    const data = out.steps[0]!.data as string;
    expect(typeof data).toBe('string');
    expect(data).toContain('[DIGEST]');
    expect(data).toContain('chars elided');
    expect(data).toContain(`(cap ${CAP.toLocaleString('en-US')})`);
    expect(out.escapeHatches).toContain('Re-fetch round data: {"op":"report","round":1}');
  });

  it('NEVER elides failed/waiting step data (compress success, never compress failure)', () => {
    const failedBlob = 'F'.repeat(2_000);
    const waitingBlob = 'W'.repeat(1_500);
    const rows = Array.from({ length: 400 }, (_, i) => ({ id: `lt_${i}`, title: `L${i} 时间→地点` }));
    const report = baseReport([
      reportStep(1, 'failed', failedBlob, 'ERR1: boom'),
      reportStep(2, 'waiting', waitingBlob, 'awaiting human'),
      reportStep(3, 'read', rows, '400/400 lessons'),
    ]);
    const out = compressRelayReport(report, CAP);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(CAP);
    expect(out.steps[0]!.data).toBe(failedBlob); // verbatim
    expect(out.steps[1]!.data).toBe(waitingBlob); // verbatim
    expect(out.steps[0]!.detail).toBe('ERR1: boom');
    // the read step absorbed the cut
    const data = out.steps[2]!.data as unknown[];
    expect((data[data.length - 1] as { _elided: boolean })._elided).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Pure store helpers
// ---------------------------------------------------------------------------

describe('relay store — pure helpers (filterLessons / graphNeighborhood)', () => {
  const rows = [
    lessonRow('lt_1', 'One'),
    lessonRow('lt_2', 'Two'),
    lessonRow('lt_3', 'Three'),
  ];
  const ctx = { archivedIds: ['lt_3'], completedIds: ['lt_1'], inProgressIds: [], trackChapterIds: [] };

  it('filterLessons hides archived rows unless explicitly asked', () => {
    expect(filterLessons(rows, {}, ctx).map((r) => r.id)).toEqual(['lt_1', 'lt_2']);
    expect(filterLessons(rows, { status: 'archived' }, ctx).map((r) => r.id)).toEqual(['lt_3']);
    expect(filterLessons(rows, { status: 'completed' }, ctx).map((r) => r.id)).toEqual(['lt_1']);
  });

  it('filterLessons applies vocab / grammar / search / source predicates', () => {
    expect(filterLessons(rows, { vocabContains: '学' }, ctx).map((r) => r.id)).toEqual(['lt_1', 'lt_2']);
    expect(filterLessons(rows, { grammarContains: '把' }, ctx).map((r) => r.id)).toEqual(['lt_1', 'lt_2']);
    expect(filterLessons(rows, { search: 'two' }, ctx).map((r) => r.id)).toEqual(['lt_2']);
    expect(filterLessons(rows, { source: 'manual-import' }, ctx)).toEqual([]);
  });

  it('graphNeighborhood walks BFS depth 1 and 2 over the relation rows', () => {
    const rel = (id: string, from: string, to: string): LessonRelationRow => ({
      id,
      fromLessonId: from,
      toLessonId: to,
      relation: 'prerequisite',

      relationType: 'prerequisite',
      createdAt: 1,
    });
    const relations = [rel('r1', 'A', 'B'), rel('r2', 'B', 'C'), rel('r3', 'C', 'D')];
    const d1 = graphNeighborhood(relations, 'B', 1);
    expect([...d1.lessonIds].sort()).toEqual(['A', 'B', 'C']);
    expect(d1.relations.map((r) => r.id).sort()).toEqual(['r1', 'r2']);
    const d2 = graphNeighborhood(relations, 'B', 2);
    // lesson ids dedupe through the seen-set
    expect([...d2.lessonIds].sort()).toEqual(['A', 'B', 'C', 'D']);
    // NOTE (documented actual behavior — see BUG note in the test report):
    // the edge list is appended per BFS level without a visited guard, so an
    // edge whose endpoint stays in the growing frontier is pushed once per
    // level; the DISTINCT depth-2 neighborhood is still {r1, r2, r3}.
    const distinct = [...new Set(d2.relations.map((r) => r.id))].sort();
    expect(distinct).toEqual(['r1', 'r2', 'r3']);
    expect(d2.relations.length).toBe(5); // r1, r2 at level 0 + r1, r2, r3 at level 1
  });
});

describe('relay store — relayCommitToStagedBundle (MCP bridge artifact)', () => {
  it('maps 1:1 legacy actions and carries the lossless relayStagedWrites extension', () => {
    const lesson = { ...lessonRow('les_new', 'Relay lesson'), difficulty: 'standard' } as LessonRow;
    const rel: LessonRelationRow = {
      id: 'rel_1',
      fromLessonId: 'les_new',
      toLessonId: 'les_old',
      relation: 'continuation',

      relationType: 'continuation',
      note: 'next',
      createdAt: 1,
    };
    const note: NoteRow = { id: 'note_1', title: 'T', body: 'B', tags: ['ai'], createdAt: 1, updatedAt: 1 };
    const analysis: PassageAnalysisRow = {
      id: 'pa_1',
      passageId: 'psg_1',
      payload: {
        sentenceTranslations: [{ zh: '我学习。', en: 'I study.' }],
        grammarStructures: [],
        vocabNotes: [],
        generatedAt: 1,
      },
      createdAt: 1,
      updatedAt: 1,
    };
    const batch: AiActionBatch = {
      id: 'batch_1',
      mutationBatchId: 'mb_1',
      task: 'autonomous-bundle',
      transport: 'manual',
      summary: 's',
      appliedAt: 1,
      undone: false,
      undoOps: [],
    };
    const session: RelaySessionRow = {
      id: 'tg-bridge',
      taskTitle: 'T',
      status: 'active',
      refMap: {},
      stepHashes: {},
      rounds: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const artifact = relayCommitToStagedBundle({
      writes: [
        { kind: 'putLesson', row: lesson },
        { kind: 'putRelations', rows: [rel] },
        { kind: 'putNote', row: note },
        { kind: 'setRecommended', ids: [lesson.id] },
        { kind: 'applyPassageAnalysis', row: analysis },
      ],
      batch,
      session,
    });

    // legacy-compatible 1:1 mappings
    expect((artifact.create_lessons as Record<string, unknown>[]).length).toBe(1);
    expect((artifact.create_lessons as Record<string, unknown>[])[0]!.refId).toBe('les_new');
    expect(artifact.link_lessons).toEqual([{ fromRef: 'les_new', toRef: 'les_old', relation: 'continuation',
 relationType: 'continuation', note: 'next' }]);
    expect(artifact.create_notes_or_groups).toEqual([{ kind: 'note', title: 'T', body: 'B' }]);
    expect(artifact.set_recommended_next).toEqual(['les_new']);
    // unmapped relay-native ops ride along verbatim under the extension
    const ext = artifact.relayStagedWrites as { format: string; taskGroupId: string; writes: unknown[] };
    expect(ext.format).toBe('hanzi.relay.writes.v1');
    expect(ext.taskGroupId).toBe('tg-bridge');
    expect(ext.writes.length).toBe(5);
    expect(String(artifact.rationale)).toContain('relay-aware applier');
  });
});
