'use client';

/**
 * Session summary — correct/again counts, per-track chips, the "Copy AI
 * Handoff Prompt" exporter (lib/ai/handoff) with clipboard fallback, and a
 * Done link home. Toast is a simple inline transient banner (no fake data).
 */
import * as React from 'react';
import { ClipboardCopy, Home } from 'lucide-react';
import { Rating, type Grade } from 'ts-fsrs';
import { buildHandoffFromState } from '@/lib/ai/handoff';
import { TRACK_LABELS, TRACKS, type Track } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/controls';
import { cn } from '@/lib/utils';

export type SessionResult = {
  word: string;
  track: Track;
  rating: Grade;
  correct: boolean;
  response: string;
  expected: string;
  pinyin?: string;
  english?: string;
};

export function SessionSummary({ results, onDone }: { results: SessionResult[]; onDone: () => void }) {
  const [toast, setToast] = React.useState<string | null>(null);
  const [promptText, setPromptText] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const total = results.length;
  const correct = results.filter((r) => r.correct).length;
  const again = results.filter((r) => r.rating === Rating.Again).length;

  const copyHandoff = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const errors = results
        .filter((r) => !r.correct)
        .map((r) => ({ prompt: r.word, response: r.response, expected: r.expected }));
      const targets: { word: string; pinyin?: string; meaning?: string }[] = [];
      const seen = new Set<string>();
      for (const r of results) {
        if (seen.has(r.word)) continue;
        seen.add(r.word);
        targets.push({ word: r.word, pinyin: r.pinyin, meaning: r.english });
      }
      const prompt = await buildHandoffFromState({
        sessionKind: 'review',
        errors,
        targets,
        focusNote: `Review session of ${total} cards — ${again} rated Again.`,
      });
      try {
        await navigator.clipboard.writeText(prompt);
        setToast('Handoff prompt copied — paste into any fresh AI chat');
        setPromptText(null);
      } catch {
        setToast('Clipboard unavailable — copy the prompt below manually');
        setPromptText(prompt);
      }
    } catch (e) {
      setToast(`Handoff failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
      <article className="focal-frame rounded-card bg-surface p-2">
        <div className="flex flex-col gap-5 rounded-chip border border-hairline p-5 sm:p-6">
          <div>
            <div className="seal-label text-jade">Session complete</div>
            <h1 className="mt-1 text-[18px] font-semibold text-ink">
              {total} card{total === 1 ? '' : 's'} reviewed
            </h1>
          </div>

          <div className="grid grid-cols-2 gap-3 border-y border-hairline py-3 sm:grid-cols-2">
            <div className="rounded-card border border-jade/40 bg-jade-soft px-3 py-2">
              <div className="seal-label text-jade">Correct</div>
              <div className="font-mono text-[22px] font-medium text-jade tabular-nums">{correct}</div>
            </div>
            <div className="rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2">
              <div className="seal-label text-cinnabar">Rated Again</div>
              <div className="font-mono text-[22px] font-medium text-cinnabar tabular-nums">{again}</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {TRACKS.map((track: Track) => {
              const count = results.filter((r) => r.track === track).length;
              if (count === 0) return null;
              return (
                <span
                  key={track}
                  className="inline-flex items-center gap-1.5 rounded-chip border border-hairline bg-subtle px-2 py-1 font-mono text-[11px] whitespace-nowrap text-ink-2"
                >
                  {TRACK_LABELS[track]}
                  <span className="tabular-nums">{count}</span>
                </span>
              );
            })}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={() => void copyHandoff()} disabled={busy}>
                <ClipboardCopy size={14} />
                {busy ? 'Building prompt…' : 'Copy AI Handoff Prompt'}
              </Button>
              <Button variant="outline" onClick={onDone}>
                <Home size={14} />
                Done
              </Button>
            </div>
            <p className="text-[13px] leading-relaxed text-ink-2">
              The handoff prompt carries your mistakes and target words in a strict JSON contract —
              paste it into any fresh AI chat, then import its lesson via Learn.
            </p>
            {promptText !== null && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="handoff-prompt" className="font-mono text-[12px] text-ink-3">
                  Handoff prompt — select &amp; copy
                </label>
                <Textarea
                  id="handoff-prompt"
                  readOnly
                  rows={8}
                  value={promptText}
                  className="font-mono text-[12px]"
                />
              </div>
            )}
          </div>
        </div>
      </article>

      {toast && (
        <div
          role="status"
          className={cn(
            'fixed bottom-24 left-1/2 z-40 -translate-x-1/2 rounded-card border px-4 py-2 text-sm',
            'border-jade/40 bg-jade-soft text-jade drawer-enter',
          )}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
