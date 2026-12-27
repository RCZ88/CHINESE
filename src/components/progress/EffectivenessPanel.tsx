'use client';

/**
 * EffectivenessPanel — the Learning Effectiveness engine view (expansion §5).
 * Rejects vanity metrics; renders the transparent, explainable vector from
 * effectivenessSnapshot(30): memory ROI (+stability days per 15 active min
 * with delta vs the prior window), input/output ratio chips, cognitive load,
 * diminishing-returns insight, modality balance note, fatigue-bucket accuracy
 * bars (last 14 days) and active minutes by modality. Honest empty state
 * below 5 tracked minutes. All numbers JetBrains Mono.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { Gauge, LineChart } from 'lucide-react';
import { effectivenessSnapshot, type DailyStudyMetric, type StudyModality } from '@/lib/analytics/effectiveness';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { StateProgressBar } from '@/components/ui/StateProgressBar';
import { cn } from '@/lib/utils';

const FATIGUE_BUCKETS = ['0-5m', '5-10m', '10-15m', '15-20m', '20-30m', '30m+'] as const;
const MODALITIES: StudyModality[] = ['review', 'reader', 'lesson', 'handwriting', 'speaking', 'exam'];
const MODALITY_LABEL: Record<StudyModality, string> = {
  review: 'review',
  reader: 'reader',
  lesson: 'lesson',
  handwriting: 'handwriting',
  speaking: 'speaking',
  exam: 'exam',
};

export function EffectivenessPanel() {
  // live: any db.meta write (active-time flushes) re-runs the snapshot.
  const snap = useLiveQuery(() => effectivenessSnapshot(30), [], undefined);

  if (!snap) {
    return (
      <section aria-label="Learning effectiveness" className="rounded-card border border-hairline bg-surface p-4">
        <SectionLabel>Learning effectiveness</SectionLabel>
        <p className="mt-2 flex items-center gap-2 text-xs text-ink-3">
          <Gauge size={14} /> Reading the local study ledger…
        </p>
      </section>
    );
  }

  if (snap.activeMinutes30 < 5) {
    return (
      <section aria-label="Learning effectiveness" className="rounded-card border border-hairline bg-surface p-4">
        <SectionLabel>Learning effectiveness</SectionLabel>
        <EmptyStateCard title="No tracked study time yet" className="mt-3 border-dashed">
          Active minutes are counted only while a study view is open, the tab is visible, and you interacted within the last 60
          seconds (5-second heartbeats). Review, read or take a lesson for a few minutes and this panel fills with memory ROI,
          cognitive load and fatigue data — no vanity minutes.
        </EmptyStateCard>
      </section>
    );
  }

  const roi = snap.memoryRoiDaysPer15;
  const delta = snap.memoryRoiDelta;
  const deltaTone = delta > 0 ? 'text-jade' : delta < 0 ? 'text-ochre' : 'text-ink-3';
  const loadTone = snap.cognitiveLoad.ratio === 'high' ? 'cinnabar' : snap.cognitiveLoad.ratio === 'optimal' ? 'jade' : 'indigo';

  const buckets = FATIGUE_BUCKETS.map((b) => {
    const rows = snap.last14.flatMap((d) => d.fatigueBuckets.filter((x) => x.bucket === b));
    const attempts = rows.reduce((a, r) => a + r.attempts, 0);
    const correct = rows.reduce((a, r) => a + r.correct, 0);
    return { bucket: b, attempts, correct, acc: attempts > 0 ? correct / attempts : null };
  });

  const modalityMinutes = MODALITIES.map((m) => ({
    m,
    min: snap.last30.reduce((a, d) => a + (d.activeMinutesByModality[m] ?? 0), 0),
  })).filter((x) => x.min > 0);
  const modalityTotal = modalityMinutes.reduce((a, x) => a + x.min, 0);

  const sortedDays: DailyStudyMetric[] = [...snap.last30].sort((a, b) => (a.day < b.day ? -1 : 1));

  return (
    <section aria-label="Learning effectiveness" className="rounded-card border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <SectionLabel>Learning effectiveness · 30-day window</SectionLabel>
          <h3 className="text-[14px] font-semibold text-ink">Transparent ROI, not vanity minutes</h3>
        </div>
        <span className="font-mono text-[11px] text-ink-3">
          {snap.activeMinutes30.toFixed(1)} active min · {snap.weightedAccuracy > 0 ? `${Math.round(snap.weightedAccuracy * 100)}% accuracy` : 'no attempts'}
        </span>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {/* (a) Memory ROI + delta */}
        <div className="rounded-card border border-hairline bg-inspector p-3">
          <div className="flex items-baseline justify-between gap-2">
            <SectionLabel>Memory ROI</SectionLabel>
            <span className={cn('font-mono text-[11px] tabular-nums', deltaTone)}>
              Δ {delta >= 0 ? '+' : ''}
              {delta.toFixed(1)}d vs prior 30d
            </span>
          </div>
          <p className="mt-1.5 font-mono text-[22px] font-semibold leading-tight tabular-nums text-jade">
            +{roi.toFixed(1)}d<span className="ml-1 font-mono text-[12px] font-normal text-ink-3">stability / 15 active min</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink-3">
            net +{snap.netStabilityGainDays.toFixed(1)}d stability gained across reviewed cards
          </p>
        </div>

        {/* (b) input / output + (c) cognitive load */}
        <div className="flex flex-col gap-3">
          <div className="rounded-card border border-hairline bg-inspector p-3">
            <SectionLabel>Input / Output ratio</SectionLabel>
            <div className="mt-1.5 flex items-center gap-2">
              <SealBadge tone="indigo" mono>
                INPUT {snap.inputOutputRatio.inputPct}%
              </SealBadge>
              <span className="font-mono text-[11px] text-ink-3">/</span>
              <SealBadge tone="jade" mono>
                OUTPUT {snap.inputOutputRatio.outputPct}%
              </SealBadge>
            </div>
            <p className="mt-1.5 font-mono text-[10px] text-ink-3">reading/listening vs recall/production minutes</p>
          </div>
          <div className="rounded-card border border-hairline bg-inspector p-3">
            <SectionLabel>Cognitive load</SectionLabel>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="font-mono text-[16px] font-semibold tabular-nums text-ink">
                {snap.cognitiveLoad.newItems} / {snap.cognitiveLoad.dueCleared}
              </span>
              <SealBadge tone={loadTone} mono>
                {snap.cognitiveLoad.ratio.toUpperCase()}
              </SealBadge>
            </div>
            <p className="mt-1.5 font-mono text-[10px] text-ink-3">new items introduced vs due reviews cleared · {snap.cognitiveLoad.ratio} load</p>
          </div>
        </div>
      </div>

      {/* (d) diminishing returns + (e) modality balance */}
      <div className="mt-3 flex flex-col gap-2">
        <div className="rounded-card border border-hairline bg-inspector p-3">
          <SectionLabel>Insights</SectionLabel>
          <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-ink-2">
            <LineChart size={14} className="mt-0.5 shrink-0 text-ochre" />
            {snap.diminishingReturns ?? 'Not enough history yet — keep studying.'}
          </p>
          {snap.optimalWindow && (
            <p className="mt-1 pl-5 font-mono text-[10px] text-ink-3">session sweet spot (your own buckets): {snap.optimalWindow}</p>
          )}
        </div>
        {snap.modalityBalance && (
          <div className="rounded-card border border-ochre/30 bg-ochre-soft p-3">
            <SectionLabel className="text-ochre">Modality balance</SectionLabel>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{snap.modalityBalance}</p>
          </div>
        )}
      </div>

      {/* (f) fatigue buckets */}
      <div className="mt-3 rounded-card border border-hairline bg-inspector p-3">
        <div className="flex items-baseline justify-between gap-2">
          <SectionLabel>Fatigue buckets · accuracy by session length (last 14d)</SectionLabel>
          <span className="font-mono text-[10px] text-ink-3">attempts per bucket</span>
        </div>
        <ul className="mt-2 flex flex-col gap-1.5">
          {buckets.map((b) => (
            <li key={b.bucket} className="flex items-center gap-2">
              <span className="w-14 shrink-0 font-mono text-[11px] text-ink-3">{b.bucket}</span>
              <div className="h-4 min-w-0 flex-1 overflow-hidden rounded-chip border border-hairline bg-subtle">
                {b.acc !== null ? (
                  <div
                    className={cn('h-full', b.acc >= 0.75 ? 'bg-jade' : 'bg-ochre')}
                    style={{ width: `${Math.max(4, b.acc * 100)}%` }}
                    title={`${b.correct}/${b.attempts} correct`}
                  />
                ) : null}
              </div>
              <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-2">
                {b.acc !== null ? `${Math.round(b.acc * 100)}%` : '—'}
              </span>
              <span className="w-14 shrink-0 text-right font-mono text-[10px] tabular-nums text-ink-3">{b.attempts}n</span>
            </li>
          ))}
        </ul>
      </div>

      {/* (g) active minutes by modality */}
      <div className="mt-3 rounded-card border border-hairline bg-inspector p-3">
        <div className="flex items-baseline justify-between gap-2">
          <SectionLabel>Active minutes by modality · last 30d</SectionLabel>
          <span className="font-mono text-[10px] text-ink-3">{modalityTotal.toFixed(1)}m total</span>
        </div>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {modalityMinutes.map((x) => (
            <li key={x.m}>
              <SealBadge tone={x.m === 'reader' ? 'indigo' : 'jade'} mono>
                {MODALITY_LABEL[x.m]} {x.min.toFixed(0)}m
              </SealBadge>
            </li>
          ))}
        </ul>
        <div className="mt-2">
          <StateProgressBar
            known={Math.round(modalityMinutes.filter((x) => x.m !== 'reader').reduce((a, x) => a + x.min, 0))}
            learning={Math.round(modalityMinutes.find((x) => x.m === 'reader')?.min ?? 0)}
            total={Math.max(1, Math.round(modalityTotal))}
            height={4}
            showLegend={false}
          />
          <p className="mt-1 font-mono text-[10px] text-ink-3">
            jade output · indigo input · days with activity: {sortedDays.length}
          </p>
        </div>
      </div>
    </section>
  );
}
