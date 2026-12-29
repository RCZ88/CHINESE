'use client';

/**
 * AiCopilotDrawer — the compact generation side drawer (WS-1 · S2).
 *
 * Generation is DEMOTED from the old full-page Lesson Studio into a right
 * slide-over: the Lesson Explorer (viewing) dominates; this drawer carries the
 * five generation surfaces — AI Copilot (Stream 1's embedded copilot panel),
 * the classic 3-step paste Studio, the Writing Clinic, the offline Curriculum
 * catalogue and Manual Import. Escape/backdrop close, body scroll lock,
 * 200ms slide, aria-modal dialog.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { AiStudio, type AiStudioPrefill } from '@/components/learn/AiStudio';
import { WritingClinic } from '@/components/learn/WritingClinic';
import { LessonLibrary } from '@/components/learn/LessonLibrary';
import { ManualImport } from '@/components/learn/ManualImport';
import { Segmented } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { cn } from '@/lib/utils';
// ---------------------------------------------------------------------------
// STREAM 1 INTEGRATION — auto-wired, no competing implementation.
// Stream 1 exports `BridgeCopilotPanel` (self-contained copilot surface) from
// src/components/aibridge/BridgeDrawer.tsx. The typed namespace lookup below
// picks it up the moment it exists — until then this tab shows the honest
// placeholder card and the lead can wire it in one line.
// ---------------------------------------------------------------------------
import * as BridgeDrawerModule from '@/components/aibridge/BridgeDrawer';

type CopilotPanelComponent = React.ComponentType<{ onClose?: () => void }>;
const BridgeCopilotPanel = (BridgeDrawerModule as { BridgeCopilotPanel?: CopilotPanelComponent })
  .BridgeCopilotPanel;

export type CopilotDrawerTab = 'copilot' | 'studio' | 'clinic' | 'curriculum' | 'import';

export const COPILOT_DRAWER_TABS: { value: CopilotDrawerTab; label: string }[] = [
  { value: 'copilot', label: 'Copilot' },
  { value: 'studio', label: 'Studio' },
  { value: 'clinic', label: 'Clinic' },
  { value: 'curriculum', label: 'Curriculum' },
  { value: 'import', label: 'Import' },
];

export type AiCopilotDrawerProps = {
  open: boolean;
  tab: CopilotDrawerTab;
  onTabChange: (tab: CopilotDrawerTab) => void;
  onClose: () => void;
  /** ?prefill= contract payload — opens on the Studio tab pre-filled */
  studioPrefill?: AiStudioPrefill | null;
};

export function AiCopilotDrawer({ open, tab, onTabChange, onClose, studioPrefill }: AiCopilotDrawerProps) {
  // mount-gate driven purely by the slide transition events: content mounts
  // the instant the drawer opens and stays mounted until the slide-out
  // finishes — a drawer that has never been opened never runs the generation
  // panels' effects on /learn visits.
  const [tabsMounted, setTabsMounted] = React.useState(false);
  const showTabs = open || tabsMounted;
  // Escape closes
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // body scroll lock while open
  React.useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  return (
    <>
      {/* backdrop */}
      <div
        aria-hidden={!open}
        onClick={onClose}
        className={cn(
          'fixed inset-0 z-40 bg-ink/25 transition-opacity duration-200',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      />
      {/* the sheet */}
      <div
        role="dialog"
        aria-modal={open || undefined}
        aria-label="Generate — AI Copilot, Studio, Clinic, Curriculum, Import"
        aria-hidden={!open}
        className={cn(
          'fixed inset-y-0 right-0 z-50 flex w-[min(480px,100vw)] flex-col border-l border-hairline bg-surface shadow-xl',
          'transition-all duration-200 ease-out',
          open ? 'visible translate-x-0' : 'invisible translate-x-full',
        )}
        onTransitionStart={() => {
          if (open) setTabsMounted(true);
        }}
        onTransitionEnd={(e) => {
          if (!open && e.propertyName === 'transform') setTabsMounted(false);
        }}
      >
        <header className="flex items-center gap-3 border-b border-hairline px-3.5 py-2.5">
          <h2 className="text-[14px] font-semibold text-ink">Generate</h2>
          <span className="seal-label text-ink-3">side drawer · the explorer stays open</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close generate drawer"
            className="ml-auto rounded-chip border border-transparent p-1 text-ink-3 hover:bg-subtle hover:text-ink"
          >
            <X size={15} />
          </button>
        </header>

        <div className="border-b border-hairline px-3 py-2">
          <Segmented
            size="sm"
            className="flex-wrap"
            value={tab}
            options={COPILOT_DRAWER_TABS}
            onChange={onTabChange}
          />
        </div>

        {/* tab surfaces — generated lessons land in the explorer behind (live) */}
        <div className={cn('min-h-0 flex-1 overflow-y-auto p-3.5', !open && 'invisible')}>
          {showTabs && tab === 'copilot' ? (
            BridgeCopilotPanel ? (
              <BridgeCopilotPanel onClose={onClose} />
            ) : (
              <EmptyStateCard title="AI Copilot loads here (Stream 1)">
                <p>
                  The autonomous copilot — context packet, staged bundle review, one-click apply — mounts in
                  this tab. Until it lands, use the <strong>Studio</strong> tab for the classic three-step
                  paste flow: it creates and links lessons into the network the same way.
                </p>
              </EmptyStateCard>
            )
          ) : null}
          {showTabs && tab === 'studio' ? (
            <AiStudio onSwitchToManual={() => onTabChange('import')} prefill={studioPrefill} />
          ) : null}
          {showTabs && tab === 'clinic' ? <WritingClinic /> : null}
          {showTabs && tab === 'curriculum' ? <LessonLibrary /> : null}
          {showTabs && tab === 'import' ? <ManualImport /> : null}
        </div>
      </div>
    </>
  );
}
