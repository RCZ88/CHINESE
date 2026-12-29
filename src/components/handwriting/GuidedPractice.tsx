'use client';

/**
 * GuidedPractice — Hanzi-Writer-driven stroke order training with a STRICTLY
 * LOCAL char data loader (db.charGraphics → {strokes: st, medians: md}); no
 * network fetches ever. Source queues (spec): (a) "Handwriting due" —
 * dueCards('handwriting') flattened to itemKey CHARACTERS, (b) "Char input",
 * (c) "HSK band chars" — characters of db.hskWords where band ≤ 2. Modes:
 * Animate / Quiz (+ "Show character" toggle). Quiz completion records an
 * honest attempt row (dimension: handwriting, kind: handwriting-quiz,
 * id: crypto.randomUUID()). Characters missing from the local graphics pack
 * show an honest skip message and auto-advance ("missing target char → next").
 *
 * v5.5 quantitative scoring ledger: the quiz stage passively records the
 * pointer strokes behind Hanzi Writer (pure observer — passive listeners on
 * the stage container, never preventDefault, never blocking the writer's own
 * mouse/touch handling). When a quiz completes, the ACCEPTED per-stroke draws
 * (the final validated draw of each canonical stroke — mistake redraws are
 * replaced by the accepted one) are scored against the canonical MMAH medians
 * (src/lib/hw/scoring.ts) and ONE HwAttemptRow lands in db.hwAttempts:
 * mode 'guided' with the model character visible, 'memory' when the quiz ran
 * with "Show character" off (ghost outline only — writing from memory).
 * No captured strokes → no row (nothing is fabricated); the classic attempt
 * row above still records the FSRS evidence either way.
 */
import * as React from 'react';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { dueCards } from '@/lib/fsrs/fsrs';
import type { DueCard } from '@/lib/fsrs/fsrs';
import { getItem, applyAttemptEvidence } from '@/lib/learner/model';
import type { AttemptRow } from '@/lib/domain/types';
import { scoreAttempt, type DrawnStroke } from '@/lib/hw/scoring';
import { Button } from '@/components/ui/button';
import { SectionLabel, Segmented, Toggle, Input } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { KeycapHint, Toast, cssVarColor } from '@/components/hwshared/bits';
import { RefreshCw, Play, RotateCcw } from 'lucide-react';

type HanziWriterInstance = import('hanzi-writer').default;
type HanziWriterCtor = typeof import('hanzi-writer').default;

const CJK_RE = /[\u4e00-\u9fff]/;

/** Attempt id per spec (crypto.randomUUID with a safe non-secure-context fallback). */
function newAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return ulid();
}

/** One practice target: a single character, remembering which FSRS item it came from. */
type DueEntry = { char: string; itemKey: string };

export function GuidedPractice({
  onTargetChar,
}: {
  onTargetChar: (char: string | null) => void;
}) {
  const [source, setSource] = React.useState<'due' | 'input' | 'hsk'>('due');
  const [dueList, setDueList] = React.useState<DueCard[] | null>(null);
  const [dueQueue, setDueQueue] = React.useState<DueEntry[] | null>(null);
  const [dueIdx, setDueIdx] = React.useState(0);
  const [inputText, setInputText] = React.useState('');
  const [hskPool, setHskPool] = React.useState<string[] | null>(null);
  const [hskChar, setHskChar] = React.useState<string | null>(null);
  const [target, setTarget] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<'animate' | 'quiz'>('quiz');
  const [showChar, setShowChar] = React.useState(true);
  const [missing, setMissing] = React.useState(false);
  const [totalStrokes, setTotalStrokes] = React.useState(0);
  const [quizProgress, setQuizProgress] = React.useState<{ done: number; mistakes: number } | null>(null);
  const [quizDone, setQuizDone] = React.useState<{ mistakes: number } | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [themeKey, setThemeKey] = React.useState(0);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const writerRef = React.useRef<HanziWriterInstance | null>(null);
  const skipTimerRef = React.useRef<number | null>(null);

  // --- v5.5 passive stroke capture (pure observer behind Hanzi Writer) ----
  /** every pointer stroke ended on the stage, in order (incl. mistake redraws). */
  const endedStrokesRef = React.useRef<DrawnStroke[]>([]);
  /** the ACCEPTED draw of each canonical stroke (mistake redraws replaced). */
  const acceptedStrokesRef = React.useRef<DrawnStroke[]>([]);
  const liveStrokeRef = React.useRef<DrawnStroke | null>(null);
  /** Date.now() of the first pointerdown of the current quiz (duration start). */
  const firstDownRef = React.useRef<number | null>(null);

  const resetCapture = React.useCallback(() => {
    endedStrokesRef.current = [];
    acceptedStrokesRef.current = [];
    liveStrokeRef.current = null;
    firstDownRef.current = null;
  }, []);

  /** Keep the latest ended stroke as the accepted draw of canonical stroke `strokeNum`. */
  const acceptCapturedStroke = React.useCallback((strokeNum: number) => {
    const ended = endedStrokesRef.current;
    if (!ended.length) return;
    acceptedStrokesRef.current = [...acceptedStrokesRef.current.slice(0, strokeNum), ended[ended.length - 1]];
  }, []);

  // Pointer listeners on the STAGE CONTAINER (survives writer recreation — the
  // writer renders inside this div). Passive observers only: Hanzi Writer keeps
  // its own mouse/touch handling and input priority; we just mirror the points.
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const localPoint = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onDown = (e: PointerEvent) => {
      liveStrokeRef.current = [localPoint(e)];
      if (firstDownRef.current === null) firstDownRef.current = Date.now();
    };
    const onMove = (e: PointerEvent) => {
      const cur = liveStrokeRef.current;
      if (!cur) return;
      const p = localPoint(e);
      const last = cur[cur.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 1.2) cur.push(p);
    };
    const onUp = () => {
      const cur = liveStrokeRef.current;
      liveStrokeRef.current = null;
      if (cur && cur.length) endedStrokesRef.current.push(cur);
    };
    el.addEventListener('pointerdown', onDown, { passive: true });
    el.addEventListener('pointermove', onMove, { passive: true });
    el.addEventListener('pointerup', onUp, { passive: true });
    el.addEventListener('pointercancel', onUp, { passive: true });
    el.addEventListener('pointerleave', onUp, { passive: true });
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('pointerleave', onUp);
    };
  }, []);

  // theme change → rebuild the writer with the new palette
  React.useEffect(() => {
    const obs = new MutationObserver(() => setThemeKey((k) => k + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  // load source queues: due handwriting cards + HSK band ≤ 2 char pool.
  // Day-1: data packs ingest asynchronously — retry the pool while it is empty
  // (bounded) instead of caching a Day-1-forever-empty pool.
  React.useEffect(() => {
    let alive = true;
    void dueCards('handwriting').then((cards) => {
      if (alive) setDueList(cards);
    });
    let tries = 0;
    const loadPool = async () => {
      // take the CHARACTERS of the words, kept only if local stroke graphics exist
      const rows = await db.hskWords
        .where('band')
        .belowOrEqual(2)
        .toArray();
      if (!alive) return false;
      const chars = [...new Set(rows.flatMap((r) => [...r.word]).filter((c) => CJK_RE.test(c)))];
      const graphics = await db.charGraphics.bulkGet(chars);
      const pool = chars.filter((c, i) => Boolean(graphics[i]));
      setHskPool(pool);
      return pool.length > 0;
    };
    const tick = async () => {
      const ok = await loadPool();
      tries += 1;
      if (alive && !ok && tries < 30) window.setTimeout(() => void tick(), 4000);
    };
    void tick();
    return () => {
      alive = false;
    };
  }, []);

  // due cards → queue of itemKey CHARACTERS (spec: "dueCards → itemKey chars")
  React.useEffect(() => {
    if (!dueList) return;
    const q: DueEntry[] = [];
    for (const card of dueList) {
      for (const ch of [...card.itemKey]) {
        if (CJK_RE.test(ch)) q.push({ char: ch, itemKey: card.itemKey });
      }
    }
    void Promise.resolve().then(() => {
      setDueQueue(q);
      setDueIdx(0);
    });
  }, [dueList]);

  const refreshDue = React.useCallback(() => {
    setDueQueue(null);
    setDueIdx(0);
    void dueCards('handwriting').then((cards) => setDueList(cards));
  }, []);

  const pickHsk = React.useCallback(() => {
    if (!hskPool) return;
    if (!hskPool.length) {
      setHskChar(null);
      return;
    }
    // only chars VERIFIED to have local stroke graphics enter the queue
    setHskChar(hskPool[Math.floor(Math.random() * hskPool.length)]);
  }, [hskPool]);

  // derive target from the active source queue
  React.useEffect(() => {
    void Promise.resolve().then(() => {
      if (source === 'due') {
        setTarget(dueQueue?.[dueIdx]?.char ?? null);
      } else if (source === 'hsk') {
        setTarget(hskChar);
      }
      // 'input' sets target explicitly on submit
    });
  }, [source, dueQueue, dueIdx, hskChar]);

  React.useEffect(() => {
    onTargetChar(target);
  }, [target, onTargetChar]);

  React.useEffect(() => {
    if (source === 'hsk' && hskChar === null && hskPool && hskPool.length) {
      void Promise.resolve().then(() => pickHsk());
    }
  }, [source, hskChar, hskPool, pickHsk]);

  // reset quiz state on target/mode change
  React.useEffect(() => {
    void Promise.resolve().then(() => {
      setQuizProgress(null);
      setQuizDone(null);
      setMissing(false);
    });
  }, [target, mode, showChar]);

  // advance to the next practice target (auto-skip on missing stroke data)
  const advance = React.useCallback(() => {
    if (skipTimerRef.current !== null) {
      window.clearTimeout(skipTimerRef.current);
      skipTimerRef.current = null;
    }
    if (source === 'due' && dueQueue && dueQueue.length) {
      setDueIdx((i) => (i + 1) % dueQueue.length);
    } else if (source === 'hsk') {
      pickHsk();
    }
  }, [source, dueQueue, pickHsk]);

  const recordQuizComplete = React.useCallback(async (character: string, totalMistakes: number) => {
    const correct = totalMistakes === 0;
    const attempt: AttemptRow = {
      id: newAttemptId(),
      ts: Date.now(),
      dimension: 'handwriting',
      kind: 'handwriting-quiz',
      correct,
      response: character,
      expected: character,
    };
    try {
      await db.attempts.put(attempt);
      const item = await getItem('character', character);
      if (item) await applyAttemptEvidence(item.id, 'handwriting', correct);
      setToast(
        correct
          ? `Quiz clean — attempt recorded for ${character} (0 mistakes).`
          : `Attempt recorded for ${character} (${totalMistakes} mistake${totalMistakes === 1 ? '' : 's'}).`,
      );
    } catch (err) {
      // honest failure: the quiz result above was NOT persisted
      setToast(
        `Attempt NOT recorded for ${character} — ${err instanceof Error ? err.message : String(err)}. Nothing was persisted — run the quiz again.`,
      );
    }
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  /**
   * v5.5 scoring ledger: score the completed quiz's accepted draws against the
   * canonical medians and persist ONE HwAttemptRow. 'guided' with the model
   * character visible, 'memory' when the quiz ran on the ghost outline only.
   * No captured strokes → no row (honest: nothing was measured). Local-only;
   * failures never surface (the FSRS attempt row above already succeeded).
   */
  const recordHwAttempt = React.useCallback(
    async (character: string, modelVisible: boolean) => {
      const drawn = acceptedStrokesRef.current;
      if (drawn.length < 1) return; // no captured geometry → nothing to score honestly
      try {
        const graphic = await db.charGraphics.get(character);
        if (!graphic?.md?.length) return; // no canonical geometry → cannot score
        const durationMs = firstDownRef.current !== null ? Math.max(0, Date.now() - firstDownRef.current) : 0;
        const mode = modelVisible ? 'guided' : 'memory';
        const scores = scoreAttempt({
          char: character,
          drawn,
          canonical: { medians: graphic.md, strokes: graphic.st?.length || graphic.md.length },
          durationMs,
          mode,
        });
        await db.hwAttempts.add({
          id: ulid(),
          char: character,
          timestamp: Date.now(),
          accuracyScore: scores.accuracyScore,
          orderScore: scores.orderScore,
          shapeScore: scores.shapeScore,
          durationMs,
          mode,
          strokes: drawn.length,
        });
      } catch {
        /* local scoring ledger only — never surface, never upload */
      }
    },
    [],
  );

  const startQuiz = React.useCallback(
    (writer: HanziWriterInstance) => {
      resetCapture(); // fresh quiz → fresh capture + duration window
      setQuizProgress({ done: 0, mistakes: 0 });
      void writer.quiz({
        onCorrectStroke: (d) => {
          acceptCapturedStroke(d.strokeNum); // mistake redraws → keep the accepted draw
          setQuizProgress({ done: d.strokeNum + 1, mistakes: d.totalMistakes });
        },
        onMistake: (d) => {
          setQuizProgress({ done: d.strokeNum, mistakes: d.totalMistakes });
        },
        onComplete: (summary) => {
          setQuizDone({ mistakes: summary.totalMistakes });
          void recordQuizComplete(summary.character, summary.totalMistakes);
          void recordHwAttempt(summary.character, showChar);
        },
      });
    },
    // showChar: mid-quiz toggles recreate the writer + restart the quiz anyway
    // (writer effect dep), so the captured value is live for the whole quiz.
    [recordQuizComplete, recordHwAttempt, resetCapture, acceptCapturedStroke, showChar],
  );

  // create / recreate the writer (target, mode, show-character or theme changed)
  React.useEffect(() => {
    const el = containerRef.current;
    if (skipTimerRef.current !== null) {
      window.clearTimeout(skipTimerRef.current);
      skipTimerRef.current = null;
    }
    if (!el || !target) {
      el?.replaceChildren();
      writerRef.current = null;
      return;
    }
    let cancelled = false;
    el.replaceChildren();
    setTotalStrokes(0);
    resetCapture(); // target/mode/theme changed → previous capture is stale

    const run = async () => {
      const graphic = await db.charGraphics.get(target);
      if (cancelled) return;
      if (!graphic) {
        setMissing(true);
        writerRef.current = null;
        // spec: missing target char → next (char input stays put for the honest
        // message — the user deliberately asked for this character)
        if (source !== 'input') {
          skipTimerRef.current = window.setTimeout(() => {
            skipTimerRef.current = null;
            advance();
          }, 1100);
        }
        return;
      }
      setMissing(false);
      setTotalStrokes(graphic.st.length);
      const { default: HanziWriter } = (await import('hanzi-writer')) as { default: HanziWriterCtor };
      if (cancelled || !el.isConnected) return;
      const size = Math.min(420, Math.max(280, Math.round(el.clientWidth || 400)));
      const writer = HanziWriter.create(el, target, {
        width: size,
        height: size,
        padding: 8,
        showCharacter: showChar,
        showOutline: true,
        strokeColor: cssVarColor('--ink', '#1A1D21'),
        outlineColor: cssVarColor('--strong', '#C9C3B6'),
        highlightColor: cssVarColor('--jade', '#2F6F5E'),
        drawingColor: cssVarColor('--cinnabar', '#B83B32'),
        strokeAnimationSpeed: 1.4,
        delayBetweenStrokes: 120,
        leniency: 1.1,
        charDataLoader: (char, onComplete, onError) => {
          void db.charGraphics.get(char).then((g) => {
            if (g) onComplete({ strokes: g.st, medians: g.md });
            else onError?.(new Error(`No local stroke data for ${char}`));
          });
        },
      });
      writerRef.current = writer;
      if (mode === 'animate') {
        void writer.animateCharacter();
      } else {
        startQuiz(writer);
      }
    };
    void run();
    return () => {
      cancelled = true;
      writerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, mode, showChar, themeKey, startQuiz]);

  React.useEffect(
    () => () => {
      if (skipTimerRef.current !== null) window.clearTimeout(skipTimerRef.current);
    },
    [],
  );

  const dueCount = dueQueue?.length ?? 0;
  const dueEntry = dueQueue?.[dueIdx];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {toast ? <Toast message={toast} onDismiss={() => setToast(null)} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <SectionLabel>Source queue</SectionLabel>
        <Segmented
          size="sm"
          value={source}
          onChange={(s) => setSource(s)}
          options={[
            { value: 'due', label: `Handwriting due${dueQueue ? ` · ${dueCount}` : ''}`, title: 'Handwriting-track FSRS cards due now (itemKey characters)' },
            { value: 'input', label: 'Char input', title: 'Type any character to practice' },
            { value: 'hsk', label: 'HSK band chars', title: 'Random characters of HSK band ≤ 2 words' },
          ]}
        />
        <Button size="xs" variant="ghost" onClick={refreshDue} title="Refresh due queue">
          <RefreshCw size={12} />
        </Button>
      </div>

      {source === 'due' ? (
        dueQueue === null ? (
          <p className="text-xs text-ink-3">Loading due handwriting cards…</p>
        ) : dueCount === 0 ? (
          <EmptyStateCard title="No handwriting-track cards due">
            <p>
              Add characters to the handwriting track from the Free Draw tab (candidate strip → “Add to review”) and they
              will appear here when FSRS schedules them.
            </p>
          </EmptyStateCard>
        ) : (
          <div className="flex flex-wrap items-center gap-2 rounded-card border border-hairline bg-surface p-2">
            <span className="font-hanzi text-2xl leading-none text-ink">{dueEntry?.char}</span>
            <span className="font-mono text-[11px] text-ink-3">
              {dueIdx + 1} / {dueCount}
              {dueEntry && dueEntry.itemKey.length > 1 ? ` · from “${dueEntry.itemKey}”` : ''}
            </span>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setDueIdx((i) => (i + 1) % Math.max(1, dueCount))}
              disabled={dueCount < 2}
            >
              Next due
            </Button>
          </div>
        )
      ) : null}

      {source === 'input' ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const v = [...inputText.trim()].find((c) => CJK_RE.test(c));
            if (v) setTarget(v);
          }}
        >
          <Input
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Type a character (e.g. 永)"
            maxLength={4}
            className="w-40"
            aria-label="Character to practice"
          />
          <Button size="sm" variant="outline" type="submit">
            Load
          </Button>
          <span className="text-[11px] text-ink-3">single character — Hanzi Writer is a one-character stage</span>
        </form>
      ) : null}

      {source === 'hsk' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-ink-3">
            {hskPool === null ? (
              'Loading HSK band ≤ 2 character pool…'
            ) : hskPool.length ? (
              `${hskPool.length} chars with local stroke data (HSK band ≤ 2 words)`
            ) : (
              'No HSK band ≤ 2 characters have local stroke data yet — packs may still be indexing.'
            )}
          </span>
          <Button size="xs" variant="ghost" onClick={pickHsk} title="Draw another random character" disabled={!hskPool?.length}>
            <RefreshCw size={12} />
          </Button>
        </div>
      ) : null}

      {/* writer stage */}
      <div className="flex flex-col items-center gap-3 rounded-card border border-hairline bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 self-stretch">
          <div className="flex flex-wrap items-center gap-2">
            <SectionLabel>Practice mode</SectionLabel>
            <Segmented
              size="sm"
              value={mode}
              onChange={(m) => setMode(m)}
              options={[
                { value: 'animate', label: 'Animate', title: 'Play the stroke order animation once' },
                { value: 'quiz', label: 'Quiz', title: 'Trace strokes yourself — graded per stroke' },
              ]}
            />
            <Toggle checked={showChar} onChange={setShowChar} label="Show character" id="hw-showchar-toggle" />
          </div>
          {mode === 'animate' ? (
            <Button size="xs" variant="outline" onClick={() => void writerRef.current?.animateCharacter()} disabled={!target || missing}>
              <Play size={12} /> Replay
            </Button>
          ) : (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setQuizDone(null);
                if (writerRef.current) startQuiz(writerRef.current);
              }}
              disabled={!target || missing}
            >
              <RotateCcw size={12} /> Restart quiz
            </Button>
          )}
        </div>

        <div ref={containerRef} className="flex min-h-[300px] w-full items-center justify-center" aria-label="Hanzi Writer stage" />

        {missing ? (
          <p className="max-w-md text-center text-xs leading-relaxed text-cinnabar" role="status">
            No local stroke data for “{target}” — this character is not in the Make-Me-A-Hanzi graphics pack.
            {source === 'input' ? ' Nothing is faked here; choose another character.' : ' Skipping to the next target…'}
          </p>
        ) : !target ? (
          <p className="text-xs text-ink-3">Pick a source above to load a character.</p>
        ) : null}

        {mode === 'quiz' && quizProgress && !quizDone && target && !missing ? (
          <div className="w-full max-w-[420px]">
            <div className="flex items-center justify-between text-[11px] text-ink-2">
              <span className="font-mono">
                stroke {Math.min(quizProgress.done + 1, totalStrokes)} of {totalStrokes}
              </span>
              <span className="font-mono">{quizProgress.mistakes} mistake{quizProgress.mistakes === 1 ? '' : 's'}</span>
            </div>
            <div className="mt-1 flex h-1.5 gap-px overflow-hidden rounded-chip bg-subtle" role="progressbar" aria-valuemin={0} aria-valuemax={totalStrokes} aria-valuenow={quizProgress.done}>
              {Array.from({ length: totalStrokes }, (_, i) => (
                <div key={i} className={`h-full flex-1 ${i < quizProgress.done ? 'bg-jade' : i === quizProgress.done ? 'bg-ochre' : 'bg-transparent'}`} />
              ))}
            </div>
          </div>
        ) : null}

        {quizDone ? (
          <div
            className={`rounded-card border px-3 py-2 text-xs ${
              quizDone.mistakes === 0 ? 'border-jade/40 bg-jade-soft text-jade' : 'border-ochre/40 bg-ochre-soft text-ochre'
            }`}
            role="status"
          >
            {quizDone.mistakes === 0
              ? 'Completed with zero mistakes — attempt recorded (handwriting).'
              : `Completed with ${quizDone.mistakes} mistake${quizDone.mistakes === 1 ? '' : 's'} — attempt recorded (handwriting).`}
          </div>
        ) : null}
      </div>

      <KeycapHint
        items={[
          { key: 'Z', label: 'undo stroke (free draw tab)' },
          { key: 'X', label: 'clear canvas (free draw tab)' },
        ]}
      />
    </div>
  );
}
