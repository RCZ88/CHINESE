'use client';

/**
 * HANZI LAB — minimal toast + clipboard helpers for the Learn workstream.
 * Flat architecture: hairline borders, no shadows, no gradients. The toast
 * stack is the only floating element and stays out of layout flow.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

type ToastTone = 'info' | 'jade' | 'cinnabar';
type Toast = { id: number; text: string; tone: ToastTone };

const ToastCtx = React.createContext<(text: string, tone?: ToastTone) => void>(() => {});

export function useToast() {
  return React.useContext(ToastCtx);
}

const toneClasses: Record<ToastTone, string> = {
  info: 'border-hairline bg-surface text-ink-2',
  jade: 'border-jade/40 bg-jade-soft text-jade',
  cinnabar: 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar',
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);

  const push = React.useCallback((text: string, tone: ToastTone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, 3600);
  }, []);

  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cn(
              'toast-rise state-change max-w-md rounded-card border px-3 py-2 text-xs leading-relaxed',
              toneClasses[t.tone],
            )}
          >
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Clipboard with a legacy fallback for non-secure contexts. Never fakes success. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Small stat chip used across the studio panels (mono, hairline, honest values). */
export function StatChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  tone?: 'jade' | 'ochre' | 'indigo' | 'cinnabar' | 'neutral';
}) {
  const cls =
    tone === 'jade'
      ? 'border-jade/40 bg-jade-soft text-jade'
      : tone === 'ochre'
        ? 'border-ochre/40 bg-ochre-soft text-ochre'
        : tone === 'indigo'
          ? 'border-indigo/40 bg-indigo-soft text-indigo'
          : tone === 'cinnabar'
            ? 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar'
            : 'border-hairline bg-subtle text-ink-2';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-chip border px-2 py-0.5 ${cls}`}>
      <span className="seal-label text-[9px] tracking-[0.08em]">{label}</span>
      <span className="font-mono text-[11px] font-medium">{value}</span>
    </span>
  );
}

/** Keycap hint row — documents keyboard affordances inline (design system .keycap). */
export function KeycapHints({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-ink-3', className)}>
      {children}
    </div>
  );
}
