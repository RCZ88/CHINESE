/**
 * HANZI LAB — primary recognizer provider: hanzi_lookup WASM (refinement §1).
 *
 * Talks to public/workers/hanzi-recognizer.worker.js, which loads the vendored
 * unmodified gugray/hanzi_lookup build (LGPL-3.0 / Arphic data — see
 * public/vendor/hanzi-lookup/README.md). The worker keeps the UI thread free.
 *
 * Candidate mapping (documented calibration, see tests/hw-input.test.ts):
 *  - hanzi_lookup returns [{hanzi, score}] sorted by score DESC — score is a
 *    "matched substroke weight" (higher = better), typically ~0.3 per matched
 *    substroke.
 *  - `confidence` is derived from the RELATIVE margin between the top two
 *    scores (margin = (s1 − s2)/s1) through a logistic — mirrors the
 *    discipline of the geometric matcher v2 (margin-based uncertainty):
 *        margin 0.72 (一 vs 丶)      → confidence ≈ 1.00
 *        margin 0.27 (三 vs 士)      → confidence ≈ 0.88
 *        margin 0.22 (二 vs 亠)      → confidence ≈ 0.80
 *        margin 0.02 (人 vs 入 tie)  → confidence ≈ 0.30  → uncertain ✓
 *  - a single returned candidate gets a moderate 0.75 (no margin exists).
 *  - `uncertain` = margin < 0.10 OR confidence < 0.45 OR the absolute match
 *    is too weak for the ink given (s1 < 0.25 × strokeCount).
 *  - strokeCount comes from the local mmah stroke-count index (the wasm
 *    result does not carry it) and is optional until that index loads.
 */

import type { HwCandidate } from '@/lib/hw-recognizer';
import { decimateForRecognizer, toRecognitionSpace, type RawPoint } from '@/lib/hw/hw-input';

export const WORKER_PATH = '/workers/hanzi-recognizer.worker.js';
export const WASM_PROVIDER_ID = 'wasm-hanzi-lookup' as const;

/** Logistic on the relative margin: anchors f(0.02)≈0.30, f(0.22)≈0.80, f(0.5)≈1.00. */
const MARGIN_K = 0.09;
const MARGIN_C = 0.096;
/** Weak-margin flag threshold. */
export const WEAK_MARGIN = 0.1;
/** Confidence floor for flagging. */
export const LOW_CONFIDENCE = 0.45;
/** Absolute score floor per drawn stroke before the match is "too weak". */
export const WEAK_SCORE_PER_STROKE = 0.25;

export type WasmProviderStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** Single-candidate confidence (no margin can exist). */
export const SOLO_CONFIDENCE = 0.75;

export function marginToConfidence(margin: number): number {
  return 1 / (1 + Math.exp(-(margin - MARGIN_C) / MARGIN_K));
}

/** Pure mapping from raw hanzi_lookup matches to the shared candidate shape. */
export function mapWasmMatches(
  matches: { hanzi: string; score: number }[],
  strokeCountOf: (char: string) => number | undefined,
  drawnStrokeCount: number,
): HwCandidate[] {
  const out: HwCandidate[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const next = matches[i + 1];
    const margin = next ? Math.max(0, (m.score - next.score) / Math.max(m.score, 1e-6)) : undefined;
    const confidence = margin === undefined ? SOLO_CONFIDENCE : marginToConfidence(margin);
    const strokeCount = strokeCountOf(m.hanzi);
    const weakMargin = margin !== undefined && margin < WEAK_MARGIN;
    const weakMatch = m.score < WEAK_SCORE_PER_STROKE * Math.max(1, drawnStrokeCount);
    const uncertain = weakMargin || confidence < LOW_CONFIDENCE || weakMatch;
    const cand: HwCandidate = {
      char: m.hanzi,
      // NOTE: hw-recognizer semantics are "lower = better"; the wasm score is
      // "higher = better". We keep the raw wasm score here but rank is already
      // descending; consumers that sort must use `rank`.
      score: m.score,
      strokeCount: strokeCount ?? 0,
      rank: i,
      confidence,
      provider: WASM_PROVIDER_ID,
      uncertain,
    };
    if (margin !== undefined) cand.margin = margin;
    if (strokeCount === undefined) cand.strokeCountMissing = true;
    out.push(cand);
  }
  return out;
}

type Pending = { resolve: (m: { hanzi: string; score: number }[]) => void; reject: (e: Error) => void };

/**
 * Client for the recognizer worker. One instance per app session; obtains
 * candidates by posting strokes (already in canvas space — normalization to
 * the u8 universe happens here via toRecognitionSpace).
 */
export class HanziLookupWasmProvider {
  readonly id = WASM_PROVIDER_ID;
  private worker: Worker | null = null;
  private status: WasmProviderStatus = 'idle';
  private seq = 0;
  private pending = new Map<number, Pending>();
  private initPromise: Promise<void> | null = null;
  private initError: string | null = null;
  private listeners = new Set<() => void>();

  /** Progress/ failure observable for the UI (status line + recovery). */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  getStatus(): WasmProviderStatus {
    return this.status;
  }

  getInitError(): string | null {
    return this.initError;
  }

  /** Start loading the module. Never rejects; failures land in status. */
  init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = new Promise<void>((resolve) => {
      if (typeof window === 'undefined' || typeof Worker === 'undefined') {
        this.status = 'failed';
        this.initError = 'Web Workers are unavailable in this environment.';
        resolve();
        this.emit();
        return;
      }
      this.status = 'loading';
      this.emit();
      let worker: Worker;
      try {
        worker = new Worker(WORKER_PATH);
      } catch (err) {
        this.status = 'failed';
        this.initError = `Could not start the recognizer worker: ${String(err)}`;
        resolve();
        this.emit();
        return;
      }
      this.worker = worker;
      const timeout = window.setTimeout(() => {
        if (this.status === 'loading') {
          this.status = 'failed';
          this.initError = 'The recognizer module took too long to load (15 s).';
          try {
            worker.terminate();
          } catch {
            /* already gone */
          }
          resolve();
          this.emit();
        }
      }, 15000);
      worker.onmessage = (e: MessageEvent) => {
        const data = e.data || {};
        if (data.type === 'ready') {
          window.clearTimeout(timeout);
          this.status = 'ready';
          resolve();
          this.emit();
        } else if (data.type === 'init-error') {
          window.clearTimeout(timeout);
          this.status = 'failed';
          this.initError = String(data.message);
          resolve();
          this.emit();
        } else if (data.type === 'result' && this.pending.has(data.seq)) {
          const p = this.pending.get(data.seq)!;
          this.pending.delete(data.seq);
          p.resolve(data.matches as { hanzi: string; score: number }[]);
        } else if (data.type === 'error' && this.pending.has(data.seq)) {
          const p = this.pending.get(data.seq)!;
          this.pending.delete(data.seq);
          p.reject(new Error(String(data.message)));
        }
      };
      worker.onerror = () => {
        if (this.status === 'loading') {
          window.clearTimeout(timeout);
          this.status = 'failed';
          this.initError = 'The recognizer worker crashed while loading.';
          resolve();
          this.emit();
        }
      };
      worker.postMessage({ type: 'init' });
    });
    return this.initPromise;
  }

  isReady(): boolean {
    return this.status === 'ready' && this.worker !== null;
  }

  /** Recognize already-conditioned strokes (canvas space).
   *
   * V5.7 root-cause fix: the strokes are DECIMATED first (Douglas-Peucker at
   * 5.5% of the character box, see hw-input.decimateForRecognizer). The engine
   * returns ZERO candidates for dense pointer streams — which is what a real
   * draw produces (hundreds of points per stroke) — so before this fix every
   * real mouse/pen draw silently fell back to the weak geometric matcher.
   * Measured on 38 common chars (scripts/hw-realistic-probe.mjs): dense+
   * jittered input goes 0% top-1 → 92–97% top-1 / 100% top-5 after decimation.
   * `strokeCountOf` resolves the local mmah stroke count for each candidate
   * character (the wasm result carries no stroke counts). */
  async recognize(
    strokes: RawPoint[][],
    limit = 8,
    strokeCountOf: (char: string) => number | undefined = () => undefined,
  ): Promise<HwCandidate[]> {
    if (!this.isReady() || !this.worker) throw new Error('wasm provider not ready');
    const { strokes: scaled } = toRecognitionSpace(decimateForRecognizer(strokes));
    if (!scaled.length) return [];
    const seq = ++this.seq;
    const result = new Promise<{ hanzi: string; score: number }[]>((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
      this.worker!.postMessage({ type: 'lookup', seq, strokes: scaled, limit });
    });
    const matches = await result;
    return mapWasmMatches(matches, strokeCountOf, strokes.length);
  }

  dispose() {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        /* ignore */
      }
      this.worker = null;
    }
    this.status = 'idle';
    this.pending.clear();
    this.emit();
  }
}

/** App-wide singleton. Browser-only — guard `typeof window` at call sites. */
let singleton: HanziLookupWasmProvider | null = null;

export function getWasmProvider(): HanziLookupWasmProvider {
  if (!singleton) singleton = new HanziLookupWasmProvider();
  return singleton;
}
