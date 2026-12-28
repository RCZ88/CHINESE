'use client';

/**
 * Handwriting Practice Lab — 60/40 two-column workspace (desktop), stacked on
 * mobile. Tabs (Segmented): Free Draw Lookup | Guided Stroke Practice |
 * Photo OCR (third navigates to /handwriting/ocr). Right column shows the full
 * character detail for the selected candidate (free draw) or practice target
 * (guided mode).
 *
 * Deep link (V4, Stream H): ?char=永 — preselects Guided Stroke Practice with
 * that character loaded (the GuidedPractice char-input source, first CJK char
 * of the param; invalid/absent params are ignored honestly). The
 * handwriting-exercise lesson block links here.
 */
import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { FreeDrawStudio } from '@/components/handwriting/FreeDrawStudio';
import { GuidedPractice } from '@/components/handwriting/GuidedPractice';
import { CharDetailPanel } from '@/components/handwriting/CharDetailPanel';

type Tab = 'free' | 'guided' | 'ocr';

const CJK_RE = /[\u4e00-\u9fff]/;

/** ?char= → the first CJK character, or null when the param carries none. */
function charParamOf(raw: string | null): string | null {
  if (!raw) return null;
  return [...raw].find((c) => CJK_RE.test(c)) ?? null;
}

function HandwritingWorkspace() {
  const router = useRouter();
  const sp = useSearchParams();
  const deepChar = charParamOf(sp.get('char'));

  const [tab, setTab] = React.useState<Tab>(deepChar ? 'guided' : 'free');
  const [selectedChar, setSelectedChar] = React.useState<string | null>(deepChar);
  const [revealSignal, setRevealSignal] = React.useState(0);

  const onSelectChar = React.useCallback((c: string | null) => setSelectedChar(c), []);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Handwriting</SectionLabel>
          <h1 className="text-[18px] font-semibold leading-tight text-ink">Handwriting Practice Lab</h1>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-ink-2">
            Free-draw lookup over the local Make-Me-A-Hanzi stroke library, guided stroke-order practice (Hanzi Writer,
            fully offline data), and the Photo OCR pipeline.
          </p>
        </div>
        <Segmented
          value={tab}
          onChange={(t) => {
            if (t === 'ocr') {
              router.push('/handwriting/ocr');
              return;
            }
            setTab(t);
          }}
          options={[
            { value: 'free', label: 'Free Draw Lookup', title: 'Pleco-style draw-and-lookup' },
            { value: 'guided', label: 'Guided Stroke Practice', title: 'Hanzi Writer animation + quiz' },
            { value: 'ocr', label: 'Photo OCR', title: 'Photo OCR pipeline (/handwriting/ocr)' },
          ]}
        />
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-label="Canvas area" className="min-w-0">
          {tab === 'free' ? (
            <FreeDrawStudio
              selectedChar={selectedChar}
              onSelectChar={onSelectChar}
              revealSignal={revealSignal}
              onReveal={() => setRevealSignal((s) => s + 1)}
            />
          ) : (
            <GuidedPractice onTargetChar={onSelectChar} initialChar={deepChar} />
          )}
        </section>

        <aside aria-label="Character detail" className="min-w-0 rounded-card border border-hairline bg-surface p-4">
          <CharDetailPanel char={selectedChar} revealSignal={revealSignal} />
        </aside>
      </div>
    </div>
  );
}

export default function HandwritingPage() {
  return (
    <React.Suspense fallback={<div className="h-full" aria-busy="true" />}>
      <HandwritingWorkspace />
    </React.Suspense>
  );
}
