'use client';

/**
 * EmptyStateCard + ProviderStatusBanner — consistent Day-1 onboarding states
 * and honest offline/provider limitation notices.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { Info, TriangleAlert, CircleCheck, WifiOff } from 'lucide-react';
import type { ProviderStatus } from '@/lib/providers/registry';

/**
 * InkMotif — a quiet breathing SVG for empty states (V5.6). Two motifs from
 * the scholar's desk: the partly-unrolled handscroll (卷) and the resting
 * seal (印). Token colors only, aria-hidden decoration, 5.2s opacity
 * breath (killed by both reduced-motion gates in globals.css).
 */
export function InkMotif({ motif = 'scroll', className }: { motif?: 'scroll' | 'seal'; className?: string }) {
  if (motif === 'seal') {
    return (
      <svg viewBox="0 0 120 64" aria-hidden className={cn('ink-motif mb-3 h-14 w-[120px]', className)}>
        {/* resting seal — squared cinnabar outline, soft vermillion breath */}
        <rect x="46" y="8" width="28" height="28" rx="3" fill="none" stroke="var(--accent-cinnabar)" strokeWidth="1.6" strokeOpacity="0.55" />
        <rect x="52" y="14" width="16" height="16" rx="1.5" fill="var(--accent-cinnabar)" fillOpacity="0.14" />
        <line x1="30" y1="44" x2="90" y2="44" stroke="var(--border-hairline)" strokeWidth="1" />
        <line x1="42" y1="50" x2="78" y2="50" stroke="var(--border-hairline)" strokeWidth="1" strokeOpacity="0.6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 120 64" aria-hidden className={cn('ink-motif mb-3 h-14 w-[120px]', className)}>
      {/* the unrolled handscroll — top rod, filled paper sheet, weighted lower rod */}
      <rect x="34" y="13" width="52" height="41" fill="var(--bg-recessed)" stroke="var(--border-strong)" strokeWidth="1.1" />
      <line x1="29" y1="10" x2="91" y2="10" stroke="var(--accent-gold)" strokeWidth="3" strokeLinecap="round" />
      <line x1="25" y1="56" x2="95" y2="56" stroke="var(--accent-gold)" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M42 26 H72 M42 34 H64 M42 42 H56" stroke="var(--text-muted)" strokeWidth="1.1" strokeOpacity="0.5" strokeLinecap="round" />
    </svg>
  );
}

export function EmptyStateCard({
  title,
  children,
  actions,
  motif,
  className,
}: {
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  /** optional breathing ink illustration (V5.6) */
  motif?: 'scroll' | 'seal';
  className?: string;
}) {
  return (
    <div className={cn('sheet-tactile rounded-card border border-hairline bg-surface p-6', className)}>
      {motif ? <InkMotif motif={motif} /> : null}
      <div className="seal-label mb-2 text-ink-3">Day-1 · Empty State</div>
      <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
      {children ? <div className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">{children}</div> : null}
      {actions ? <div className="mt-4 flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function ProviderStatusBanner({
  status,
  compact,
  className,
}: {
  status: ProviderStatus;
  compact?: boolean;
  className?: string;
}) {
  const icon = status.available ? (
    <CircleCheck size={14} className="shrink-0 text-jade" />
  ) : status.requires === 'network' || status.requires === 'permission' ? (
    <WifiOff size={14} className="shrink-0 text-ochre" />
  ) : (
    <TriangleAlert size={14} className="shrink-0 text-cinnabar" />
  );
  const tone = status.available
    ? 'border-hairline bg-subtle text-ink-2'
    : 'border-ochre/30 bg-ochre-soft text-ochre';
  return (
    <div
      role="status"
      className={cn('flex items-start gap-2 rounded-card border px-3 py-2 text-xs leading-relaxed', compact ? 'py-1.5' : 'py-2.5', tone, className)}
    >
      {icon}
      <div className="min-w-0">
        <span className="font-semibold">{status.name}</span>
        {!compact && <span className="text-ink-2"> — {status.detail}</span>}
        {status.requires && status.requires !== 'none' && (
          <span className="ml-2 shrink-0 rounded-chip border border-hairline bg-surface px-1.5 py-px font-mono text-[10px] uppercase tracking-wide text-ink-3">
            requires {status.requires}
          </span>
        )}
      </div>
    </div>
  );
}

/** Offline / provider-unavailable notices for whole views. */
export function OfflineBanner({ message, className }: { message: string; className?: string }) {
  return (
    <div role="alert" className={cn('flex items-center gap-2 rounded-card border border-hairline bg-subtle px-3 py-2 text-xs text-ink-2', className)}>
      <Info size={14} className="shrink-0 text-ochre" />
      {message}
    </div>
  );
}

/**
 * SliceStatus — explicit status view for routes belonging to later vertical
 * slices (Master Directive §12 / UI addendum §1.3): states exactly what is
 * implemented vs pending. Never fakes interactivity.
 */
export function SliceStatus({
  route,
  title,
  implemented,
  pending,
  className,
}: {
  route: string;
  title: string;
  implemented: string[];
  pending: string[];
  className?: string;
}) {
  return (
    <div className={cn('rounded-card border border-hairline bg-surface p-6', className)}>
      <div className="seal-label text-ink-3">Workstream status · {route}</div>
      <h2 className="mt-1 text-[18px] font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-sm text-ink-2">
        This part of the application belongs to a later vertical slice. It is gated honestly rather than mocked.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-card border border-hairline bg-jade-soft p-3">
          <div className="seal-label mb-1.5 text-jade">Implemented now</div>
          <ul className="space-y-1 text-xs text-ink-2">
            {implemented.map((s) => (
              <li key={s}>· {s}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-card border border-hairline bg-subtle p-3">
          <div className="seal-label mb-1.5 text-ink-3">Pending (later slice)</div>
          <ul className="space-y-1 text-xs text-ink-2">
            {pending.map((s) => (
              <li key={s}>· {s}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
