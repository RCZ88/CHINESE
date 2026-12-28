'use client';

/**
 * Learn — the Lesson Studio. Four mutually exclusive modes (strictly one
 * workflow visible at a time): Offline Curriculum, AI Lesson Studio, Manual
 * Import, and the Writing Clinic. The AppShell DENSE_ROUTES policy
 * auto-collapses the sidebar — this page adds no chrome of its own.
 *
 * PREFILL CONTRACT (WS-3, agent F depends on it): /learn accepts
 *   ?prefill=<encodeURIComponent(JSON.stringify({
 *     task?: 'lesson' | 'hsk-assignment',
 *     focus?: string,
 *     structures?: string[],
 *     vocabulary?: string[],
 *   }))>
 * On mount the param is parsed (guarded) and handed to the AI Lesson Studio:
 * the mode switches to 'ai', focus lands in the target-focus input,
 * structures/vocabulary in the packet inputs. A malformed param is ignored
 * honestly (console warn) — never a crash.
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { Segmented } from '@/components/ui/controls';
import { ToastProvider } from '@/components/learn/toast';
import { LessonLibrary } from '@/components/learn/LessonLibrary';
import { AiStudio, type AiStudioPrefill } from '@/components/learn/AiStudio';
import { ManualImport } from '@/components/learn/ManualImport';
import { WritingClinic } from '@/components/learn/WritingClinic';

type Mode = 'offline' | 'ai' | 'manual' | 'clinic';

const MODES: { value: Mode; label: string }[] = [
  { value: 'offline', label: 'Offline Curriculum' },
  { value: 'ai', label: 'AI Lesson Studio' },
  { value: 'manual', label: 'Manual Import' },
  { value: 'clinic', label: 'Writing Clinic' },
];

/** Parse the ?prefill= JSON — guarded, honest, never throws. */
function parsePrefill(raw: string | null): { prefill: AiStudioPrefill | null; mode: Mode } {
  if (!raw) return { prefill: null, mode: 'offline' };
  try {
    const parsed = JSON.parse(raw) as AiStudioPrefill;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('prefill is not an object');
    }
    const task = parsed.task === 'hsk-assignment' ? 'hsk-assignment' : parsed.task === 'lesson-v2' ? 'lesson-v2' : 'lesson';
    const focus = typeof parsed.focus === 'string' ? parsed.focus : undefined;
    const structures = Array.isArray(parsed.structures) ? parsed.structures.filter((s) => typeof s === 'string') : undefined;
    const vocabulary = Array.isArray(parsed.vocabulary) ? parsed.vocabulary.filter((s) => typeof s === 'string') : undefined;
    const prefill: AiStudioPrefill = { task, focus, structures, vocabulary };
    return { prefill, mode: 'ai' };
  } catch (e) {
    // malformed prefill link — ignored honestly, the studio opens untouched
    if (typeof console !== 'undefined') {
      console.warn('[learn] ignoring malformed ?prefill= param:', e instanceof Error ? e.message : e);
    }
    return { prefill: null, mode: 'offline' };
  }
}

function LearnWorkspace() {
  const sp = useSearchParams();
  const { prefill, mode: prefillMode } = React.useMemo(() => parsePrefill(sp.get('prefill')), [sp]);
  const [mode, setMode] = React.useState<Mode>(prefillMode);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <header className="mb-5">
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-ink">Lesson Studio</h1>
        <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-ink-2">
          Assemble structured, schema-validated Mandarin lessons from your FSRS learner model — offline and
          deterministically, through the server AI adapter, or via any free AI chat with the three-step paste studio.
        </p>
      </header>

      <div className="mb-6 max-w-full overflow-x-auto">
        <Segmented value={mode} onChange={setMode} options={MODES} className="flex-wrap" />
      </div>

      {/* strictly one workflow at a time */}
      {mode === 'offline' ? <LessonLibrary /> : null}
      {mode === 'ai' ? <AiStudio onSwitchToManual={() => setMode('manual')} prefill={prefill} /> : null}
      {mode === 'manual' ? <ManualImport /> : null}
      {mode === 'clinic' ? <WritingClinic /> : null}
    </div>
  );
}

export default function LearnPage() {
  return (
    <ToastProvider>
      <LearnWorkspace />
    </ToastProvider>
  );
}
