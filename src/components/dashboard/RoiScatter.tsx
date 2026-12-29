'use client';

/**
 * RoiScatter — the Memory ROI scatter plot (v5.5 dashboard).
 *
 * REAL data only: every dot is one finished session from the sessions
 * ledger (kind review/lesson, startedAt→endedAt). X = the session's active
 * focus minutes; Y = the net FSRS stability the reviews inside that session
 * gained (per-card stability deltas from the reviewLogs ledger — first
 * reviews count their full initial stability, lapses count their drop, so
 * the net can honestly be negative). Fewer than three finished sessions →
 * the quiet honest state; a dot is NEVER invented.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';

type RoiPoint = {
  id: string;
  kind: 'review' | 'lesson';
  minutes: number;
  gainDays: number;
  startedAt: number;
};

const W = 360;
const H = 175;
const PAD = { l: 38, r: 12, t: 14, b: 22 };
const PW = W - PAD.l - PAD.r;
const PH = H - PAD.t - PAD.b;

const MIN_SESSIONS = 3;
const MAX_DOTS = 40;

export function RoiScatter() {
  const points = useLiveQuery(async (): Promise<RoiPoint[] | null> => {
    const sessions = (await db.sessions.toArray())
      .filter((s) => (s.kind === 'review' || s.kind === 'lesson') && s.endedAt && s.endedAt > s.startedAt)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, MAX_DOTS);
    if (sessions.length < MIN_SESSIONS) return null;

    // per-log stability delta: previous stability of the SAME card (0 for a
    // card's first review) → gain can be negative when lapses drop stability
    const logs = await db.reviewLogs.toArray();
    logs.sort((a, b) => a.ts - b.ts);
    const deltaByTs = new Map<number, number>(); // ts → net delta of all logs at that ts
    const lastStab = new Map<string, number>();
    for (const log of logs) {
      const prev = lastStab.get(log.cardId) ?? 0;
      const delta = (log.log.stability ?? 0) - prev;
      lastStab.set(log.cardId, log.log.stability ?? 0);
      deltaByTs.set(log.ts, (deltaByTs.get(log.ts) ?? 0) + delta);
    }
    const logTs = [...deltaByTs.keys()].sort((a, b) => a - b);

    return sessions.map((s) => {
      const from = s.startedAt;
      const to = s.endedAt as number;
      let gain = 0;
      for (const ts of logTs) {
        if (ts < from) continue;
        if (ts > to) break;
        gain += deltaByTs.get(ts) ?? 0;
      }
      return {
        id: s.id,
        kind: s.kind,
        minutes: Math.round(((to - from) / 60000) * 10) / 10,
        gainDays: Math.round(gain * 10) / 10,
        startedAt: s.startedAt,
      };
    });
  }, []);

  const [hovered, setHovered] = React.useState<number | null>(null);

  if (points === undefined) {
    return (
      <section aria-label="Memory ROI" className="sheet rounded-card p-6">
        <div className="skeleton mb-3 h-3 w-44" />
        <div className="skeleton h-[175px] w-full" />
      </section>
    );
  }

  if (points === null) {
    // honest quiet state — never a fake dot
    return (
      <section aria-label="Memory ROI" className="sheet rounded-card p-6">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          Memory ROI · 投入产出
        </div>
        <h2 className="mt-1.5 text-[15px] font-semibold leading-tight text-ink">Focus minutes → stability gained</h2>
        <div className="recessed mt-3 flex h-[140px] items-center justify-center p-4">
          <p className="max-w-sm text-center font-mono text-[11.5px] leading-relaxed text-ink-3">
            Not enough study history yet — the ROI plot fills in as you review.
          </p>
        </div>
      </section>
    );
  }

  const maxMin = Math.max(1, ...points.map((p) => p.minutes));
  const maxGain = Math.max(1, ...points.map((p) => p.gainDays));
  const minGain = Math.min(0, ...points.map((p) => p.gainDays));
  const ySpan = Math.max(maxGain - minGain, 1);

  const xOf = (m: number) => PAD.l + (m / maxMin) * PW;
  const yOf = (g: number) => PAD.t + (1 - (g - minGain) / ySpan) * PH;

  const active = hovered !== null ? points[hovered] : null;

  return (
    <section aria-label="Memory ROI" className="sheet rounded-card p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          Memory ROI · 投入产出
        </div>
        <span className="font-mono text-[10px] text-ink-3">
          {points.length} session{points.length === 1 ? '' : 's'} · sessions ledger × FSRS deltas
        </span>
      </div>
      <h2 className="mt-1.5 text-[15px] font-semibold leading-tight text-ink">Focus minutes → stability gained</h2>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-3 w-full"
        role="img"
        aria-label={`Scatter plot of ${points.length} study sessions: focus minutes against net FSRS stability gained in days`}
      >
        {/* horizontal gridlines at 25% steps (token-aware, faint) */}
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={PAD.l}
            x2={W - PAD.r}
            y1={PAD.t + f * PH}
            y2={PAD.t + f * PH}
            stroke="var(--border-hairline)"
            strokeWidth="1"
            strokeDasharray="2 4"
            aria-hidden
          />
        ))}
        {/* zero-gain reference when lapses pushed the floor below it */}
        {minGain < 0 ? (
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={yOf(0)}
            y2={yOf(0)}
            stroke="var(--accent-ochre)"
            strokeWidth="1"
            strokeDasharray="4 4"
            opacity="0.5"
            aria-hidden
          />
        ) : null}
        {/* axes */}
        <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={PAD.t + PH} stroke="var(--border-strong)" strokeWidth="1" aria-hidden />
        <line
          x1={PAD.l}
          x2={W - PAD.r}
          y1={PAD.t + PH}
          y2={PAD.t + PH}
          stroke="var(--border-strong)"
          strokeWidth="1"
          aria-hidden
        />
        {/* ticks */}
        <text x={PAD.l} y={PAD.t - 3} className="font-mono" fontSize="8" fill="var(--text-muted)" textAnchor="start">
          +{Math.round(maxGain)}d
        </text>
        <text x={PAD.l} y={PAD.t + PH + 13} className="font-mono" fontSize="8" fill="var(--text-muted)" textAnchor="start">
          0
        </text>
        <text x={W - PAD.r} y={PAD.t + PH + 13} className="font-mono" fontSize="8" fill="var(--text-muted)" textAnchor="end">
          {Math.round(maxMin)}m
        </text>
        <text x={PAD.l - 6} y={PAD.t + PH / 2} className="font-mono" fontSize="8" fill="var(--text-muted)" textAnchor="end">
          +d
        </text>
        {/* dots */}
        {points.map((p, i) => {
          const isActive = hovered === i;
          return (
            <g key={p.id}>
              <circle
                cx={xOf(p.minutes)}
                cy={yOf(p.gainDays)}
                r={isActive ? 5 : 3.4}
                fill={isActive ? 'var(--accent-cinnabar)' : 'var(--accent-gold)'}
                stroke="var(--bg-sheet)"
                strokeWidth="1.4"
                opacity={hovered === null || isActive ? 1 : 0.55}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                style={{ cursor: 'pointer' }}
              >
                <title>{`${p.kind} session · ${p.minutes} min · ${p.gainDays >= 0 ? '+' : ''}${p.gainDays} days`}</title>
              </circle>
              {/* generous invisible hit target (44px rule) */}
              <circle
                cx={xOf(p.minutes)}
                cy={yOf(p.gainDays)}
                r={11}
                fill="transparent"
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                aria-hidden
              />
            </g>
          );
        })}
      </svg>

      {/* readout */}
      <div className="recessed mt-2 px-3 py-2 font-mono text-[11px] leading-relaxed">
        {active ? (
          <span>
            <span className={active.kind === 'review' ? 'text-cinnabar' : 'text-ochre'}>{active.kind}</span> session:{' '}
            <span className="tabular-nums text-ink">{active.minutes}</span> active min →{' '}
            <span className={cnGain(active.gainDays)}>
              {active.gainDays >= 0 ? '+' : ''}
              {active.gainDays} days
            </span>{' '}
            stability
          </span>
        ) : (
          <span className="text-ink-3">Hover a session dot to read its memory ROI.</span>
        )}
      </div>
    </section>
  );
}

function cnGain(g: number): string {
  return g > 0 ? 'tabular-nums text-jade' : g < 0 ? 'tabular-nums text-cinnabar' : 'tabular-nums text-ink-3';
}
