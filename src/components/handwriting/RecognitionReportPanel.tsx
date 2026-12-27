'use client';

/**
 * RecognitionReportPanel — evaluation / debug view (refinement §1).
 *
 * Two clearly separated measurement kinds:
 *  1. REAL user data: the local recognition ledger (db.hwCorrections,
 *     never uploaded). Full-protocol rows record every selection — accepted
 *     top-1 picks included — so genuine top-1 / top-5 accuracy of this install
 *     is computable. Legacy pre-refinement rows only captured corrections and
 *     are reported separately (survivorship bias — they cannot measure
 *     accuracy, only miss counts).
 *  2. SYNTHETIC self-check: clean Make-Me-A-Hanzi font medians pushed through
 *     the active provider chain. This is a robustness check of the plumbing,
 *     NOT real-world handwriting accuracy — it is labeled as such everywhere.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import type { HwCorrectionRow } from '@/lib/domain/types';
import { rankDrawnStrokes, recognizerStatus } from './templates';
import { computeRealStats } from '@/lib/hw/ledger';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { Play, Trash2, Loader2 } from 'lucide-react';

/** The confusion-pair self-check set (font medians → synthetic!). */
const SELF_CHECK_CHARS = '一二三十人入日目大太木本土士'.split('');

type SelfCheckResult = {
  at: number;
  provider: string;
  total: number;
  top1: number;
  top5: number;
  misses: { char: string; got: string }[];
};

export function RecognitionReportPanel() {
  const [confirmClear, setConfirmClear] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [selfCheck, setSelfCheck] = React.useState<SelfCheckResult | null>(null);
  // honest failure note for the two ledger/report actions — the panel stays usable
  const [opError, setOpError] = React.useState<string | null>(null);
  const rows = useLiveQuery(() => db.hwCorrections.toArray(), [], undefined as HwCorrectionRow[] | undefined);
  const status = recognizerStatus();

  const real = rows ? computeRealStats(rows) : null;
  const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(0)}%` : '—');

  const runSelfCheck = React.useCallback(async () => {
    setRunning(true);
    setOpError(null);
    try {
      const results = await Promise.all(
        SELF_CHECK_CHARS.map(async (ch) => {
          const g = await db.charGraphics.get(ch);
          if (!g || !g.md || !g.md.length) return null;
          // Y-up → Y-down (y → 900 − y): synthetic input must have the SAME
          // orientation as a real canvas draw — otherwise the self-check feeds
          // the providers a vertical mirror of the glyph (WS1 parity fix).
          const strokes = g.md.map((s) => s.map((p) => ({ x: p[0], y: 900 - p[1] })));
          const ranked = await rankDrawnStrokes(strokes);
          return { char: ch, ranked };
        }),
      );
      const valid = results.filter((r): r is NonNullable<(typeof results)[number]> => r !== null);
      let top1 = 0;
      let top5 = 0;
      const misses: { char: string; got: string }[] = [];
      for (const { char, ranked } of valid) {
        const idx = ranked.findIndex((c) => c.char === char);
        if (idx === 0) top1++;
        else if (idx >= 0 && idx < 5) top5++;
        else if (idx < 0) misses.push({ char, got: ranked[0]?.char ?? '?' });
      }
      setSelfCheck({
        at: Date.now(),
        provider: status.activeProvider ?? 'geometric-v2',
        total: valid.length,
        top1,
        top5,
        misses,
      });
    } catch (err) {
      setOpError(
        `Self-check failed — ${err instanceof Error ? err.message : String(err)}. No synthetic result was recorded — run it again.`,
      );
    } finally {
      setRunning(false);
    }
  }, [status.activeProvider]);

  const clearLedger = React.useCallback(async () => {
    try {
      await db.hwCorrections.clear();
      setConfirmClear(false);
      setOpError(null);
    } catch (err) {
      setOpError(
        `Ledger clear failed — ${err instanceof Error ? err.message : String(err)}. The ledger is unchanged — try again.`,
      );
    }
  }, []);

  return (
    <details className="w-full max-w-[420px] rounded-card border border-hairline bg-rail">
      <summary className="cursor-pointer select-none px-3 py-2 text-[11px] font-medium text-ink-2">
        Recognition report — recognizer status · real accuracy · synthetic self-check
      </summary>
      <div className="flex flex-col gap-3 border-t border-hairline px-3 py-3 text-[11px] leading-relaxed text-ink-2">
        {opError ? (
          <p className="leading-relaxed text-cinnabar" role="alert">
            {opError}
          </p>
        ) : null}

        {/* recognizer status */}
        <div>
          <SectionLabel>Recognizer</SectionLabel>
          <div className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-[10px] text-ink-2">
            <span className="text-ink-3">primary</span>
            <span>hanzi_lookup WASM — {status.wasm}{status.wasm === 'failed' && status.wasmError ? ` (${status.wasmError})` : ''}</span>
            <span className="text-ink-3">fallback</span>
            <span>template matcher v2 — {status.templatesReady ? 'built' : 'not built'}</span>
            <span className="text-ink-3">last lookup</span>
            <span>{status.activeProvider ?? '—'}</span>
          </div>
        </div>

        {/* REAL user-sample stats */}
        <div>
          <SectionLabel>Real user samples (local ledger, never uploaded)</SectionLabel>
          {real === null ? (
            <p className="text-ink-3">Reading ledger…</p>
          ) : real.fullRows === 0 && real.legacyRows === 0 ? (
            <p className="text-ink-3">
              No real samples yet. Write a character and select a candidate (or type one) — every selection is recorded locally to measure real
              recognition performance.
            </p>
          ) : (
            <div className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-[10px] text-ink-2">
              <span className="text-ink-3">top-1</span>
              <span>{pct(real.top1, real.fullRows)} ({real.top1}/{real.fullRows} samples)</span>
              <span className="text-ink-3">top-5</span>
              <span>{pct(real.top1 + real.top5, real.fullRows)}</span>
              <span className="text-ink-3">corrections</span>
              <span>{real.corrections} non-top-1 picks · {real.typedMiss} typed misses</span>
              {real.medianDurationMs !== null ? (
                <>
                  <span className="text-ink-3">median draw</span>
                  <span>{real.medianDurationMs} ms</span>
                </>
              ) : null}
              {Object.keys(real.byProvider).length ? (
                <>
                  <span className="text-ink-3">providers</span>
                  <span>{Object.entries(real.byProvider).map(([k, v]) => `${k}×${v}`).join(' · ')}</span>
                </>
              ) : null}
              {real.legacyRows > 0 ? (
                <>
                  <span className="text-ink-3">legacy rows</span>
                  <span>{real.legacyRows} (pre-refinement corrections — accuracy not computable from these)</span>
                </>
              ) : null}
            </div>
          )}
        </div>

        {/* SYNTHETIC self-check */}
        <div>
          <SectionLabel>Synthetic self-check (font medians — NOT human handwriting)</SectionLabel>
          <p className="mt-1 text-[10px] text-ink-3">
            Runs {SELF_CHECK_CHARS.length} clean Make-Me-A-Hanzi medians (一二三…, incl. confusion pairs 人/入 日/目 大/太 木/本 土/士) through the
            active provider. A robustness/plumbing check only — see HANDWRITING_BENCHMARK.md for the full synthetic benchmark and its caveats.
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => void runSelfCheck()} disabled={running}>
              {running ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />} Run self-check
            </Button>
            {selfCheck ? (
              <span className="font-mono text-[10px] text-ink-2">
                top-1 {pct(selfCheck.top1, selfCheck.total)} · top-5 {pct(selfCheck.top1 + selfCheck.top5, selfCheck.total)} · provider{' '}
                {selfCheck.provider}
              </span>
            ) : null}
          </div>
          {selfCheck && selfCheck.misses.length ? (
            <ul className="mt-1 list-disc pl-4 font-mono text-[10px] text-cinnabar">
              {selfCheck.misses.map((m) => (
                <li key={m.char}>
                  drew {m.char} → top-1 was {m.got}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {/* ledger controls */}
        <div className="flex items-center gap-2">
          {confirmClear ? (
            <>
              <span className="text-[10px] text-cinnabar">Erase {rows?.length ?? 0} local rows?</span>
              <Button size="xs" variant="outline" onClick={() => void clearLedger()}>
                Yes, clear
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setConfirmClear(false)}>
                Keep
              </Button>
            </>
          ) : (
            <Button size="xs" variant="ghost" onClick={() => setConfirmClear(true)} title="Clear the local recognition ledger (nothing is ever uploaded)">
              <Trash2 size={11} /> Clear ledger
            </Button>
          )}
        </div>
      </div>
    </details>
  );
}
