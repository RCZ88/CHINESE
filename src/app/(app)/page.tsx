'use client';

/**
 * Dashboard — "Adaptive Command Center".
 *
 * 65/35 two-column grid on desktop (stacked on mobile). Empty library (0
 * tracked items) collapses the whole screen into the Day-1 onboarding card.
 * All reads go through useLiveQuery with an undefined-until-mounted guard,
 * so SSR renders skeletons and nothing touches Dexie on the server.
 */
import * as React from 'react';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { dueByTrack, dueCount } from '@/lib/fsrs/fsrs';
import { Day1Onboarding } from '@/components/dashboard/Day1Onboarding';
import { DashboardHero } from '@/components/dashboard/DashboardHero';
import { DueStrip } from '@/components/dashboard/DueStrip';
import { NextActionCard, pickRecommendation } from '@/components/dashboard/NextActionCard';
import { SkillMatrix } from '@/components/dashboard/SkillMatrix';
import { ActivityLedger } from '@/components/dashboard/ActivityLedger';
import {
  FsrsStats,
  LearnerModelCard,
  LibraryStats,
  QuickLinks,
} from '@/components/dashboard/SidePanels';

type Overview = {
  due: number;
  by: Record<string, number>;
  passages: number;
  lessons: number;
  tracked: number;
};

export default function DashboardPage() {
  const overview = useLiveQuery(async (): Promise<Overview> => {
    const [due, by, passages, lessons, tracked] = await Promise.all([
      dueCount(),
      dueByTrack(),
      db.passages.count(),
      db.lessons.count(),
      db.learnerItems.count(),
    ]);
    return { due, by, passages, lessons, tracked };
  }, []);

  // Keep the Day-1 card mounted while an import runs / briefly after it
  // finishes so the result count is actually readable before the full
  // dashboard takes over.
  const [postImport, setPostImport] = React.useState(false);

  const handleImportStart = React.useCallback(() => setPostImport(true), []);
  const handleImported = React.useCallback(() => {
    setTimeout(() => setPostImport(false), 6000);
  }, []);
  const handleDismiss = React.useCallback(() => setPostImport(false), []);

  if (overview === undefined) {
    // hydration guard — honest skeletons until Dexie answers client-side
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="skeleton mb-6 h-28 w-full rounded-card" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]">
          <div className="flex flex-col gap-6">
            <div className="skeleton h-28 rounded-card" />
            <div className="skeleton h-24 rounded-card" />
            <div className="skeleton h-64 rounded-card" />
          </div>
          <div className="flex flex-col gap-6">
            <div className="skeleton h-40 rounded-card" />
            <div className="skeleton h-32 rounded-card" />
            <div className="skeleton h-32 rounded-card" />
          </div>
        </div>
      </div>
    );
  }

  // EMPTY LIBRARY — Day-1 onboarding replaces everything (kept mounted
  // through the import grace period so the result count is readable)
  if (overview.tracked === 0 || postImport) {
    return (
      <Day1Onboarding
        onImportStart={handleImportStart}
        onImported={handleImported}
        onDismiss={handleDismiss}
      />
    );
  }

  const rec = pickRecommendation(overview.due, overview.passages, overview.lessons);

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Lacquer hero ribbon (Wave-2: deep lacquer ink / paper inversion) */}
      <DashboardHero due={overview.due} tracked={overview.tracked} />

      {/* Asymmetric 65/35 grid */}
      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:mt-8 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] lg:gap-8">
        {/* Main 65% column */}
        <div className="flex min-w-0 flex-col gap-6 lg:border-r lg:border-hairline lg:pr-8">
          <DueStrip due={overview.due} byTrack={overview.by} />
          <NextActionCard rec={rec} />
          {/* WS4: HSK Curriculum Advisor action card — deep-links into /progress?hsk-advisor=1 */}
          <article className="focal-frame sheet-tactile rounded-card bg-surface p-5" aria-label="HSK Curriculum Advisor">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="seal-label text-cinnabar">AI Curriculum Advisor</div>
                <h2 className="mt-1 text-[16px] font-semibold leading-tight text-ink">AI: Recommend &amp; Assign Next HSK Lesson</h2>
                <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-ink-2">
                  Reads your real HSK readiness, verified vocabulary and weak dimensions, then recommends the exact next
                  level, unit, structures and words — with material to run it. Works fully offline via the manual exchange.
                </p>
              </div>
              <Link
                href="/progress?hsk-advisor=1"
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-card border px-3.5 text-sm font-medium state-change sheet-tactile border-cinnabar bg-cinnabar text-white hover:bg-cinnabar/90"
              >
                <Sparkles size={14} />
                Open the advisor
              </Link>
            </div>
          </article>
          <SkillMatrix />
          <ActivityLedger />
        </div>

        {/* Side 35% column */}
        <aside className="flex min-w-0 flex-col gap-6" aria-label="Library and model stats">
          <LibraryStats />
          <FsrsStats />
          <LearnerModelCard />
          <QuickLinks />
        </aside>
      </div>
    </div>
  );
}
