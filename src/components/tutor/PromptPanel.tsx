'use client';

/**
 * 问师 Compiled Prompt panel — the zero-key bridge.
 *
 * Collapsible panel holding the assembled prompt (question + lean learner
 * context + DO-NOT-RETEACH lines + the JSON answer contract), a Copy Prompt
 * button with a small confirmation state, and the paste-back textarea with
 * the Render answer action. Copy uses the app-wide clipboard helper with its
 * legacy textarea+execCommand fallback and never fakes success.
 */

import * as React from 'react';
import { Check, ChevronDown, ChevronUp, ClipboardCopy, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SectionLabel, Textarea } from '@/components/ui/controls';
import { estimateTokens } from './tutorModel';

export type CopyState = 'idle' | 'ok' | 'blocked';

export function PromptPanel({
  panelRef,
  prompt,
  open,
  building,
  onToggle,
  onCopy,
  copyState,
  reply,
  onReplyChange,
  onRender,
  canRender,
}: {
  panelRef: React.RefObject<HTMLElement | null>;
  prompt: string | null;
  open: boolean;
  /** a question exists but the prompt is still compiling */
  building: boolean;
  onToggle: () => void;
  onCopy: () => void;
  copyState: CopyState;
  reply: string;
  onReplyChange: (v: string) => void;
  onRender: () => void;
  /** a reply AND a question exist — rendering pairs the two honestly */
  canRender: boolean;
}) {
  return (
    <section ref={panelRef} className="rounded-card border border-hairline bg-surface" aria-label="Compiled prompt and paste-back area">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left state-change hover:bg-subtle sm:px-5"
      >
        <span className="flex flex-wrap items-center gap-2.5">
          <span className="micro-label text-ink-3">compiled prompt · 零钥匙</span>
          {prompt ? (
            <span className="seal-label rounded-chip border border-hairline bg-subtle px-2 py-0.5 text-ink-3">
              ≈ {estimateTokens(prompt).toLocaleString()} tokens
            </span>
          ) : null}
        </span>
        <span className="flex items-center gap-1.5 text-ink-3">
          <span className="font-mono text-[10px] tracking-[0.06em]">{open ? 'collapse' : 'expand'}</span>
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </span>
      </button>

      {open ? (
        <div className="border-t border-hairline p-4 sm:p-5">
          {prompt ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" onClick={onCopy}>
                  <ClipboardCopy size={13} /> Copy Prompt
                </Button>
                {copyState === 'ok' ? (
                  <span role="status" className="inline-flex items-center gap-1 text-[12px] text-jade state-change">
                    <Check size={13} /> Copied — paste it into any AI chat
                  </span>
                ) : copyState === 'blocked' ? (
                  <span role="alert" className="inline-flex items-center gap-1 text-[12px] text-cinnabar state-change">
                    <TriangleAlert size={13} /> Clipboard blocked — select the text below and copy manually
                  </span>
                ) : (
                  <span className="text-[11px] leading-snug text-ink-3">
                    Paste into any free AI chat — ChatGPT, Claude, Gemini. Zero API keys, always works.
                  </span>
                )}
              </div>
              <pre className="recessed mt-3 max-h-72 overflow-auto whitespace-pre-wrap p-3 font-mono text-[10px] leading-relaxed text-ink-2">
                {prompt}
              </pre>
            </>
          ) : building ? (
            <p className="text-[12px] leading-relaxed text-ink-3">Compiling the prompt from your local learner model…</p>
          ) : (
            <p className="text-[12px] leading-relaxed text-ink-3">
              Type a question above — the prompt builds itself from your local learner model.
            </p>
          )}

          {/* paste-back */}
          <div className="mt-4">
            <SectionLabel className="mb-1.5">paste the reply back · 答</SectionLabel>
            <Textarea
              value={reply}
              onChange={(e) => onReplyChange(e.target.value)}
              rows={5}
              placeholder="Paste your AI chat's reply here (JSON or plain text)…"
              aria-label="Paste your AI chat's reply here"
              className="font-mono text-[12px]"
            />
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Button variant="subtle" size="sm" onClick={onRender} disabled={!canRender}>
                Render answer
              </Button>
              <span className="text-[11px] leading-snug text-ink-3">
                {canRender
                  ? 'JSON renders as answer cards; plain text renders as readable paragraphs with play buttons.'
                  : 'Ask a question and paste a reply to render it.'}
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
