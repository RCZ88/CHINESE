/**
 * V2BlockShell (Stream B) — the v2 card frame. Replicates the runner's
 * BlockCard frame (index/total header + seal-label kind chip) WITHOUT
 * importing it: `.sheet-tactile` + `.frame-double` on an ivory sheet.
 * Also hosts the "registry out of sync" red card used by the dispatcher.
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { blockV2Label } from '@/lib/lessons/v2/registry';

export function V2BlockShell({
  kind,
  index,
  total,
  children,
  className,
}: {
  /** the block type string (V1 or V2) — only used for the header chip */
  kind: string;
  /** global depth-first block index across all sections */
  index?: number;
  total?: number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <article className={cn('sheet-tactile frame-double rounded-card bg-surface p-4 sm:p-5', className)}>
      <header className="mb-3 flex items-center gap-2">
        {typeof index === 'number' && typeof total === 'number' ? (
          <span className="font-mono text-[11px] text-ink-3">
            {index + 1}/{total}
          </span>
        ) : null}
        <span className="seal-label text-ink-3">{blockV2Label(kind)}</span>
      </header>
      {children}
    </article>
  );
}

/** Unknown block kind — mirrors the V1 registry's out-of-sync card pattern. */
export function UnknownBlockCard({ kind }: { kind: string }) {
  return (
    <p className="text-xs text-cinnabar" role="alert">
      Unknown block type “{kind}” — the renderer registry and lesson schema are out of sync.
    </p>
  );
}
