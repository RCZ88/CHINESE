'use client';

/**
 * HwScorePanel — v5.5 quantitative per-attempt score breakdown (书法台).
 *
 * Reads REAL evidence only: db.hwAttempts rows for the current character
 * (every finished free-draw / guided / from-memory attempt writes exactly one
 * row — see FreeDrawStudio / GuidedPractice). Shows the latest attempt's
 * 0–100 breakdown and the last-5 accuracy sparkline. No synthesized numbers:
 * the placement bar is derived from the persisted blend and labeled as such.
 *
 * Breakdown (see src/lib/hw/scoring.ts for the formulas):
 *   整体 Accuracy   — the big number: 50% shape · 30% order · 20% placement
 *   顺序 Order      — stroke-sequence direction fidelity
 *   形状 Shape      — per-stroke shape + proportion (Procrustes-lite)
 *   布位 Placement  — start-point coverage (derived: the 20% component)
 *
 * Color coding (shared with the progress bars): jade ≥ 80 · ochre ≥ 60 ·
 * cinnabar < 60. Clean .sheet card, mono numerals throughout.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import type { HwAttemptRow } from '@/lib/domain/types';
import { deriveCoverage } from '@/lib/hw/scoring';
import { fireCeremony } from '@/lib/motion/ceremony';
import { SectionLabel } from '@/components/ui/controls';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Tier coding — jade / ochre / cinnabar
// ---------------------------------------------------------------------------

type Tier = 'jade' | 'ochre' | 'cinnabar';

function tierOf(v: number): Tier {
  if (v >= 80) return 'jade';
  if (v >= 60) return 'ochre';
  return 'cinnabar';
}

/** Static class maps — Tailwind must see full class names at build time. */
const TIER_TEXT: Record<Tier, string> = {
  jade: 'text-jade',
  ochre: 'text-ochre',
  cinnabar: 'text-cinnabar',
};
const TIER_BG: Record<Tier, string> = {
  jade: 'bg-jade',
  ochre: 'bg-ochre',
  cinnabar: 'bg-cinnabar',
};

const MODE_LABEL: Record<HwAttemptRow['mode'], string> = {
  free: 'free draw',
  guided: 'guided',
  memory: 'from memory',
};

// ---------------------------------------------------------------------------
// Last-5 sparkline — inline SVG polyline, dots at vertices, last emphasized
// ---------------------------------------------------------------------------

function ScoreSparkline({ scores }: { scores: number[] }) {
  const W = 150;
  const H = 36;
  const X0 = 5;
  const X1 = 145;
  const Y0 = 5;
  const Y1 = 30;
  const n = scores.length;
  const x = (i: number) => (n <= 1 ? (X0 + X1) / 2 : X0 + (i / (n - 1)) * (X1 - X0));
  const y = (s: number) => Y0 + (1 - s / 100) * (Y1 - Y0);
  const pts = scores.map((s, i) => ({ x: x(i), y: y(s) }));
  const lastIdx = n - 1;
  const last = scores[lastIdx];
  const lastTier = tierOf(last);
  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 1; i < n; i++) {
    if (scores[i] < scores[minIdx]) minIdx = i;
    if (scores[i] > scores[maxIdx]) maxIdx = i;
  }
  // min/max value labels (mono 9px) — only when there are ≥ 2 points
  const label = (idx: number, up: boolean) => (
    <text
      x={Math.max(16, Math.min(W - 16, pts[idx].x))}
      y={up ? Math.max(9, pts[idx].y - 6) : Math.min(H - 2, pts[idx].y + 11)}
      textAnchor="middle"
      fontSize={9}
      fill="currentColor"
      className="font-mono text-ink-3"
    >
      {scores[idx]}
    </text>
  );
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      className="max-w-full"
      role="img"
      aria-label={`Last ${n} scored attempt${n === 1 ? '' : 's'} for this character, newest ${last}%: ${scores.join(' → ')}`}
    >
      {/* baseline gridline (score 0) */}
      <line x1={X0 - 3} y1={Y1} x2={X1 + 3} y2={Y1} stroke="currentColor" strokeWidth={1} className="text-hairline" />
      <polyline
        points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinejoin="round"
        strokeLinecap="round"
        className="text-ink-2"
      />
      {pts.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={i === lastIdx ? 3 : 2}
          fill="currentColor"
          className={i === lastIdx ? TIER_TEXT[lastTier] : 'text-ink-3'}
        >
          {i === lastIdx ? <title>newest: {last}</title> : null}
        </circle>
      ))}
      {n >= 2 ? (
        <>
          {label(maxIdx, true)}
          {label(minIdx, false)}
        </>
      ) : null}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

type BarDef = {
  key: 'order' | 'shape' | 'placement';
  zh: string;
  en: string;
  desc: string;
};

const BARS: BarDef[] = [
  { key: 'order', zh: '顺序', en: 'Order', desc: 'stroke sequence + direction fidelity' },
  { key: 'shape', zh: '形状', en: 'Shape', desc: 'per-stroke shape + proportion' },
  { key: 'placement', zh: '布位', en: 'Placement', desc: 'start-point coverage — derived: the 20% component of the accuracy blend' },
];

export function HwScorePanel({ char }: { char: string | null }) {
  // All attempts for THIS char, oldest→newest. char-index filter + timestamp
  // sort (the char index prunes other characters; sortBy is ascending, so the
  // newest is the last element and the last-5 are the final slice).
  const rows = useLiveQuery(
    () => (char ? db.hwAttempts.where('char').equals(char).sortBy('timestamp') : Promise.resolve([] as HwAttemptRow[])),
    [char],
    undefined as HwAttemptRow[] | undefined,
  );

  // V5 Dragon Ceremony — fire once per NEW high-scoring attempt (≥ 82/100).
  const firedRef = React.useRef<string | null>(null);
  const latestId = rows && rows.length ? rows[rows.length - 1].id : null;
  const latestOverall = rows && rows.length ? rows[rows.length - 1].accuracyScore : null;
  React.useEffect(() => {
    if (!latestId || firedRef.current === latestId) return;
    firedRef.current = latestId;
    if (latestOverall !== null && latestOverall >= 82) {
      fireCeremony({
        kind: 'calligraphy-high',
        title: '书法印成 · Calligraphy Honored',
        subtitle: `${char} — ${latestOverall}/100`,
      });
    }
  }, [latestId, latestOverall, char]);

  if (!char) return null;

  const latest = rows && rows.length ? rows[rows.length - 1] : null;
  const last5 = rows ? rows.slice(-5) : []; // ascending in time (oldest → newest)

  return (
    <section className="sheet px-3 py-3" aria-label="Quantitative handwriting scores for this character">
      <div className="flex items-baseline justify-between gap-2">
        <SectionLabel>量化评分 · Quantitative score</SectionLabel>
        {rows && rows.length > 5 ? (
          <span className="font-mono text-[9px] leading-none text-ink-3">{rows.length} attempts · last 5 shown</span>
        ) : null}
      </div>

      {rows === undefined ? (
        <p className="mt-2 text-[11px] text-ink-3">Reading attempts…</p>
      ) : !latest ? (
        // honest empty state — quiet, muted
        <>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-3">No scored attempts yet for this character.</p>
          <svg viewBox="0 0 150 36" width={150} height={36} className="mt-1 max-w-full" aria-hidden>
            <line x1={2} y1={30} x2={148} y2={30} stroke="currentColor" strokeWidth={1} className="text-hairline" />
          </svg>
        </>
      ) : (
        <>
          {/* big overall number + honest meta of the latest attempt */}
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div className="flex items-baseline gap-1.5">
              <span
                className={cn('font-mono text-[26px] font-semibold leading-none tabular-nums', TIER_TEXT[tierOf(latest.accuracyScore)])}
              >
                {latest.accuracyScore}
                <span className="text-[15px] font-normal">%</span>
              </span>
              <span className="text-[11px] text-ink-2">
                整体 <span className="text-ink-3">Accuracy</span>
              </span>
            </div>
            <span className="font-mono text-[9px] leading-none text-ink-3">
              {MODE_LABEL[latest.mode]} · {latest.strokes} strokes · {(latest.durationMs / 1000).toFixed(1)}s
            </span>
          </div>

          {/* three sub-bars: the two persisted components + the derived placement */}
          <div className="mt-2.5 flex flex-col gap-2">
            {BARS.map((def) => {
              const v =
                def.key === 'order'
                  ? latest.orderScore
                  : def.key === 'shape'
                    ? latest.shapeScore
                    : deriveCoverage(latest);
              const t = tierOf(v);
              return (
                <div key={def.key} title={def.desc}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[11px] leading-none text-ink-2">
                      {def.zh} <span className="text-ink-3">{def.en}</span>
                      {def.key === 'placement' ? <span className="text-ink-3"> *</span> : null}
                    </span>
                    <span className={cn('font-mono text-[10px] leading-none tabular-nums', TIER_TEXT[t])}>{v}</span>
                  </div>
                  <div
                    className="mt-1 h-1.5 overflow-hidden rounded-chip bg-subtle"
                    role="meter"
                    aria-valuenow={v}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${def.zh} ${def.en}: ${v} of 100`}
                  >
                    <div
                      className={cn('h-full rounded-chip transition-all duration-300', TIER_BG[t])}
                      style={{ width: `${v}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* last-5 accuracy sparkline */}
          <div className="mt-3">
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <SectionLabel>近5次 · Last 5 attempts</SectionLabel>
              <span className="font-mono text-[9px] leading-none text-ink-3">整体 accuracy over time</span>
            </div>
            <ScoreSparkline scores={last5.map((r) => r.accuracyScore)} />
          </div>
        </>
      )}
    </section>
  );
}
