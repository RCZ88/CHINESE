'use client';

/**
 * ExamList — the launcher's run ledger (Stream F).
 *
 * Live view of db.examRuns: blueprint chip, track/level, score, status,
 * verification hash (mono) and Continue / Review links. Runs created by an AI
 * changeset (undo ledger references their row id) get the “AI · novel” badge.
 */
import * as React from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight, FileCheck2 } from 'lucide-react';
import { db } from '@/lib/db/db';
import { SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SealBadge } from '@/components/ui/SealBadge';
import { HSK_TRACK_LABELS } from '@/lib/hsk/tracks';
import type { ExamRunRow } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

const BLUEPRINT_LABELS: Record<ExamRunRow['blueprint'], string> = {
  'hsk-mock': 'HSK Mock',
  'weakness-checkpoint': 'Weakness',
  'module-checkpoint': 'Module',
};

export function ExamList() {
  const runs = useLiveQuery(() => db.examRuns.orderBy('createdAt').reverse().toArray(), [], [] as ExamRunRow[]);
  const aiRunIds = useLiveQuery(async () => {
    const batches = await db.aiActions.toArray();
    const ids = new Set<string>();
    for (const b of batches) {
      for (const op of b.undoOps) {
        if (op.op === 'delete-row' && op.table === 'examRuns') ids.add(op.id);
      }
    }
    return ids;
  }, [], new Set<string>());

  if (runs === undefined || aiRunIds === undefined) {
    return (
      <section className="mt-6" aria-label="Exam list">
        <SectionLabel>Exam runs</SectionLabel>
        <div className="mt-2 h-16 rounded-card border border-hairline bg-surface" />
      </section>
    );
  }

  return (
    <section className="mt-6" aria-label="Exam list">
      <SectionLabel>Exam runs · {runs.length}</SectionLabel>
      {runs.length === 0 ? (
        <div className="mt-2">
          <EmptyStateCard title="No exams yet" motif="seal">
            <p>
              Compose your first self-proctored exam above. Local blueprints appear here instantly; AI-generated drafts appear once you
              approve their changeset in the Bridge drawer.
            </p>
          </EmptyStateCard>
        </div>
      ) : (
        <div className="mt-2 max-h-[26rem] overflow-y-auto rounded-card border border-hairline bg-surface">
          {runs.map((run, idx) => (
            <ExamRow key={run.id} run={run} isAi={aiRunIds.has(run.id)} last={idx === runs.length - 1} />
          ))}
        </div>
      )}
    </section>
  );
}

function ExamRow({ run, isAi, last }: { run: ExamRunRow; isAi: boolean; last: boolean }) {
  const completed = run.status === 'completed';
  const pct = run.score !== undefined && run.of ? Math.round((run.score / run.of) * 100) : null;
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5', !last && 'border-b border-hairline')}>
      <FileCheck2 size={14} className="shrink-0 text-ink-3" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-[13px] font-semibold text-ink">{run.title}</span>
          {isAi && (
            <SealBadge tone="ochre" mono title="Created from an approved AI changeset (undoable)">
              AI · novel
            </SealBadge>
          )}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-ink-3">
          <span className="uppercase">{BLUEPRINT_LABELS[run.blueprint]}</span>
          <span>·</span>
          <span>
            {HSK_TRACK_LABELS[run.hskTrack]} L{run.level}
          </span>
          <span>·</span>
          <span>{run.items.length} items</span>
          <span>·</span>
          <span>{run.timeLimitMinutes} min</span>
          {run.verificationHash && (
            <>
              <span>·</span>
              <span className="truncate">#{run.verificationHash.slice(0, 12).toUpperCase()}</span>
            </>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {completed && pct !== null && (
          <SealBadge tone={pct >= 85 ? 'jade' : pct >= 70 ? 'ochre' : 'cinnabar'} mono title={`${run.score}/${run.of}`}>
            {pct}%
          </SealBadge>
        )}
        {run.status === 'aborted' && <SealBadge tone="neutral">Aborted</SealBadge>}
        {run.integrity.tabSwitches > 0 && (
          <SealBadge tone="outline" mono title="tab switches recorded during the run">
            tab {run.integrity.tabSwitches}
          </SealBadge>
        )}
        <Link
          href={`/exams/run/${run.id}`}
          className={cn(
            'inline-flex h-7 items-center gap-1 rounded-card border px-2.5 text-xs font-medium state-change',
            completed ? 'border-strong bg-surface text-ink hover:bg-subtle' : 'border-cinnabar bg-cinnabar text-white hover:bg-cinnabar/90',
          )}
        >
          {completed ? 'Review' : run.status === 'aborted' ? 'Inspect' : 'Continue'}
          <ChevronRight size={12} />
        </Link>
      </div>
    </div>
  );
}

export function ExamBrandNote({ className }: { className?: string }) {
  return (
    <p className={cn('text-[11px] leading-relaxed text-ink-3', className)}>
      HANZI LAB self-proctored assessments are practice benchmarks with transparent integrity meters — they are not official Hanban /
      CTI credentials, and never claim to be.
    </p>
  );
}
