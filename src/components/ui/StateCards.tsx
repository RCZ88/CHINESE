'use client';

/**
 * EmptyStateCard + ProviderStatusBanner — consistent Day-1 onboarding states
 * and honest offline/provider limitation notices.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { Info, TriangleAlert, CircleCheck, WifiOff } from 'lucide-react';
import type { ProviderStatus } from '@/lib/providers/registry';

export function EmptyStateCard({
  title,
  children,
  actions,
  className,
}: {
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('sheet-tactile rounded-card border border-hairline bg-surface p-6', className)}>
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
