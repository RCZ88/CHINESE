'use client';

/**
 * LauncherGrid — the /practice landing cards: one per PracticeKind with a
 * LIVE count of drills each kind can currently offer (useLiveQuery on the
 * bounded practiceCounts query). Cards are always clickable; a zero count is
 * an honest "nothing to drill yet" label, and starting still yields an honest
 * empty state with guidance.
 */
import * as React from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  FileText,
  Layers,
  MessageSquareText,
  PenLine,
  SpellCheck2,
  Target,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import type { PracticeKind } from '@/lib/domain/types';
import { PRACTICE_LABELS } from '@/lib/practice/builder';
import { cn } from '@/lib/utils';
import { PageMotif } from '@/components/art/PageMotif';

type KindMeta = {
  icon: LucideIcon;
  blurb: string;
  /** how the live count reads, e.g. n === 1 ? 'word' : 'words' */
  unit: (n: number) => string;
};

const KIND_META: Record<PracticeKind, KindMeta> = {
  'weak-vocab': {
    icon: Target,
    blurb: 'Drill items stuck in learning or dormant state — meaning, pinyin, production and sentence building.',
    unit: (n) => (n === 1 ? 'weak item' : 'weak items'),
  },
  mistakes: {
    icon: AlertTriangle,
    blurb: 'Rebuild the exact exercise kinds you failed recently — your last wrong attempts, re-tested.',
    unit: (n) => (n === 1 ? 'recent mistake' : 'recent mistakes'),
  },
  tones: {
    icon: AudioWaveform,
    blurb: 'Tone-discrimination drills for your worst confused pairs, plus 一/不/3-3 sandhi.',
    unit: (n) => (n === 1 ? 'tone observation' : 'tone observations'),
  },
  grammar: {
    icon: SpellCheck2,
    blurb: 'Grammar-correction drills built from real pattern data — typical mistakes with their fixes.',
    unit: (n) => (n === 1 ? 'weak pattern' : 'weak patterns'),
  },
  'mixed-review': {
    icon: Layers,
    blurb: 'One item from every practice kind, interleaved — a balanced checkpoint across skills.',
    unit: (n) => (n === 1 ? 'mixed drill' : 'mixed drills'),
  },
  production: {
    icon: MessageSquareText,
    blurb: 'Free-writing prompts around your weak words — produce them yourself, then self-assess.',
    unit: (n) => (n === 1 ? 'weak item' : 'weak items'),
  },
  listening: {
    icon: Volume2,
    blurb: 'Hear a real sentence from a tracked word, pick what it means.',
    unit: (n) => (n === 1 ? 'weak item' : 'weak items'),
  },
  reading: {
    icon: FileText,
    blurb: 'Comprehension checks against your recent Reader passages.',
    unit: (n) => (n === 1 ? 'passage' : 'passages'),
  },
  handwriting: {
    icon: PenLine,
    blurb: 'Trace-graded writing quizzes for handwriting-track cards that are due now.',
    unit: (n) => (n === 1 ? 'card due' : 'cards due'),
  },
};

export function LauncherGrid({
  counts,
  onSelect,
}: {
  counts?: Partial<Record<PracticeKind, number>> | null;
  onSelect: (kind: PracticeKind) => void;
}) {
  const kinds = Object.keys(KIND_META) as PracticeKind[];
  return (
    <div className="mx-auto w-full max-w-[980px] px-4 py-8 sm:px-6" data-hanzi-selectable>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
        <div className="seal-label text-cinnabar">Targeted practice</div>
        <h1 className="mt-1.5 text-[20px] font-semibold text-ink">
          Drill what is actually weak
        </h1>
        <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-ink-2">
          Independent of the curriculum path: every queue is built from your learner
          model, mistakes and real dictionary data. Results stay linked to the
          concepts you exercised — FSRS review cards are never rated here.
        </p>
        </div>
        <PageMotif page="practice" size={48} showLabel={false} />
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {kinds.map((kind) => {
          const meta = KIND_META[kind];
          const count = counts?.[kind] ?? null;
          const Icon = meta.icon;
          return (
            <button
              key={kind}
              type="button"
              onClick={() => onSelect(kind)}
              aria-label={`Start ${PRACTICE_LABELS[kind]} practice`}
              className="sheet-tactile flex h-full flex-col items-start gap-3 glass-card p-4 text-left state-change hover:border-strong"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-chip border border-hairline bg-subtle text-ink-2">
                  <Icon size={15} />
                </span>
                <span
                  className={cn(
                    'rounded-chip border px-2 py-0.5 font-mono text-[11px] tabular-nums whitespace-nowrap',
                    count === null && 'border-hairline bg-subtle text-ink-3',
                    count !== null && count > 0 && 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar',
                    count === 0 && 'border-hairline bg-subtle text-ink-3',
                  )}
                >
                  {count === null ? '…' : `${count} ${meta.unit(count)}`}
                </span>
              </div>
              <div>
                <div className="text-[14px] font-semibold text-ink">{PRACTICE_LABELS[kind]}</div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{meta.blurb}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
