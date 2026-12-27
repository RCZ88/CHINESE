'use client';

/**
 * IngestOverlay — first-run data pack indexing progress (bottom-left toast).
 * Honest progress: "Indexing dictionary 42%" — never fake numbers.
 */
import * as React from 'react';
import { ensureDataPacks, isIngesting, type IngestProgress } from '@/lib/data/ingest';
import { useSettings } from '@/lib/settings/store';
import { Button } from '@/components/ui/button';

export function IngestOverlay() {
  const [progress, setProgress] = React.useState<IngestProgress | null>(null);
  const [dismissed, setDismissed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const load = useSettings((s) => s.load);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await ensureDataPacks((p) => {
          if (!cancelled) setProgress(p);
        });
        await load();
      } catch (err) {
        if (!cancelled) {
          setProgress({
            phase: 'error',
            pack: '-',
            pct: 0,
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);

  if (!progress || progress.phase === 'done' || progress.phase === 'idle' || dismissed) return null;
  const isError = progress.phase === 'error';
  const retry = () => {
    setDismissed(false);
    setProgress({ phase: 'downloading', pack: '-', pct: 0, detail: 'Retrying data packs…' });
    setAttempt((n) => n + 1);
  };
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 w-72 rounded-card border border-hairline bg-surface p-3"
    >
      <div className="flex items-center gap-2 text-xs font-medium text-ink">
        <span className={isError ? 'text-cinnabar' : 'text-ochre'}>◍</span>
        {isError ? 'Local index error' : 'Building local dictionary index'}
        {isError && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="ml-auto shrink-0 text-ink-3 hover:text-ink"
            aria-label="Dismiss"
          >
            ×
          </button>
        )}
      </div>
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-chip bg-subtle">
        <div className="h-full bg-ochre transition-all duration-300" style={{ width: `${Math.round(progress.pct * 100)}%` }} />
      </div>
      <div className="mt-1.5 break-words font-mono text-[10px] leading-relaxed text-ink-3">
        {isError ? progress.detail : `${progress.phase} · ${progress.pack} · ${Math.round(progress.pct * 100)}% — ${progress.detail}`}
      </div>
      {isError && (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="xs"
              onClick={retry}
              title="Re-run the data-pack download and local indexing"
            >
              Retry
            </Button>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-ink-3">
            Pack status and a full re-index live in Settings → Data &amp; Backup.
          </p>
        </>
      )}
    </div>
  );
}
