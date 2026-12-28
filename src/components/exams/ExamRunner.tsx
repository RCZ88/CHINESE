'use client';

/**
 * ExamRunner — LOCK MODE (Stream F).
 *
 * While a run is in progress this view enforces the exam contract:
 *  - Exam Lock banner: dictionary lookups / hover translations / disallowed
 *    pinyin are disabled (renderers are the locked LockedItemView set).
 *  - Transparent integrity meters: tab switches (visibilitychange) and paste
 *    events (input listeners) are counted and persisted on every event.
 *  - Countdown: per-section timer derived by dividing timeLimitMinutes across
 *    sections proportionally to item count (current section big mono, total
 *    small); section end auto-advances; total end finishes the run.
 *  - MC options are shuffled once at run start and the order persisted
 *    (`runtimeOrder`), so grading stays deterministic across reloads.
 *  - Grading per item through the shared gradeExercise engine (ctx.simplify
 *    from buildSimplificationMap, built once). On finish: score, SHA-256
 *    verification hash, per-item attempt rows and a LessonCompleted event.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Lock, Timer as TimerIcon, Loader2, TriangleAlert } from 'lucide-react';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { logEvents } from '@/lib/events/events';
import { recordAttemptOutcome, startStudy, stopStudy } from '@/lib/analytics/effectiveness';
import { verificationHashOf } from '@/lib/certs/renderer';
import type { GradeResult } from '@/lib/lessons/grading';
import type { ExamRunRow } from '@/lib/domain/types';
import { displayedOptions, gradeExamItem, examGradingContext } from './grading';
import { sectionsOf, SECTION_LABELS, pinyinRuleCaption, type ExamItem, type SectionId } from './blueprint';
import { ItemHeader, LockedItemView, EMPTY_ANSWER, type ItemAnswer } from './LockedItemView';
import { Button } from '@/components/ui/button';
import { SealBadge } from '@/components/ui/SealBadge';
import { examToast } from './toast';
import { cn } from '@/lib/utils';

const SECTION_ORDER: SectionId[] = ['listening', 'reading', 'writing', 'tones'];

type Clock = { now: number; totalRemaining: number; sectionRemaining: number; section: SectionId; ledger: Record<string, number> };

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function firstUnanswered(list: ExamItem[]): number {
  const idx = list.findIndex((i) => i.response === undefined);
  return idx === -1 ? Math.max(0, list.length - 1) : idx;
}

/**
 * "Finish & grade" eligibility (UI/UX audit §12 MEDIUM): on the LAST section
 * the user may finish at any time — the exam contract states unanswered items
 * count as incorrect, so blanks in the final section must not lock the runner
 * into Abandon-or-wait-for-the-timer. The phase gate keeps the button inert
 * while a grading flight is already in progress ('finishing').
 */
export function finishEligible(lastSection: boolean, phase: 'run' | 'finishing'): boolean {
  return lastSection && phase === 'run';
}

export function ExamRunner({ initialRun }: { initialRun: ExamRunRow }) {
  const router = useRouter();
  const runId = initialRun.id;
  const limitSec = initialRun.timeLimitMinutes * 60;

  // ----- run-local state (persisted progressively) -------------------------
  const [items, setItems] = React.useState<ExamItem[]>(initialRun.items);
  const [integrity, setIntegrity] = React.useState(initialRun.integrity);
  const [phase, setPhase] = React.useState<'run' | 'finishing'>('run');
  const [cursor, setCursor] = React.useState(() => firstUnanswered(initialRun.items));
  const [draft, setDraft] = React.useState<ItemAnswer>(EMPTY_ANSWER);
  const [verdict, setVerdict] = React.useState<GradeResult | null>(null);
  const [justSubmitted, setJustSubmitted] = React.useState(false);
  const [clock, setClock] = React.useState<Clock | null>(null);
  const [gradingCtx, setGradingCtx] = React.useState<Awaited<ReturnType<typeof examGradingContext>> | null>(null);
  const [confirmAbandon, setConfirmAbandon] = React.useState(false);
  const [finishError, setFinishError] = React.useState<string | null>(null);
  const [prepError, setPrepError] = React.useState<string | null>(null);

  // ----- derived ------------------------------------------------------------
  const sections = React.useMemo(() => sectionsOf(items), [items]);
  const currentSection: SectionId = items[cursor]?.section ?? sections[0];
  const alloc = React.useMemo(() => {
    const total = Math.max(1, items.length);
    const out: Record<string, number> = {};
    for (const s of sections) {
      const n = items.filter((i) => i.section === s).length;
      out[s] = Math.max(30, Math.round((limitSec * n) / total));
    }
    return out;
  }, [items, sections, limitSec]);
  const totalElapsedBefore = Object.values(initialRun.sectionTimes ?? {}).reduce((a, b) => a + b, 0);
  const item = items[cursor];
  const answered = item?.response !== undefined;
  const opts = item ? displayedOptions(item) : null;

  // ----- refs (all mutation happens in effects / handlers, never render) ---
  const initialRunRef = React.useRef(initialRun);
  const integrityRef = React.useRef(integrity);
  const itemsRef = React.useRef(items);
  const phaseRef = React.useRef(phase);
  const handlersRef = React.useRef<{ advance: () => void; finish: (r: 'user' | 'timer' | 'auto') => void }>({
    advance: () => undefined,
    finish: () => undefined,
  });
  const ctxRef = React.useRef<Awaited<ReturnType<typeof examGradingContext>> | null>(null);
  const sectionTimesRef = React.useRef<Record<string, number>>(initialRun.sectionTimes ?? {});
  const startedAtRef = React.useRef(0);
  const tickAccumRef = React.useRef(0);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const advanceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishingRef = React.useRef(false);
  const lastAutoAdvancedRef = React.useRef<SectionId | null>(null);

  // ----- stable handlers ------------------------------------------------------
  const goto = React.useCallback((idx: number) => {
    if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    setCursor(idx);
    setDraft(EMPTY_ANSWER);
    setVerdict(null);
    setJustSubmitted(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, []);

  const finish = React.useCallback(
    async (reason: 'user' | 'timer' | 'auto') => {
      if (phaseRef.current !== 'run' || finishingRef.current) return;
      finishingRef.current = true;
      setFinishError(null);
      setPhase('finishing');
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      try {
        await stopStudy();
        const ctx = ctxRef.current ?? (await examGradingContext());
        // grade every item; unanswered ones are honestly incorrect
        const graded: ExamItem[] = itemsRef.current.map((it) => {
          if (it.correct !== undefined && it.response !== undefined) return it;
          const withResp: ExamItem = it.response === undefined ? { ...it, response: '' } : it;
          const g = gradeExamItem(withResp, ctx);
          return { ...withResp, correct: g?.correct ?? false };
        });
        const score = graded.filter((i) => i.correct).length;
        const of = graded.length;
        const sectionTimes = { ...sectionTimesRef.current };
        const row: ExamRunRow = {
          ...initialRunRef.current,
          items: graded,
          status: 'completed',
          completedAt: Date.now(),
          score,
          of,
          integrity: integrityRef.current,
          sectionTimes,
        };
        row.verificationHash = await verificationHashOf(row);
        await db.examRuns.put(row);
        // evidence stream: one attempt row per item (feeds the weakness engine +
        // effectiveness vectors; no direct mastery mutation — items carry no itemId)
        const attempts = graded.map((it) => ({
          id: ulid(),
          ts: Date.now(),
          dimension: it.dimension,
          kind: 'review' as const,
          correct: it.correct ?? false,
          response: it.response ?? '',
          expected: it.answer,
        }));
        await db.attempts.bulkPut(attempts);
        for (const a of attempts) {
          await recordAttemptOutcome(a.correct, 0);
        }
        await logEvents({ type: 'LessonCompleted', lessonId: `exam:${runId}`, score, of });
        if (reason === 'timer') {
          examToast('Time expired — the run was graded with unanswered items marked incorrect.', 'error');
        }
        // the live query in the page flips to the results view automatically
      } catch (err) {
        // recoverable: back to the active run so the keyboard and dock controls
        // keep working; the persistent banner offers an explicit retry.
        setPhase('run');
        setFinishError(err instanceof Error ? err.message : String(err));
        examToast('Grading failed — nothing was saved. Retry from the banner below.', 'error');
      } finally {
        finishingRef.current = false;
      }
    },
    [runId],
  );

  const advanceSection = React.useCallback(
    (opts: { silent?: boolean } = {}) => {
      const idx = sections.indexOf(currentSection);
      const next = sections[idx + 1];
      if (!next) {
        if (!opts.silent) examToast('This is the last section — finish the exam when ready.', 'info');
        return;
      }
      void db.examRuns.update(runId, { sectionTimes: { ...sectionTimesRef.current } });
      const firstIdx = items.findIndex((i) => i.section === next);
      const unanswered = items.findIndex((i) => i.section === next && i.response === undefined);
      goto(unanswered >= 0 ? unanswered : firstIdx);
      if (!opts.silent) {
        examToast(`Section time over — moved to ${SECTION_LABELS[next]} (unanswered items count as incorrect).`, 'error');
      }
    },
    [sections, currentSection, items, runId, goto],
  );

  const jumpToSection = React.useCallback(
    (s: SectionId) => {
      if (s === currentSection) return;
      const firstIdx = items.findIndex((i) => i.section === s);
      if (firstIdx < 0) return;
      void db.examRuns.update(runId, { sectionTimes: { ...sectionTimesRef.current } });
      const unanswered = items.findIndex((i) => i.section === s && i.response === undefined);
      goto(unanswered >= 0 ? unanswered : firstIdx);
    },
    [items, currentSection, runId, goto],
  );

  const nextItem = React.useCallback(() => {
    if (cursor + 1 < items.length) {
      const next = cursor + 1;
      if (items[next].section === items[cursor].section) {
        goto(next);
      } else {
        advanceSection({ silent: true });
      }
    } else {
      void finish('auto');
    }
  }, [cursor, items, advanceSection, finish, goto]);

  const bumpIntegrity = React.useCallback(
    async (key: 'tabSwitches' | 'pasteEvents') => {
      const next = { ...integrityRef.current, [key]: (integrityRef.current[key] ?? 0) + 1 };
      integrityRef.current = next;
      setIntegrity(next);
      await db.examRuns.update(runId, { integrity: next });
    },
    [runId],
  );

  const currentResponseString = React.useCallback(() => {
    if (!item) return '';
    switch (item.kind) {
      case 'mcq':
      case 'listening':
        return draft.selected !== null && opts ? (opts[draft.selected] ?? '') : '';
      case 'sentence-order':
        return draft.order.join(' ');
      default:
        return draft.text;
    }
  }, [item, draft, opts]);

  const submit = React.useCallback(async () => {
    if (!item || answered || phase !== 'run') return;
    const response = currentResponseString();
    const isEmpty =
      item.kind === 'sentence-order'
        ? draft.order.length === 0
        : item.kind === 'mcq' || item.kind === 'listening'
          ? draft.selected === null
          : !draft.text.trim();
    if (isEmpty) {
      examToast('Give an answer first — unanswered items are marked incorrect only at section end.', 'error');
      return;
    }
    try {
      const ctx = ctxRef.current ?? (await examGradingContext());
      const withResponse: ExamItem = { ...item, response };
      const grade = gradeExamItem(withResponse, ctx);
      const correct = grade?.correct ?? false;
      const next = items.map((it, i) => (i === cursor ? { ...it, response, correct } : it));
      setItems(next);
      setVerdict(grade);
      setJustSubmitted(true);
      await db.examRuns.update(runId, { items: next });
    } catch (err) {
      // the verdict UI (when shown) stays local-only — the response was never
      // persisted. Re-submit if the item is still unanswered, or finish the
      // run: finish() re-grades from local state and persists everything.
      examToast(`Answer not saved — it was not recorded. ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [item, answered, phase, currentResponseString, draft, items, cursor, runId]);

  const abandon = React.useCallback(
    async () => {
      try {
        await stopStudy();
        await db.examRuns.update(runId, {
          status: 'aborted',
          integrity: integrityRef.current,
          sectionTimes: { ...sectionTimesRef.current },
        });
        examToast('Run abandoned — it stays in the list with its integrity record; no score was recorded.', 'info');
        router.push('/exams');
      } catch (err) {
        // stay on the page — the run is untouched and abandon can be retried
        examToast(`Abandon failed — the run is still active. ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [runId, router],
  );

  // ----- ref sync effects (declared before consumers) ----------------------
  React.useEffect(() => {
    integrityRef.current = integrity;
  }, [integrity]);
  React.useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  React.useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  React.useEffect(() => {
    handlersRef.current = { advance: () => advanceSection({ silent: false }), finish };
  });

  // ----- prepare run: section order + runtime shuffles + grading context ---
  // Factored out of the mount effect so the failure banner's Retry can
  // re-run it; errors surface in the UI instead of being swallowed.
  const prepare = React.useCallback(
    async () => {
      setPrepError(null);
      const initial = initialRunRef.current;
      const prepared = prepareItems(initial.items);
      if (prepared.changed) {
        await db.examRuns.update(runId, { items: prepared.items });
        setItems(prepared.items);
      }
      if (initial.sectionTimes === undefined) {
        await db.examRuns.update(runId, { sectionTimes: {} });
      }
      ctxRef.current = await examGradingContext();
      setGradingCtx(ctxRef.current);
    },
    [runId],
  );

  React.useEffect(() => {
    let alive = true;
    startedAtRef.current = Date.now();
    prepare().catch((err: unknown) => {
      if (!alive) return;
      setPrepError(err instanceof Error ? err.message : String(err));
    });
    void startStudy('exam');
    return () => {
      alive = false;
      void stopStudy();
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    };
  }, [runId, prepare]);

  // ----- the 1s clock: ledger + remaining-time state ------------------------
  React.useEffect(() => {
    const tick = () => {
      const now = Date.now();
      const totalRemaining = startedAtRef.current + (limitSec - totalElapsedBefore) * 1000 - now;
      const elapsedNow = sectionTimesRef.current[currentSection] ?? 0;
      const sectionRemaining = (alloc[currentSection] - elapsedNow) * 1000;
      setClock({ now, totalRemaining, sectionRemaining, section: currentSection, ledger: { ...sectionTimesRef.current } });
      // attribute the second to the active section + persist every 15 ticks
      sectionTimesRef.current[currentSection] = elapsedNow + 1;
      tickAccumRef.current += 1;
      if (tickAccumRef.current >= 15) {
        tickAccumRef.current = 0;
        void db.examRuns.update(runId, { sectionTimes: { ...sectionTimesRef.current } });
      }
    };
    const first = setTimeout(tick, 50);
    const interval = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [currentSection, runId, alloc, limitSec, totalElapsedBefore]);

  // timer-driven transitions: section end auto-advance / total end finishes.
  // Guarded by clock.section === currentSection: a clock computed for a
  // previous section must not trigger another advance (cascade prevention).
  React.useEffect(() => {
    if (clock === null || phase !== 'run') return;
    if (clock.totalRemaining <= 0) {
      void handlersRef.current.finish('timer');
      return;
    }
    if (clock.section !== currentSection) return;
    if (
      clock.sectionRemaining <= 0 &&
      sections.indexOf(currentSection) < sections.length - 1 &&
      lastAutoAdvancedRef.current !== currentSection
    ) {
      lastAutoAdvancedRef.current = currentSection;
      handlersRef.current.advance();
    }
  }, [clock, phase, sections, currentSection]);

  // stale run (clock already exhausted before this mount) — grade honestly
  React.useEffect(() => {
    const initial = initialRunRef.current;
    const elapsed = Object.values(initial.sectionTimes ?? {}).reduce((a, b) => a + b, 0);
    if (elapsed >= initial.timeLimitMinutes * 60) {
      void handlersRef.current.finish('timer');
    }
  }, []);

  // auto-advance 2.4s after a submit (cleaned up on unmount / navigation)
  React.useEffect(() => {
    if (!justSubmitted) return;
    const t = setTimeout(() => {
      setJustSubmitted(false);
      nextItem();
    }, 2400);
    advanceTimerRef.current = t;
    return () => clearTimeout(t);
  }, [justSubmitted, nextItem]);

  // integrity: tab switches via visibilitychange (persisted per event)
  React.useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') void bumpIntegrity('tabSwitches');
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [bumpIntegrity]);

  // ----- keyboard: 1-4 options, Enter submit/next, N next section -------------
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (typing) return;
      if (phase !== 'run') return;
      if (/^[1-9]$/.test(e.key) && (item?.kind === 'mcq' || item?.kind === 'listening') && !answered && opts) {
        const idx = Number(e.key) - 1;
        if (idx < opts.length) setDraft((d) => ({ ...d, selected: idx }));
        return;
      }
      if (e.key === 'Enter') {
        if (!answered) void submit();
        else if (justSubmitted) {
          setJustSubmitted(false);
          nextItem();
        }
        return;
      }
      if (e.key === 'n' || e.key === 'N') {
        advanceSection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // abandon confirm timeout
  React.useEffect(() => {
    if (!confirmAbandon) return;
    const t = setTimeout(() => setConfirmAbandon(false), 3000);
    return () => clearTimeout(t);
  }, [confirmAbandon]);

  if (!item) return null;

  const shownVerdict: GradeResult | null = verdict ?? (answered ? gradeExamItem(item, gradingCtx ?? undefined) : null);
  const answeredCount = items.filter((i) => i.response !== undefined).length;
  const lastSection = sections.indexOf(currentSection) === sections.length - 1;

  return (
    <div className="flex h-full flex-col" data-exam-lock="active">
      {/* Exam Lock banner — cinnabar-tinted strip (≤5% of the viewport) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-hairline bg-cinnabar-soft px-4 py-2">
        <div className="flex min-w-0 items-center gap-2 text-cinnabar">
          <Lock size={13} className="shrink-0" />
          <span className="truncate text-[12px] font-semibold">
            Exam Lock active — dictionary lookups, hover translations and disallowed pinyin are disabled.
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <SealBadge tone="cinnabar" mono title="tab switches counted via visibilitychange (transparent, persisted)">
            tabs {integrity.tabSwitches}
          </SealBadge>
          <SealBadge tone="cinnabar" mono title="paste events counted on inputs (transparent, persisted)">
            paste {integrity.pasteEvents}
          </SealBadge>
          <div className="flex items-center gap-1.5" title={`Section ${SECTION_LABELS[currentSection]} · allocated ${fmt(alloc[currentSection] * 1000)}`}>
            <TimerIcon size={13} className="text-cinnabar" />
            <span className="font-mono text-[18px] font-semibold leading-none text-cinnabar">
              {clock === null || clock.section !== currentSection ? '--:--' : fmt(clock.sectionRemaining)}
            </span>
            <span className="font-mono text-[11px] text-ink-3">{clock === null ? '--:--' : fmt(clock.totalRemaining)}</span>
          </div>
        </div>
      </div>

      {/* header row: title + sections */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline bg-surface px-4 py-2">
        <div className="min-w-0">
          <div className="truncate text-[14px] font-semibold text-ink">{initialRun.title}</div>
          <div className="font-mono text-[10px] text-ink-3">
            {answeredCount}/{items.length} answered · {initialRun.timeLimitMinutes} min · pinyin: {pinyinRuleCaption(initialRun.pinyinRule)}
          </div>
        </div>
        <nav className="ml-auto flex flex-wrap gap-1" aria-label="Exam sections">
          {sections.map((s) => {
            const secItems = items.filter((i) => i.section === s);
            const done = secItems.filter((i) => i.response !== undefined).length;
            const active = s === currentSection;
            const sElapsed = clock?.ledger[s] ?? 0;
            return (
              <button
                key={s}
                onClick={() => jumpToSection(s)}
                className={cn(
                  'flex items-center gap-1.5 rounded-card border px-2 py-1 text-[11px] state-change',
                  active ? 'border-strong bg-subtle font-semibold text-ink' : 'border-hairline bg-surface text-ink-2 hover:border-strong',
                )}
                title={`Section time ${fmt(alloc[s] * 1000)} · ${done}/${secItems.length} answered${sElapsed >= alloc[s] ? ' · time over' : ''}`}
              >
                <span className={cn(active && 'text-cinnabar')}>{SECTION_LABELS[s]}</span>
                <span className="font-mono text-[10px] text-ink-3">
                  {done}/{secItems.length}
                </span>
                {active && clock !== null && clock.section === currentSection && (
                  <span className="font-mono text-[10px] text-cinnabar">{fmt(clock.sectionRemaining)}</span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* preparation failure — persistent banner with retry (never swallowed) */}
      {prepError !== null && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-cinnabar/40 bg-cinnabar-soft px-4 py-2"
          role="alert"
        >
          <TriangleAlert size={13} className="shrink-0 text-cinnabar" />
          <span className="text-[12px] font-semibold text-cinnabar">Exam preparation failed — grading is unavailable.</span>
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-cinnabar">{prepError}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void prepare()}
            title="Re-run preparation — persist section order and rebuild the grading context"
          >
            Retry preparation
          </Button>
        </div>
      )}

      {/* scrollable item stage */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto max-w-[720px]">
          <div className="focal-frame bg-surface p-4 sm:p-6">
            <div className="flex items-center gap-2">
              <ItemHeader item={item} />
              <span className="ml-auto font-mono text-[11px] text-ink-3">
                item {cursor + 1}/{items.length} · {SECTION_LABELS[currentSection]}
              </span>
            </div>
            <LockedItemView
              item={item}
              options={opts}
              rule={initialRun.pinyinRule}
              value={answered ? answeredValue(item) : draft}
              onChange={setDraft}
              submitted={answered}
              onPaste={() => void bumpIntegrity('pasteEvents')}
              onSubmit={() => void submit()}
            />
            {shownVerdict && (
              <div
                className={cn(
                  'mt-4 rounded-card border p-3',
                  shownVerdict.correct ? 'border-jade/40 bg-jade-soft' : 'border-cinnabar/40 bg-cinnabar-soft',
                )}
                role="status"
              >
                <div className={cn('text-[13px] font-semibold', shownVerdict.correct ? 'text-jade' : 'text-cinnabar')}>
                  {shownVerdict.correct ? 'Correct.' : shownVerdict.verdict}
                </div>
                <div className="mt-1 text-[12px] leading-relaxed text-ink-2">{shownVerdict.explanation}</div>
                <div className="mt-1 font-mono text-[11px] text-ink-3">your answer: {shownVerdict.response || '(blank)'}</div>
                {justSubmitted && <div className="mt-1 text-[11px] text-ink-3">auto-advancing — press Enter to move on now</div>}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* grading failure — persistent banner; retry re-runs finish() */}
      {finishError !== null && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-cinnabar/40 bg-cinnabar-soft px-4 py-2"
          role="alert"
        >
          <TriangleAlert size={13} className="shrink-0 text-cinnabar" />
          <span className="text-[12px] font-semibold text-cinnabar">Finishing failed — the run was not graded or saved.</span>
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-cinnabar">{finishError}</span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void finish('user')}
            title="Re-run grading and save — unanswered items still count as incorrect"
          >
            Retry grading
          </Button>
        </div>
      )}

      {/* bottom dock */}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-hairline bg-surface px-4 py-2.5">
        <div className="hidden items-center gap-1.5 sm:flex">
          <span className="keycap">1</span>
          <span className="keycap">4</span>
          <span className="text-[11px] text-ink-3">options</span>
          <span className="keycap ml-1.5">↵</span>
          <span className="text-[11px] text-ink-3">submit</span>
          <span className="keycap ml-1.5">N</span>
          <span className="text-[11px] text-ink-3">next section</span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!confirmAbandon) {
                setConfirmAbandon(true);
                return;
              }
              void abandon();
            }}
            className="text-ink-3"
            title="Abandon — no score recorded, integrity kept"
          >
            {confirmAbandon ? 'Confirm abandon?' : 'Abandon'}
          </Button>
          {!lastSection && (
            <Button variant="outline" size="sm" onClick={() => advanceSection()} title="Skip to the next section — unanswered items count as incorrect">
              Next section <span className="keycap ml-1">N</span>
            </Button>
          )}
          {finishEligible(lastSection, phase) && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void finish('user')}
              title="Finish now — unanswered items are graded as incorrect"
            >
              Finish &amp; grade
            </Button>
          )}
          {phase === 'run' && !answered && (
            <Button variant="primary" size="sm" onClick={() => void submit()}>
              Submit <span className="keycap ml-1">↵</span>
            </Button>
          )}
          {phase === 'run' && answered && !justSubmitted && (
            <Button variant="outline" size="sm" onClick={nextItem}>
              Continue →
            </Button>
          )}
          {phase === 'finishing' && (
            <span className="flex items-center gap-2 text-[12px] text-ink-2">
              <Loader2 size={13} className="animate-spin" /> grading…
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Reconstruct the stored answer for read-only rendering of answered items. */
function answeredValue(item: ExamItem): ItemAnswer {
  const opts = displayedOptions(item);
  switch (item.kind) {
    case 'mcq':
    case 'listening': {
      const idx = opts ? opts.indexOf(item.response ?? '') : -1;
      return { selected: idx >= 0 ? idx : null, text: item.response ?? '', order: [] };
    }
    case 'sentence-order':
      return { selected: null, text: item.response ?? '', order: (item.response ?? '').split(' ').filter(Boolean) };
    default:
      return { selected: null, text: item.response ?? '', order: [] };
  }
}

/** Shuffle MC options once (persisted as runtimeOrder) + group items by section. */
function prepareItems(list: ExamItem[]): { items: ExamItem[]; changed: boolean } {
  let changed = false;
  const grouped: ExamItem[] = [];
  for (const s of SECTION_ORDER) {
    grouped.push(...list.filter((i) => i.section === s));
  }
  if (grouped.length !== list.length) grouped.push(...list.filter((i) => !SECTION_ORDER.includes(i.section)));
  if (grouped.some((i, idx) => i.id !== list[idx]?.id)) changed = true;
  const items = grouped.map((item) => {
    if ((item.kind === 'mcq' || item.kind === 'listening') && item.options?.length && !item.runtimeOrder?.length) {
      const n = item.options.length;
      const order = [...Array(n).keys()];
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      changed = true;
      return { ...item, runtimeOrder: order };
    }
    return item;
  });
  return { items, changed };
}
