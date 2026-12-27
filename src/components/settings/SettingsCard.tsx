'use client';

/**
 * Settings panel primitives — flat architectural cards (Dougong joinery:
 * hairline borders + surface steps, zero shadows), shared by every tab under
 * /settings. All tokens come from globals.css; nothing is redefined here.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';

export function SettingsCard({
  title,
  badge,
  label,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  badge?: React.ReactNode;
  label?: string;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn('rounded-card border border-hairline bg-surface p-4 sm:p-6', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {label ? <SectionLabel className="mb-1">{label}</SectionLabel> : null}
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
        </div>
        {badge ? <div className="shrink-0">{badge}</div> : null}
      </div>
      <div className={cn('mt-3 min-w-0', bodyClassName)}>{children}</div>
    </section>
  );
}

/** Two-column label/control row that stacks on narrow screens. */
export function FieldRow({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('grid gap-2 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)] sm:items-center sm:gap-4', className)}>
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="block text-sm font-medium text-ink">
          {label}
        </label>
        {hint ? <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{hint}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Mono caption line (contracts, env var names, byte sizes). */
export function MonoNote({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn('font-mono text-[11px] leading-relaxed text-ink-3', className)}>{children}</p>
  );
}

/** Inline status chip used across the settings tabs. */
export function StatusChip({
  tone = 'neutral',
  children,
  title,
}: {
  tone?: 'jade' | 'ochre' | 'indigo' | 'cinnabar' | 'neutral';
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <SealBadge tone={tone} mono title={title}>
      {children}
    </SealBadge>
  );
}

/** A tiny mono stat cell (counts, byte sizes, dates). */
export function StatCell({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-chip border border-hairline bg-inspector px-2.5 py-2', className)}>
      <div className="seal-label text-ink-3">{label}</div>
      <div className="mt-0.5 truncate font-mono text-[12px] text-ink-2" title={typeof value === 'string' ? value : undefined}>
        {value}
      </div>
    </div>
  );
}

/** Local, honest inline feedback line (no toast dependency in settings). */
export function FeedbackLine({
  tone,
  children,
}: {
  tone: 'ok' | 'warn' | 'error' | 'info';
  children: React.ReactNode;
}) {
  return (
    <p
      role="status"
      className={cn(
        'text-xs leading-relaxed',
        tone === 'ok' && 'text-jade',
        tone === 'warn' && 'text-ochre',
        tone === 'error' && 'text-cinnabar',
        tone === 'info' && 'text-ink-2',
      )}
    >
      {children}
    </p>
  );
}
