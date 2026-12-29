'use client';

/**
 * /progress — Auditable Learner Model (Stream D).
 * KPI strip (tracked / due / audit / active minutes today), the 11x6 dimension
 * matrix, the override drawer (inspect & correct, paginated 25/page), HSK
 * readiness per track, the learning-effectiveness engine view, FSRS track
 * panel, dormancy decay, audit event history, and learner-model JSON export.
 * Active study time is tracked for this page's lifetime (startStudy('review')
 * on mount, stopStudy() on unmount, markActivity on any click/keydown) with
 * visibility + idle gating handled by the analytics lib. Never fakes data:
 * empty library shows the HSK 1-2 baseline import CTA.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Loader2, ScanSearch, Sparkles } from 'lucide-react';
import { db } from '@/lib/db/db';
import { dimensionStateCounts, importBaseline } from '@/lib/learner/model';
import { dueCount } from '@/lib/fsrs/fsrs';
import { effectivenessSnapshot, markActivity, startStudy, stopStudy } from '@/lib/analytics/effectiveness';
import { listAuditEvents } from '@/lib/audit/audit';
import type { Dimension } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { DimensionMatrix, type MatrixCounts } from '@/components/progress/DimensionMatrix';
import { OverrideDrawer } from '@/components/progress/OverrideDrawer';
import { FsrsPanel } from '@/components/progress/FsrsPanel';
import { DormancyPanel } from '@/components/progress/DormancyPanel';
import { EventHistory } from '@/components/progress/EventHistory';
import { EffectivenessPanel } from '@/components/progress/EffectivenessPanel';
import { HskReadinessPanel } from '@/components/progress/HskReadinessPanel';
import { ExclusionsPanel } from '@/components/settings/ExclusionsPanel';
import { HskAssignmentAdvisor } from '@/components/aibridge/HskAssignmentAdvisor';
import { Toaster, toast } from '@/components/notes/toast';

export default function ProgressPage() {
  const [selectedDim, setSelectedDim] = React.useState<Dimension | null>(null);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [importing, setImporting] = React.useState(false);

  // WS4: HSK Curriculum Advisor — entry button state. The dashboard deep-links
  // here with ?hsk-advisor=1 (hydration-safe browser-state read, ExamComposer
  // pattern); the param is consumed once and stripped so a reload does not re-open.
  const [advisorOpen, setAdvisorOpen] = React.useState(false);
  const [advisorAutoOpen, setAdvisorAutoOpen] = React.useState(false);
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('hsk-advisor') === '1') {
      setAdvisorOpen(true);
      setAdvisorAutoOpen(true);
      params.delete('hsk-advisor');
      const next = params.toString();
      window.history.replaceState(null, '', next ? `${window.location.pathname}?${next}` : window.location.pathname);
    }
  }, []);

  // Active-focus tracking for this route: 'review' modality while the page is
  // open; any click/keydown resets the idle timer (capture phase, one effect).
  React.useEffect(() => {
    void startStudy('review');
    return () => {
      void stopStudy();
    };
  }, []);
  React.useEffect(() => {
    const mark = () => markActivity();
    window.addEventListener('click', mark, { capture: true });
    window.addEventListener('keydown', mark, { capture: true });
    return () => {
      window.removeEventListener('click', mark, { capture: true });
      window.removeEventListener('keydown', mark, { capture: true });
    };
  }, []);

  const tracked = useLiveQuery(() => db.learnerItems.count(), []);
  const due = useLiveQuery(() => dueCount(), []);
  const auditCount = useLiveQuery(() => db.auditEvents.count(), []);
  const counts = useLiveQuery(() => dimensionStateCounts(), [], {} as MatrixCounts);
  // minutes recorded so far today — live: db.meta writes (active-time flushes) re-run it
  const todayMinutes = useLiveQuery(
    async () => {
      const snap = await effectivenessSnapshot(30);
      const today = new Date().toISOString().slice(0, 10);
      const m = snap.last30.find((d) => d.day === today);
      return m ? Object.values(m.activeMinutesByModality).reduce((a, b) => a + (b ?? 0), 0) : 0;
    },
    [],
    0,
  );

  const dormantCount = React.useMemo(
    () => Object.values(counts ?? {}).reduce((sum, row) => sum + (row?.dormant ?? 0), 0),
    [counts],
  );

  async function exportModel() {
    setExporting(true);
    try {
      const items = await db.learnerItems.toArray();
      const audit = await listAuditEvents(500);
      const payload = { exportedAt: new Date().toISOString(), itemSource: 'hanzi-lab learnerItems', items, audit };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hanzi-lab-learner-model.json';
      a.click();
      URL.revokeObjectURL(url);
      toast(`Exported ${items.length} learner items + ${audit.length} audit events as JSON.`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  }

  async function importHskBaseline() {
    setImporting(true);
    try {
      const rows = await db.hskWords.filter((w) => w.band <= 2).toArray();
      const words = rows.map((w) => ({
        type: (w.word.length === 1 ? 'character' : 'word') as 'character' | 'word',
        key: w.word,
        hsk: w.band,
      }));
      const imported = await importBaseline(words, 'baseline-hsk-1-2');
      toast(
        `Imported ${imported} HSK 1–2 items as Encountered — imports never auto-mark mastery.`,
        'success',
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Baseline import failed.', 'error');
    } finally {
      setImporting(false);
    }
  }

  const loading = tracked === undefined;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 xl:px-6">
      {/* v5.5 bilingual page title lockup — 考工记 / Progress Ledger */}
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-5">
        <div className="min-w-0">
          <div
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: 'var(--accent-gold)' }}
          >
            Progress Ledger · 考工记
          </div>
          <div className="mt-2">
            <HanziChrome hanzi="考工记" en="Progress Ledger" size={26} />
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">
            The auditable learner model — an evidence-backed proficiency ledger across 11 recall and production dimensions.
            Every state transition is logged, inspectable and correctable.
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={exporting} onClick={exportModel} title="Exports items + last 500 audit events">
          {exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
          Export learner model (JSON)
        </Button>
      </header>

      {loading ? (
        <div className="flex items-center gap-2 rounded-card border border-hairline bg-surface p-4 text-xs text-ink-3">
          <Loader2 size={14} className="animate-spin" /> Reading local learner model…
        </div>
      ) : (tracked ?? 0) === 0 ? (
        <EmptyStateCard title="Empty library — no tracked items yet">
          Nothing is tracked until you import a baseline, read with the Reader, confirm note extractions or review cards. Start
          honestly with the HSK 1–2 baseline: every imported word is marked <span className="font-mono">Encountered</span>, never
          Mastered.
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="sm" disabled={importing} onClick={importHskBaseline}>
              {importing ? <Loader2 size={13} className="animate-spin" /> : null}
              Import HSK 1–2 baseline
            </Button>
          </div>
        </EmptyStateCard>
      ) : (
        <>
          {/* KPI strip */}
          <section
            aria-label="Learner model summary"
            className="grid grid-cols-2 divide-y divide-hairline rounded-card border border-hairline bg-surface lg:grid-cols-4 lg:divide-x lg:divide-y-0"
          >
            <StatCell label="Tracked items" value={tracked ?? 0} note="words · characters · grammar" />
            <StatCell label="Due today" value={due ?? 0} note="after sibling burying" tone="cinnabar" />
            <StatCell label="Active minutes today" value={todayMinutes ?? 0} unit="m" note="visibility + idle gated" tone="jade" />
            <StatCell label="Audit events" value={auditCount ?? 0} note="append-only local log" />
          </section>

          {/* matrix + inspect */}
          <section aria-label="Dimension matrix" className="rounded-card border border-hairline bg-surface p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="seal-label text-ink-3">Proficiency matrix</div>
                <h2 className="text-[15px] font-semibold text-ink">11 dimensions × 6 states</h2>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!selectedDim) setSelectedDim('overall');
                  setDrawerOpen(true);
                }}
              >
                <ScanSearch size={13} /> Inspect &amp; correct
              </Button>
            </div>
            <DimensionMatrix
              counts={counts ?? {}}
              selected={selectedDim}
              onSelect={(dim) => {
                setSelectedDim(dim);
                setDrawerOpen(true);
              }}
            />
          </section>

          {/* WS4: HSK Curriculum Advisor entry point — near the HSK readiness panel */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={advisorOpen ? 'outline' : 'primary'}
              size="sm"
              onClick={() => {
                setAdvisorOpen((v) => !v);
                setAdvisorAutoOpen(false);
              }}
              aria-expanded={advisorOpen}
            >
              <Sparkles size={13} /> {advisorOpen ? 'Hide HSK advisor' : 'AI: Recommend & Assign Next HSK Lesson'}
            </Button>
            <span className="text-[11px] leading-relaxed text-ink-3">
              HSK Curriculum Advisor — grounded in the readiness evidence below, persisted locally, re-run anytime
            </span>
          </div>
          {advisorOpen ? <HskAssignmentAdvisor autoOpen={advisorAutoOpen} onClose={() => setAdvisorOpen(false)} /> : null}

          <HskReadinessPanel />

          <EffectivenessPanel />

          {/* WS4: do-not-reteach — the learner's editable exclusion preferences */}
          <ExclusionsPanel />

          <div className="grid gap-4 xl:grid-cols-2">
            <FsrsPanel />
            <DormancyPanel dormantCount={dormantCount} />
          </div>

          <EventHistory />
        </>
      )}

      {drawerOpen && selectedDim && (
        <OverrideDrawer
          dimension={selectedDim}
          onDimensionChange={setSelectedDim}
          onClose={() => setDrawerOpen(false)}
        />
      )}

      <Toaster />
    </div>
  );
}

function StatCell({
  label,
  value,
  unit,
  note,
  tone,
}: {
  label: string;
  value: number;
  unit?: string;
  note?: string;
  tone?: 'jade' | 'cinnabar';
}) {
  return (
    <div className="flex flex-col gap-1 p-4">
      <span className="seal-label text-ink-3">{label}</span>
      <span
        className={`font-mono text-[24px] font-semibold leading-tight tabular-nums ${
          tone === 'jade' ? 'text-jade' : tone === 'cinnabar' ? 'text-cinnabar' : 'text-ink'
        }`}
      >
        {Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1)}
        {unit ? <span className="ml-0.5 text-[16px] font-normal text-ink-3">{unit}</span> : ''}
      </span>
      {note && <span className="font-mono text-[11px] text-ink-3">{note}</span>}
    </div>
  );
}
