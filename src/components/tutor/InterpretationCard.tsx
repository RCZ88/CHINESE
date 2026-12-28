'use client';

/**
 * HANZI LAB V4 — Stream F — InterpretationCard.
 *
 * Transparent interpretation display for the Tutor workspace: what the
 * interpreter read (intent, depth, curriculum destination, topic keys),
 * how sure it is (color-coded confidence), WHY it read it that way (the
 * signals list + plan rationale), and the "Not what I meant?" adjustment
 * controls — intent / depth / destination selects that re-interpret the
 * plan through the page's onChange(patch) handler.
 */
import * as React from 'react';
import { DEPTH_LABELS, INTENT_LABELS, MODE_LABELS, PLACEMENT_LABELS } from './logic';
import { PLAN_DEPTHS, TUTOR_INTENTS } from '@/lib/planner/types';
import type { InterpretationResult, PlanDepth, TutorIntent } from '@/lib/planner/types';
import { StatChip } from '@/components/learn/toast';
import { SectionLabel } from '@/components/ui/controls';

export type InterpretationAdjustment = {
  intent?: TutorIntent;
  depth?: PlanDepth;
  placement?: 'inline' | 'library' | 'new-chapter';
};

const CONFIDENCE_TONE: Record<InterpretationResult['confidence'], 'jade' | 'ochre' | 'cinnabar'> = {
  high: 'jade',
  medium: 'ochre',
  low: 'cinnabar',
};

const INTERPRETER_LABELS: Record<InterpretationResult['interpreter'], string> = {
  heuristic: 'offline heuristic',
  provider: 'server AI',
  manual: 'manual / restored',
};

const PLACEMENTS = ['inline', 'library', 'new-chapter'] as const;

function SelectShell({
  label,
  value,
  onChange,
  children,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <SectionLabel className="mb-1">{label}</SectionLabel>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="h-9 w-full rounded-card border border-hairline bg-surface px-2.5 text-[13px] text-ink transition-colors duration-100 focus:border-strong"
      >
        {children}
      </select>
    </label>
  );
}

export function InterpretationCard({
  result,
  onChange,
  onReinterpret,
  busy,
  restored,
}: {
  result: InterpretationResult;
  /** adjust the reading — the page re-interprets (planForRequest) and persists */
  onChange: (patch: InterpretationAdjustment) => void;
  /** re-run the interpretation on the same request without overrides */
  onReinterpret: () => void;
  busy?: boolean;
  /** restored from history — the original signals are not stored */
  restored?: boolean;
}) {
  const { plan } = result;
  return (
    <section
      className="rounded-card border border-hairline bg-surface p-4 sm:p-5"
      aria-labelledby="interpretation-h"
      aria-busy={busy || undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="interpretation-h" className="text-[15px] font-semibold text-ink">
          How the tutor read your request
        </h2>
        <StatChip label="confidence" value={result.confidence} tone={CONFIDENCE_TONE[result.confidence]} />
        <StatChip label="read by" value={INTERPRETER_LABELS[result.interpreter]} />
        <StatChip label="language" value={result.language} />
        {plan.teachingMode !== 'auto' ? (
          <StatChip label="mode" value={MODE_LABELS[plan.teachingMode]} tone="indigo" />
        ) : null}
        {restored ? (
          <span className="text-[11px] leading-relaxed text-ink-3">restored from history — adjust below if the read is stale</span>
        ) : null}
      </div>

      {/* the read itself */}
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <div>
          <SectionLabel className="mb-1">intent</SectionLabel>
          <p className="text-[13px] font-medium text-ink">
            {INTENT_LABELS[plan.intent]}
            <span className="ml-1.5 font-mono text-[10px] font-normal text-ink-3">{plan.intent}</span>
          </p>
        </div>
        <div>
          <SectionLabel className="mb-1">depth</SectionLabel>
          <p className="text-[13px] font-medium text-ink">{DEPTH_LABELS[plan.depth]}</p>
        </div>
        <div>
          <SectionLabel className="mb-1">destination</SectionLabel>
          <p className="text-[13px] font-medium text-ink">
            {PLACEMENT_LABELS[plan.curriculumDestination.placement]}
            {plan.curriculumDestination.placement === 'new-chapter' && plan.curriculumDestination.newChapterTitle
              ? ` — “${plan.curriculumDestination.newChapterTitle}”`
              : ''}
          </p>
        </div>
      </div>

      {/* topic keys as chips */}
      <div className="mt-3">
        <SectionLabel className="mb-1">topic keys</SectionLabel>
        <div className="flex flex-wrap gap-1.5">
          {plan.topicKeys.map((key, i) => (
            <span key={i} className="hl-frame">
              {key}
            </span>
          ))}
        </div>
      </div>

      {/* objective + rationale — the "why this reading" transparency */}
      <div className="mt-3 rounded-card border border-hairline bg-subtle px-3 py-2">
        <p className="text-[13px] leading-relaxed text-ink">
          <span className="micro-label mr-1 text-ink-3">objective</span> {plan.objective}
        </p>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
          <span className="micro-label mr-1 text-ink-3">why this format</span> {plan.rationale}
        </p>
      </div>

      {/* signals — what signalled the intent (muted list) */}
      {result.signals.length ? (
        <div className="mt-3">
          <SectionLabel className="mb-1">what signalled this reading</SectionLabel>
          <ul className="space-y-0.5">
            {result.signals.map((signal, i) => (
              <li key={i} className="text-[12px] leading-relaxed text-ink-3">
                · {signal}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* open questions the interpreter wants the AI to settle */}
      {result.openQuestions.length ? (
        <details className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2">
          <summary className="cursor-pointer text-[12px] text-ochre">
            {result.openQuestions.length} open question{result.openQuestions.length === 1 ? '' : 's'} the tutor left for the AI
          </summary>
          <ul className="mt-1 space-y-0.5">
            {result.openQuestions.map((q, i) => (
              <li key={i} className="text-[12px] leading-relaxed text-ink-2">
                · {q}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {/* adjustment controls — re-interpret on change */}
      <div className="mt-4 border-t border-hairline pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] text-ink-2">Not what you meant? Adjust the reading — the plan re-interprets immediately.</p>
          <button
            type="button"
            onClick={onReinterpret}
            disabled={busy}
            className="text-[11px] font-medium text-ink-2 underline underline-offset-2 hover:text-ink disabled:opacity-50"
          >
            {busy ? 're-reading…' : 'Re-read the request'}
          </button>
        </div>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
          <SelectShell
            label="intent"
            value={plan.intent}
            disabled={busy}
            onChange={(v) => onChange({ intent: v as TutorIntent })}
          >
            {TUTOR_INTENTS.map((intent) => (
              <option key={intent} value={intent}>
                {INTENT_LABELS[intent]} ({intent})
              </option>
            ))}
          </SelectShell>
          <SelectShell
            label="depth"
            value={plan.depth}
            disabled={busy}
            onChange={(v) => onChange({ depth: v as PlanDepth })}
          >
            {PLAN_DEPTHS.map((depth) => (
              <option key={depth} value={depth}>
                {DEPTH_LABELS[depth]}
              </option>
            ))}
          </SelectShell>
          <SelectShell
            label="destination"
            value={plan.curriculumDestination.placement}
            disabled={busy}
            onChange={(v) => onChange({ placement: v as InterpretationAdjustment['placement'] })}
          >
            {PLACEMENTS.map((placement) => (
              <option key={placement} value={placement}>
                {PLACEMENT_LABELS[placement]}
              </option>
            ))}
          </SelectShell>
        </div>
        {busy ? <p className="mt-2 text-[11px] text-ink-3">re-reading the request with the adjusted reading…</p> : null}
      </div>
    </section>
  );
}
