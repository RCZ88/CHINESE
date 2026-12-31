'use client';

/**
 * /practice — Targeted practice (Stream G, V4).
 *
 * Launcher grid (live counts) → start screen (length 8/12/20 + focus chips)
 * → runner → per-concept summary. Deep links (?kind=…&keys=a,b&lessonId=…)
 * start immediately. All async is awaited with honest error states + toasts;
 * nothing fire-and-forget.
 */
import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { Play } from 'lucide-react';
import {
  buildPractice,
  PRACTICE_LABELS,
  practiceCounts,
  DEFAULT_QUEUE,
  MAX_QUEUE,
  type PracticeItem,
} from '@/lib/practice/builder';
import {
  finishPractice,
  practiceFromSearchParams,
  recordPracticeResult,
  startPractice,
  type PracticeOrigin,
  type PracticeSummary,
} from '@/lib/practice/session';
import type { PracticeKind, PracticeSessionRow } from '@/lib/domain/types';
import { LauncherGrid } from '@/components/practice/LauncherGrid';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { PageMotif } from '@/components/art/PageMotif';
import { PracticeRunner, type RunnerResult } from '@/components/practice/PracticeRunner';
import { PracticeSummaryView } from '@/components/practice/PracticeSummary';
import { Button } from '@/components/ui/button';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { Toast } from '@/components/hwshared/bits';
import { cn } from '@/lib/utils';

type Phase = 'launch' | 'config' | 'run' | 'done' | 'empty';

const LENGTH_OPTIONS = [8, 12, 20];

const EMPTY_GUIDANCE: Record<PracticeKind, { title: string; body: React.ReactNode }> = {
  'weak-vocab': {
    title: 'No weak items right now',
    body: (
      <p>
        Nothing in your learner model is currently in <em>learning</em> or <em>dormant</em> state. Meet
        words in the Reader or Learn — graded review moves items onto (and off) this list.
      </p>
    ),
  },
  mistakes: {
    title: 'No recent mistakes',
    body: (
      <p>Your last 100 graded attempts were all correct — nothing to re-test. Keep going, or drill weak vocabulary instead.</p>
    ),
  },
  tones: {
    title: 'No tone confusion recorded yet',
    body: (
      <p>
        Practice a tone-pair drill in the Speaking studio first — every misheard tone is recorded into
        your confusion matrix and re-tested here.
      </p>
    ),
  },
  grammar: {
    title: 'No grammar drills available',
    body: (
      <p>
        Grammar practice is built from the curated pattern bank (更/对……来说 family). Weak grammar
        items appear here once lessons mark them learning.
      </p>
    ),
  },
  'mixed-review': {
    title: 'Nothing to mix yet',
    body: <p>A mixed session interleaves every other kind — once any of them has material, this fills up.</p>,
  },
  production: {
    title: 'No weak words to produce',
    body: <p>Free-writing prompts are built around your weak words — none are weak right now.</p>,
  },
  listening: {
    title: 'No sentences to listen to',
    body: <p>Listening drills use real example sentences of your tracked words. Track words from the Dictionary or Reader first.</p>,
  },
  reading: {
    title: 'No passages to read',
    body: <p>Reading comprehension is built from your recent Reader passages (last 3). Paste a passage in the Reader to drill it here.</p>,
  },
  handwriting: {
    title: 'No handwriting cards due',
    body: <p>Add characters to the handwriting track from the Handwriting studio — FSRS schedules them and they appear here when due.</p>,
  },
};

export default function PracticePage() {
  return (
    <React.Suspense fallback={<div className="mx-auto w-full max-w-[980px] px-4 py-8 sm:px-6"><div className="skeleton h-40 w-full rounded-card" /></div>}>
      <PracticeWorkspace />
    </React.Suspense>
  );
}

function PracticeWorkspace() {
  const router = useRouter();
  const sp = useSearchParams();

  const counts = useLiveQuery(async () => practiceCounts(), []);

  const [phase, setPhase] = React.useState<Phase>('launch');
  const [kind, setKind] = React.useState<PracticeKind>('weak-vocab');
  const [focusKeys, setFocusKeys] = React.useState<string[]>([]);
  const [lessonId, setLessonId] = React.useState<string | undefined>(undefined);
  const [origin, setOrigin] = React.useState<PracticeOrigin | undefined>(undefined);
  const [length, setLength] = React.useState<number>(DEFAULT_QUEUE);
  const [queue, setQueue] = React.useState<PracticeItem[]>([]);
  const [session, setSession] = React.useState<PracticeSessionRow | null>(null);
  const [summary, setSummary] = React.useState<PracticeSummary | null>(null);
  const [skipped, setSkipped] = React.useState(0);
  const [building, setBuilding] = React.useState(false);
  const [buildError, setBuildError] = React.useState(false);
  const [finishError, setFinishError] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const deepLinkRan = React.useRef(false);

  // -------------------------------------------------------------------------
  // Session bootstrap
  // -------------------------------------------------------------------------

  const beginSession = React.useCallback(
    async (
      k: PracticeKind,
      opts: { focusKeys?: string[]; lessonId?: string; origin?: PracticeOrigin; length: number },
    ) => {
      setBuilding(true);
      setBuildError(false);
      try {
        const built = await buildPractice(k, {
          length: opts.length,
          focusKeys: opts.focusKeys,
          lessonId: opts.lessonId,
        });
        if (built.items.length === 0) {
          setKind(k);
          setPhase('empty');
          return;
        }
        const row = await startPractice(
          k,
          { length: opts.length, focusKeys: opts.focusKeys, lessonId: opts.lessonId },
          opts.origin,
        );
        setKind(k);
        setFocusKeys(opts.focusKeys ?? []);
        setLessonId(opts.lessonId);
        setOrigin(opts.origin);
        setLength(opts.length);
        setQueue(built.items);
        setSession(row);
        setSummary(null);
        setSkipped(0);
        setFinishError(false);
        setPhase('run');
      } catch (err) {
        console.error('practice build failed', err);
        setKind(k);
        setBuildError(true);
        setPhase('run'); // runner is absent — the error banner below carries retry
      } finally {
        setBuilding(false);
      }
    },
    [],
  );

  // deep link: ?kind=…&keys=…&lessonId=… → immediately start (once). The work
  // is deferred one microtask so the first paint shows the launcher, not a
  // mid-flight transition, and no setState runs synchronously in the effect.
  React.useEffect(() => {
    if (deepLinkRan.current) return;
    deepLinkRan.current = true;
    const link = practiceFromSearchParams(sp);
    if (!link) return;
    void Promise.resolve().then(() =>
      beginSession(link.kind, {
        focusKeys: link.focusKeys,
        lessonId: link.lessonId,
        origin: link.origin,
        length: link.length ?? DEFAULT_QUEUE,
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -------------------------------------------------------------------------
  // Runner callbacks
  // -------------------------------------------------------------------------

  const handleResult = React.useCallback(
    async (item: PracticeItem, correct: boolean, detail: RunnerResult) => {
      if (!session) return;
      try {
        await recordPracticeResult(session.id, item, correct, detail);
      } catch (err) {
        console.error('recordPracticeResult failed', err);
        setNotice('Result NOT saved — the attempt was not recorded. Keep going; nothing was fabricated.');
      }
    },
    [session],
  );

  const handleFinish = React.useCallback(async () => {
    if (!session) return;
    try {
      const s = await finishPractice(session.id);
      setSummary(s);
      setFinishError(false);
    } catch (err) {
      console.error('finishPractice failed', err);
      setFinishError(true);
    }
    setPhase('done');
  }, [session]);

  const retryFinish = React.useCallback(async () => {
    if (!session) return;
    try {
      const s = await finishPractice(session.id);
      setSummary(s);
      setFinishError(false);
    } catch (err) {
      console.error('finishPractice retry failed', err);
      setFinishError(true);
    }
  }, [session]);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  if (phase === 'launch') {
    return (
      <div className="h-full overflow-y-auto">
        {/* v5.5 bilingual page title lockup — 演练 · Targeted Drills */}
        <div className="mx-auto w-full max-w-[980px] px-4 pt-8 sm:px-6">
          <header className="border-b border-hairline pb-5">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div
                  className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: 'var(--accent-gold)' }}
                >
                  Practice · 演练
                </div>
                <div className="mt-2">
                  <HanziChrome hanzi="演练" en="Targeted Drills" size={26} />
                </div>
              </div>
              <PageMotif page="practice" size={44} showLabel={false} />
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">
              Targeted drills seeded only from real learner evidence — every graded item is written to your local
              attempt ledger and mirrored into the audit log. Counts below are live IndexedDB queries, never estimates.
            </p>
          </header>
        </div>
        {buildError && (
          <div className="mx-auto w-full max-w-[980px] px-4 pt-8 sm:px-6">
            <div className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
              <p className="text-[13px] font-semibold text-cinnabar">
                Practice failed to start — the queue could not be built.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void beginSession(kind, { focusKeys, lessonId, origin, length })}
                  disabled={building}
                >
                  Retry
                </Button>
              </div>
            </div>
          </div>
        )}
        <LauncherGrid
          counts={counts}
          onSelect={(k) => {
            setKind(k);
            setFocusKeys([]);
            setLessonId(undefined);
            setOrigin(undefined);
            setBuildError(false);
            setPhase('config');
          }}
        />
        {notice ? <Toast message={notice} onDismiss={() => setNotice(null)} /> : null}
      </div>
    );
  }

  if (phase === 'config') {
    const count = counts?.[kind] ?? null;
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
          <article className="focal-frame rounded-card bg-surface p-2">
            <div className="flex flex-col gap-5 rounded-chip border border-hairline p-5 sm:p-6">
              <div>
                <div className="seal-label text-cinnabar">{PRACTICE_LABELS[kind]}</div>
                <div className="mt-1.5 flex items-baseline gap-3">
                  <span className="font-mono text-[28px] font-medium leading-none text-ink tabular-nums">
                    {count === null ? '…' : count}
                  </span>
                  <span className="text-sm text-ink-2">
                    drills available now · capped at {MAX_QUEUE} per session
                  </span>
                </div>
              </div>

              {focusKeys.length > 0 && (
                <div>
                  <SectionLabel>Focus concepts (from deep link)</SectionLabel>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {focusKeys.map((k) => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1.5 rounded-chip border border-cinnabar/40 bg-cinnabar-soft px-2 py-1 text-[12px] text-ink"
                      >
                        {k.replace(/^(word|character|grammar|tone|passage):/, '')}
                        <button
                          type="button"
                          onClick={() => setFocusKeys((ks) => ks.filter((x) => x !== k))}
                          className="text-ink-3 hover:text-cinnabar"
                          aria-label={`Remove focus ${k}`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[12px] text-ink-3">
                    Removing a chip widens the drill back to all weak material.
                  </p>
                </div>
              )}

              <div>
                <SectionLabel>Session length</SectionLabel>
                <div className="mt-1.5 flex flex-wrap items-center gap-3">
                  <Segmented
                    value={String(length)}
                    onChange={(v) => setLength(Number(v))}
                    options={LENGTH_OPTIONS.map((n) => ({ value: String(n), label: `${n} items` }))}
                  />
                  <span className="text-[12px] text-ink-3">
                    Sessions are user-initiated — the queue builds once when you press start.
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <Button
                  variant="primary"
                  onClick={() => void beginSession(kind, { focusKeys, lessonId, origin, length })}
                  disabled={building}
                >
                  <Play size={14} />
                  {building ? 'Building queue…' : 'Start practice'}
                </Button>
                <Button variant="ghost" onClick={() => setPhase('launch')}>
                  Back to launchers
                </Button>
              </div>
            </div>
          </article>
        </div>
      </div>
    );
  }

  if (phase === 'empty') {
    const guide = EMPTY_GUIDANCE[kind];
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
          <EmptyStateCard title={guide.title}>
            {guide.body}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setPhase('launch')}>
                Back to launchers
              </Button>
              <Button variant="subtle" onClick={() => setPhase('config')}>
                Configure anyway
              </Button>
            </div>
          </EmptyStateCard>
        </div>
      </div>
    );
  }

  if (phase === 'done') {
    return (
      <div className="h-full overflow-y-auto">
        {finishError && (
          <div className="mx-auto w-full max-w-[760px] px-4 pt-8 sm:px-6">
            <div className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
              <p className="text-[13px] font-semibold text-cinnabar">
                The session summary could not be finalized — your results were recorded, only the
                completion flag failed.
              </p>
              <div className="mt-2">
                <Button variant="outline" size="sm" onClick={() => void retryFinish()}>
                  Retry
                </Button>
              </div>
            </div>
          </div>
        )}
        {summary ? (
          <PracticeSummaryView
            summary={summary}
            items={queue}
            skipped={skipped}
            onPracticeAgain={() => void beginSession(kind, { focusKeys, lessonId, origin, length })}
            onBack={() => {
              setPhase('launch');
              router.replace('/practice');
            }}
          />
        ) : (
          <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-6">
            <EmptyStateCard title="Session ended">
              <p>Results were recorded per concept, but the summary is not available yet.</p>
            </EmptyStateCard>
          </div>
        )}
        {notice ? <Toast message={notice} onDismiss={() => setNotice(null)} /> : null}
      </div>
    );
  }

  // phase === 'run'
  if (buildError || !session || queue.length === 0) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
          <div
            className={cn(
              'rounded-card border p-4',
              buildError ? 'border-cinnabar/40 bg-cinnabar-soft' : 'border-hairline bg-surface',
            )}
            role={buildError ? 'alert' : undefined}
          >
            <p className={cn('text-[14px] font-semibold', buildError ? 'text-cinnabar' : 'text-ink')}>
              {buildError ? 'Practice failed to start — the queue could not be built.' : 'This session has no items.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => void beginSession(kind, { focusKeys, lessonId, origin, length })}
                disabled={building}
              >
                {building ? 'Building queue…' : 'Retry'}
              </Button>
              <Button variant="subtle" onClick={() => setPhase('launch')}>
                Back to launchers
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full">
      <PracticeRunner
        title={session.title}
        items={queue}
        onResult={handleResult}
        onSkip={() => setSkipped((s) => s + 1)}
        onFinish={() => void handleFinish()}
        onExit={() => setPhase('launch')}
      />
      {notice ? <Toast message={notice} onDismiss={() => setNotice(null)} /> : null}
    </div>
  );
}
