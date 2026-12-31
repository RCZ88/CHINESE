/**
 * HANZI LAB — recognizer provider seam (refinement §1).
 *
 * `rankDrawnStrokes()` here is THE public seam the free-draw UI calls. Behind
 * it a provider chain with an explicit priority:
 *
 *   1. PRIMARY   — hanzi_lookup WASM (Web Worker, vendored unmodified build,
 *                  LGPL-3.0 / Arphic data) — real online handwriting engine.
 *                  V5.7: strokes are DECIMATED to the sparse corner-point form
 *                  the engine expects (hw-input.decimateForRecognizer) before
 *                  the lookup — dense pointer streams made the engine return
 *                  [] for every real draw (measured: 0% → 92–97% top-1).
 *   2. FALLBACK  — the geometric template matcher v2 (Make-Me-A-Hanzi
 *                  medians) — kept verbatim, demoted to fallback, used when
 *                  the WASM module is unavailable/still loading/failed, or
 *                  when it returns zero candidates.
 *
 * The canvas is never blocked while the primary initializes: during WASM load
 * the fallback answers (when its template index is ready), and on Day-1
 * (packs still indexing) the UI shows the loading state. Whichever provider
 * answered is reported on every candidate row (`provider` field) and in the
 * studio status line.
 *
 * Also owns the stroke-count index (char → strokeCount from charGraphics) so
 * wasm candidates can carry the strokeCount field of the shared shape.
 */

import { db } from '@/lib/db/db';
import {
  buildTemplates,
  rankCandidates,
  scoreToConfidenceV2,
  type HwCandidate,
  type Stroke,
  type StrokePoint,
} from '@/lib/hw-recognizer';
import type { RawPoint } from '@/lib/hw/hw-input';
import { getWasmProvider, WASM_PROVIDER_ID, type HanziLookupWasmProvider } from '@/lib/hw/wasm-provider';

type Template = { char: string; strokes: Stroke[] };

// ---------------------------------------------------------------------------
// Template library (fallback engine + stroke counts) — moved from templates.ts
// ---------------------------------------------------------------------------

let cache: Template[] | null = null;
let building: Promise<Template[]> | null = null;

export async function ensureHwTemplates(): Promise<Template[]> {
  if (cache) return cache;
  if (!building) {
    building = db.charGraphics
      .toArray()
      .then((rows) => {
        if (!rows.length) return [] as Template[]; // packs still indexing — DO NOT cache
        cache = buildTemplates(rows);
        strokeCountsFrom(rows);
        return cache;
      })
      .catch(() => [] as Template[])
      .finally(() => {
        building = null;
      });
  }
  return building;
}

/** True once the template library is actually built (non-empty + cached). */
export function hwTemplatesReady(): boolean {
  return cache !== null && cache.length > 0;
}

/**
 * Map a matcher distance (lower = better) to a 0..1 confidence for display.
 * Kept for the fallback provider + legacy rows (see hw-recognizer v2).
 */
export function scoreToConfidence(score: number): number {
  return scoreToConfidenceV2(score);
}

// ---------------------------------------------------------------------------
// Stroke-count index (char → strokes) for wasm candidates
// ---------------------------------------------------------------------------

let strokeCounts: Map<string, number> | null = null;

function strokeCountsFrom(rows: { c: string; md: number[][][] }[]) {
  if (!strokeCounts) {
    strokeCounts = new Map();
    for (const r of rows) {
      if (!strokeCounts.has(r.c)) strokeCounts.set(r.c, r.md ? r.md.length : 0);
    }
  }
}

export async function ensureStrokeCounts(): Promise<Map<string, number>> {
  if (strokeCounts) return strokeCounts;
  const rows = await db.charGraphics.toArray();
  strokeCountsFrom(rows);
  if (!strokeCounts) strokeCounts = new Map();
  return strokeCounts;
}

// ---------------------------------------------------------------------------
// The seam
// ---------------------------------------------------------------------------

export type RecognizerStatus = {
  /** which provider answered the LAST lookup (null before first stroke) */
  activeProvider: 'wasm-hanzi-lookup' | 'geometric-v2' | null;
  wasm: 'idle' | 'loading' | 'ready' | 'failed';
  wasmError: string | null;
  /** geometric fallback templates: built? */
  templatesReady: boolean;
  /** true while neither provider can answer yet (Day-1 packs indexing / wasm loading) */
  initializing: boolean;
};

export function recognizerStatus(): RecognizerStatus {
  const wasm = getWasmProvider();
  const templatesReady = hwTemplatesReady();
  const w = wasm.getStatus();
  return {
    activeProvider: lastProvider,
    wasm: w,
    wasmError: wasm.getInitError(),
    templatesReady,
    initializing: (w === 'loading' || w === 'idle') && !templatesReady,
  };
}

let lastProvider: RecognizerStatus['activeProvider'] = null;

export function onRecognizerChange(fn: () => void): () => void {
  return getWasmProvider().onChange(fn);
}

/** Fallback path: geometric matcher v2 (lower score = better). */
async function rankGeometric(strokes: StrokePoint[][]): Promise<HwCandidate[]> {
  const templates = await ensureHwTemplates();
  if (!templates.length) return [];
  return rankCandidates(strokes, templates, 8).map((c) => ({ ...c, provider: 'geometric-v2' as const }));
}

/** Provider-injectable core so tests can fake the wasm provider (no worker). */
export async function rankWithProviders(
  strokes: RawPoint[][],
  wasm: Pick<HanziLookupWasmProvider, 'isReady' | 'recognize'> | null,
): Promise<HwCandidate[]> {
  if (!strokes.length) return [];
  if (wasm && wasm.isReady()) {
    try {
      const counts = await ensureStrokeCounts();
      const mapped = await wasm.recognize(strokes, 8, (ch) => counts.get(ch));
      if (mapped.length) {
        lastProvider = WASM_PROVIDER_ID;
        return mapped;
      }
      // wasm answered with zero candidates — try the fallback before giving up
      const geo = await rankGeometric(strokes);
      if (geo.length) {
        lastProvider = 'geometric-v2';
        return geo;
      }
      lastProvider = WASM_PROVIDER_ID;
      return [];
    } catch {
      // worker hiccup mid-session: fall through to the matcher
    }
  }
  const geo = await rankGeometric(strokes);
  lastProvider = geo.length ? 'geometric-v2' : null;
  return geo;
}

/**
 * Rank drawn strokes against the provider chain (top 8 candidates).
 * Public seam — same signature the studio has always called.
 */
export async function rankDrawnStrokes(strokes: StrokePoint[][]): Promise<HwCandidate[]> {
  const wasm = typeof window !== 'undefined' ? getWasmProvider() : null;
  return rankWithProviders(strokes, wasm);
}

/** Kick off both engines (call on studio mount; never blocks). */
export function prewarmRecognizer(): void {
  void getWasmProvider().init();
  void ensureHwTemplates();
}
