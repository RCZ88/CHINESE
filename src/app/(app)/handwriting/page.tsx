'use client';

/**
 * Handwriting Practice Lab (书法台 · Handwriting Desk) — 60/40 two-column
 * workspace (desktop), stacked on mobile. Tabs (Segmented): Free Draw Lookup |
 * Guided Stroke Practice | Photo OCR (third navigates to /handwriting/ocr).
 * Right column shows the full character detail for the selected candidate
 * (free draw) or practice target (guided mode), including the v5.5
 * quantitative score breakdown + last-5 sparkline (HwScorePanel).
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Segmented } from '@/components/ui/controls';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { FreeDrawStudio } from '@/components/handwriting/FreeDrawStudio';
import { GuidedPractice } from '@/components/handwriting/GuidedPractice';
import { CharDetailPanel } from '@/components/handwriting/CharDetailPanel';

type Tab = 'free' | 'guided' | 'ocr';

export default function HandwritingPage() {
  const router = useRouter();
  const [tab, setTab] = React.useState<Tab>('free');
  const [selectedChar, setSelectedChar] = React.useState<string | null>(null);
  const [revealSignal, setRevealSignal] = React.useState(0);

  const onSelectChar = React.useCallback((c: string | null) => setSelectedChar(c), []);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div
            className="font-mono text-[10px] tracking-[0.16em]"
            style={{ color: 'var(--accent-gold)', marginBottom: 8 }}
          >
            HANDWRITING DESK · 书法台
          </div>
          <HanziChrome hanzi="书法台" en="Calligraphy Desk" size={26} />
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-ink-2">
            Free-draw lookup over the local Make-Me-A-Hanzi stroke library, guided stroke-order practice (Hanzi Writer,
            fully offline data), and the Photo OCR pipeline. Every finished attempt is scored quantitatively —
            order, shape, placement — and kept in your local ledger.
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
            <GuidedPractice onTargetChar={onSelectChar} />
          )}
        </section>

        <aside aria-label="Character detail" className="min-w-0 rounded-card border border-hairline bg-surface p-4">
          <CharDetailPanel char={selectedChar} revealSignal={revealSignal} />
        </aside>
      </div>
    </div>
  );
}
