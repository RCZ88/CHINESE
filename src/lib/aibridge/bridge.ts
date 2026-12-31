/**
 * HANZI LAB — AIBridge runtime (expansion §1).
 *
 * Security guardrails are STRUCTURAL here, not advisory:
 *  - Stage → inspect diff → approve: nothing from an AI is ever applied on arrival.
 *  - Zero hard deletes: apply() only writes additive drafts or meta-value swaps
 *    recorded with inverse ops; the diff preview's `deletions` must stay empty.
 *  - 1-click undo: every applied batch records inverse operations replayable at
 *    any time without corrupting FSRS history.
 *  - MCP-staged artifacts flow into the SAME queue the UI badges.
 */
import { ulid } from 'ulid';
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import { extractJsonFromText } from '../lessons/schema';
import { saveLessonArtifact } from '../lessons/save';
import { parseTaskArtifact, compileBridgePrompt, diffForTask, fingerprintArtifact } from './tasks';
import { applyAutonomousBundle } from './bundle';
import type { AiTaskType, AiTransport, StagedChangeset, AiActionBatch, TaskRequest, UndoOp } from './types';
import type { ExamRunRow, SpeakingExerciseRow, CurriculumNodeRow, LessonRelationRow } from '../domain/types';
import { analyzePassage } from '../analysis/analyze';
import { createNote } from '../notes/clips';
import { applyTutorPlanChangeset } from './tasks';

// ---------------------------------------------------------------------------
// Mode A — manual web-chat exchange (zero API keys)
// ---------------------------------------------------------------------------

export function compileManualPrompt(req: TaskRequest) {
  return compileBridgePrompt(req);
}

/** Validate pasted AI output (from any web chat) and STAGE it for review. */
export async function stageManualPasted(
  task: AiTaskType,
  pastedText: string,
  meta: { contextRef?: string } = {},
): Promise<{ ok: boolean; changeset?: StagedChangeset; issues: string[] }> {
  const json = extractJsonFromText(pastedText);
  if (!json) {
    return { ok: false, issues: ['No JSON object found in the pasted text — copy the raw JSON reply from the AI chat.'] };
  }
  return stageValidated(task, json, 'manual', meta);
}

/** Stage an already-parsed artifact (used by manual + MCP import paths). */
export async function stageValidated(
  task: AiTaskType,
  artifactJson: unknown,
  transport: AiTransport,
  meta: { stagedBy?: string; contextRef?: string } = {},
): Promise<{ ok: boolean; changeset?: StagedChangeset; issues: string[] }> {
  const parsed = parseTaskArtifact(task, artifactJson);
  if (!parsed.ok) {
    return { ok: false, issues: parsed.issues };
  }
  const artifact = parsed.data;
  const diff = diffForTask(task, artifact);
  if (diff.deletions.length > 0) {
    return { ok: false, issues: ['Contract violation: artifact proposed deletions — hard deletes are blocked.'] };
  }
  const row: StagedChangeset = {
    id: ulid(),
    task,
    transport,
    createdAt: Date.now(),
    status: 'pending',
    rawJson: JSON.stringify(artifactJson),
    artifact,
    diff,
    stagedBy: meta.stagedBy,
  };
  await db.stagedChangesets.put(row);
  await recordAudit({
    actor: transport === 'mcp' ? 'system' : 'user',
    category: 'lesson',
    action: 'ai-changeset-staged',
    subject: `${task}:${row.id}`,
    detail: `Staged ${transport} AI changeset — ${diff.summary} (pending review)`,
  });
  return { ok: true, changeset: row, issues: parsed.issues };
}

// ---------------------------------------------------------------------------
// Mode B — direct API (server adapter, /api/ai/task)
// ---------------------------------------------------------------------------

export async function runViaApi(
  req: TaskRequest,
  opts: { spendCapUsd?: number; model?: string } = {},
): Promise<{ ok: boolean; changeset?: StagedChangeset; error?: string; issues: string[] }> {
  let res: Response;
  try {
    res = await fetch('/api/ai/task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: req.task, intent: req.intent, contextPacket: req.context, params: req.params, spendCapUsd: opts.spendCapUsd, model: opts.model }),
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'network error', issues: [] };
  }
  if (res.status === 503) {
    return { ok: false, error: 'provider_not_configured', issues: [] };
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { message?: string; issues?: string[] };
    return { ok: false, error: j.message ?? `HTTP ${res.status}`, issues: j.issues ?? [] };
  }
  const j = (await res.json()) as { artifact?: unknown; issues?: string[] };
  if (!j.artifact) return { ok: false, error: 'empty_response', issues: j.issues ?? [] };
  const staged = await stageValidated(req.task, j.artifact, 'api');
  return { ok: staged.ok, changeset: staged.changeset, error: staged.ok ? undefined : 'validation_failed', issues: staged.issues };
}

// ---------------------------------------------------------------------------
// Two-phase commit: inspect -> approve & apply (or reject)
// ---------------------------------------------------------------------------

export async function pendingChangesets(): Promise<StagedChangeset[]> {
  const rows = await db.stagedChangesets.where('status').equals('pending').toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function rejectChangeset(id: string): Promise<void> {
  await db.stagedChangesets.update(id, { status: 'rejected' });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'ai-changeset-rejected',
    subject: id,
    detail: 'Rejected staged AI changeset',
  });
}

/**
 * Approve & apply a staged changeset. Records an undoable mutation batch.
 * Non-destructive by construction:
 *  - lesson: put a NEW db.lessons row (inverse: delete that row)
 *  - dynamic-exam: put a NEW db.examRuns draft row (inverse: delete)
 *  - curriculum-grouping: swap db.meta 'curriculumModules' (inverse: restore)
 *  - exercise-feedback: ADVISORY ONLY — no state mutation, nothing to undo
 *  - note-extractions: creates pending extraction rows (inverse: delete rows)
 *  - speaking-practice: put a NEW db.speakingExercises row (inverse: delete)
 *  - passage-analysis: swap db.meta 'passageAnalysis:<id>|last' (inverse: restore)
 *  - word-enrichment: swap db.meta 'wordEnrichment:<word>|last' (inverse: restore)
 *  - hsk-assignment: swap db.meta 'hskNextAssignment' (+ a NEW db.lessons row
 *    when a full lesson is attached; inverse: restore + delete)
 *  - notes-organize: swap db.meta 'noteGroups' + ADDITIVE markdown appends to
 *    note bodies (inverse: restore meta + restore each prior note row)
 *  - note-lesson: put a NEW db.lessons row (inverse: delete that row)
 *  - autonomous-bundle: multi-lesson networks — see lib/aibridge/bundle.ts
 *    (applyAutonomousBundle handles the selective per-action application)
 */
export async function applyChangeset(id: string): Promise<{ ok: boolean; batchId?: string; error?: string }> {
  const cs = await db.stagedChangesets.get(id);
  if (!cs || cs.status !== 'pending') return { ok: false, error: 'not_pending' };
  const batchId = ulid();
  const undoOps: UndoOp[] = [];

  switch (cs.task) {
    case 'lesson':
    case 'lesson-v2': {
      // WS-3: the staged-queue apply path writes through the ONE shared save
      // helper (validate → fresh uuid → normalize → db.lessons). The artifact
      // was already zod-validated at stage time; the save re-validation is a
      // cheap safety net that can only refuse, never corrupt.
      // v5 relay fix: 'lesson-v2' is an explicit alias over the same shared
      // path (the unified lessonSchema accepts version-2 payloads), so a
      // staged V2 lesson can never fall through as a silent no-op — it
      // persists through saveLessonArtifact and records a real undo op.
      const lessonSource = (cs.artifact as { source?: 'offline-curriculum' | 'ai-generated' | 'manual-import' }).source;
      const saved = await saveLessonArtifact(cs.artifact, cs.transport === 'manual' ? 'manual' : lessonSource ?? 'api');
      if (!saved.ok) return { ok: false, error: `lesson_save_failed: ${saved.issues[0] ?? 'validation rejected'}` };
      undoOps.push({ op: 'delete-row', table: 'lessons', id: saved.id });
      break;
    }
    case 'dynamic-exam': {
      const exam = cs.artifact as {
        id: string;
        title: string;
        blueprint: 'hsk-mock' | 'weakness-checkpoint' | 'module-checkpoint';
        hskTrack: '2' | '3' | '26';
        level: number;
        pinyinRule: 'full' | 'reading-only' | 'writing-blanks-only' | 'none';
        timeLimitMinutes: number;
        items: ExamRunRow['items'];
      };
      const runId = `examrun_${ulid().toLowerCase()}`;
      const run: ExamRunRow = {
        id: runId,
        title: exam.title,
        blueprint: exam.blueprint,
        hskTrack: exam.hskTrack,
        level: exam.level,
        pinyinRule: exam.pinyinRule,
        timeLimitMinutes: exam.timeLimitMinutes,
        items: exam.items,
        status: 'in-progress',
        createdAt: Date.now(),
        integrity: { timed: true, tabSwitches: 0, pasteEvents: 0, dictionaryDisabled: true },
      };
      await db.examRuns.put(run);
      undoOps.push({ op: 'delete-row', table: 'examRuns', id: runId });
      break;
    }
    case 'curriculum-grouping': {
      const before = await db.meta.get('curriculumModules');
      const after = { key: 'curriculumModules', value: cs.artifact };
      await db.meta.put(after);
      undoOps.push({ op: 'restore-meta', key: 'curriculumModules', before: before?.value ?? null });
      break;
    }
    case 'exercise-feedback': {
      // advisory only — deliberately no mutation, no undo needed
      break;
    }
    case 'note-extractions': {
      const { extractions } = cs.artifact as { extractions: { value: string; kind: 'word' | 'character' | 'grammar'; pinyin?: string; meaning?: string; confidence: number }[] };
      const ids: string[] = [];
      for (const e of extractions.slice(0, 200)) {
        const rowId = ulid();
        ids.push(rowId);
        await db.extractions.put({
          id: rowId,
          documentId: 'ai-bridge',
          type: e.kind === 'character' ? 'character' : 'word',
          value: e.value,
          pinyin: e.pinyin,
          meaning: e.meaning,
          provenance: 'ai-suggested',
          confidence: e.confidence,
          confirmed: false,
          state: 'extracted',
          createdAt: Date.now(),
        });
      }
      // inverse: these are unconfirmed draft rows only — safe to delete on undo
      for (const rid of ids) undoOps.push({ op: 'delete-row', table: 'extractions', id: rid });
      break;
    }
    case 'speaking-practice': {
      // §4: staged speaking drill → ONE additive speakingExercises row; undo deletes it
      const sp = cs.artifact as unknown as SpeakingExerciseRow;
      const row: SpeakingExerciseRow = {
        ...sp,
        id: sp.id || `spk_${ulid().toLowerCase()}`,
        createdAt: typeof sp.createdAt === 'number' ? sp.createdAt : Date.now(),
        originalJson: sp.originalJson ?? sp,
      };
      await db.speakingExercises.put(row);
      undoOps.push({ op: 'delete-row', table: 'speakingExercises', id: row.id });
      break;
    }
    case 'passage-analysis': {
      // analysis snapshot under passageAnalysis:<id> (or :last) — meta swap, reversible
      const a = cs.artifact as { passageId?: string };
      const key = `passageAnalysis:${a.passageId ?? 'last'}`;
      const before = await db.meta.get(key);
      await db.meta.put({ key, value: cs.artifact });
      undoOps.push({ op: 'restore-meta', key, before: before?.value ?? null });
      break;
    }
    case 'word-enrichment': {
      // enrichment snapshot under wordEnrichment:<word> (or :last) — meta swap, reversible
      const a = cs.artifact as { word?: string };
      const key = `wordEnrichment:${a.word ?? 'last'}`;
      const before = await db.meta.get(key);
      await db.meta.put({ key, value: cs.artifact });
      undoOps.push({ op: 'restore-meta', key, before: before?.value ?? null });
      break;
    }
    case 'hsk-assignment': {
      // assignment guidance under hskNextAssignment — meta swap, reversible
      const before = await db.meta.get('hskNextAssignment');
      await db.meta.put({ key: 'hskNextAssignment', value: cs.artifact });
      undoOps.push({ op: 'restore-meta', key: 'hskNextAssignment', before: before?.value ?? null });
      // an attached full lesson lands as a NEW draft lesson row through the
      // shared save helper (delete on undo)
      const a = cs.artifact as { lesson?: unknown };
      if (a.lesson) {
        const lessonSource = (a.lesson as { source?: 'offline-curriculum' | 'ai-generated' | 'manual-import' }).source;
        const saved = await saveLessonArtifact(a.lesson, lessonSource ?? 'api');
        if (!saved.ok) return { ok: false, error: `lesson_save_failed: ${saved.issues[0] ?? 'validation rejected'}` };
        undoOps.push({ op: 'delete-row', table: 'lessons', id: saved.id });
      }
      break;
    }
    case 'notes-organize': {
      // groups under noteGroups — meta swap, reversible
      const before = await db.meta.get('noteGroups');
      await db.meta.put({ key: 'noteGroups', value: cs.artifact });
      undoOps.push({ op: 'restore-meta', key: 'noteGroups', before: before?.value ?? null });
      // additive markdown appends to note bodies — exact prior row kept for undo
      const { noteEnrichments } = cs.artifact as { noteEnrichments?: { noteId: string; markdownAppend: string }[] };
      for (const e of (noteEnrichments ?? []).slice(0, 50)) {
        const note = await db.notes.get(e.noteId);
        if (!note) continue; // unknown id — skip honestly, the diff preview shows it
        await db.notes.put({ ...note, body: `${note.body}\n\n---\n\n${e.markdownAppend}`, updatedAt: Date.now() });
        undoOps.push({ op: 'restore-note', id: note.id, before: note });
      }
      break;
    }
    case 'note-lesson': {
      // a full lesson built from notes → ONE additive lessons row through the
      // shared save helper; undo deletes exactly it
      const noteSource = (cs.artifact as { source?: 'offline-curriculum' | 'ai-generated' | 'manual-import' }).source;
      const saved = await saveLessonArtifact(cs.artifact, cs.transport === 'manual' ? 'manual' : noteSource ?? 'api');
      if (!saved.ok) return { ok: false, error: `lesson_save_failed: ${saved.issues[0] ?? 'validation rejected'}` };
      undoOps.push({ op: 'delete-row', table: 'lessons', id: saved.id });
      break;
    }
    case 'tutor-plan': {
      // self-contained apply: applyTutorPlan persists the TutorPlanRow, writes
      // its own undoable AiActionBatch, audits, and marks this changeset
      // applied — nothing left for the generic tail to do
      const out = await applyTutorPlanChangeset(id);
      if (!out.ok) return { ok: false, error: out.error };
      return { ok: true, batchId: out.batchId };
    }
    case 'passage': {
      // V5.8 relay create_passage — end-to-end wiring: the SAME analyzePassage
      // the reader composer uses segments the text; the row lands in
      // db.passages ready to open (undo deletes exactly it)
      const a = cs.artifact as { title: string; text: string; source?: 'paste' | 'note' | 'ocr' | 'file' };
      const analysis = await analyzePassage(a.text, { recordSightings: false });
      const now = Date.now();
      const passageId = `passage_${ulid().toLowerCase()}`;
      await db.passages.put({
        id: passageId,
        title: a.title || 'Relay passage',
        text: a.text,
        createdAt: now,
        updatedAt: now,
        sentences: analysis.sentences.map((s) => ({
          i: s.i,
          text: s.text,
          segments: s.tokens.map((t, ti) => ({ i: ti, text: t.text, isPunct: t.isPunct })),
        })),
        boundariesEdited: false,
        source: a.source ?? 'paste',
      });
      undoOps.push({ op: 'delete-row', table: 'passages', id: passageId });
      break;
    }
    case 'lesson-link': {
      // V5.8 relay link_lessons — ONE additive lessonRelations row (undo deletes it)
      const a = cs.artifact as {
        fromLessonId: string;
        toLessonId: string;
        relation: LessonRelationRow['relation'];
        note?: string;
      };
      const relId = `rel_${ulid().toLowerCase()}`;
      await db.lessonRelations.put({
        id: relId,
        fromLessonId: a.fromLessonId,
        toLessonId: a.toLessonId,
        relation: a.relation,
        relationType: a.relation,
        note: a.note,
        origin: 'ai',
        createdAt: Date.now(),
      });
      undoOps.push({ op: 'delete-row', table: 'lessonRelations', id: relId });
      break;
    }
    case 'ask-human': {
      // V5.8 relay ask_human — surfaces as a note (tags relay/ask-human);
      // answering happens wherever the learner reads notes
      const a = cs.artifact as { question: string; context?: string };
      const note = await createNote({
        title: `问 · ${a.question.slice(0, 48)}${a.question.length > 48 ? '…' : ''}`,
        body: `${a.question}${a.context ? `\n\nContext: ${a.context}` : ''}\n\n(Staged by the AI Relay — answer, then let the assistant continue.)`,
        tags: ['relay', 'ask-human'],
      });
      undoOps.push({ op: 'delete-row', table: 'notes', id: note.id });
      break;
    }
    case 'autonomous-bundle': {
      // v5 Workstream 2: multi-lesson autonomous network bundles. Generic
      // paths (old drawer / MCP staged apply) run with the default all-checked
      // selection; the AI Copilot Drawer calls applyAutonomousBundle directly
      // with the user's checkbox selection.
      const res = await applyAutonomousBundle(id);
      return res.ok ? { ok: true, batchId: res.batchId } : { ok: false, error: res.error };
    }
  }

  const batch: AiActionBatch = {
    id: ulid(),
    mutationBatchId: batchId,
    task: cs.task,
    transport: cs.transport,
    summary: cs.diff.summary,
    appliedAt: Date.now(),
    undone: false,
    undoOps,
  };
  await db.aiActions.put(batch);
  await db.stagedChangesets.update(id, { status: 'applied' });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'ai-changeset-applied',
    subject: `${cs.task}:${id}`,
    detail: `Applied staged AI changeset (${cs.transport}) — ${cs.diff.summary}. Batch ${batchId} reversible via 1-click undo.`,
    payload: { batchId, additions: cs.diff.additions.length },
  });
  return { ok: true, batchId };
}

// ---------------------------------------------------------------------------
// 1-click undo (rollback ledger)
// ---------------------------------------------------------------------------

export async function listAppliedBatches(limit = 50): Promise<AiActionBatch[]> {
  const rows = await db.aiActions.orderBy('appliedAt').reverse().limit(limit).toArray();
  return rows;
}

export async function undoBatch(batchId: string): Promise<{ ok: boolean; error?: string }> {
  let batch = await db.aiActions.get(batchId);
  if (!batch) {
    // v5 (WS-2): applyAutonomousBundle returns the mutationBatchId — when an
    // id of that kind is passed, resolve it to its ledger row (backward
    // compatible with the original aiActions.id convention).
    const rows = await db.aiActions.toArray();
    batch = rows.find((r) => r.mutationBatchId === batchId);
  }
  if (!batch) return { ok: false, error: 'batch_not_found' };
  if (batch.undone) return { ok: false, error: 'already_undone' };
  for (const op of batch.undoOps) {
    if (op.op === 'delete-row') {
      if (op.table === 'lessons') await db.lessons.delete(op.id);
      else if (op.table === 'examRuns') await db.examRuns.delete(op.id);
      else if (op.table === 'extractions') await db.extractions.delete(op.id);
      else if (op.table === 'speakingExercises') await db.speakingExercises.delete(op.id);
      else if (op.table === 'lessonRelations') await db.lessonRelations.delete(op.id);
      else if (op.table === 'curriculumNodes') await db.curriculumNodes.delete(op.id);
      else if (op.table === 'notes') await db.notes.delete(op.id);
      else if (op.table === 'vocabGroups') await db.vocabGroups.delete(op.id);
      else if (op.table === 'passages') await db.passages.delete(op.id);
      else if (op.table === 'tutorPlans') await db.tutorPlans.delete(op.id);
    } else if (op.op === 'restore-meta') {
      if (op.before === null || op.before === undefined) {
        await db.meta.delete(op.key);
      } else {
        await db.meta.put({ key: op.key, value: op.before });
      }
    } else if (op.op === 'restore-note') {
      // notes-organize inverse: the exact prior note row (body + updatedAt restored)
      await db.notes.put(op.before);
    } else if (op.op === 'restore-exclusions') {
      // autonomous-bundle inverse: the exact prior exclusion config row
      const before = op.before as { enabled?: boolean; autoIncludeMastered?: boolean; items?: unknown[] } | null;
      if (!before) {
        await db.exclusionConfig.delete('do-not-reteach');
      } else {
        await db.exclusionConfig.put({
          key: 'do-not-reteach',
          enabled: before.enabled ?? true,
          autoIncludeMastered: before.autoIncludeMastered ?? true,
          items: (before.items ?? []) as never,
        });
      }
    } else if (op.op === 'restore-curriculum-node') {
      // autonomous-bundle inverse: restore the prior node row (or delete when new)
      if (op.before === null || op.before === undefined) {
        await db.curriculumNodes.delete(op.id);
      } else {
        await db.curriculumNodes.put(op.before as CurriculumNodeRow);
      }
    }
  }
  await db.aiActions.update(batch.id, { undone: true });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'ai-batch-undone',
    subject: batch.id,
    detail: `Rolled back AI batch — ${batch.summary} (prior state restored, FSRS history untouched)`,
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Novelty fingerprints (anti-cheat for exams / repetition avoidance)
// ---------------------------------------------------------------------------

export async function priorExamFingerprints(): Promise<string[]> {
  const runs = await db.examRuns.toArray();
  return Promise.all(
    runs.filter((r) => r.status === 'completed').map((r) => r.verificationHash ?? r.id.slice(0, 8)),
  );
}

export async function fingerprintOf(artifact: unknown): Promise<string> {
  return fingerprintArtifact(artifact);
}
