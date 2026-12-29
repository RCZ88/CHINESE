'use client';

/**
 * LessonExplorerHeader — the compact explorer top bar (WS-1 · S2).
 *
 * Viewing dominates: no hero paragraphs. Title, honest count chips (total /
 * AI-generated / due), the 3-view Segmented (Network · Skill Tree · Database)
 * and ONE compact primary "+ AI Copilot / Generate" button that opens the
 * side drawer. Keycap hints document 1/2/3 · / · Esc.
 */
import * as React from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/controls';
import { KeycapHints, StatChip } from '@/components/learn/toast';

export type ExplorerView = 'network' | 'skill-tree' | 'database';

export const EXPLORER_VIEWS: { value: ExplorerView; label: string; title: string }[] = [
  { value: 'network', label: 'Network', title: 'Lesson network graph (1)' },
  { value: 'skill-tree', label: 'Skill Tree', title: 'Branching skill tree (2)' },
  { value: 'database', label: 'Database', title: 'All lessons database (3)' },
];

export type ExplorerCounts = {
  total: number;
  ai: number;
  due: number;
};

export type LessonExplorerHeaderProps = {
  view: ExplorerView;
  onViewChange: (view: ExplorerView) => void;
  counts: ExplorerCounts;
  onOpenCopilot: () => void;
};

export function LessonExplorerHeader({ view, onViewChange, counts, onOpenCopilot }: LessonExplorerHeaderProps) {
  return (
    <div className="rounded-card border border-hairline bg-surface px-3 py-2.5 sm:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <h1 className="text-[17px] font-semibold leading-tight tracking-[-0.01em] text-ink">Lesson Explorer</h1>

        <div className="flex flex-wrap items-center gap-1.5">
          <StatChip label="LESSONS" value={counts.total} tone="neutral" />
          <StatChip label="AI" value={counts.ai} tone="cinnabar" />
          <StatChip label="DUE" value={counts.due} tone="ochre" />
        </div>

        <div className="sm:ml-auto">
          <Segmented
            value={view}
            options={EXPLORER_VIEWS.map((v) => ({ value: v.value, label: v.label, title: v.title }))}
            onChange={onViewChange}
          />
        </div>

        <Button variant="primary" size="sm" onClick={onOpenCopilot} className="whitespace-nowrap">
          <Sparkles size={14} /> AI Copilot
          <span className="hidden text-[10px] font-normal opacity-80 sm:inline">· Generate</span>
        </Button>
      </div>

      <KeycapHints className="mt-2 hidden sm:flex">
        <span>
          <kbd className="keycap">1</kbd> <kbd className="keycap">2</kbd> <kbd className="keycap">3</kbd> switch views
        </span>
        <span>
          <kbd className="keycap">/</kbd> search the database
        </span>
        <span>
          <kbd className="keycap">Esc</kbd> close the drawer
        </span>
      </KeycapHints>
    </div>
  );
}
