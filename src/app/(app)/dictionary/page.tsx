'use client';
/**
 * /dictionary — 字海 · Sea of Characters / Dictionary & Character Lab (v5.5).
 *
 * Bilingual page title lockup (HanziChrome 3-tier) above the 62/38 workspace:
 * search + multi-hanzi breakdown strip + word/character results on the left,
 * the detail dock (with the ONE quiet 深究 · Deep Dive link) on the right.
 */
import { Suspense } from 'react';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { DictionaryWorkspace } from '@/components/dictionary/DictionaryWorkspace';

export default function DictionaryPage() {
  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-hairline bg-surface px-4 pb-3 pt-4">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          Dictionary Lab · 字海
        </div>
        <div className="mt-2">
          <HanziChrome hanzi="字海" en="Sea of Characters — Dictionary Lab" size={26} />
        </div>
      </header>
      <div className="min-h-0 flex-1">
        <Suspense fallback={<div className="h-full" aria-busy="true" />}>
          <DictionaryWorkspace />
        </Suspense>
      </div>
    </div>
  );
}
