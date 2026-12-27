'use client';

/**
 * /exams/run/[id] — exam runner / results (Stream F).
 *
 * In-progress runs enter LOCK MODE (ExamRunner: lock banner, per-section
 * countdowns, integrity meters, locked item renderers). Completed runs open
 * the results view + Certificate & Share Studio; aborted runs get an honest
 * no-score summary. Missing ids get an honest empty state — never a fake.
 */
import * as React from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { ExamRunner } from '@/components/exams/ExamRunner';
import { ExamResults, ExamAborted } from '@/components/exams/ExamResults';
import { ExamToaster } from '@/components/exams/toast';
import { EmptyStateCard } from '@/components/ui/StateCards';

export default function ExamRunPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id;
  const run = useLiveQuery(() => (id ? db.examRuns.get(id) : undefined), [id], undefined);

  if (!id) {
    return <Missing />;
  }
  if (run === undefined) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="font-mono text-[12px] text-ink-3">loading run…</span>
      </div>
    );
  }
  if (!run) {
    return <Missing />;
  }

  if (run.status === 'completed') {
    return (
      <div className="h-full overflow-y-auto">
        <ExamResults run={run} />
        <ExamToaster />
      </div>
    );
  }
  if (run.status === 'aborted') {
    return (
      <div className="h-full overflow-y-auto">
        <ExamAborted run={run} />
        <ExamToaster />
      </div>
    );
  }
  return (
    <div className="h-full">
      <ExamRunner initialRun={run} />
      <ExamToaster />
    </div>
  );
}

function Missing() {
  return (
    <div className="mx-auto w-full max-w-[560px] px-4 py-8">
      <EmptyStateCard
        title="Exam run not found"
        actions={
          <Link
            href="/exams"
            className="inline-flex h-7 items-center rounded-card border border-strong bg-surface px-2.5 text-xs font-medium text-ink state-change hover:bg-subtle"
          >
            ← Back to the exam launcher
          </Link>
        }
      >
        <p>
          No db.examRuns row exists for this id — it may have been undone through the AI Bridge&apos;s 1-click rollback, which deletes
          AI-generated exam drafts.
        </p>
      </EmptyStateCard>
    </div>
  );
}
