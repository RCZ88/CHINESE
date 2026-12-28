'use client';

/**
 * useAsyncAction — the shared guard that eliminates the fire-and-forget class
 * (UI/UX audit global pattern: `void fn()` / bare `async onClick` with no
 * try/catch, so an IndexedDB/network rejection became an unhandled promise
 * rejection with zero user feedback).
 *
 * Contract:
 *  - `run(...args)` never rejects: the wrapped fn's rejection is caught and
 *    routed into `error` state (+ optional onError callback + optional toast).
 *    `run` resolves `true` on success and `false` on failure/ignored-flight, so
 *    callers can branch without try/catch of their own.
 *  - `busy` is true exactly while a flight is in progress, and a second `run`
 *    while busy is a no-op (single-flight — prevents double-apply).
 *  - `reset()` clears a stale `error` but NEVER clears `busy` — an in-flight
 *    action owns the busy flag until it settles.
 *
 * The state machine lives in `runGuardedAction` / `asyncActionReset`, which are
 * framework-free on purpose so the busy/error contract is unit-testable in
 * Node without a React renderer.
 */
import * as React from 'react';

export type AsyncActionState = { busy: boolean; error: string | null };

export const ASYNC_ACTION_IDLE: AsyncActionState = { busy: false, error: null };

export type AsyncActionOptions = {
  /** Called with the caught error after `error` state has been set. */
  onError?: (err: unknown) => void;
  /**
   * When provided, failures also push a toast: "`message` — <error>".
   * Pass the workspace's toast function, e.g. `(m) => examToast(m, 'error')`
   * or the learn `useToast()` push. Absent → state-only feedback.
   */
  toast?: (message: string) => void;
  /** Toast prefix — defaults to "Action failed". */
  message?: string;
};

/**
 * Framework-free engine behind `useAsyncAction`.
 *
 * @param fn        the async action to guard
 * @param args      arguments forwarded to `fn`
 * @param io        state access — `isBusy` is the single-flight source of
 *                  truth (a ref in the hook, a plain flag in tests), and
 *                  `setState` receives every transition in order
 *                  ({busy:true,error:null} → {busy:false,…}) so a stuck-busy
 *                  can never happen: both settle paths run through it.
 */
export async function runGuardedAction<TArgs extends unknown[] = []>(
  fn: (...args: TArgs) => Promise<void>,
  args: TArgs,
  io: {
    isBusy: () => boolean;
    setState: (next: AsyncActionState) => void;
  } & AsyncActionOptions,
): Promise<boolean> {
  if (io.isBusy()) return false; // single-flight: never double-apply
  io.setState({ busy: true, error: null });
  try {
    await fn(...args);
    io.setState({ busy: false, error: null });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.setState({ busy: false, error: message });
    io.onError?.(err);
    io.toast?.(`${io.message ?? 'Action failed'} — ${message}`);
    return false;
  }
}

/** Reset transition: clears the error, keeps an in-flight busy flag intact. */
export function asyncActionReset(state: AsyncActionState): AsyncActionState {
  return { busy: state.busy, error: null };
}

/**
 * Wrap an async action so its failure is always observable.
 *
 * ```tsx
 * const save = useAsyncAction(saveToDb, {
 *   message: 'Save failed',
 *   toast: useToast(),
 * });
 * <Button disabled={save.busy} onClick={() => void save.run()}>Save</Button>
 * {save.error && <p role="alert">{save.error}</p>}
 * ```
 */
export function useAsyncAction<TArgs extends unknown[] = []>(
  fn: (...args: TArgs) => Promise<void>,
  opts: AsyncActionOptions = {},
) {
  const [state, setState] = React.useState<AsyncActionState>(ASYNC_ACTION_IDLE);

  // busy mirror: synchronous single-flight source of truth (the state update
  // is async-batched; two rapid clicks must not start two flights)
  const busyRef = React.useRef(false);
  const fnRef = React.useRef(fn);
  const optsRef = React.useRef(opts);
  React.useEffect(() => {
    fnRef.current = fn;
    optsRef.current = opts;
  });

  const commit = React.useCallback((next: AsyncActionState) => {
    busyRef.current = next.busy;
    setState(next);
  }, []);

  const run = React.useCallback(
    (...args: TArgs) =>
      runGuardedAction((...a: TArgs) => fnRef.current(...a), args, {
        isBusy: () => busyRef.current,
        setState: commit,
        onError: optsRef.current.onError,
        toast: optsRef.current.toast,
        message: optsRef.current.message,
      }),
    [commit],
  );

  const reset = React.useCallback(() => {
    setState((s) => asyncActionReset(s));
  }, []);

  return { run, busy: state.busy, error: state.error, reset };
}
