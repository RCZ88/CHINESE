'use client';

/**
 * FreeDrawStudio — Pleco-style free draw lookup (refinement pass §1–§2).
 *
 * Recognizer: provider seam `rankDrawnStrokes()` — hanzi_lookup WASM (Web
 * Worker, primary) with the geometric matcher v2 as fallback. The canvas is
 * NEVER blocked while the recognizer initializes; the status line shows
 * loading / ready / failed-with-retry, and the fallback answers in the
 * meantime when it can.
 *
 * Input handling: strokes are conditioned (dedupe + 3-point smoothing),
 * accidental tiny strokes are rejected with feedback, stroke order and
 * direction are preserved for the recognizer, and pressure/timing are
 * captured when the device exposes them (recognizers use x/y only).
 *
 * Recognition ledger (local-only, privacy-first): every user selection is
 * recorded — accepted top-1 picks included — with provider, the full ranked
 * candidate list and timing, so the Recognition Report panel can show REAL
 * top-1 / top-5 accuracy from collected examples (clearly separated from the
 * synthetic self-check).
 *
 * v5.5 quantitative scoring ledger: the moment an attempt FINISHES (a
 * candidate is selected from the strip, or a typed lookup confirms the
 * drawing), the drawn strokes are scored against the selected character's
 * canonical MMAH medians (src/lib/hw/scoring.ts) and ONE HwAttemptRow lands
 * in db.hwAttempts (mode 'free'). Exactly one row per drawing — re-selecting
 * for the same strokes never double-writes (reference-token guard). Rows are
 * never written for empty/cancelled attempts (<1 stroke).
 *
 * Keyboard: Z undo · X clear · ←/→ cycle candidates · Enter select.
 */
import * as React from 'react';
import { ulid } from 'ulid';
import { useLiveQuery } from 'dexie-react-hooks';
import type { HwCandidate } from '@/lib/hw-recognizer';
import { cleanStroke, isTinyStroke, type RawPoint } from '@/lib/hw/hw-input';
import {
  prewarmRecognizer,
  rankDrawnStrokes,
  recognizerStatus,
  onRecognizerChange,
  type RecognizerStatus,
} from './templates';
import { db } from '@/lib/db/db';
import { scoreAttempt } from '@/lib/hw/scoring';
import { addWordToReview } from '@/lib/fsrs/fsrs';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/controls';
import { KeycapHint, Toast } from '@/components/hwshared/bits';
import { useCharGraphic } from '@/components/hwshared/CharSvg';
import { DrawCanvas } from './DrawCanvas';
import { CandidateStrip } from './CandidateStrip';
import { RecognitionReportPanel } from './RecognitionReportPanel';
import { Undo2, Trash2, Play, RotateCcw } from 'lucide-react';

const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];
const CANVAS_SIZE = 420;

/** crypto.randomUUID with a ulid fallback (older browsers / exotic runtimes). */
async function newCorrectionId(): Promise<string> {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const { ulid } = await import('ulid');
  return ulid();
}

/** Drawing wall-clock time from captured point timestamps (ms). */
function drawingDurationMs(strokes: RawPoint[][]): number | undefined {
  let min: number | undefined;
  let max: number | undefined;
  for (const s of strokes) {
    for (const p of s) {
      if (typeof p.t === 'number') {
        if (min === undefined || p.t < min) min = p.t;
        if (max === undefined || p.t > max) max = p.t;
      }
    }
  }
  if (min === undefined || max === undefined) return undefined;
  return Math.max(0, max - min);
}

function meanPressure(strokes: RawPoint[][]): number | undefined {
  const means = strokes
    .map((s) => {
      const ps = s.filter((p) => typeof p.p === 'number');
      if (!ps.length) return undefined;
      return ps.reduce((a, p) => a + (p.p as number), 0) / ps.length;
    })
    .filter((v): v is number => typeof v === 'number');
  if (!means.length) return undefined;
  return Number((means.reduce((a, b) => a + b, 0) / means.length).toFixed(3));
}

export function FreeDrawStudio({
  selectedChar,
  onSelectChar,
  revealSignal,
  onReveal,
}: {
  selectedChar: string | null;
  onSelectChar: (char: string | null) => void;
  revealSignal: number;
  onReveal: () => void;
}) {
  const [strokes, setStrokes] = React.useState<RawPoint[][]>([]);
  const [candidates, setCandidates] = React.useState<HwCandidate[]>([]);
  const [focusIndex, setFocusIndex] = React.useState(0);
  const [building, setBuilding] = React.useState(false);
  const [outlineOn, setOutlineOn] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [typedText, setTypedText] = React.useState('');
  const [status, setStatus] = React.useState<RecognizerStatus>(() => recognizerStatus());
  const { graphic: outlineGraphic } = useCharGraphic(selectedChar);
  const seqRef = React.useRef(0);
  // v5.5: the drawing (array reference) that already produced an HwAttemptRow —
  // undo/new-stroke/clear create a fresh reference, so the guard resets itself.
  const scoredDrawingRef = React.useRef<RawPoint[][] | null>(null);

  // local-only recognition ledger count (never uploaded — see HwCorrectionRow)
  const ledgerRows = useLiveQuery(() => db.hwCorrections.count(), [], 0);

  // pre-warm BOTH engines (wasm worker + fallback templates); non-blocking
  React.useEffect(() => {
    prewarmRecognizer();
    const off = onRecognizerChange(() => setStatus(recognizerStatus()));
    const t = window.setInterval(() => setStatus(recognizerStatus()), 2500);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, []);

  const rerank = React.useCallback(async (next: RawPoint[][]) => {
    const mySeq = ++seqRef.current;
    if (!next.length) {
      setCandidates([]);
      setFocusIndex(0);
      return;
    }
    setBuilding(true);
    try {
      const ranked = await rankDrawnStrokes(next);
      if (seqRef.current !== mySeq) return; // stale response — a newer stroke already re-ranked
      setCandidates(ranked);
      setFocusIndex(0);
    } finally {
      if (seqRef.current === mySeq) setBuilding(false);
    }
  }, []);

  const onStrokeComplete = React.useCallback(
    (points: RawPoint[]) => {
      const cleaned = cleanStroke(points);
      if (isTinyStroke(cleaned, CANVAS_SIZE)) {
        setToast('Stray tap ignored — too small to be a stroke.');
        window.setTimeout(() => setToast(null), 2500);
        return;
      }
      const next = [...strokes, cleaned];
      setStrokes(next);
      void rerank(next);
    },
    [strokes, rerank],
  );

  const undo = React.useCallback(() => {
    const next = strokes.slice(0, -1);
    setStrokes(next);
    void rerank(next);
  }, [strokes, rerank]);

  const clear = React.useCallback(() => {
    setStrokes([]);
    void rerank([]);
  }, [rerank]);

  /** Append one local-only ledger row — full protocol (refinement §1). */
  const recordSelection = React.useCallback(
    async (accepted: string, acceptedRank1: number) => {
      try {
        const id = await newCorrectionId();
        const provider = status.activeProvider ?? candidates[0]?.provider ?? undefined;
        await db.hwCorrections.add({
          id,
          ts: Date.now(),
          drawnAs: candidates[0]?.char ?? accepted,
          correctedTo: accepted,
          correctedRank: acceptedRank1, // 1 = accepted top-1 · k = k-th · 0 = typed, not in top-8
          strokeCount: strokes.length,
          surface: 'free-draw',
          ...(provider ? { provider } : {}),
          ...(candidates.length ? { candidateChars: candidates.map((c) => c.char).join('') } : {}),
          ...(candidates.length ? { candidateCount: candidates.length } : {}),
          ...(() => {
            const d = drawingDurationMs(strokes);
            return d !== undefined ? { durationMs: d } : {};
          })(),
          ...(() => {
            const p = meanPressure(strokes);
            return p !== undefined ? { meanPressure: p } : {};
          })(),
          full: true,
        });
      } catch {
        /* local ledger only — never surface, never upload */
      }
    },
    [candidates, strokes, status.activeProvider],
  );

  /**
   * v5.5 scoring ledger: score the finished attempt against the selected
   * character's canonical medians and persist ONE HwAttemptRow (mode 'free').
   * Local-only, same privacy policy as the recognition ledger — failures are
   * swallowed on purpose (the recognition flow above already succeeded).
   */
  const recordHwAttempt = React.useCallback(
    async (char: string) => {
      if (strokes.length < 1) return; // cancelled/empty attempts are never scored
      if (scoredDrawingRef.current === strokes) return; // this drawing already scored
      scoredDrawingRef.current = strokes;
      try {
        const graphic = await db.charGraphics.get(char);
        if (!graphic?.md?.length) return; // no canonical geometry → cannot score honestly
        const durationMs = drawingDurationMs(strokes) ?? 0;
        const scores = scoreAttempt({
          char,
          drawn: strokes,
          canonical: { medians: graphic.md, strokes: graphic.st?.length || graphic.md.length },
          durationMs,
          mode: 'free',
        });
        await db.hwAttempts.add({
          id: ulid(),
          char,
          timestamp: Date.now(),
          accuracyScore: scores.accuracyScore,
          orderScore: scores.orderScore,
          shapeScore: scores.shapeScore,
          durationMs,
          mode: 'free',
          strokes: strokes.length,
        });
      } catch {
        /* local scoring ledger only — never surface, never upload */
      }
    },
    [strokes],
  );

  const selectAt = React.useCallback(
    (i: number) => {
      const c = candidates[i];
      if (!c) return;
      onSelectChar(c.char);
      void recordSelection(c.char, i + 1);
      void recordHwAttempt(c.char);
    },
    [candidates, onSelectChar, recordSelection, recordHwAttempt],
  );

  /** Manually typed lookup: open the detail plate AND log the acceptance
   * (rank = position in the candidate list, 0 = total miss) when a drawing exists. */
  const lookupTyped = React.useCallback(() => {
    const ch = Array.from(typedText.trim())[0];
    if (!ch) return;
    setTypedText('');
    onSelectChar(ch);
    if (strokes.length) {
      const idx = candidates.findIndex((c) => c.char === ch);
      void recordSelection(ch, idx >= 0 ? idx + 1 : 0);
      void recordHwAttempt(ch);
    }
  }, [typedText, candidates, strokes.length, onSelectChar, recordSelection, recordHwAttempt]);

  const retryRecognizer = React.useCallback(() => {
    const providerRestart = import('@/lib/hw/wasm-provider').then((m) => m.getWasmProvider().dispose());
    void providerRestart.then(() => {
      prewarmRecognizer();
      setStatus(recognizerStatus());
    });
  }, []);

  // keyboard: Z undo · X clear · ←/→ cycle · Enter select focused candidate
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (TYPING_TAGS.includes(target.tagName) || target.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        undo();
      } else if (k === 'x') {
        e.preventDefault();
        clear();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusIndex((i) => (candidates.length ? (i + 1) % candidates.length : 0));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusIndex((i) => (candidates.length ? (i - 1 + candidates.length) % candidates.length : 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        selectAt(focusIndex);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, clear, selectAt, focusIndex, candidates.length]);

  const addHandwritingTrack = React.useCallback(
    async (char: string) => {
      try {
        await addWordToReview(char, { type: 'character', track: 'handwriting' });
        setToast(`Added ${char} to review — handwriting track.`);
        window.setTimeout(() => setToast(null), 4000);
      } catch (e) {
        // Dexie failure — honest toast with the real error; the candidate
        // stays in the strip, so "Add to review" can simply be clicked again
        setToast(`Could NOT add ${char} to review — ${e instanceof Error ? e.message : String(e)}`);
        window.setTimeout(() => setToast(null), 4000);
      }
    },
    [],
  );

  // plain-language uncertainty explanation (§2: "show WHY a candidate is uncertain")
  const top = candidates[0];
  const second = candidates[1];
  const uncertainTop = top?.uncertain === true;

  const statusLine = (() => {
    if (status.wasm === 'ready') {
      return { tone: 'ok' as const, text: `Recognizer: hanzi_lookup (WASM) — ready${status.templatesReady ? ' · fallback matcher built' : ''}` };
    }
    if (status.wasm === 'loading') {
      return {
        tone: 'pending' as const,
        text: `Loading hanzi_lookup recognizer (740 KB)…${status.templatesReady ? ' — the built-in matcher answers meanwhile.' : ''}`,
      };
    }
    if (status.wasm === 'failed') {
      return {
        tone: 'error' as const,
        text: `WASM recognizer unavailable (${status.wasmError ?? 'unknown error'}) — using the built-in template matcher.`,
      };
    }
    return {
      tone: 'pending' as const,
      text: status.templatesReady
        ? 'Recognizer: built-in template matcher (WASM module idle).'
        : 'Preparing recognizers — you can start drawing now.',
    };
  })();

  return (
    <div className="flex min-w-0 flex-col items-center gap-3">
      {toast ? <Toast message={toast} onDismiss={() => setToast(null)} /> : null}

      {/* MANDATORY: candidate strip sits directly ABOVE the canvas */}
      <CandidateStrip
        candidates={candidates}
        selectedChar={selectedChar}
        focusIndex={focusIndex}
        onSelect={(c) => {
          const idx = candidates.findIndex((x) => x.char === c);
          if (idx >= 0) selectAt(idx);
          else onSelectChar(c);
        }}
        onAddHandwritingTrack={(c) => void addHandwritingTrack(c)}
        building={building}
        recognizerInitializing={status.initializing && !candidates.length}
      />

      <DrawCanvas
        strokes={strokes}
        outlineGraphic={outlineOn ? outlineGraphic : null}
        onStrokeComplete={onStrokeComplete}
        className="w-full"
      />

      {/* recognizer status line — loading / ready / failed-with-retry, never blocks the canvas */}
      <div className="flex w-full max-w-[420px] flex-wrap items-center gap-x-2 gap-y-1" role="status" aria-live="polite">
        <span
          className={
            statusLine.tone === 'ok'
              ? 'font-mono text-[10px] leading-none text-jade'
              : statusLine.tone === 'error'
                ? 'font-mono text-[10px] leading-none text-cinnabar'
                : 'font-mono text-[10px] leading-none text-ink-3'
          }
        >
          {statusLine.text}
        </span>
        {status.wasm === 'failed' ? (
          <Button size="xs" variant="outline" onClick={retryRecognizer} title="Terminate and reload the WASM recognizer worker">
            <RotateCcw size={11} /> Retry recognizer
          </Button>
        ) : null}
      </div>

      {/* plain-language uncertainty explanation (quiet, only when relevant) */}
      {uncertainTop && top && second ? (
        <p className="w-full max-w-[420px] rounded-card border border-dashed border-cinnabar/60 bg-surface px-3 py-1.5 text-[11px] leading-relaxed text-ink-2">
          Too close to call between <strong className="font-hanzi text-sm">{top.char}</strong> and{' '}
          <strong className="font-hanzi text-sm">{second.char}</strong> — add another stroke, or pick the right one below.
        </p>
      ) : null}

      <div className="flex w-full max-w-[420px] flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={undo} disabled={!strokes.length} title="Undo last stroke (Z)">
            <Undo2 size={13} /> Undo
          </Button>
          <Button size="sm" variant="outline" onClick={clear} disabled={!strokes.length} title="Clear canvas (X)">
            <Trash2 size={13} /> Clear
          </Button>
          <Button
            size="sm"
            variant="subtle"
            onClick={onReveal}
            disabled={!selectedChar}
            title="Animate the selected candidate's strokes sequentially in the detail plate"
          >
            <Play size={13} /> Reveal animation
          </Button>
        </div>
        <Toggle checked={outlineOn} onChange={setOutlineOn} label="Outline" id="hw-outline-toggle" />
      </div>

      {/* manual lookup + local-only recognition ledger */}
      <div className="flex w-full max-w-[420px] flex-wrap items-center gap-2">
        <input
          value={typedText}
          onChange={(e) => setTypedText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              lookupTyped();
            }
          }}
          aria-label="Type a character to look it up directly"
          placeholder="Type a character instead…"
          maxLength={4}
          className="h-8 w-36 min-w-0 rounded-card border border-hairline bg-canvas px-2 font-hanzi text-sm text-ink placeholder:font-sans placeholder:text-[11px] placeholder:text-ink-3 focus:border-strong focus:outline-none"
        />
        <Button size="xs" variant="outline" onClick={lookupTyped} disabled={!typedText.trim()} title="Open the character detail for the typed character">
          Lookup
        </Button>
        <span className="ml-auto font-mono text-[10px] leading-none text-ink-3">
          recognition ledger: {ledgerRows ?? 0} (local only)
        </span>
      </div>

      <p className="w-full max-w-[420px] text-[11px] leading-relaxed text-ink-3">
        {strokes.length
          ? `${strokes.length} stroke${strokes.length === 1 ? '' : 's'} drawn — ranked by the hanzi_lookup engine (stroke order, direction and relative position preserved); the built-in matcher stands by as fallback.`
          : 'Write one character, stroke by stroke. Works with mouse, touch, and stylus. Tian-Zi-Ge guides: dashed cross + diagonals.'}
      </p>

      <KeycapHint
        className="w-full max-w-[420px] justify-center sm:justify-start"
        items={[
          { key: 'Z', label: 'undo' },
          { key: 'X', label: 'clear' },
          { key: '←→', label: 'cycle candidates' },
          { key: '↵', label: 'select' },
        ]}
      />
      <span className="sr-only" aria-live="polite">
        {candidates.length ? `${candidates.length} candidates ranked. Focused candidate ${candidates[focusIndex]?.char ?? ''}.` : 'No candidates yet.'}
      </span>
      <span className="sr-only" aria-live="polite">
        {revealSignal > 0 ? 'Stroke reveal animation started in the detail plate.' : ''}
      </span>

      {/* developer-facing recognition report: REAL ledger stats + synthetic self-check */}
      <RecognitionReportPanel />
    </div>
  );
}
