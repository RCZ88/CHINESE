'use client';

/** Small shared utilities for the handwriting / OCR / speaking studios. */
import * as React from 'react';

/** Keyboard hint row rendered with the .keycap token. */
export function KeycapHint({
  items,
  className,
}: {
  items: { key: React.ReactNode; label: string }[];
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-ink-3 ${className ?? ''}`}>
      {items.map((it, i) => (
        <span key={i} className="inline-flex items-center gap-1.5">
          <span className="keycap">{it.key}</span>
          <span>{it.label}</span>
        </span>
      ))}
    </div>
  );
}

/** prefers-reduced-motion (hydration-safe via useSyncExternalStore). */
export function usePrefersReducedMotion(): boolean {
  const subscribe = React.useCallback((cb: () => void) => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    mq.addEventListener('change', cb);
    return () => mq.removeEventListener('change', cb);
  }, []);
  const getSnapshot = React.useCallback(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  return React.useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/** Inline toast (no portal): fixed bottom-right, auto-dismisses. */
export function Toast({
  message,
  link,
  onDismiss,
  duration = 5000,
}: {
  message: string;
  link?: { href: string; label: string };
  onDismiss: () => void;
  duration?: number;
}) {
  React.useEffect(() => {
    const t = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(t);
  }, [onDismiss, duration]);
  return (
    <div
      role="status"
      className="toast-rise drawer-enter fixed bottom-4 right-4 z-50 max-w-xs rounded-card border border-jade/40 bg-surface p-3 text-xs text-ink"
    >
      <div className="flex items-start gap-2">
        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-jade" aria-hidden />
        <div className="min-w-0">
          <p className="leading-relaxed">{message}</p>
          {link ? (
            <a href={link.href} className="mt-1 inline-block font-medium text-jade underline decoration-jade/40 underline-offset-2">
              {link.label}
            </a>
          ) : null}
        </div>
        <button type="button" onClick={onDismiss} className="ml-2 shrink-0 text-ink-3 hover:text-ink" aria-label="Dismiss">
          ×
        </button>
      </div>
    </div>
  );
}

/** Read a CSS custom property as a hex color for imperative (non-CSS) consumers. */
export function cssVarColor(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch {
    return fallback;
  }
}
