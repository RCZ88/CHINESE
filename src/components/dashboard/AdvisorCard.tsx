'use client';

/**
 * AdvisorCard — the single AI Curriculum Advisor entry on the dashboard
 * (v5.5). One quiet card, one deep-link into /progress?hsk-advisor=1 —
 * no per-row AI buttons, no sparkle noise. The advisor itself reads real
 * HSK readiness, verified vocabulary and weak dimensions and works fully
 * offline via the manual exchange.
 */
import Link from 'next/link';
import { GraduationCap } from 'lucide-react';

export function AdvisorCard() {
  return (
    <article className="sheet rounded-card p-5" aria-label="HSK Curriculum Advisor">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: 'var(--accent-gold)' }}
          >
            AI Curriculum Advisor · 择程
          </div>
          <h2 className="mt-1 text-[16px] font-semibold leading-tight text-ink">
            Recommend &amp; assign the next HSK lesson
          </h2>
          <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-ink-2">
            Reads your real HSK readiness, verified vocabulary and weak dimensions, then recommends the exact next
            level, unit, structures and words — with material to run it. Works fully offline via the manual exchange.
          </p>
        </div>
        <Link
          href="/progress?hsk-advisor=1"
          className="sheet-tactile inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-card border border-cinnabar bg-cinnabar px-3.5 text-sm font-medium text-white state-change hover:bg-cinnabar/90"
        >
          <GraduationCap size={14} />
          Open the advisor
        </Link>
      </div>
    </article>
  );
}
