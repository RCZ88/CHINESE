'use client';

/**
 * SealBadge — 2px-radius rectangular badge enforcing exact semantic tokens for
 * learner states, HSK levels, POS tags and provenance. Never rounded-full.
 * `.seal-carved` adds the 1px inset ring (currentColor) for the carved-stamp
 * feel of cinnabar seals.
 */
import { cn } from '@/lib/utils';
import type { LearnerState } from '@/lib/domain/types';

export type SealTone = 'cinnabar' | 'jade' | 'ochre' | 'indigo' | 'neutral' | 'outline';

const toneClasses: Record<SealTone, string> = {
  cinnabar: 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar',
  jade: 'border-jade/40 bg-jade-soft text-jade',
  ochre: 'border-ochre/40 bg-ochre-soft text-ochre',
  indigo: 'border-indigo/40 bg-indigo-soft text-indigo',
  neutral: 'border-strong bg-subtle text-ink-2',
  outline: 'border-strong bg-transparent text-ink-3',
};

export function SealBadge({
  children,
  tone = 'neutral',
  mono,
  className,
  title,
}: {
  children: React.ReactNode;
  tone?: SealTone;
  mono?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'seal-label seal-carved inline-flex items-center rounded-chip border px-1.5 py-0.5 leading-[1.35] whitespace-nowrap',
        toneClasses[tone],
        mono && 'font-mono tracking-normal',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Learner-state semantic mapping (identical across all 12 views). */
export function learnerStateTone(state: LearnerState | undefined): SealTone {
  switch (state) {
    case 'mastered':
    case 'familiar':
    case 'dormant':
      return 'jade';
    case 'learning':
    case 'encountered':
      return 'ochre';
    case 'unseen':
      return 'indigo';
    default:
      return 'outline';
  }
}

export function LearnerStateBadge({ state, className }: { state: LearnerState | undefined; className?: string }) {
  return (
    <SealBadge tone={learnerStateTone(state)} className={className}>
      {state === 'mastered' ? 'Mastered' : state === 'learning' ? 'Learning' : state === 'encountered' ? 'Encountered' : state === 'familiar' ? 'Familiar' : state === 'dormant' ? 'Dormant' : 'New'}
    </SealBadge>
  );
}

export function HskBadge({ level, className }: { level?: number; className?: string }) {
  if (!level) return null;
  return (
    <SealBadge tone="indigo" mono className={className}>
      HSK {level}
    </SealBadge>
  );
}

export function PosBadge({ pos, className }: { pos: string; className?: string }) {
  return (
    <SealBadge tone="outline" mono className={className}>
      {pos}
    </SealBadge>
  );
}

export function ProvenanceBadge({ provenance, className }: { provenance: 'deterministic' | 'ai-suggested' | 'manual' | 'cc-cedict' | 'user-note' | 'mma-hanzi'; className?: string }) {
  const tone: SealTone = provenance === 'deterministic' || provenance === 'cc-cedict' ? 'neutral' : provenance === 'ai-suggested' ? 'ochre' : 'indigo';
  const label =
    provenance === 'cc-cedict' ? 'CC-CEDICT' : provenance === 'user-note' ? 'USER NOTE' : provenance === 'mma-hanzi' ? 'MMA HANZI' : provenance.toUpperCase();
  return (
    <SealBadge tone={tone} mono className={className}>
      {label}
    </SealBadge>
  );
}

/** OCR confidence badge: jade ≥0.9, ochre ≥0.75, cinnabar below. */
export function ConfidenceBadge({ confidence, className }: { confidence: number; className?: string }) {
  const pct = Math.round(confidence * 100);
  const tone: SealTone = confidence >= 0.9 ? 'jade' : confidence >= 0.75 ? 'ochre' : 'cinnabar';
  return (
    <SealBadge tone={tone} mono className={className}>
      {pct}%
    </SealBadge>
  );
}
