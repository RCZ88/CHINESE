'use client';

/**
 * NetworkHeader — the compact v5.5 header of the Lesson Explorer (经络课图).
 *
 * Viewing dominates: micro-label + <HanziChrome /> title lockup, honest count
 * chips, the 3-view switcher, ONE compact gold "+ AI Copilot" trigger, and a
 * gold dashed batch-status pill that appears only when staged AI changesets
 * are waiting for review (click → the copilot drawer where they land). The
 * explorer workspace below keeps ≥80% of the viewport — this header is the
 * only chrome above it.
 */
import * as React from 'react';
import { Plus } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { Segmented } from '@/components/ui/controls';
import { StatChip } from '@/components/learn/toast';
import { EXPLORER_VIEWS, type ExplorerView } from '@/components/learn/LessonExplorerHeader';

export type NetworkCounts = {
  total: number;
  ai: number;
  due: number;
};

export type NetworkHeaderProps = {
  view: ExplorerView;
  onViewChange: (view: ExplorerView) => void;
  counts: NetworkCounts;
  onOpenCopilot: () => void;
  /** staged AI changesets awaiting review → opens the copilot drawer */
  onOpenStaged: () => void;
};

export function NetworkHeader({ view, onViewChange, counts, onOpenCopilot, onOpenStaged }: NetworkHeaderProps) {
  const staged = useLiveQuery(() => db.stagedChangesets.where('status').equals('pending').count(), [], 0) ?? 0;

  return (
    <header className="sheet flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-card px-3.5 py-2.5 sm:px-4">
      {/* title lockup — living chrome */}
      <div className="min-w-0">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          Lesson Network · 经络课图
        </div>
        <div className="mt-0.5">
          <HanziChrome hanzi="经络课图" en="Meridian Lesson Network" size={22} />
        </div>
      </div>

      {/* honest counts (desktop chrome — mobile keeps the workspace maximal) */}
      <div className="hidden flex-wrap items-center gap-1.5 sm:flex">
        <StatChip label="LESSONS" value={counts.total} tone="neutral" />
        <StatChip label="AI" value={counts.ai} tone="cinnabar" />
        <StatChip label="DUE" value={counts.due} tone="ochre" />
      </div>

      {/* switcher + copilot + staged batch status */}
      <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
        <Segmented
          size="sm"
          value={view}
          options={EXPLORER_VIEWS.map((v) => ({ value: v.value, label: v.label, title: v.title }))}
          onChange={onViewChange}
        />
        {staged > 0 ? (
          <button
            type="button"
            onClick={onOpenStaged}
            title={`${staged} staged AI changeset(s) await review — open the copilot to inspect, approve or reject them`}
            className="state-change inline-flex h-7 items-center gap-1.5 rounded-card border border-dashed px-2.5 font-mono text-[11px] font-medium"
            style={{ borderColor: 'var(--accent-gold)', color: 'var(--accent-gold)', background: 'var(--accent-gold-soft)' }}
          >
            {staged} STAGED
          </button>
        ) : null}
        <button
          type="button"
          onClick={onOpenCopilot}
          title="Generate — AI Copilot, Studio, Clinic, Curriculum, Manual Import (opens the compact side drawer; the explorer stays open)"
          className="state-change sheet-tactile inline-flex h-7 items-center gap-1.5 rounded-card border px-3 text-xs font-medium"
          style={{ borderColor: 'var(--accent-gold)', color: 'var(--accent-gold)', background: 'var(--accent-gold-soft)' }}
        >
          <Plus size={13} />
          AI Copilot
        </button>
      </div>
    </header>
  );
}
