/**
 * HANZI LAB v5 — Autonomous bundle runtime (Workstream 2 core).
 *
 * Stage → review (per-action checkboxes) → apply-selected → 1-click undo:
 *  - `stageAutonomousBundle` — validate pasted/returned AI JSON against the
 *    ai-autonomous-bundle contract and queue it for review (never applies).
 *  - `applyAutonomousBundle` — apply ONLY the user-selected subset of actions:
 *    writes every selected lesson (fresh ids, difficulty, batchId), wires
 *    lessonRelations edges (refs OR existing lesson ids), upserts curriculum
 *    nodes, applies exclusion updates, materializes practice drills as
 *    practice lessons, creates exam runs, notes/groups, and points the
 *    recommended-next highlight. ONE `mutationBatchId` reverses everything.
 *  - links whose from/to lesson was NOT selected are skipped honestly and
 *    reported — never a dangling edge.
 */
import { ulid } from 'ulid';
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import { saveLessonArtifact } from '../lessons/save';
import { validateLessonArtifact } from '../lessons/schema';
import { getExclusionConfig, applyExclusionUpdates } from '../exclusions/store';
import type { ExclusionConfig, LessonRelationType } from '../domain/types';
import type { StagedChangeset, AiActionBatch, AiTransport, UndoOp } from './types';
import {
  autonomousBundleSchema,
  normalizeToBundle,
  defaultSelection,
  type AutonomousBundle,
  type BundleSelection,
} from './bundle-schema';
import { nodeAliasesFor } from '@/lib/curriculum/compat';
import { updateLesson } from '@/lib/db/db';

// ---------------------------------------------------------------------------
// Stage
// ---------------------------------------------------------------------------

/** Validate + stage an autonomous bundle (or a bare lesson JSON, normalized). */
export async function stageAutonomousBundle(
  pastedOrReturned: string | unknown,
  transport: AiTransport,
  meta: { stagedBy?: string } = {},
): Promise<{ ok: boolean; changeset?: StagedChangeset; issues: string[] }> {
  let json: unknown = pastedOrReturned;
  if (typeof pastedOrReturned === 'string') {
    try {
      json = JSON.parse(pastedOrReturned);
    } catch {
      return { ok: false, issues: ['No valid JSON found in the pasted text — copy the raw JSON reply from the AI chat.'] };
    }
  }
  const normalized = normalizeToBundle(json);
  if (!normalized.ok) return { ok: false, issues: normalized.issues };
  const bundle = normalized.bundle;

  const counts = [
    bundle.create_lessons?.length ?? 0,
    bundle.link_lessons?.length ?? 0,
    bundle.upsert_curriculum_nodes?.length ?? 0,
    bundle.update_exclusions?.length ?? 0,
    bundle.create_practice?.length ?? 0,
    bundle.create_exam?.length ?? 0,
    bundle.create_notes_or_groups?.length ?? 0,
  ];
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0 && (bundle.request_more_context?.length ?? 0) === 0) {
    return { ok: false, issues: ['The bundle contains no actions and no context requests — nothing to stage.'] };
  }

  const summary = bundle.request_more_context?.length
    ? `Context request — ${(bundle.request_more_context ?? []).length} fetch(es) before generating`
    : `Autonomous bundle — ${bundle.create_lessons?.length ?? 0} lesson(s), ${bundle.link_lessons?.length ?? 0} link(s), ${bundle.update_exclusions?.length ?? 0} exclusion update(s)`;

  const row: StagedChangeset = {
    id: ulid(),
    task: 'autonomous-bundle',
    transport,
    createdAt: Date.now(),
    status: 'pending',
    rawJson: JSON.stringify(json),
    artifact: bundle,
    diff: {
      summary,
      additions: [
        ...(bundle.create_lessons ?? []).map((l) => `+ lesson "${l.title}"${l.difficulty ? ` (${l.difficulty})` : ''}`),
        ...(bundle.link_lessons ?? []).map((e) => `+ edge ${e.fromRef} →(${e.relationType})→ ${e.toRef}`),
        ...(bundle.update_exclusions ?? []).map((e) => `${e.action === 'add' ? '+' : '−'} exclusion ${e.key}`),
        ...(bundle.create_practice ?? []).map((p) => `+ practice ${p.drill}: ${p.title}`),
        ...(bundle.create_exam ?? []).map((x) => `+ exam "${x.title}"`),
        ...(bundle.create_notes_or_groups ?? []).map((n) => `+ ${n.kind}: ${n.title}`),
        ...(bundle.set_recommended_next?.length ? [`+ recommended next: ${bundle.set_recommended_next.join(', ')}`] : []),
      ],
      changes: [...(bundle.upsert_curriculum_nodes ?? []).map((n) => `~ curriculum node ${n.title}`)],
      deletions: [],
    },
    stagedBy: meta.stagedBy,
  };
  await db.stagedChangesets.put(row);
  await recordAudit({
    actor: transport === 'mcp' ? 'system' : 'user',
    category: 'lesson',
    action: 'ai-bundle-staged',
    subject: row.id,
    detail: `Staged ${transport} autonomous bundle — ${summary} (pending review)`,
  });
  return { ok: true, changeset: row, issues: [] };
}

/** Re-validate a staged bundle artifact from its stored JSON (defensive). */
function parseBundleArtifact(artifact: unknown): AutonomousBundle {
  const parsed = autonomousBundleSchema.safeParse(artifact);
  if (parsed.success) return parsed.data;
  // staged artifacts were validated at stage time — a re-parse failure means
  // legacy storage; normalize is the safety net
  const n = normalizeToBundle(artifact);
  return n.ok ? n.bundle : { bundleVersion: 1 };
}

// ---------------------------------------------------------------------------
// Apply (selected actions only)
// ---------------------------------------------------------------------------

export type BundleApplyResult = {
  ok: boolean;
  batchId?: string;
  createdLessonIds?: string[];
  skippedLinks?: number;
  error?: string;
};

/** Convert a practice-drill spec into a valid practice LessonRow payload. */
function practiceToLessonPayload(
  p: { title: string; drill: string; focus?: string[]; note?: string; exercises?: unknown[] },
  id: string,
): Record<string, unknown> {
  const blocks: Record<string, unknown>[] = [];
  blocks.push({
    type: 'core-intuition',
    id: `${id}_intro`,
    title: `Targeted ${p.drill} practice`,
    body: p.note ?? `Focused ${p.drill} drill${p.focus?.length ? ` covering: ${p.focus.join('、')}` : ''}. Work through each item — fresh attempts are logged against your learner model.`,
  });
  const exercises = Array.isArray(p.exercises) ? p.exercises : [];
  for (const ex of exercises) {
    const e = ex as Record<string, unknown> & { id?: string };
    blocks.push({ type: 'exercise', id: `${id}_${e.id ?? ulid().toLowerCase()}`, exercise: { ...e, id: `${id}_${e.id ?? ulid().toLowerCase()}` } });
  }
  if (!exercises.length && p.focus?.length) {
    blocks.push({
      type: 'vocab-cards',
      id: `${id}_focus`,
      title: 'Drill focus items',
      items: p.focus.map((w) => ({ word: w, pinyin: '—', meaning: 'drill focus item' })),
    });
  }
  // lessonSchema requires targetVocab min(1) with non-empty pinyin/meaning —
  // raw drill focus keys carry no dictionary data, so they get an honest dash
  // gloss instead of the empty strings that failed validation (v5 repair).
  const vocab = (p.focus ?? []).map((w) => ({ word: w, pinyin: '—', meaning: 'drill focus item' }));
  if (!vocab.length) vocab.push({ word: p.drill, pinyin: '—', meaning: 'targeted practice drill' });
  return {
    // lessonSchema requires these identity fields — without them the practice
    // payload silently failed validateLessonArtifact and the drill never
    // materialized (v5 repair: fill the required contract shape; the shared
    // save helper still mints a FRESH id + timestamps on write).
    id,
    schemaVersion: 1,
    source: 'ai-generated',
    title: p.title,
    level: 'targeted practice',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    objectives: [`Sharpen ${p.drill} performance${p.focus?.length ? ` on ${p.focus.slice(0, 8).join('、')}` : ''}`],
    prerequisites: [],
    targetVocab: vocab,
    grammarRefs: [],
    blocks,
  };
}

/**
 * Apply the user-selected subset of a staged autonomous bundle. Everything is
 * recorded under ONE undoable mutation batch.
 */
export async function applyAutonomousBundle(
  changesetId: string,
  selection?: BundleSelection,
): Promise<BundleApplyResult> {
  const cs = await db.stagedChangesets.get(changesetId);
  if (!cs || cs.status !== 'pending') return { ok: false, error: 'not_pending' };
  const bundle = parseBundleArtifact(cs.artifact);
  const sel = selection ?? defaultSelection(bundle);
  const batchId = ulid();
  const undoOps: UndoOp[] = [];
  const createdLessonIds: string[] = [];
  let skippedLinks = 0;

  // ---- 1. lessons -----------------------------------------------------------
  // refId -> real lesson id map (for links + notes + recommended-next)
  const refToId = new Map<string, string>();
  for (const l of bundle.create_lessons ?? []) {
    if (!sel.lessons[l.refId]) continue;
    const { refId: _ref, difficulty, chapterTitle: _ct, trackId: _tid, ...lessonPayload } = l;
    // bundle lessons may omit id/source/timestamps (the client owns those) —
    // inject placeholder values so the shared lessonSchema validation passes;
    // saveLessonArtifact mints the real fresh uuid + timestamps + transport-
    // derived source anyway.
    const candidate = {
      ...lessonPayload,
      id: lessonPayload.id ?? `bundleref_${_ref}`,
      source: lessonPayload.source ?? (cs.transport === 'manual' ? 'manual-import' : 'ai-generated'),
      createdAt: lessonPayload.createdAt ?? Date.now(),
      updatedAt: lessonPayload.updatedAt ?? Date.now(),
    };
    const saved = await saveLessonArtifact(candidate, cs.transport === 'manual' ? 'manual' : 'ai-generated');
    if (!saved.ok) continue; // stage-time validation passed; defensive skip only
    // enrich the saved row with v5 network fields (difficulty, batchId)
    await updateLesson(saved.id, {
      ...(difficulty ? { difficulty, difficultySource: 'ai' as const } : {}),
      batchId,
      kind: 'standalone',
    });
    refToId.set(l.refId, saved.id);
    createdLessonIds.push(saved.id);
    undoOps.push({ op: 'delete-row', table: 'lessons', id: saved.id });
  }

  const resolveRef = (ref: string): string | undefined => refToId.get(ref) ?? (ref.startsWith('ref_') ? undefined : ref);

  // ---- 2. links (lessonRelations edges) -------------------------------------
  type LinkRow = { fromLessonId: string; toLessonId: string; relationType: LessonRelationType; note?: string };
  const linkRows: LinkRow[] = [];
  for (const link of bundle.link_lessons ?? []) {
    const idx = (bundle.link_lessons ?? []).indexOf(link);
    if (!sel.links[idx]) continue;
    const fromId = resolveRef(link.fromRef);
    const toId = resolveRef(link.toRef);
    if (!fromId || !toId) {
      // the endpoint was not selected (or an unknown ref) — skip honestly
      skippedLinks += 1;
      continue;
    }
    linkRows.push({ fromLessonId: fromId, toLessonId: toId, relationType: link.relationType, note: link.note });
  }
  for (const lr of linkRows) {
    const relId = `rel_${ulid().toLowerCase()}`;
    await db.lessonRelations.put({
      id: relId,
      fromLessonId: lr.fromLessonId,
      toLessonId: lr.toLessonId,
      relation: lr.relationType,
      relationType: lr.relationType,
      batchId,
      note: lr.note,
      createdAt: Date.now(),
    });
    undoOps.push({ op: 'delete-row', table: 'lessonRelations', id: relId });
  }

  // ---- 3. curriculum nodes ---------------------------------------------------
  for (const [i, node] of (bundle.upsert_curriculum_nodes ?? []).entries()) {
    if (!sel.curriculumNodes[i]) continue;
    const id = node.id ?? `node_${ulid().toLowerCase()}`;
    const before = await db.curriculumNodes.get(id);
    const attachIds = (node.attachLessonRefs ?? []).map(resolveRef).filter((x): x is string => !!x);
    await db.curriculumNodes.put({
      id,
      parentId: node.parentId ?? null,
      ...nodeAliasesFor({ kind: node.kind, order: node.order }),
      title: node.title,
      track: node.track,
      order: node.order,
      attachLessonIds: attachIds,
      createdAt: before?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    });
    undoOps.push({ op: 'restore-curriculum-node', id, before: before ?? null });
  }

  // ---- 4. exclusion updates --------------------------------------------------
  const exclusionUpdates = (bundle.update_exclusions ?? []).filter((_, i) => sel.exclusions[i]);
  if (exclusionUpdates.length) {
    const beforeConfig: ExclusionConfig | null = (await getExclusionConfig()) ?? null;
    await applyExclusionUpdates(exclusionUpdates);
    undoOps.push({ op: 'restore-exclusions', before: beforeConfig });
  }

  // ---- 5. practice drills (materialized as practice lessons) -----------------
  for (const p of bundle.create_practice ?? []) {
    const key = p.refId ?? p.title;
    if (!sel.practice[key]) continue;
    const pid = `practice_${ulid().toLowerCase().slice(0, 8)}`;
    const payload = practiceToLessonPayload(p, pid);
    const saved = await saveLessonArtifact(payload, cs.transport === 'manual' ? 'manual' : 'ai-generated');
    if (!saved.ok) continue;
    await updateLesson(saved.id, { batchId, kind: 'practice', difficulty: 'standard', difficultySource: 'ai' });
    if (p.refId) refToId.set(p.refId, saved.id);
    createdLessonIds.push(saved.id);
    undoOps.push({ op: 'delete-row', table: 'lessons', id: saved.id });
  }

  // ---- 6. exams ---------------------------------------------------------------
  for (const [i, exam] of (bundle.create_exam ?? []).entries()) {
    if (!sel.exams[i]) continue;
    const runId = `examrun_${ulid().toLowerCase()}`;
    await db.examRuns.put({
      id: runId,
      title: exam.title,
      blueprint: exam.blueprint,
      hskTrack: exam.hskTrack,
      level: exam.level,
      pinyinRule: exam.pinyinRule,
      timeLimitMinutes: exam.timeLimitMinutes,
      items: exam.items.map((it, n) => ({
        id: it.id || `${runId}_${n}`,
        kind: it.kind,
        section: it.section,
        prompt: it.prompt,
        promptHanzi: it.promptHanzi,
        options: it.options,
        answer: it.answer,
        accepted: it.accepted,
        explanation: it.explanation,
        dimension: (it.dimension ?? 'overall') as never,
      })),
      status: 'in-progress',
      createdAt: Date.now(),
      integrity: { timed: true, tabSwitches: 0, pasteEvents: 0, dictionaryDisabled: true },
    });
    undoOps.push({ op: 'delete-row', table: 'examRuns', id: runId });
  }

  // ---- 7. notes / vocab groups --------------------------------------------------
  for (const [i, ng] of (bundle.create_notes_or_groups ?? []).entries()) {
    if (!sel.notesOrGroups[i]) continue;
    if (ng.kind === 'note') {
      const noteId = `note_${ulid().toLowerCase()}`;
      await db.notes.put({
        id: noteId,
        title: ng.title,
        body: ng.body ?? '',
        tags: ['ai'],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      undoOps.push({ op: 'delete-row', table: 'notes', id: noteId });
    } else {
      const gid = `grp_${ulid().toLowerCase()}`;
      await db.vocabGroups.put({
        id: gid,
        name: ng.title,
        items: (ng.items ?? []).map((k, n) => ({
          entityType: 'word',
          key: k,
          addedAt: Date.now(),
          sourceLessonId: ng.lessonRef ? resolveRef(ng.lessonRef) : undefined,
          personalNote: undefined,
        })),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      undoOps.push({ op: 'delete-row', table: 'vocabGroups', id: gid });
    }
  }

  // ---- 8. recommended next -------------------------------------------------------
  if (sel.recommendedNext && bundle.set_recommended_next?.length) {
    const resolved = bundle.set_recommended_next.map(resolveRef).filter((x): x is string => !!x);
    if (resolved.length) {
      const beforeRec = await db.meta.get('recommendedNextLessonIds');
      await db.meta.put({ key: 'recommendedNextLessonIds', value: resolved });
      undoOps.push({ op: 'restore-meta', key: 'recommendedNextLessonIds', before: beforeRec?.value ?? null });
    }
  }

  // ---- 9. the undoable batch record ----------------------------------------------
  const batch: AiActionBatch = {
    id: ulid(),
    mutationBatchId: batchId,
    task: 'autonomous-bundle',
    transport: cs.transport,
    summary: `Autonomous bundle — ${createdLessonIds.length} lesson(s), ${linkRows.length} link(s), ${exclusionUpdates.length} exclusion update(s)`,
    appliedAt: Date.now(),
    undone: false,
    undoOps,
  };
  await db.aiActions.put(batch);
  await db.stagedChangesets.update(changesetId, { status: 'applied' });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'ai-bundle-applied',
    subject: `autonomous-bundle:${changesetId}`,
    detail: `Applied autonomous bundle — ${createdLessonIds.length} lessons + ${linkRows.length} edges${skippedLinks ? `, ${skippedLinks} link(s) skipped (endpoint not selected)` : ''}. Batch ${batchId} reversible via 1-click undo.`,
    payload: { batchId, lessons: createdLessonIds.length, links: linkRows.length, skippedLinks },
  });
  return { ok: true, batchId, createdLessonIds, skippedLinks };
}

/** Read the recommended-next lesson ids (Dashboard + Network highlight ring). */
export async function getRecommendedNextLessonIds(): Promise<string[]> {
  try {
    const row = await db.meta.get('recommendedNextLessonIds');
    const v = row?.value;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
