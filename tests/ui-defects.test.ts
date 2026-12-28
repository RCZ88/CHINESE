/**
 * Stream E — UI defect elimination: focused unit tests of the fixed LOGIC
 * (pure helpers + the useAsyncAction engine; no browser/renderer needed —
 * @testing-library is not installed, so component render tests are skipped
 * per the stream brief).
 *
 *  1. useAsyncAction engine (runGuardedAction / asyncActionReset) — the
 *     busy/error/reset contract that eliminates the fire-and-forget class:
 *     rejections are caught and routed to state (never an unhandled promise
 *     rejection), onError/toast callbacks fire, single-flight blocks a
 *     double-run, and reset never clears an in-flight busy flag.
 *  2. reviewDockAction (review/page.tsx, audit §4 HIGH) — a failed exercise
 *     build renders recovery actions in the dock instead of the historical
 *     dead end (a lone disabled Submit + no rating bar).
 *  3. finishEligible (ExamRunner, audit §12 MEDIUM) — on the last section the
 *     user may finish with unanswered items (blanks are graded incorrect per
 *     the stated contract), but not mid-exam and not while grading is running.
 *  4. freeWritingCharCount / freeWritingSubmitReady (ExerciseRunner, audit §5
 *     LOW) — Submit is gated on the trimmed, code-point-aware char count.
 */
import { describe, it, expect } from 'vitest';
import {
  ASYNC_ACTION_IDLE,
  asyncActionReset,
  runGuardedAction,
  type AsyncActionState,
} from '@/components/ui/useAsyncAction';
import { reviewDockAction } from '@/app/(app)/review/page';
import { finishEligible } from '@/components/exams/ExamRunner';
import { freeWritingCharCount, freeWritingSubmitReady } from '@/components/learn/blocks/ExerciseRunner';

/** Engine harness: records every state transition in order, mirrors busy. */
function makeIo(opts: { onError?: (e: unknown) => void; toast?: (m: string) => void; message?: string } = {}) {
  let busy = false;
  const states: AsyncActionState[] = [];
  return {
    io: {
      isBusy: () => busy,
      setState: (next: AsyncActionState) => {
        busy = next.busy;
        states.push(next);
      },
      ...opts,
    },
    states,
    isBusy: () => busy,
  };
}

describe('useAsyncAction engine (runGuardedAction)', () => {
  it('sets busy for the whole flight and always clears it on success (never stuck busy)', async () => {
    const h = makeIo();
    const busyDuringFlight: boolean[] = [];
    const ok = await runGuardedAction(
      async () => {
        busyDuringFlight.push(h.isBusy());
      },
      [],
      h.io,
    );
    expect(ok).toBe(true);
    expect(busyDuringFlight).toEqual([true]); // busy DURING the flight
    expect(h.states).toEqual([
      { busy: true, error: null }, // start
      { busy: false, error: null }, // settled
    ]);
    expect(h.isBusy()).toBe(false);
  });

  it('catches the rejection: run resolves (no unhandled promise) and error state carries the message', async () => {
    const h = makeIo();
    const ok = await runGuardedAction(
      async () => {
        throw new Error('QuotaExceededError: db full');
      },
      [],
      h.io,
    );
    expect(ok).toBe(false); // resolved — the rejection never propagates to the caller
    expect(h.states).toEqual([
      { busy: true, error: null },
      { busy: false, error: 'QuotaExceededError: db full' },
    ]);
  });

  it('forwards arguments to the wrapped action and calls onError with the original error object', async () => {
    const seen: { args?: unknown[]; err?: unknown }[] = [];
    const boom = Object.assign(new Error('db locked'), { code: 'LOCKED' });
    const h = makeIo({ onError: (err) => seen.push({ err }) });
    const ok = await runGuardedAction(
      async (a: string, b: number) => {
        seen.push({ args: [a, b] });
        throw boom;
      },
      ['卡片', 2] as [string, number],
      h.io,
    );
    expect(ok).toBe(false);
    expect(seen[0]).toEqual({ args: ['卡片', 2] });
    expect(seen[1].err).toBe(boom); // identity — callbacks get the real error
  });

  it('pushes an honest "message — error" toast, with the default prefix when none is given', async () => {
    const toasts: string[] = [];
    const withPrefix = makeIo({ toast: (m) => toasts.push(m), message: 'Save failed' });
    await runGuardedAction(async () => Promise.reject(new Error('network gone')), [], withPrefix.io);
    const defaultPrefix = makeIo({ toast: (m) => toasts.push(m) });
    await runGuardedAction(async () => Promise.reject(new Error('x')), [], defaultPrefix.io);
    expect(toasts).toEqual(['Save failed — network gone', 'Action failed — x']);
  });

  it('single-flight: a second run while busy is a no-op — the action runs exactly once (no double-apply)', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const h = makeIo();
    const first = runGuardedAction(
      async () => {
        calls += 1;
        await gate;
      },
      [],
      h.io,
    );
    const second = runGuardedAction(
      async () => {
        calls += 1;
      },
      [],
      h.io,
    );
    expect(await second).toBe(false); // ignored while the first flight is busy
    release();
    expect(await first).toBe(true);
    expect(calls).toBe(1);
  });

  it('stringifies non-Error rejections instead of crashing the catch path', async () => {
    const h = makeIo();
    const ok = await runGuardedAction(async () => Promise.reject('raw string failure'), [], h.io);
    expect(ok).toBe(false);
    expect(h.states[1]).toEqual({ busy: false, error: 'raw string failure' });
  });
});

describe('asyncActionReset (reset semantics)', () => {
  it('clears a stale error but never clears an in-flight busy flag', () => {
    expect(asyncActionReset({ busy: true, error: 'boom' })).toEqual({ busy: true, error: null });
    expect(asyncActionReset({ busy: false, error: 'boom' })).toEqual(ASYNC_ACTION_IDLE);
  });
});

describe('reviewDockAction (audit §4 HIGH — the dock can never dead-end)', () => {
  it('a failed exercise build renders recovery actions — not the lone disabled Submit', () => {
    expect(reviewDockAction('error', false)).toBe('recovery');
    // even mid-card (a stale submitted flag) the error state wins — recovery first
    expect(reviewDockAction('error', true)).toBe('recovery');
  });

  it('the FSRS rating bar appears only after an answer was submitted on a ready exercise', () => {
    expect(reviewDockAction('ready', false)).toBe('submit');
    expect(reviewDockAction('ready', true)).toBe('rate');
  });

  it('while the exercise is still building the dock shows the (canSubmit-gated) submit row', () => {
    expect(reviewDockAction('loading', false)).toBe('submit');
  });
});

describe('finishEligible (audit §12 — finish with blanks)', () => {
  it('last section + unanswered items → finish is allowed (blanks graded incorrect per the contract)', () => {
    expect(finishEligible(true, 'run')).toBe(true);
  });

  it('mid-exam (not on the last section) → no finish, only Next section / timer', () => {
    expect(finishEligible(false, 'run')).toBe(false);
  });

  it('never offered while a grading flight is in progress', () => {
    expect(finishEligible(true, 'finishing')).toBe(false);
    expect(finishEligible(false, 'finishing')).toBe(false);
  });
});

describe('free-writing submit gating (audit §5 LOW)', () => {
  it('Submit is disabled below minChars and enabled at/above it (the 0/30 case from the audit)', () => {
    expect(freeWritingSubmitReady('', 30)).toBe(false);
    expect(freeWritingSubmitReady('我在学中文', 30)).toBe(false); // 5 chars < 30
    const thirty = '我'.repeat(30);
    expect(freeWritingSubmitReady(thirty, 30)).toBe(true);
    expect(freeWritingSubmitReady(thirty + '一', 30)).toBe(true);
  });

  it('surrounding whitespace never counts toward the minimum', () => {
    const ten = '我'.repeat(10);
    expect(freeWritingSubmitReady(`   ${ten}  `, 30)).toBe(false);
    expect(freeWritingSubmitReady(`   ${'我'.repeat(30)}  `, 30)).toBe(true);
    expect(freeWritingSubmitReady(' '.repeat(40), 30)).toBe(false); // whitespace-only is not an answer
  });

  it('counts code points, not UTF-16 units (CJK Extension B chars count as one)', () => {
    expect(freeWritingCharCount('𠀇')).toBe(1); // U+20007 — .length would report 2
    expect(freeWritingSubmitReady('𠀇'.repeat(30), 30)).toBe(true);
  });
});
