'use client';

/**
 * Settings → Diagnostics — event log stats + previews, audit count, DB table
 * row counts, and the AI action history INLINE (undoable batches with 1-click
 * rollback, plus pending staged changesets with Approve/Reject).
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Undo2, Check, X, FileDiff } from 'lucide-react';
import { db } from '@/lib/db/db';
import { eventLogStats, listEvents } from '@/lib/events/events';
import { listAppliedBatches, undoBatch, pendingChangesets, applyChangeset, rejectChangeset } from '@/lib/aibridge/bridge';
import type { StagedChangeset, AiActionBatch } from '@/lib/aibridge/types';
import { Button } from '@/components/ui/button';
import { SettingsCard, MonoNote, StatCell, FeedbackLine } from '@/components/settings/SettingsCard';

const ALL_TABLES = [
  'dictionaryWords',
  'charGraphics',
  'charMeta',
  'hskWords',
  'examples',
  'hskTracks',
  'learnerItems',
  'reviewCards',
  'reviewLogs',
  'attempts',
  'auditEvents',
  'events',
  'passages',
  'documents',
  'notes',
  'extractions',
  'lessons',
  'lessonProgress',
  'sessions',
  'examRuns',
  'stagedChangesets',
  'aiActions',
  'settings',
  'meta',
] as const;

function fmtTs(ts: number | undefined): string {
  if (ts === undefined) return '—';
  return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
}

export function DiagnosticsTab() {
  const stats = useLiveQuery(() => eventLogStats(), []);
  const events = useLiveQuery(() => listEvents({ limit: 20 }), [], []);
  const auditCount = useLiveQuery(() => db.auditEvents.count(), []);
  const tableCounts = useLiveQuery(
    async () => {
      const entries = await Promise.all(
        ALL_TABLES.map(async (t) => [t, await db.table(t).count()] as const),
      );
      return entries;
    },
    [],
    [],
  );
  const batches = useLiveQuery(() => listAppliedBatches(20), [], []);
  const pending = useLiveQuery(() => pendingChangesets(), [], []);

  const [actionNote, setActionNote] = React.useState<string | null>(null);

  const doUndo = async (id: string) => {
    const res = await undoBatch(id);
    setActionNote(
      res.ok
        ? `Rolled back batch — prior state restored, FSRS history untouched.`
        : `Undo failed: ${res.error ?? 'unknown error'}`,
    );
  };

  const doApply = async (cs: StagedChangeset) => {
    const res = await applyChangeset(cs.id);
    setActionNote(
      res.ok
        ? `Applied staged changeset — batch ${res.batchId?.slice(0, 8)} recorded as reversible.`
        : `Apply failed: ${res.error ?? 'not pending'}`,
    );
  };

  const doReject = async (id: string) => {
    await rejectChangeset(id);
    setActionNote('Rejected staged changeset.');
  };

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* ---------------- event log ---------------- */}
      <SettingsCard title="Event log" label="Append-only source of truth">
        {stats === undefined ? (
          <div className="skeleton h-14 rounded-card" />
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <StatCell label="Events" value={stats.events.toLocaleString()} />
            <StatCell label="Oldest" value={fmtTs(stats.oldest)} />
            <StatCell label="Newest" value={fmtTs(stats.newest)} />
            <StatCell label="Audit mirror" value={auditCount === undefined ? '…' : auditCount.toLocaleString()} />
          </div>
        )}
        <MonoNote className="mt-2">
          Learner states and FSRS cards are projections rebuildable from this stream — the projection integrity check is
          projectLearnerState(events) in lib/events.
        </MonoNote>
      </SettingsCard>

      {/* ---------------- recent events ---------------- */}
      <SettingsCard title="Recent events" label="Last 20 · raw JSON">
        {events === undefined ? (
          <div className="skeleton h-20 rounded-card" />
        ) : events.length === 0 ? (
          <p className="text-xs text-ink-3">No events recorded yet — nothing has touched the learner model.</p>
        ) : (
          <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
            {events.map((e) => {
              const json = JSON.stringify(e);
              return (
                <details key={e.id} className="rounded-card border border-hairline bg-inspector px-2.5 py-1.5">
                  <summary className="cursor-pointer select-none font-mono text-[11px] text-ink-2 marker:text-ink-3">
                    {e.type} · {fmtTs(e.ts)} · {e.id.slice(0, 10)}
                  </summary>
                  <pre className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-ink-3">
                    {json.length > 900 ? `${json.slice(0, 900)} …` : json}
                  </pre>
                </details>
              );
            })}
          </div>
        )}
      </SettingsCard>

      {/* ---------------- db table row counts ---------------- */}
      <SettingsCard title="Database tables" label="Row counts">
        {tableCounts === undefined ? (
          <div className="skeleton h-24 rounded-card" />
        ) : (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
            {tableCounts.map(([name, count]) => (
              <div
                key={name}
                className="flex items-baseline justify-between gap-2 rounded-chip border border-hairline bg-inspector px-2 py-1"
              >
                <span className="truncate font-mono text-[11px] text-ink-2">{name}</span>
                <span className="font-mono text-[11px] text-ink-3">{count.toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      {/* ---------------- pending staged changesets ---------------- */}
      <SettingsCard title="Staged AI changesets" label="Pending approval">
        {pending === undefined ? (
          <div className="skeleton h-14 rounded-card" />
        ) : pending.length === 0 ? (
          <p className="text-xs text-ink-3">No pending AI changesets — nothing waits for approval.</p>
        ) : (
          <div className="space-y-2">
            {pending.map((cs) => (
              <div key={cs.id} className="rounded-card border border-hairline bg-inspector p-2.5">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="rounded-chip border border-hairline bg-surface px-1.5 py-px font-mono text-[10px] uppercase text-ink-3">
                    {cs.transport}
                  </span>
                  <span className="truncate font-semibold text-ink">{cs.diff.summary}</span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-jade">{cs.diff.additions.length} additions · 0 deletions</div>
                <div className="mt-2 flex gap-2">
                  <Button variant="primary" size="sm" onClick={() => void doApply(cs)}>
                    <Check size={12} /> Approve &amp; apply
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => void doReject(cs.id)}>
                    <X size={12} /> Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      {/* ---------------- applied batches with undo ---------------- */}
      <SettingsCard title="AI action history" label="Reversible batches">
        {batches === undefined ? (
          <div className="skeleton h-14 rounded-card" />
        ) : batches.length === 0 ? (
          <p className="text-xs text-ink-3">No applied AI batches yet.</p>
        ) : (
          <div className="space-y-1.5">
            {batches.map((b: AiActionBatch) => (
              <div key={b.id} className="flex flex-wrap items-center gap-2 rounded-card border border-hairline px-2.5 py-1.5">
                <span className="rounded-chip border border-hairline bg-surface px-1.5 py-px font-mono text-[10px] uppercase text-ink-3">
                  {b.transport}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-ink-2">{b.summary}</span>
                <span className="font-mono text-[10px] text-ink-3">{fmtTs(b.appliedAt)}</span>
                {b.undone ? (
                  <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink-3">undone</span>
                ) : (
                  <button
                    onClick={() => void doUndo(b.id)}
                    className="flex items-center gap-1 rounded-chip border border-ochre/50 bg-ochre-soft px-1.5 py-0.5 text-[10px] text-ochre state-change hover:border-ochre"
                    title="1-click rollback — restores prior state, FSRS history untouched"
                  >
                    <Undo2 size={10} /> Undo
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {actionNote ? <FeedbackLine tone={actionNote.includes('failed') ? 'error' : 'ok'}>{actionNote}</FeedbackLine> : null}
        <MonoNote className="mt-2">
          <FileDiff size={10} className="mr-1 inline" aria-hidden />
          Every AI mutation is batched with inverse operations — deletes are blocked by contract, so diffs are additive.
        </MonoNote>
      </SettingsCard>
    </div>
  );
}
