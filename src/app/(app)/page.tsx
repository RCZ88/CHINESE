'use client';

/**
 * Dashboard — 书院总览 · the Academy Dashboard (v5.5 Tier 1 Atmospheric
 * Showcase).
 *
 * 65/35 two-column grid on desktop (stacked on mobile). Empty library (0
 * tracked items) collapses the whole screen into the Day-1 onboarding card.
 * All reads go through useLiveQuery with an undefined-until-mounted guard,
 * so SSR renders skeletons and nothing touches Dexie on the server.
 *
 * Sections (all live, all honest — empty states instead of fake numbers):
 *   hero          Beijing eave lockup + REAL due count + focus minutes
 *   milestone     the current AI-recommended next lesson + syntax formula
 *   ROI scatter   finished sessions × net FSRS stability gained
 *   reading bars  latest passages' jade/ochre/indigo word composition
 *   matrix        11-dimension weighted proficiency
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { dueByTrack, dueCount } from '@/lib/fsrs/fsrs';
import { effectivenessSnapshot } from '@/lib/analytics/effectiveness';
import { Day1Onboarding } from '@/components/dashboard/Day1Onboarding';
import { DashboardHero } from '@/components/dashboard/DashboardHero';
import { MilestoneCard } from '@/components/dashboard/MilestoneCard';
import { RoiScatter } from '@/components/dashboard/RoiScatter';
import { ReadingBars } from '@/components/dashboard/ReadingBars';
import { DueStrip } from '@/components/dashboard/DueStrip';
import { SkillMatrix } from '@/components/dashboard/SkillMatrix';
import { AdvisorCard } from '@/components/dashboard/AdvisorCard';
import { ActivityLedger } from '@/components/dashboard/ActivityLedger';
import {
  FsrsStats,
  LearnerModelCard,
  LibraryStats,
  QuickLinks,
} from '@/components/dashboard/SidePanels';
import { Reveal } from '@/components/ui/Reveal';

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

  // today's active focus minutes (live; db.meta writes re-run it) —
  // undefined until the ledger answers, so the hero omits the number honestly
  const todayMinutes = useLiveQuery(async () => {
    const snap = await effectivenessSnapshot(30);
    const today = new Date().toISOString().slice(0, 10);
    const m = snap.last30.find((d) => d.day === today);
    return m ? Object.values(m.activeMinutesByModality).reduce((a, b) => a + (b ?? 0), 0) : 0;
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
        <div className="skeleton mb-6 h-36 w-full rounded-card" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]">
          <div className="flex flex-col gap-6">
            <div className="skeleton h-56 rounded-card" />
            <div className="skeleton h-44 rounded-card" />
            <div className="skeleton h-24 rounded-card" />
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

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Beijing eave hero — real due count, honest focus minutes, daily CTAs */}
      <Reveal>
        <DashboardHero due={overview.due} tracked={overview.tracked} focusMinutes={todayMinutes} />
      </Reveal>

      {/* Asymmetric 65/35 grid — sections rise in sequence (移步换景), the
          stagger capped at 200ms so below-fold panels stay immediate */}
      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:mt-8 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] lg:gap-8">
        {/* Main 65% column */}
        <div className="flex min-w-0 flex-col gap-6 lg:border-r lg:border-hairline lg:pr-8">
          <Reveal delay={40}>
            <MilestoneCard />
          </Reveal>
          <Reveal delay={80}>
            <RoiScatter />
          </Reveal>
          <Reveal delay={120}>
            <ReadingBars />
          </Reveal>
          <Reveal delay={160}>
            <SkillMatrix />
          </Reveal>
          {/* WS4: HSK Curriculum Advisor action card — deep-links into /progress?hsk-advisor=1 */}
          <Reveal delay={200}>
            <AdvisorCard />
          </Reveal>
          <Reveal delay={220}>
            <ActivityLedger />
          </Reveal>
        </div>

        {/* Side 35% column */}
        <aside className="flex min-w-0 flex-col gap-6" aria-label="Due, library and model stats">
          <Reveal delay={60}>
            <DueStrip due={overview.due} byTrack={overview.by} />
          </Reveal>
          <Reveal delay={100}>
            <LibraryStats />
          </Reveal>
          <Reveal delay={140}>
            <FsrsStats />
          </Reveal>
          <Reveal delay={180}>
            <LearnerModelCard />
          </Reveal>
          <Reveal delay={210}>
            <QuickLinks />
          </Reveal>
        </aside>
      </div>
    </div>
  );
}
