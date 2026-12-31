'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 rounded-card border border-hairline bg-surface px-3 text-sm text-ink',
        // §6 #3: NO focus:outline-none — the global :focus-visible ring in
        // globals.css must stay visible for keyboard users; border-strong
        // darkens additionally for pointer users.
        'placeholder:text-ink-3 focus:border-strong',
        'transition-colors duration-100',
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'rounded-card border border-hairline bg-surface px-3 py-2 text-sm text-ink',
        'placeholder:text-ink-3 focus:border-strong resize-y',
        className,
      )}
      {...props}
    />
  );
}

/** Section label — 0.06em uppercase tracked Inter 12px. */
export function SectionLabel({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('seal-label text-ink-3', className)} {...rest}>
      {children}
    </div>
  );
}

/** Small switch (reading controls etc.). */
export function Toggle({
  checked,
  onChange,
  label,
  id,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: React.ReactNode;
  id?: string;
}) {
  return (
    <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink-2 select-none">
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative h-4 w-7 rounded-chip border transition-colors duration-100',
          checked ? 'border-jade bg-jade' : 'border-strong bg-subtle',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 h-2.5 w-2.5 rounded-chip bg-surface transition-all duration-100',
            checked ? 'left-[13px]' : 'left-0.5',
          )}
        />
      </button>
      {label ? <span>{label}</span> : null}
    </label>
  );
}

/** Shared sliding-thumb geometry (V5.6). Both the Segmented primitive and the
 *  AppShell variant control mount an absolutely-positioned .seg-thumb that
 *  glides to `[data-seg-btn]:nth(activeIndex)`. SSR/hydration renders no
 *  thumb until the first layout effect — graceful text-only fallback. */
export function useSegThumb(activeIndex: number) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [thumb, setThumb] = React.useState<{ x: number; w: number } | null>(null);

  const measure = React.useCallback(() => {
    const root = containerRef.current;
    if (!root) return;
    const btn = root.querySelectorAll<HTMLButtonElement>('[data-seg-btn]')[activeIndex];
    setThumb(btn ? { x: btn.offsetLeft, w: btn.offsetWidth } : null);
  }, [activeIndex]);

  React.useLayoutEffect(() => {
    measure();
  }, [measure]);

  React.useEffect(() => {
    const root = containerRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(root);
    return () => ro.disconnect();
  }, [measure]);

  return { containerRef, thumb };
}

/** Segmented control (pinyin modes, search modes) — with the V5.6 sliding
 *  ink thumb: an absolutely-positioned well glides between options instead
 *  of cross-fading per-button backgrounds. Measured via refs on layout and
 *  resize; SSR renders the fallback (text-only active state) until hydration. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
  className,
  ...rest
}: {
  value: T;
  options: { value: T; label: React.ReactNode; title?: string }[];
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange' | 'children'>) {
  const activeIndex = options.findIndex((o) => o.value === value);
  const { containerRef, thumb } = useSegThumb(activeIndex);

  return (
    <div
      ref={containerRef}
      className={cn('relative inline-flex rounded-card border border-hairline bg-subtle p-0.5', className)}
      {...rest}
    >
      {thumb ? (
        <span
          className="seg-thumb"
          style={{ transform: `translateX(${thumb.x}px)`, width: thumb.w }}
          aria-hidden
        />
      ) : null}
      {options.map((o, i) => (
        <button
          key={o.value}
          data-seg-btn
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            'relative z-[1] rounded-[3px] font-medium transition-colors duration-100',
            size === 'md' ? 'h-7 px-2.5 text-xs' : 'h-6 px-2 text-[11px]',
            i === activeIndex ? 'text-ink' : 'text-ink-3 hover:text-ink-2',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
