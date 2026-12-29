'use client';

/**
 * 问师 Intent Read — the transparent strip.
 *
 * Everything shown here was computed LOCALLY, honestly, by visible rules:
 * the intent class (keyword chip + the exact rule that fired), the CJK terms
 * found in the question (chips with pinyin from the shared pinyin util), and
 * a live learner-context summary from one Dexie liveQuery. When the composer
 * is empty the strip renders NOTHING — no fake reads, ever.
 */

import type { IntentReadResult } from './tutorModel';
import { INTENT_LABELS } from './tutorModel';

export type LearnerStats = {
  known: number;
  learning: number;
  due: number;
};

export function IntentRead({ read, stats }: { read: IntentReadResult | null; stats: LearnerStats | null }) {
  if (!read) return null; // empty input — render nothing

  return (
    <section className="recessed px-3.5 py-3 sm:px-4 sm:py-3.5" aria-label="Intent read — computed locally on this device">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="micro-label text-ink-3">intent read · 本地判断</span>
        <span
          className="seal-label rounded-chip border px-2 py-0.5"
          style={{
            color: 'var(--accent-plum)',
            borderColor: 'color-mix(in srgb, var(--accent-plum) 38%, transparent)',
            background: 'var(--accent-plum-soft)',
          }}
          title={INTENT_LABELS[read.intent]}
        >
          {read.intent}
        </span>
        <span className="text-[11px] leading-snug text-ink-3">rule — {read.reason}</span>
      </div>

      {/* detected Chinese terms with pinyin */}
      {read.terms.length ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {read.terms.map((t) => (
            <span
              key={t.term}
              className="inline-flex items-baseline gap-1.5 rounded-card border border-hairline bg-surface px-2 py-1"
            >
              <span className="font-hanzi text-[15px] leading-none text-ink">{t.term}</span>
              {t.pinyin ? (
                <span className="font-mono text-[10px]" style={{ color: 'var(--accent-gold)' }}>
                  {t.pinyin}
                </span>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      {/* live learner context — one Dexie liveQuery, real counts only */}
      {stats ? (
        <p className="mt-2.5 font-mono text-[10.5px] tracking-[0.02em] text-ink-3">
          learner · {stats.known} known · {stats.learning} learning · {stats.due} due for review
        </p>
      ) : (
        <p className="mt-2.5 font-mono text-[10.5px] tracking-[0.02em] text-ink-3">learner model loading…</p>
      )}
    </section>
  );
}
