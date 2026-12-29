'use client';

/**
 * /practice — 演练 · Targeted Practice Drills (v5.5).
 *
 * Nine targeted drill cards with LIVE counts (dexie-react-hooks useLiveQuery
 * over the real IndexedDB store — zero fake numbers), an inline drill
 * runner (prompt → reveal → grade: self-assessment, auto-graded tone
 * buttons, or typed listening with Web Speech TTS) and a post-drill summary
 * with "Repeat wrong items". Every graded item persists a real AttemptRow +
 * AuditEventRow before the runner advances.
 */
import * as React from 'react';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { Toaster, toast } from '@/components/notes/toast';
import { DrillCard } from '@/components/practice/DrillCard';
import { DrillRunner } from '@/components/practice/DrillRunner';
import { DRILL_META, buildDrillItems, usePracticeCounts } from '@/components/practice/drill-data';
import type { DrillItem, DrillKey } from '@/components/practice/drill-data';

export default function PracticePage() {
  const counts = usePracticeCounts();
  const [runner, setRunner] = React.useState<{ key: DrillKey; items: DrillItem[]; seq: number } | null>(null);
  const [building, setBuilding] = React.useState<DrillKey | null>(null);

  async function start(key: DrillKey) {
    if (building || runner) return;
    if ((counts[key] ?? 0) === 0) return; // empty source — quiet no-op, nothing faked
    setBuilding(key);
    try {
      const items = await buildDrillItems(key);
      if (!items.length) {
        toast(`No ${DRILL_META[key].en} items could be built from local evidence right now.`, 'info');
        return;
      }
      setRunner((r) => ({ key, items, seq: (r?.seq ?? 0) + 1 }));
    } catch (err) {
      toast(
        err instanceof Error ? `Drill build failed: ${err.message}` : 'Drill build failed — nothing was recorded.',
        'error',
      );
    } finally {
      setBuilding(null);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 xl:px-6">
      <header className="border-b border-hairline pb-5">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          Practice · 演练
        </div>
        <div className="mt-2">
          <HanziChrome hanzi="演练" en="Targeted Drills" size={26} />
        </div>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">
          Nine targeted drills seeded only from real learner evidence — every graded item is written to your local
          attempt ledger and mirrored into the audit log. Counts below are live IndexedDB queries, never estimates.
        </p>
      </header>

      {runner ? (
        <DrillRunner
          key={runner.seq}
          meta={DRILL_META[runner.key]}
          items={runner.items}
          onExit={() => setRunner(null)}
        />
      ) : (
        <section aria-label="Targeted drill cards" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Object.values(DRILL_META).map((meta) => (
            <DrillCard
              key={meta.key}
              meta={meta}
              count={counts[meta.key]}
              building={building === meta.key}
              onStart={() => void start(meta.key)}
            />
          ))}
        </section>
      )}

      <Toaster />
    </div>
  );
}
