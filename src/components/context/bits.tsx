'use client';

/**
 * Context Management shared bits (AGENT-CTX): flat architectural chips and
 * rows reused across the Knowledge / Import / Export / History tabs. Tokens
 * only from globals.css — hairlines, surface steps, zero shadows.
 */
import { cn } from '@/lib/utils';
import { SealBadge } from '@/components/ui/SealBadge';
import type { ImportPlanItemResolution, ContextScoreKind } from '@/lib/context/schema';
import type { LearnerState } from '@/lib/domain/types';

/** word / char / gram entity chip (mono, hairline). */
export function TypeChip({ type }: { type: string }) {
  return (
    <span className="rounded-chip border border-hairline bg-inspector px-1 py-px font-mono text-[9px] uppercase tracking-wide text-ink-3">
      {type === 'word' ? 'word' : type === 'character' ? 'char' : type === 'grammar' ? 'gram' : type}
    </span>
  );
}

/** Import-plan outcome chip with the established semantic tones. */
export function OutcomeChip({ outcome }: { outcome: ImportPlanItemResolution['outcome'] }) {
  switch (outcome) {
    case 'add':
      return <SealBadge tone="indigo" mono>add</SealBadge>;
    case 'update':
      return <SealBadge tone="ochre" mono>update</SealBadge>;
    case 'conflict':
      return <SealBadge tone="cinnabar" mono>conflict</SealBadge>;
    case 'unresolved':
      return <SealBadge tone="ochre" mono>unresolved</SealBadge>;
    default:
      return <SealBadge tone="neutral" mono>unchanged</SealBadge>;
  }
}

/** How a score was obtained — distinguishes evidence from claims at a glance. */
export function ScoreKindChip({ kind }: { kind: ContextScoreKind }) {
  const tone =
    kind === 'measured' ? 'jade' : kind === 'self-assessed' ? 'indigo' : kind === 'ai-suggested' ? 'ochre' : 'neutral';
  return (
    <SealBadge tone={tone} mono title="how the score was obtained">
      {kind}
    </SealBadge>
  );
}

/** Evidence counter chip (attempts rows per item / per dimension). */
export function EvidenceChip({ count }: { count: number }) {
  if (count <= 0) return <span className="font-mono text-[11px] text-ink-3">—</span>;
  return (
    <SealBadge tone="jade" mono title="graded attempts backing this item">
      {count} att
    </SealBadge>
  );
}

/** Provenance chip: demonstrated mastery vs estimates. */
export function ProvenanceChip({ updatedBy }: { updatedBy: string | undefined }) {
  if (updatedBy === 'attempt') return <SealBadge tone="jade" mono title="backed by graded attempts">demonstrated</SealBadge>;
  if (updatedBy === 'manual-override') return <SealBadge tone="indigo" mono title="set by you">self-assessed</SealBadge>;
  if (updatedBy === 'import') return <SealBadge tone="neutral" mono title="set by an import">imported</SealBadge>;
  if (updatedBy === 'sighting') return <SealBadge tone="ochre" mono title="seen in reader/notes">sighted</SealBadge>;
  if (updatedBy === 'fsrs') return <SealBadge tone="neutral" mono title="dormancy decay">decay</SealBadge>;
  return null;
}

export function LearnerStateChip({ state }: { state: LearnerState | undefined }) {
  return <SealBadge tone={state === 'mastered' || state === 'familiar' || state === 'dormant' ? 'jade' : state === 'learning' || state === 'encountered' ? 'ochre' : state === 'unseen' ? 'indigo' : 'outline'} mono>{state ?? 'unseen'}</SealBadge>;
}

/** Native select styled with existing tokens (OverrideDrawer pattern). */
export function TokenSelect({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  ariaLabel: string;
  className?: string;
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'h-7 rounded-card border border-strong bg-surface px-1.5 font-mono text-[11px] text-ink focus:border-strong focus:outline-none',
        className,
      )}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
