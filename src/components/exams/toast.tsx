'use client';

/**
 * Minimal flat toast infra for the Exams workspace (Stream F) — mirrors the
 * Notes/Progress pattern: bordered surface cards, semantic tones, auto-dismiss.
 */
import * as React from 'react';
import { create } from 'zustand';
import { cn } from '@/lib/utils';

export type ToastTone = 'info' | 'success' | 'error';
export type ToastItem = { id: number; text: string; tone: ToastTone };

type ToastStore = {
  toasts: ToastItem[];
  push: (text: string, tone?: ToastTone) => void;
  dismiss: (id: number) => void;
};

let toastSeq = 0;

export const useToastStore = create<ToastStore>((set, get) => ({
  toasts: [],
  push: (text, tone = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone }] }));
    window.setTimeout(() => get().dismiss(id), 4200);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Imperative helper usable from event handlers. */
export function examToast(text: string, tone: ToastTone = 'info') {
  useToastStore.getState().push(text, tone);
}

const toneClasses: Record<ToastTone, string> = {
  success: 'border-jade/40 bg-jade-soft text-jade',
  error: 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar',
  info: 'border-hairline bg-surface text-ink',
};

export function ExamToaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  return (
    <div
      aria-live="polite"
      role="status"
      className="fixed bottom-4 right-4 z-[70] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className={cn(
            'toast-rise drawer-enter rounded-card border px-3.5 py-2.5 text-left text-[13px] leading-snug',
            toneClasses[t.tone],
          )}
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}
