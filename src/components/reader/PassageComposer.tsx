'use client';

/**
 * PassageComposer — paste-Chinese-text composer. Used as the Day-1 hero
 * (no passages yet) and as the "+ New paste" sheet afterwards.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel } from '@/components/ui/controls';

const CJK_RE = /[\u4e00-\u9fff]/;

export function PassageComposer({
  variant,
  busy,
  error,
  onCreate,
  onClose,
}: {
  variant: 'hero' | 'sheet';
  busy: boolean;
  error: string | null;
  onCreate: (text: string, title: string) => void;
  onClose?: () => void;
}) {
  const [text, setText] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [localError, setLocalError] = React.useState<string | null>(null);
  const textRef = React.useRef<HTMLTextAreaElement | null>(null);

  const hanziCount = React.useMemo(() => (text.match(/[\u4e00-\u9fff]/g)?.length ?? 0), [text]);
  const shownError = localError ?? error;

  function submit() {
    if (busy) return;
    if (!text.trim()) {
      setLocalError('Paste some Chinese text first.');
      textRef.current?.focus();
      return;
    }
    if (!CJK_RE.test(text)) {
      setLocalError('The text needs at least one Chinese character.');
      textRef.current?.focus();
      return;
    }
    setLocalError(null);
    onCreate(text, title);
  }

  const body = (
    <div className="flex flex-col gap-3">
      <SectionLabel>{variant === 'hero' ? 'New passage · paste' : 'New paste'}</SectionLabel>
      <textarea
        ref={textRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={variant === 'hero' ? 7 : 6}
        dir="auto"
        aria-label="Chinese text"
        placeholder="在此粘贴中文文本… paste any Chinese text (article, song lyrics, chat export). It will be segmented automatically — you can fix word boundaries in the reader."
        className="w-full rounded-card border border-hairline bg-surface px-3 py-2.5 font-hanzi text-[17px] leading-[1.9] text-ink placeholder:text-ink-3 placeholder:font-sans placeholder:text-[13px] focus:border-strong focus:outline-none resize-y"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Passage title (optional)"
          placeholder="Title (optional)"
          className="h-8 max-w-[240px] flex-1"
        />
        <span className="font-mono text-[11px] text-ink-3">{hanziCount} hanzi</span>
        <Button
          variant="primary"
          size="sm"
          onClick={submit}
          disabled={busy}
          className="ml-auto"
        >
          {busy ? 'Analyzing…' : 'Create passage'}
        </Button>
      </div>
      {shownError && (
        <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-xs text-cinnabar">
          {shownError}
        </div>
      )}
      {busy && (
        <div className="rounded-card border border-hairline bg-subtle px-3 py-2 text-xs text-ink-2">
          Analyzing — segmenting sentences, joining the local dictionary and learner state, recording sightings…
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-ink-3">
        Stored locally in your browser (IndexedDB). Sightings are recorded for every distinct word — the learner model
        caps them at “Encountered” until graded evidence exists.
      </p>
    </div>
  );

  if (variant === 'hero') {
    return (
      <section className="rounded-card border border-hairline bg-surface p-6" aria-label="Passage composer">
        {body}
      </section>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" role="dialog" aria-modal="true" aria-label="New paste">
      <div className="drawer-enter w-full max-w-xl rounded-card border border-hairline bg-surface p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-ink">New paste</h3>
          {onClose && (
            <button onClick={onClose} aria-label="Close composer" className="rounded-chip p-1 text-ink-3 hover:bg-subtle hover:text-ink">
              <X size={14} />
            </button>
          )}
        </div>
        {body}
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
