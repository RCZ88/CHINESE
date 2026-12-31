'use client';

/**
 * /context — Context Management (repair §2, workstream AGENT-CTX).
 *
 * Four MUTUALLY-EXCLUSIVE tabs: Knowledge (live item inspector), Import
 * (dry-run-first wizard over the three input kinds), Export (HANZI_LAB_CONTEXT
 * packs + paste-anywhere AI context), and History (the context event ledger).
 * Every number on this screen comes from live IndexedDB queries — no fake data.
 */
import * as React from 'react';
import { Toaster } from '@/components/notes/toast';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { KnowledgeTab } from '@/components/context/KnowledgeTab';
import { ImportTab } from '@/components/context/ImportTab';
import { ExportTab } from '@/components/context/ExportTab';
import { HistoryTab } from '@/components/context/HistoryTab';

type TabId = 'knowledge' | 'import' | 'export' | 'history';

export default function ContextPage() {
  const [tab, setTab] = React.useState<TabId>('knowledge');

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8" data-hanzi-selectable>
      {/* Architectural header — v5.5 bilingual page title lockup, 语境库 /
          Context Management */}
      <header className="flex flex-col gap-2 border-b border-hairline pb-5">
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
          <div>
            <div
              className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: 'var(--accent-gold)' }}
            >
              Context Store · 语境库
            </div>
            <div className="mt-2">
              <HanziChrome hanzi="语境库" en="Context Management" size={26} />
            </div>
          </div>
          <span className="shrink-0 rounded-chip border border-jade/40 bg-jade-soft px-1.5 py-0.5 font-mono text-[10px] text-jade">
            HANZI_LAB_CONTEXT v1 · Local-First
          </span>
        </div>
        <p className="max-w-2xl text-sm leading-relaxed text-ink-2">
          Inspect what you actually know, import learner context from packs, app backups or AI tutoring reports
          (dry-run first, conflict-aware, never fabricating evidence), export versioned packs for any installation or
          AI chat, and audit every movement of your data.
        </p>
      </header>

      {/* Mutually-exclusive tabs */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'knowledge', label: 'Knowledge', title: 'live inspector of tracked items' },
            { value: 'import', label: 'Import', title: 'pack / backup / tutoring-report wizard' },
            { value: 'export', label: 'Export', title: 'JSON packs + AI context text' },
            { value: 'history', label: 'History', title: 'context imports & exports ledger' },
          ]}
        />
        <SectionLabel className="text-ink-3">imports never create attempt evidence</SectionLabel>
      </div>

      <div className="mt-5 min-w-0">
        {tab === 'knowledge' ? <KnowledgeTab /> : null}
        {tab === 'import' ? <ImportTab /> : null}
        {tab === 'export' ? <ExportTab /> : null}
        {tab === 'history' ? <HistoryTab /> : null}
      </div>

      <Toaster />
    </div>
  );
}
