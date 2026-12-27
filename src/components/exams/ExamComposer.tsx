'use client';

/**
 * ExamComposer — the launcher's blueprint composer (Stream F).
 *
 * Three blueprints: HSK mock (fully local, deterministic items from real
 * Tatoeba/CC-CEDICT/HSK-track data), Weakness checkpoint (targets the
 * learner's own weakest dimensions + tone confusions) and Module checkpoint
 * (curriculum modules from the AI bridge's curriculum-grouping task).
 * The "Generate with AI" path runs through the universal AIBridge: direct
 * API when configured, otherwise the manual web-chat exchange drawer.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import { db } from '@/lib/db/db';
import { runViaApi, priorExamFingerprints } from '@/lib/aibridge/bridge';
import { HSK_TRACK_LABELS, levelsOfTrack, readinessForTrack, type ReadinessLevel } from '@/lib/hsk/tracks';
import { useAIBridgeAction } from '@/components/shell/AppShell';
import { Button } from '@/components/ui/button';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SealBadge } from '@/components/ui/SealBadge';
import { StateProgressBar } from '@/components/ui/StateProgressBar';
import {
  buildHskMockExam,
  buildWeaknessExam,
  buildModuleExam,
  computeWeaknessReport,
  listCurriculumModules,
  pinyinRuleCaption,
  sectionsOf,
  syllabusWordsOf,
  type BlueprintKind,
  type CurriculumModule,
} from './blueprint';
import { examToast } from './toast';
import type { ExamRunRow, HskTrack } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

type BlueprintTab = BlueprintKind;

const subscribeNoop = () => () => {};

export function ExamComposer() {
  const router = useRouter();
  const { openBridge } = useAIBridgeAction();
  const [tab, setTab] = React.useState<BlueprintTab>('hsk-mock');
  const [busy, setBusy] = React.useState(false);
  const [aiBusy, setAiBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [generated, setGenerated] = React.useState<ExamRunRow | null>(null);

  // /exams?track=3&level=2 prefill (hydration-safe browser-state read)
  const searchParams = React.useSyncExternalStore(
    subscribeNoop,
    () => window.location.search,
    () => '',
  );
  const preset = React.useMemo(() => {
    const p = new URLSearchParams(searchParams);
    const t = p.get('track');
    const l = Number(p.get('level'));
    return {
      track: t === '2' || t === '3' || t === '26' ? (t as HskTrack) : null,
      level: Number.isFinite(l) && l >= 1 && l <= 9 ? Math.floor(l) : null,
    };
  }, [searchParams]);

  const [trackSel, setTrackSel] = React.useState<HskTrack | null>(null);
  const [levelSel, setLevelSel] = React.useState<number | null>(null);
  const track: HskTrack = trackSel ?? preset.track ?? '3';
  const levels = levelsOfTrack(track);
  const level = Math.min(levelSel ?? preset.level ?? 1, levels.length);

  const trackPackCount = useLiveQuery(() => db.hskTracks.count(), [], 0) ?? 0;

  // readiness for the selected track (async — stored with its track to detect staleness)
  const [readiness, setReadiness] = React.useState<{ track: HskTrack; rows: ReadinessLevel[] } | null>(null);
  const [readinessError, setReadinessError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (trackPackCount === 0) return;
    let alive = true;
    setReadinessError(null);
    readinessForTrack(track)
      .then((rows) => {
        if (alive) setReadiness({ track, rows });
      })
      .catch((err: unknown) => {
        // quiet honest caption instead of hiding the hint silently
        if (alive) setReadinessError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [track, trackPackCount]);
  const readinessRow = readiness && readiness.track === track ? (readiness.rows.find((r) => r.level === level) ?? null) : null;

  function resetFeedback() {
    setError(null);
    setGenerated(null);
  }

  async function persistAndPreview(res: { ok: true; run: ExamRunRow } | { ok: false; reason: string }) {
    if (res.ok) {
      await db.examRuns.put(res.run);
      setGenerated(res.run);
      examToast(`Blueprint ready — “${res.run.title}” (${res.run.items.length} items) saved to the exam list.`, 'success');
    } else {
      setError(res.reason);
    }
  }

  async function generateLocalHsk() {
    if (busy) return;
    resetFeedback();
    setBusy(true);
    try {
      await persistAndPreview(await buildHskMockExam(track, level));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Local blueprint generation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function generateWeakness() {
    if (busy) return;
    resetFeedback();
    setBusy(true);
    try {
      await persistAndPreview(await buildWeaknessExam());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Weakness checkpoint generation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function generateModule(module: CurriculumModule) {
    if (busy) return;
    resetFeedback();
    setBusy(true);
    try {
      await persistAndPreview(await buildModuleExam(module));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Module checkpoint generation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function generateWithAI() {
    if (aiBusy) return;
    setAiBusy(true);
    try {
      const intent = `Generate a novel ${HSK_TRACK_LABELS[track]} Level ${level} mock exam (8-16 items across listening/reading/writing/tones) with 100% new sentences, distractors and contexts.`;
      const res = await runViaApi(
        {
          task: 'dynamic-exam',
          intent,
          context: { version: 1, priorArtifactFingerprints: await priorExamFingerprints() },
          params: { track, level },
        },
      );
      if (res.ok && res.changeset) {
        examToast('Exam staged — inspect the diff and approve it in the Bridge drawer (nothing applies on arrival).', 'success');
        openBridge('dynamic-exam', intent, { track, level });
      } else if (res.error === 'provider_not_configured') {
        examToast('No server AI key configured — opening the manual Bridge exchange instead.', 'info');
        openBridge('dynamic-exam', intent, { track, level });
      } else if (res.error === 'validation_failed') {
        examToast('The AI output failed schema validation — see the issues in the Bridge drawer.', 'error');
        openBridge('dynamic-exam', intent, { track, level });
      } else {
        examToast(`AI generation unavailable: ${res.error ?? 'unknown error'}`, 'error');
      }
    } catch (e) {
      examToast(e instanceof Error ? e.message : 'AI bridge request failed.', 'error');
    } finally {
      setAiBusy(false);
    }
  }

  return (
    <section className="focal-frame bg-surface p-4 sm:p-6" aria-label="Exam composer">
      <SectionLabel>Exam composer · self-proctored blueprints</SectionLabel>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[18px] font-semibold text-ink">Compose an exam</h2>
        <span className="text-[12px] text-ink-3">items are built locally from real Tatoeba / CC-CEDICT / HSK-track data — no fabrication</span>
      </div>

      <div className="mt-3">
        <Segmented<BlueprintTab>
          value={tab}
          onChange={(v) => {
            setTab(v);
            resetFeedback();
          }}
          options={[
            { value: 'hsk-mock', label: 'HSK Mock (2.0/3.0/2026)' },
            { value: 'weakness-checkpoint', label: 'Weakness Checkpoint' },
            { value: 'module-checkpoint', label: 'Module Checkpoint' },
          ]}
        />
      </div>

      {tab === 'hsk-mock' && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <span className="seal-label text-ink-3">Track</span>
              <Segmented<HskTrack>
                size="sm"
                value={track}
                onChange={(t) => {
                  setTrackSel(t);
                  resetFeedback();
                }}
                options={(['2', '3', '26'] as HskTrack[]).map((t) => ({ value: t, label: HSK_TRACK_LABELS[t] }))}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="seal-label text-ink-3">Level</span>
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="HSK level">
              {levels.map((lv) => (
                <button
                  key={lv}
                  role="radio"
                  aria-checked={lv === level}
                  onClick={() => {
                    setLevelSel(lv);
                    resetFeedback();
                  }}
                  className={cn(
                    'h-7 w-7 rounded-chip border font-mono text-[12px] state-change',
                    lv === level
                      ? 'border-strong bg-subtle font-semibold text-ink'
                      : 'border-hairline bg-surface text-ink-2 hover:border-strong hover:text-ink',
                  )}
                >
                  {lv}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-card border border-hairline bg-inspector p-3 text-[12px] leading-relaxed text-ink-2">
            <div className="font-mono text-ink">
              {HSK_TRACK_LABELS[track]} Level {level} · syllabus {syllabusWordsOf(track, level).toLocaleString()} words cumulative
            </div>
            {trackPackCount === 0 ? (
              <div className="mt-1 text-ink-3">HSK track pack not ingested yet — it builds automatically on first launch.</div>
            ) : readinessRow ? (
              <>
                <div className="mt-1">
                  covered {readinessRow.covered.toLocaleString()} / {readinessRow.syllabusSize.toLocaleString()} syllabus words · mastered{' '}
                  {readinessRow.mastered.toLocaleString()}
                </div>
                <StateProgressBar
                  className="mt-2"
                  known={readinessRow.mastered}
                  learning={Math.max(0, readinessRow.covered - readinessRow.mastered)}
                  total={readinessRow.syllabusSize}
                  showLegend
                />
              </>
            ) : readinessError ? (
              <div className="mt-1 text-ink-3">
                readiness unavailable — {readinessError}. The blueprint builders below are unaffected.
              </div>
            ) : (
              <div className="mt-1 text-ink-3">computing readiness…</div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={generateLocalHsk} disabled={busy}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : null}
              {busy ? 'Building local blueprint…' : 'Generate local blueprint'}
            </Button>
            <Button variant="outline" size="sm" onClick={generateWithAI} disabled={aiBusy} title="Novel items via the universal AI Bridge (staged, never auto-applied)">
              <Sparkles size={13} className={aiBusy ? 'animate-spin' : undefined} />
              {aiBusy ? 'Contacting AI bridge…' : 'Generate with AI (novel items)'}
            </Button>
          </div>
        </div>
      )}

      {tab === 'weakness-checkpoint' && <WeaknessPanel busy={busy} onGenerate={generateWeakness} />}

      {tab === 'module-checkpoint' && <ModulePanel busy={busy} onGenerate={generateModule} />}

      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3 text-[12px] leading-relaxed text-cinnabar" role="alert">
          <TriangleAlert size={14} className="mt-0.5 shrink-0" />
          <div>{error}</div>
        </div>
      )}

      {generated && (
        <div className="mt-4 rounded-card border border-jade/40 bg-jade-soft p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-ink">{generated.title}</span>
            <SealBadge tone="jade" mono>
              {generated.items.length} items
            </SealBadge>
            <SealBadge tone="outline" mono>
              {generated.timeLimitMinutes} min
            </SealBadge>
            <SealBadge tone="ochre" mono>
              {generated.pinyinRule}
            </SealBadge>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-ink-2">
            sections: {sectionsOf(generated.items).join(' · ')} · {pinyinRuleCaption(generated.pinyinRule)}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => router.push(`/exams/run/${generated.id}`)}>
              Start exam →
            </Button>
            <span className="text-[11px] text-ink-3">saved in the list below — the clock starts when you open it</span>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Weakness checkpoint panel
// ---------------------------------------------------------------------------

function WeaknessPanel({ busy, onGenerate }: { busy: boolean; onGenerate: () => void }) {
  const report = useLiveQuery(() => computeWeaknessReport(), [], undefined);
  if (report === undefined) {
    return <div className="mt-4 text-[12px] text-ink-3">computing your weakest dimensions from db.attempts…</div>;
  }
  return (
    <div className="mt-4 space-y-3">
      {report.attempts === 0 ? (
        <EmptyStateCard title="No graded history yet">
          <p>
            This checkpoint targets your real weak dimensions, computed from graded attempts. Take an HSK mock or run a review session
            first — then it can aim at what you actually miss.
          </p>
        </EmptyStateCard>
      ) : (
        <div className="rounded-card border border-hairline bg-inspector p-3">
          <div className="flex flex-wrap gap-1.5">
            {report.dims.length === 0 ? (
              <span className="text-[12px] text-ink-3">
                {report.attempts} attempts recorded — not enough per dimension (≥3 each) to rank weaknesses honestly.
              </span>
            ) : (
              report.dims.slice(0, 5).map((d) => (
                <SealBadge key={d.dimension} tone={d.acc < 0.6 ? 'cinnabar' : d.acc < 0.8 ? 'ochre' : 'jade'} mono>
                  {d.dimension} {Math.round(d.acc * 100)}% · {d.correct}/{d.total}
                </SealBadge>
              ))
            )}
          </div>
          {report.confusion.length > 0 && (
            <div className="mt-2 font-mono text-[11px] text-ink-2">
              tone confusions: {report.confusion.map((c) => `hear ${c.heard} as ${c.actual} ×${c.count}`).join(' · ')}
            </div>
          )}
          <div className="mt-1 font-mono text-[10px] text-ink-3">{report.attempts} attempts · {report.observations} tone observations</div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={onGenerate} disabled={busy || report.dims.length === 0}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : null}
          {busy ? 'Building checkpoint…' : 'Generate weakness checkpoint'}
        </Button>
        <span className="text-[11px] text-ink-3">word pool prefers items your weak dimensions are still learning</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Module checkpoint panel
// ---------------------------------------------------------------------------

function ModulePanel({ busy, onGenerate }: { busy: boolean; onGenerate: (m: CurriculumModule) => void }) {
  const modules = useLiveQuery(() => listCurriculumModules(), [], undefined);
  const [selected, setSelected] = React.useState<string | null>(null);
  if (modules === undefined) {
    return <div className="mt-4 text-[12px] text-ink-3">reading curriculum modules…</div>;
  }
  if (!modules) {
    return (
      <div className="mt-4">
        <EmptyStateCard
          title="No curriculum modules yet"
          actions={
            <Link
              href="/learn"
              className="inline-flex h-7 items-center rounded-card border border-strong bg-surface px-2.5 text-xs font-medium text-ink hover:bg-subtle"
            >
              Open Learn → generate lessons & modules
            </Link>
          }
        >
          <p>
            Module checkpoints are built from curriculum modules produced by the AI Bridge&apos;s curriculum-grouping task. Generate
            modules first — until then there is nothing to checkpoint, and we will not fake one.
          </p>
        </EmptyStateCard>
      </div>
    );
  }
  return (
    <div className="mt-4 space-y-3">
      <div className="max-h-64 overflow-y-auto rounded-card border border-hairline bg-inspector p-2">
        {modules.map((m) => {
          const words = [...new Set(m.lessons.flatMap((l) => l.words))].length;
          const active = selected === m.id;
          return (
            <button
              key={m.id}
              onClick={() => setSelected(m.id)}
              className={cn(
                'flex w-full flex-col gap-1 rounded-card border p-2.5 text-left state-change',
                active ? 'border-indigo/50 bg-indigo-soft' : 'border-transparent hover:bg-subtle',
              )}
            >
              <span className={cn('text-[13px] font-semibold', active ? 'text-indigo' : 'text-ink')}>{m.title}</span>
              <span className="font-mono text-[10px] text-ink-3">
                {m.lessons.length} lessons · {words} unique words · {m.lessons.reduce((a, l) => a + l.grammar.length, 0)} grammar refs
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !selected}
          onClick={() => {
            const m = modules.find((x) => x.id === selected);
            if (m) onGenerate(m);
          }}
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : null}
          {busy ? 'Building checkpoint…' : 'Generate module checkpoint'}
        </Button>
      </div>
    </div>
  );
}
