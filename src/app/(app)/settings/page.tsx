'use client';

/**
 * Settings — "Settings, Providers & Data Sovereignty".
 *
 * Six MUTUALLY EXCLUSIVE tabs (left vertical nav on desktop / wrapping chips
 * on mobile): Study · AI Providers · Speech & OCR · Data & Backup · Licenses ·
 * Diagnostics. Only the selected tab renders — no stacked panels.
 */
import * as React from 'react';
import { GraduationCap, Cpu, Mic, Database, Scale, Activity, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { StudyTab } from '@/components/settings/StudyTab';
import TutorPrefsTab from '@/components/settings/TutorPrefsTab';
import { AiProvidersTab } from '@/components/settings/AiProvidersTab';
import { SpeechOcrTab } from '@/components/settings/SpeechOcrTab';
import { DataBackupTab } from '@/components/settings/DataBackupTab';
import { LicensesTab } from '@/components/settings/LicensesTab';
import { DiagnosticsTab } from '@/components/settings/DiagnosticsTab';

type TabId = 'study' | 'tutor' | 'providers' | 'speech' | 'data' | 'licenses' | 'diagnostics';

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ size?: number | string; className?: string }> }[] = [
  { id: 'study', label: 'Study', icon: GraduationCap },
  { id: 'tutor', label: 'AI Tutor', icon: Sparkles },
  { id: 'providers', label: 'AI Providers', icon: Cpu },
  { id: 'speech', label: 'Speech & OCR', icon: Mic },
  { id: 'data', label: 'Data & Backup', icon: Database },
  { id: 'licenses', label: 'Licenses', icon: Scale },
  { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
];

export default function SettingsPage() {
  const [tab, setTab] = React.useState<TabId>('study');

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      {/* Architectural header */}
      <header className="flex flex-col gap-2 border-b border-hairline pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[24px] font-semibold leading-tight text-ink">Settings, Providers &amp; Data Sovereignty</h1>
          <span className="rounded-chip border border-jade/40 bg-jade-soft px-1.5 py-0.5 font-mono text-[10px] text-jade">
            Zero Telemetry · Local-First
          </span>
        </div>
        <p className="max-w-2xl text-sm leading-relaxed text-ink-2">
          Local-first storage, server-side AI adapter limits, speech and OCR capability reporting, full archive
          portability, and open dataset licensing.
        </p>
      </header>

      <div className="mt-6 grid gap-6 lg:grid-cols-[196px_minmax(0,1fr)] lg:gap-8">
        {/* Sub-navigation — mutually exclusive tabs */}
        <nav
          aria-label="Settings sections"
          className="flex flex-wrap gap-1.5 lg:sticky lg:top-2 lg:self-start lg:flex-col lg:gap-0.5 lg:border-r lg:border-hairline lg:pr-4"
        >
          {TABS.map((t) => {
            const active = tab === t.id;
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2 rounded-card border px-2.5 text-[13px] font-medium state-change',
                  active
                    ? 'border-hairline bg-surface text-ink'
                    : 'border-transparent text-ink-2 hover:bg-surface/70 hover:text-ink',
                  'min-h-9 lg:min-h-0 lg:py-1.5',
                )}
              >
                <Icon size={15} className={active ? 'text-cinnabar' : 'text-ink-3'} aria-hidden />
                {t.label}
              </button>
            );
          })}
        </nav>

        {/* Active tab content — strictly one at a time */}
        <div className="min-w-0">
          {tab === 'study' ? <StudyTab /> : null}
          {tab === 'tutor' ? <TutorPrefsTab /> : null}
          {tab === 'providers' ? <AiProvidersTab /> : null}
          {tab === 'speech' ? <SpeechOcrTab /> : null}
          {tab === 'data' ? <DataBackupTab /> : null}
          {tab === 'licenses' ? <LicensesTab /> : null}
          {tab === 'diagnostics' ? <DiagnosticsTab /> : null}
        </div>
      </div>
    </div>
  );
}
