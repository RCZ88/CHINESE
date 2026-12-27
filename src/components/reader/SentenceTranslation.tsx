'use client';

/**
 * SentenceTranslation — the reader's per-sentence translation line (T toggle).
 * Uses translateWithTier (offline gloss always; natural translation only when
 * a server AI provider is configured) with a per-sentence-text result cache.
 *
 * Refinement §3 — generated content is usable, not read-only: the translation
 * carries Copy / Retry / Edit actions. Editing preserves the raw AI output in
 * `aiOriginal` (raw and edited kept separately); Revert restores the AI line;
 * Retry re-fetches WITHOUT discarding an edit. The offline tier carries a
 * distinct failure class (network / provider / malformed) with its own note,
 * so loading / error / offline / empty states are distinct and actionable.
 */
import * as React from 'react';
import { translateWithTier } from '@/lib/translation/translation';
import type { TranslationResult } from '@/lib/domain/types';
import { SealBadge } from '@/components/ui/SealBadge';
import { Button } from '@/components/ui/button';
import { Copy, RotateCw, Pencil, Check, X } from 'lucide-react';

const cache = new Map<string, TranslationResult>();

export function SentenceTranslation({ sentence }: { sentence: string }) {
  const [result, setResult] = React.useState<TranslationResult | null>(() => cache.get(sentence) ?? null);
  const [phase, setPhase] = React.useState<'idle' | 'loading' | 'error'>(() => (cache.get(sentence) ? 'idle' : 'loading'));
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');

  React.useEffect(() => {
    if (cache.get(sentence)) return; // served by the lazy initializer / already cached
    let cancelled = false;
    setPhase('loading');
    translateWithTier(sentence, 'zh-en')
      .then((r) => {
        if (cancelled) return;
        cache.set(sentence, r);
        setResult(r);
        setPhase('idle');
      })
      .catch(() => {
        if (!cancelled) setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [sentence]);

  const retry = React.useCallback(() => {
    setPhase('loading');
    translateWithTier(sentence, 'zh-en')
      .then((fresh) => {
        const current = cache.get(sentence);
        if (current?.tier === 'user-edited' && fresh.tier === 'online-ai' && fresh.translation) {
          // Never silently discard the learner's edit: keep the edit displayed,
          // refresh the preserved AI original underneath it.
          const kept: TranslationResult = { ...current, gloss: fresh.gloss, aiOriginal: fresh.translation };
          cache.set(sentence, kept);
          setResult(kept);
        } else {
          cache.set(sentence, fresh);
          setResult(fresh);
        }
        setPhase('idle');
      })
      .catch(() => {
        const current = cache.get(sentence);
        if (current) {
          // keep showing whatever the learner already has (including an edit)
          setResult(current);
          setPhase('idle');
        } else {
          setPhase('error');
        }
      });
  }, [sentence]);

  const copy = React.useCallback(() => {
    if (!result?.translation) return;
    void navigator.clipboard?.writeText(result.translation);
  }, [result]);

  const applyEdit = React.useCallback(() => {
    if (!result || !draft.trim()) return;
    // Raw-vs-edited separation (§3): the untouched AI output is preserved in
    // aiOriginal; the edit becomes the shown line. Nothing is overwritten.
    const aiOriginal = result.aiOriginal ?? (result.tier === 'online-ai' ? result.translation : undefined);
    const edited: TranslationResult = {
      ...result,
      translation: draft.trim(),
      tier: 'user-edited',
      aiOriginal,
      note: 'Your edit — kept for this sentence; the AI original is preserved and can be restored.',
    };
    cache.set(sentence, edited);
    setResult(edited);
    setEditing(false);
  }, [result, draft, sentence]);

  const revertToAi = React.useCallback(() => {
    if (!result?.aiOriginal) return;
    const reverted: TranslationResult = {
      ...result,
      translation: result.aiOriginal,
      tier: 'online-ai',
      note: 'AI original restored (your edit is gone — Edit starts a new one).',
    };
    delete reverted.aiOriginal;
    cache.set(sentence, reverted);
    setResult(reverted);
  }, [result]);

  if (phase === 'loading' && !result) {
    return <div className="skeleton h-4 w-1/2 rounded-chip" aria-label="Translation loading" />;
  }

  if (phase === 'error') {
    return (
      <div className="mt-2 mb-4 rounded-card border border-ochre/40 bg-ochre-soft p-3 text-[12px] text-ochre" role="alert">
        Translation failed to load.
        <div className="mt-1.5">
          <Button size="xs" variant="outline" onClick={retry}>
            <RotateCw size={11} /> Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="mt-2 mb-4 rounded-card border border-hairline bg-surface p-3 text-[12px] text-ink-3">
        No translation available yet.
        <Button size="xs" variant="outline" className="ml-2" onClick={retry}>
          <RotateCw size={11} /> Translate
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-2 mb-4 rounded-card border border-hairline bg-surface p-3">
      {editing ? (
        <div className="flex flex-col gap-1.5">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            aria-label="Edit the translation"
            className="rounded-card border border-hairline bg-canvas px-2 py-1 text-[13px] leading-relaxed text-ink focus:border-strong focus:outline-none"
          />
          <div className="flex gap-1.5">
            <Button size="xs" variant="subtle" onClick={applyEdit} disabled={!draft.trim()}>
              <Check size={11} /> Keep edit
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
              <X size={11} /> Cancel
            </Button>
          </div>
        </div>
      ) : result.translation ? (
        <div className="text-[13px] leading-relaxed text-ink">{result.translation}</div>
      ) : (
        <p className="text-[12px] text-ink-3">No natural translation (offline gloss below).</p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {result.onlineError && (
          <span
            className="inline-flex items-center gap-1 text-[11px] text-ochre"
            role="status"
            title={result.onlineErrorMessage ?? ''}
          >
            {result.onlineError === 'network' ? 'AI tier: network — retry to re-request' : result.onlineError === 'provider' ? 'AI tier: not configured' : 'AI tier: unusable provider response'}
          </span>
        )}
        <SealBadge
          tone={result.tier === 'online-ai' ? 'jade' : result.tier === 'user-edited' ? 'indigo' : 'outline'}
          mono
        >
          {result.tier}
        </SealBadge>
        <span className="text-[11px] leading-snug text-ink-3">{result.note}</span>
        {!editing ? (
          <span className="ml-auto flex items-center gap-1">
            {result.translation ? (
              <>
                <Button size="xs" variant="ghost" onClick={copy} title="Copy the translation">
                  <Copy size={11} /> Copy
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setDraft(result.translation ?? '');
                    setEditing(true);
                  }}
                  title="Edit the translation — your edit is kept; the AI original is preserved"
                >
                  <Pencil size={11} /> Edit
                </Button>
                {result.tier === 'user-edited' && result.aiOriginal != null && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={revertToAi}
                    title="Restore the untouched AI translation (discards your edit)"
                  >
                    <RotateCw size={11} /> Revert to AI
                  </Button>
                )}
              </>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              onClick={retry}
              title={
                result.tier === 'user-edited'
                  ? 'Fetch a fresh AI translation — your edit stays displayed and the preserved original is refreshed'
                  : 'Fetch the translation again'
              }
            >
              <RotateCw size={11} /> Retry
            </Button>
          </span>
        ) : null}
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[320px] border-collapse text-left">
          <thead>
            <tr className="border-b border-hairline">
              <th scope="col" className="seal-label py-1 pr-2 font-semibold text-ink-3">word</th>
              <th scope="col" className="seal-label py-1 pr-2 font-semibold text-ink-3">pinyin</th>
              <th scope="col" className="seal-label py-1 font-semibold text-ink-3">gloss</th>
            </tr>
          </thead>
          <tbody>
            {result.gloss.map((g, i) => (
              <tr key={i} className="border-b border-hairline last:border-b-0">
                <td className="py-1 pr-2 font-hanzi text-[15px] text-ink whitespace-nowrap">
                  {g.isPunct ? <span className="text-ink-3">{g.text}</span> : g.text}
                </td>
                <td className="py-1 pr-2 font-mono text-[11px] whitespace-nowrap text-ink-2">{g.pinyin || '—'}</td>
                <td className="py-1 text-[12px] text-ink-2">{g.gloss}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
