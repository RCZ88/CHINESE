'use client';

/**
 * LessonInspector — the docked lifecycle control surface for ONE lesson
 * (v5.5 Lesson Network). The successor of LessonActionsPopover: instead of a
 * floating card, the inspector DOCKS right (320px, border-l, bg-sheet, flex
 * column) beside whichever view is active — graph, skill tree or database —
 * and collapses to a slide-over sheet on narrow viewports.
 *
 * Every action goes through the existing lifecycle/difficulty libs —
 * evidence (attempts, events, FSRS) is NEVER wiped here:
 *   Resume   → router /learn/[id] (with ?resume=1 at the first incomplete
 *              interactive block when the lesson is mid-flight)
 *   Replay   → replayLesson() — fresh progress row, history kept
 *   Reset 0% → resetLessonProgress() — two-step light confirm
 *   Complete → progress row flagged complete + audit (mirrors the runner)
 *   Archive / Delete → archiveLesson / deleteLesson (ported from the popover)
 * Views update reactively via useLiveQuery.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Archive,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { db } from '@/lib/db/db';
import {
  archiveLesson,
  completionPercent,
  connectionsFromRows,
  deleteLesson,
  readArchivedLessonIds,
  replayLesson,
  resetLessonProgress,
  unarchiveLesson,
  type LessonConnections,
} from '@/lib/lessons/lifecycle';
import { setLessonDifficulty } from '@/lib/lessons/difficulty';
import { recordAudit } from '@/lib/audit/audit';
import {
  LESSON_DIFFICULTIES,
  LESSON_DIFFICULTY_LABELS,
  LESSON_RELATION_LABELS,
  type LessonDifficulty,
  type LessonRow,
} from '@/lib/domain/types';
import { SealBadge } from '@/components/ui/SealBadge';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { useToast } from '@/components/learn/toast';
import { cn } from '@/lib/utils';
import { difficultyTone, lessonNodeStatus, lessonSourceBadge } from './graphModel';

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const hasCJK = (s: string) => CJK_RE.test(s);

function fmtDate(ts?: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '—';
  }
}

export type LessonInspectorProps = {
  lessonId: string;
  onClose: () => void;
  /** focus/jump this lesson in the Network graph (from a connection row) */
  onFocusLesson?: (lessonId: string) => void;
};

export function LessonInspector({ lessonId, onClose, onFocusLesson }: LessonInspectorProps) {
  const router = useRouter();
  const toast = useToast();

  const lesson = useLiveQuery(() => db.lessons.get(lessonId), [lessonId]);
  const progress = useLiveQuery(() => db.lessonProgress.get(lessonId), [lessonId]);
  const relations = useLiveQuery(
    () => db.lessonRelations.filter((r) => r.fromLessonId === lessonId || r.toLessonId === lessonId).toArray(),
    [lessonId],
  );
  const archivedIds = useLiveQuery(() => readArchivedLessonIds(), []);

  const [confirmReset, setConfirmReset] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [busy, setBusy] = React.useState<'replay' | 'reset' | 'delete' | 'archive' | 'complete' | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  // reset the light confirms when switching lessons (adjust-state-during-render
  // pattern — no cascading effect renders)
  const [lastSeenId, setLastSeenId] = React.useState(lessonId);
  if (lastSeenId !== lessonId) {
    setLastSeenId(lessonId);
    setConfirmReset(false);
    setConfirmDelete(false);
  }

  // keyboard focus for the docked panel (DOM sync only)
  React.useEffect(() => {
    panelRef.current?.focus();
  }, [lessonId]);

  // Escape closes (keyboard parity with the old popover) — but never while
  // the learner is typing inside a field (e.g. the copilot drawer's inputs)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const t = e.target as HTMLElement | null;
      if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable === true)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const connections = React.useMemo(
    () => (relations ? connectionsFromRows(lessonId, relations) : null),
    [lessonId, relations],
  );

  if (!lesson) return null;

  async function run(action: 'replay' | 'reset' | 'delete' | 'archive' | 'complete', fn: () => Promise<unknown>) {
    setBusy(action);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  }

  const body = (
    <InspectorBody
      lesson={lesson}
      percent={completionPercent(lesson, progress)}
      status={lessonNodeStatus(progress)}
      isArchived={(archivedIds ?? []).includes(lessonId)}
      connections={connections}
      onFocusLesson={onFocusLesson}
      onCloseClick={onClose}
      onSetDifficulty={(tier) => {
        void (async () => {
          const changed = await setLessonDifficulty(lessonId, tier, 'user');
          if (changed) toast(`Difficulty → ${LESSON_DIFFICULTY_LABELS[tier]} (your choice)`, 'jade');
        })();
      }}
      confirmReset={confirmReset}
      confirmDelete={confirmDelete}
      onArmReset={() => {
        setConfirmDelete(false);
        setConfirmReset(true);
      }}
      onArmDelete={() => {
        setConfirmReset(false);
        setConfirmDelete(true);
      }}
      onResume={() => router.push(progress && !progress.completed ? `/learn/${lessonId}?resume=1` : `/learn/${lessonId}`)}
      onReplay={() =>
        run('replay', async () => {
          const ok = await replayLesson(lessonId);
          if (ok) {
            toast('Fresh attempt started — history kept', 'jade');
            onClose();
            router.push(`/learn/${lessonId}`);
          }
        })
      }
      onReset={() =>
        run('reset', async () => {
          const ok = await resetLessonProgress(lessonId);
          if (ok) {
            setConfirmReset(false);
            toast('Progress reset to 0% — FSRS and attempt history untouched', 'info');
          }
        })
      }
      onComplete={() =>
        run('complete', async () => {
          const now = Date.now();
          await db.lessonProgress.put({
            lessonId,
            startedAt: progress?.startedAt ?? now,
            updatedAt: now,
            lastBlockId: progress?.lastBlockId,
            completed: true,
            completedBlockIds: progress?.completedBlockIds ?? [],
            exerciseResults: progress?.exerciseResults ?? {},
          });
          await recordAudit({
            actor: 'user',
            category: 'lesson',
            action: 'lesson-completed',
            subject: `lesson:${lessonId}`,
            detail: 'Marked complete from the Lesson Network inspector — attempts, events and FSRS state untouched.',
          });
          toast('Lesson marked complete — evidence untouched', 'jade');
        })
      }
      onArchive={() =>
        run('archive', async () => {
          const archived = (archivedIds ?? []).includes(lessonId);
          if (archived) {
            await unarchiveLesson(lessonId);
            toast('Lesson restored', 'jade');
          } else {
            const ok = await archiveLesson(lessonId);
            if (ok) {
              toast('Archived — restore from the database view filter', 'info');
              onClose();
            }
          }
        })
      }
      onDelete={() =>
        run('delete', async () => {
          const ok = await deleteLesson(lessonId);
          if (ok) {
            toast('Lesson deleted — attempts and audit history kept', 'cinnabar');
            onClose();
          }
        })
      }
      busy={busy}
    />
  );

  return (
    <>
      {/* ≥1024px — the right-docked panel (320px, flush border-l) */}
      <aside
        ref={panelRef}
        tabIndex={-1}
        aria-label={`Inspector — ${lesson.title}`}
        className="drawer-enter hidden w-[320px] shrink-0 flex-col overflow-hidden rounded-card border border-hairline border-l lg:flex"
        style={{ background: 'var(--bg-sheet)' }}
      >
        {body}
      </aside>

      {/* <1024px — slide-over sheet with backdrop */}
      <div className="fixed inset-0 z-40 lg:hidden">
        <div className="absolute inset-0 bg-ink/25" onClick={onClose} aria-hidden />
        <div
          role="dialog"
          aria-modal
          aria-label={`Inspector — ${lesson.title}`}
          className="drawer-enter absolute inset-y-0 right-0 flex w-[min(360px,94vw)] flex-col overflow-hidden rounded-l-card border border-r-0"
          style={{ background: 'var(--bg-sheet)', borderColor: 'var(--border-strong)' }}
        >
          {body}
        </div>
      </div>
    </>
  );
}

function InspectorBody({
  lesson,
  percent,
  status,
  isArchived,
  connections,
  onFocusLesson,
  onSetDifficulty,
  onResume,
  onReplay,
  onReset,
  onComplete,
  onArchive,
  onDelete,
  onArmReset,
  onArmDelete,
  onCloseClick,
  confirmReset,
  confirmDelete,
  busy,
}: {
  lesson: LessonRow;
  percent: number;
  status: 'not-started' | 'in-progress' | 'completed';
  isArchived: boolean;
  connections: LessonConnections | null;
  onFocusLesson?: (lessonId: string) => void;
  onSetDifficulty: (tier: LessonDifficulty) => void;
  onResume: () => void;
  onReplay: () => void;
  onReset: () => void;
  onComplete: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onArmReset: () => void;
  onArmDelete: () => void;
  onCloseClick: () => void;
  confirmReset: boolean;
  confirmDelete: boolean;
  busy: 'replay' | 'reset' | 'delete' | 'archive' | 'complete' | null;
}) {
  const badge = lessonSourceBadge(lesson);
  const description =
    lesson.subtitle ??
    (lesson.blocks ?? []).find((b) => b.type === 'core-intuition')?.body ??
    lesson.objectives[0] ??
    null;
  const connectionCount = (connections?.upstream.length ?? 0) + (connections?.downstream.length ?? 0);

  return (
    <div className="flex h-full min-h-0 flex-col outline-none">
      {/* header — title + mono provenance tags */}
      <header className="shrink-0 border-b border-hairline px-3.5 pb-3 pt-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div
              className="font-mono text-[9px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: 'var(--accent-gold)' }}
            >
              Node Inspector · 课节
            </div>
            {hasCJK(lesson.title) ? (
              <InspectorChrome title={lesson.title} caption={lesson.level || 'Lesson'} />
            ) : (
              <h3 className="mt-1 truncate text-[14px] font-semibold leading-snug text-ink" title={lesson.title}>
                {lesson.title}
              </h3>
            )}
          </div>
          <button
            type="button"
            onClick={onCloseClick}
            aria-label="Close inspector"
            className="rounded-chip border border-transparent p-1 text-ink-3 hover:bg-subtle hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <SealBadge tone={badge.tone} mono>
            {badge.label}
          </SealBadge>
          {lesson.level ? (
            <SealBadge tone="outline" mono>
              {lesson.level}
            </SealBadge>
          ) : null}
          <SealBadge
            tone={status === 'completed' ? 'jade' : status === 'in-progress' ? 'ochre' : 'neutral'}
            mono
          >
            {status === 'completed' ? 'COMPLETED' : status === 'in-progress' ? `${Math.round(percent)}%` : 'NOT STARTED'}
          </SealBadge>
          <SealBadge tone={difficultyTone(lesson.difficulty)} mono>
            {lesson.difficulty ? LESSON_DIFFICULTY_LABELS[lesson.difficulty] : '—'}
            {lesson.difficultySource === 'ai' ? ' · AI' : lesson.difficultySource === 'user' ? ' · you' : ''}
          </SealBadge>
          {isArchived ? (
            <SealBadge tone="outline" mono>
              ARCHIVED
            </SealBadge>
          ) : null}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[9.5px] text-ink-3">
          <span>created {fmtDate(lesson.createdAt)}</span>
          <span>updated {fmtDate(lesson.updatedAt)}</span>
          <span>
            {connectionCount} connection{connectionCount === 1 ? '' : 's'}
          </span>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        {/* description */}
        {description ? (
          <p className="text-[12.5px] leading-relaxed text-ink-2" title={description}>
            {description}
          </p>
        ) : (
          <p className="font-mono text-[11px] text-ink-3">No description on this lesson.</p>
        )}

        {/* mastery bar */}
        <div className="mt-3">
          <div className="seal-label mb-1.5 flex items-center justify-between text-ink-3">
            <span>Mastery</span>
            <span className="font-mono text-[10.5px] tabular-nums">{Math.round(percent)}%</span>
          </div>
          <span className="block h-1.5 w-full overflow-hidden rounded-chip border border-hairline bg-subtle" aria-hidden>
            <span
              className={cn('block h-full', percent >= 100 ? 'bg-jade' : 'bg-ochre')}
              style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
            />
          </span>
          <p className="mt-1 font-mono text-[9.5px] text-ink-3">
            interactive blocks completed — imports and sightings never count
          </p>
        </div>

        {/* difficulty — 4-col grid, user override via setLessonDifficulty */}
        <div className="recessed mt-3.5 p-2.5">
          <div className="seal-label mb-1.5 text-ink-3">
            Difficulty
            {lesson.difficultySource === 'ai' && lesson.difficulty ? (
              <span className="ml-1.5 text-ochre">· AI Orig {LESSON_DIFFICULTY_LABELS[lesson.difficulty]}</span>
            ) : lesson.difficultySource === 'user' ? (
              <span className="ml-1.5 text-jade">· your choice</span>
            ) : null}
          </div>
          <div className="grid grid-cols-4 gap-1">
            {LESSON_DIFFICULTIES.map((d) => {
              const active = (lesson.difficulty ?? 'standard') === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => onSetDifficulty(d)}
                  aria-pressed={active}
                  title={LESSON_DIFFICULTY_LABELS[d]}
                  className={cn(
                    'state-change inline-flex h-8 items-center justify-center rounded-card border font-mono text-[11px] font-medium transition-colors',
                    active
                      ? 'border-cinnabar bg-cinnabar text-white hover:bg-cinnabar/90'
                      : 'border-hairline bg-surface text-ink-2 hover:bg-subtle hover:text-ink',
                  )}
                >
                  {DIFFICULTY_SHORT[d]}
                </button>
              );
            })}
          </div>
        </div>

        {/* connections — jump to neighbours */}
        <div className="mt-3.5">
          <div className="seal-label mb-1.5 text-ink-3">Connections · {connectionCount}</div>
          {connections ? (
            connectionCount === 0 ? (
              <p className="px-0.5 font-mono text-[10.5px] leading-relaxed text-ink-3">
                No connections yet — the AI Copilot links lessons into a network when generating.
              </p>
            ) : (
              <ConnectionLists connections={connections} onFocusLesson={onFocusLesson} />
            )
          ) : (
            <p className="px-0.5 font-mono text-[10.5px] text-ink-3">Loading connections…</p>
          )}
        </div>
      </div>

      {/* action footer */}
      <footer className="shrink-0 border-t border-hairline px-3.5 py-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onResume}
            className="state-change sheet-tactile inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-card border border-cinnabar bg-cinnabar px-3 text-xs font-medium text-white transition-colors hover:bg-cinnabar/90"
          >
            <Play size={13} /> {percent > 0 && status !== 'completed' ? 'Resume' : status === 'completed' ? 'Open' : 'Start'}
          </button>
          <button
            type="button"
            disabled={busy === 'replay'}
            onClick={onReplay}
            title="Start a fresh attempt — historical attempts, events and FSRS state stay untouched"
            className="state-change inline-flex h-8 items-center justify-center gap-1.5 rounded-card border border-hairline bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:bg-subtle hover:text-ink disabled:opacity-50"
          >
            <RotateCcw size={13} className={busy === 'replay' ? 'animate-spin' : undefined} /> Replay
          </button>
          <button
            type="button"
            disabled={busy === 'complete'}
            onClick={onComplete}
            title="Flag the progress row complete (audited) — evidence untouched"
            className="state-change inline-flex h-8 items-center justify-center gap-1.5 rounded-card border border-hairline bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:bg-subtle hover:text-ink disabled:opacity-50"
          >
            <Check size={13} /> Complete
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {/* Reset 0% — cinnabar text, light two-step confirm */}
          <TwoStepButton
            armedLabel="Really reset?"
            idleLabel="Reset 0%"
            armed={confirmReset}
            disabled={busy !== null}
            busy={busy === 'reset'}
            tone="cinnabar-text"
            icon={<RotateCcw size={12} />}
            onArm={onArmReset}
            onConfirm={onReset}
          />
          {isArchived ? (
            <button
              type="button"
              disabled={busy === 'archive'}
              onClick={onArchive}
              className="state-change inline-flex h-7 items-center gap-1.5 rounded-card border border-jade/40 bg-jade-soft px-2.5 text-[11px] font-medium text-jade hover:bg-jade/10 disabled:opacity-50"
            >
              <Archive size={12} /> Unarchive
            </button>
          ) : (
            <button
              type="button"
              disabled={busy === 'archive'}
              onClick={onArchive}
              className="state-change inline-flex h-7 items-center gap-1.5 rounded-card border border-hairline bg-surface px-2.5 text-[11px] font-medium text-ink-2 hover:bg-subtle hover:text-ink disabled:opacity-50"
            >
              <Archive size={12} /> Archive
            </button>
          )}
          <TwoStepButton
            armedLabel="Delete forever"
            idleLabel="Delete"
            armed={confirmDelete}
            disabled={busy !== null}
            busy={busy === 'delete'}
            tone="cinnabar"
            icon={<Trash2 size={12} />}
            onArm={onArmDelete}
            onConfirm={onDelete}
          />
        </div>
        <p className="mt-2 font-mono text-[9px] leading-relaxed text-ink-3">
          replay / reset / complete reshape the progress row only — attempts, events and FSRS state are never wiped.
        </p>
      </footer>
    </div>
  );
}

/** CJK titles get the living 3-tier chrome (hover → dictionary deep-links). */
function InspectorChrome({ title, caption }: { title: string; caption: string }) {
  return <HanziChrome hanzi={title} en={caption} size={17} />;
}

const DIFFICULTY_SHORT: Record<LessonDifficulty, string> = {
  foundational: 'Fnd',
  standard: 'Std',
  challenging: 'Chl',
  stretch: 'Str',
};

// ---------------------------------------------------------------------------
// two-step inline confirm button (no window.confirm anywhere)
// ---------------------------------------------------------------------------

function TwoStepButton({
  idleLabel,
  armedLabel,
  armed,
  busy,
  disabled,
  tone,
  icon,
  onArm,
  onConfirm,
}: {
  idleLabel: string;
  armedLabel: string;
  armed: boolean;
  busy: boolean;
  disabled: boolean;
  tone: 'cinnabar' | 'cinnabar-text';
  icon: React.ReactNode;
  onArm: () => void;
  onConfirm: () => void;
}) {
  const cls = armed
    ? 'border-cinnabar bg-cinnabar text-white hover:bg-cinnabar/90'
    : tone === 'cinnabar-text'
      ? 'border-hairline bg-surface text-cinnabar hover:bg-cinnabar-soft'
      : 'border-hairline bg-surface text-ink-2 hover:bg-subtle hover:text-ink';
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`${idleLabel}${armed ? ' — click again to confirm' : ''}`}
      onClick={() => (armed ? onConfirm() : onArm())}
      className={cn(
        'state-change inline-flex h-7 items-center gap-1.5 rounded-card border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-50',
        cls,
      )}
    >
      {icon} {armed ? armedLabel : idleLabel}
      {busy ? <span className="ml-0.5 inline-block animate-spin">…</span> : armed ? <Check size={11} /> : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// connection lists (live lesson titles via one bulk query)
// ---------------------------------------------------------------------------

function ConnectionLists({
  connections,
  onFocusLesson,
}: {
  connections: LessonConnections;
  onFocusLesson?: (lessonId: string) => void;
}) {
  const ids = React.useMemo(
    () => [...connections.upstream.map((c) => c.lessonId), ...connections.downstream.map((c) => c.lessonId)],
    [connections],
  );
  const lessons = useLiveQuery(() => db.lessons.bulkGet(ids), [ids]);
  const byId = React.useMemo(() => {
    const m = new Map<string, LessonRow>();
    for (const l of lessons ?? []) if (l) m.set(l.id, l);
    return m;
  }, [lessons]);

  const Row = ({ id, relationType, dir }: { id: string; relationType: string; dir: 'up' | 'down' }) => {
    const target = byId.get(id);
    return (
      <button
        type="button"
        onClick={() => onFocusLesson?.(id)}
        title={`${target?.title ?? id} — select this node in the network`}
        className="state-change flex w-full items-center gap-2 rounded-chip px-1.5 py-1.5 text-left hover:bg-subtle"
      >
        {dir === 'up' ? (
          <ArrowUpRight size={13} className="shrink-0 text-ink-3" aria-hidden />
        ) : (
          <ArrowDownRight size={13} className="shrink-0 text-ink-3" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{target?.title ?? id}</span>
        <span
          className="shrink-0 font-mono text-[9px] font-semibold uppercase tracking-[0.08em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          {LESSON_RELATION_LABELS[relationType as keyof typeof LESSON_RELATION_LABELS] ?? relationType}
        </span>
      </button>
    );
  };

  return (
    <div className="flex flex-col">
      {connections.upstream.length > 0 ? (
        <div className="seal-label px-1.5 pb-1 pt-0.5 text-ink-3">requires</div>
      ) : null}
      {connections.upstream.map((c) => (
        <Row key={`up-${c.lessonId}-${c.relationType}`} id={c.lessonId} relationType={c.relationType} dir="up" />
      ))}
      {connections.downstream.length > 0 ? (
        <div className="seal-label px-1.5 pb-1 pt-1.5 text-ink-3">leads to</div>
      ) : null}
      {connections.downstream.map((c) => (
        <Row key={`down-${c.lessonId}-${c.relationType}`} id={c.lessonId} relationType={c.relationType} dir="down" />
      ))}
    </div>
  );
}
