'use client';

/**
 * AiSpecModal (V5.8 §1.9) — Copy AI Spec & Relay Manifest.
 * Preview of the full manifest (routes + workflow + valid hanzi.plan.v1
 * payload examples) with a one-click Copy Manifest button.
 */
import * as React from 'react';
import { ClipboardCopy, X } from 'lucide-react';
import { useUi } from '@/lib/settings/store';
import { buildSpecText } from '@/lib/relay/spec';
import { Button } from '@/components/ui/button';

export function AiSpecModal() {
  const open = useUi((s) => s.aiSpecOpen);
  const setOpen = useUi((s) => s.setAiSpec);
  const [copied, setCopied] = React.useState(false);
  const text = React.useMemo(() => (open ? buildSpecText() : ''), [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-4" role="dialog" aria-label="AI spec manifest" data-testid="ai-spec-modal">
      <div className="absolute inset-0 bg-black/35" onClick={() => setOpen(false)} aria-hidden />
      <div className="glass-static relative z-10 flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline p-4">
          <div>
            <div className="seal-label text-ink-3">Copy AI Spec · Relay Manifest 灵枢协议</div>
            <h2 className="text-[17px] font-semibold text-ink">Drive HANZI LAB from any AI chat</h2>
            <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">
              All routes, the Round-by-Round Relay workflow (READ → WRITE → STOP) and valid hanzi.plan.v1 JSON payloads —
              everything an external assistant needs to talk to this app cleanly.
            </p>
          </div>
          <button onClick={() => setOpen(false)} className="shrink-0 rounded-chip border border-hairline p-1 text-ink-3 hover:text-ink" aria-label="Close AI spec">
            <X size={15} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <pre className="whitespace-pre-wrap rounded-card border border-hairline bg-canvas/60 p-3 font-mono text-[11px] leading-relaxed text-ink-2">
            {text}
          </pre>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-hairline p-3">
          <span className="text-[11px] text-ink-3">{text.length.toLocaleString()} chars · markdown</span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(text)
                .then(() => setCopied(true))
                .then(() => setTimeout(() => setCopied(false), 1800));
            }}
            data-testid="copy-manifest-btn"
          >
            <ClipboardCopy size={14} />
            {copied ? 'Manifest copied ✓' : 'Copy Manifest'}
          </Button>
        </footer>
      </div>
    </div>
  );
}
