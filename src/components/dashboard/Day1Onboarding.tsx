'use client';

/**
 * Day-1 onboarding card — shown when the library has zero tracked items.
 * Baseline import marks everything ENCOUNTERED (never Mastered); the second
 * primary action routes to the Reader to paste a first passage.
 */
import * as React from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpenText, Download, FileText } from 'lucide-react';
import { db } from '@/lib/db/db';
import { importBaseline } from '@/lib/learner/model';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type ImportBand = 1 | 2 | 3;

export function Day1Onboarding({
  onImportStart,
  onImported,
  onDismiss,
}: {
  onImportStart?: () => void;
  onImported?: () => void;
  onDismiss?: () => void;
}) {
  const packs = useLiveQuery(async () => {
    const [h12, h3] = await Promise.all([
      db.hskWords.where('band').anyOf([1, 2]).count(),
      db.hskWords.where('band').equals(3).count(),
    ]);
    return { h12, h3 };
  }, []);

  const [busy, setBusy] = React.useState<ImportBand | null>(null);
  const [done, setDone] = React.useState<{ band: ImportBand; count: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const runImport = async (band: ImportBand) => {
    if (busy) return;
    setBusy(band);
    setError(null);
    onImportStart?.();
    try {
      const rows = await db.hskWords
        .where('band')
        .anyOf(band === 3 ? [3] : [1, 2])
        .toArray();
      const words = rows.map((r) => ({ type: 'word' as const, key: r.word, hsk: r.band }));
      const imported = await importBaseline(words, band === 3 ? 'baseline-hsk3' : 'baseline-hsk12');
      setDone({ band, count: imported });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      onImported?.();
    }
  };

  const packsReady = (packs?.h12 ?? 0) > 0;
  const busyLabel = busy === 3 ? 'Importing HSK 3 baseline…' : 'Importing HSK 1–2 baseline…';

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <EmptyStateCard title="Your library is empty" className="focal-frame rounded-card">
        <p>
          Nothing is tracked yet. You can start from the HSK baseline below, or paste your first
          passage in the Reader — every word you meet there becomes a tracked item.
        </p>
        <p className="mt-2 font-mono text-[12px] text-ink-3">
          Baseline imports NEVER mark anything Mastered — only Encountered. Only graded attempts
          advance the learner model.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={() => void runImport(1)} disabled={busy !== null || !packsReady}>
            <Download size={14} />
            Import HSK 1–2 baseline as Encountered
          </Button>
          <Link
            href="/reader"
            className={cn(
              'sheet-tactile inline-flex h-9 items-center justify-center gap-1.5 rounded-card border border-strong bg-surface px-3.5 text-sm font-medium text-ink state-change hover:bg-subtle',
            )}
          >
            <FileText size={14} />
            Paste your first passage
          </Link>
          <Button variant="subtle" size="sm" onClick={() => void runImport(3)} disabled={busy !== null || !packsReady}>
            Import HSK 3
          </Button>
        </div>
        <div className="mt-4 space-y-1 font-mono text-[12px] text-ink-3">
          {packs === undefined ? (
            <div className="skeleton h-3 w-48" aria-label="Loading pack counts" />
          ) : packsReady ? (
            <p>
              {packs.h12.toLocaleString()} HSK 1–2 words available · {packs.h3.toLocaleString()} HSK 3 words
            </p>
          ) : (
            <p>Data packs still indexing — the baseline becomes available once ingestion finishes.</p>
          )}
          {busy !== null && <p className="text-ochre">{busyLabel}</p>}
          {done && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-jade" role="status">
                Imported {done.count.toLocaleString()} items as Encountered (HSK {done.band === 3 ? '3' : '1–2'}).
                Reviews are ready — or add more words from the Reader.
              </p>
              {onDismiss && (
                <Link
                  href="/"
                  onClick={onDismiss}
                  className="text-jade underline underline-offset-2 state-change hover:text-ink"
                >
                  Continue to dashboard
                </Link>
              )}
            </div>
          )}
          {error && <p className="text-cinnabar" role="alert">Import failed: {error}</p>}
        </div>
        <div className="mt-4 border-t border-hairline pt-3">
          <Link
            href="/dictionary"
            className="inline-flex items-center gap-1.5 text-sm text-ink-2 underline-offset-2 hover:text-cinnabar hover:underline"
          >
            <BookOpenText size={14} />
            Browse the dictionary to hand-pick words instead
          </Link>
        </div>
      </EmptyStateCard>
    </div>
  );
}
