'use client';

/**
 * DrillRunner — the interactive practice loop (演练 runner).
 *
 * Prompt → reveal → grade, with three honest interaction modes:
 *   self  — reveal, then self-grade Correct/Wrong (weak-vocab, mistakes,
 *           grammar, reading, production, handwriting)
 *   tone  — four auto-graded tone buttons (tones drill)
 *   typed — typed answer with punctuation-free auto-compare + traditional
 *           character tolerance (listening drill; Web Speech zh-CN rate 0.92,
 *           honest pinyin substitute when speechSynthesis is unavailable)
 *
 * EVERY graded item is persisted FIRST as a real AttemptRow (db.attempts,
 * ulid id, exerciseId `practice:<source>`) plus an AuditEventRow
 * (db.auditEvents via recordAudit, category 'review', subject
 * `drill:<source>`). If the write fails the runner stays on the item and
 * shows the real error — a verdict is never displayed without a ledger row.
 *
 * Keyboard: Space reveals / advances, 1 = wrong, 2 = correct, 1-4 pick a
 * tone, Enter checks the typed answer, Escape exits. Keys are ignored while
 * typing in the answer input (the input handles its own Enter).
 */
import * as React from 'react';
import { ArrowLeft, Check, Eye, Volume2, X } from 'lucide-react';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { recordAudit } from '@/lib/audit/audit';
import { toSimplified } from '@/lib/dictionary/dictionary';
import { toast } from '@/components/notes/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/controls';
import type { AttemptRow } from '@/lib/domain/types';
import { DRILL_META, normalizeForCompare } from './drill-data';
import type { DrillItem, DrillMeta, GradedItem } from './drill-data';
import { DrillSummary } from './DrillSummary';

/** Web Speech playback — zh-CN at 0.92, mirroring the app's TTS pattern. */
function speak(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 0.92;
  window.speechSynthesis.speak(u);
}

export function DrillRunner({
  meta,
  items,
  onExit,
}: {
  meta: DrillMeta;
  items: DrillItem[];
  onExit: () => void;
}) {
  const [queue, setQueue] = React.useState<DrillItem[]>(items);
  const [idx, setIdx] = React.useState(0);
  const [revealed, setRevealed] = React.useState(false);
  /** auto-grade verdict for tone/typed items (null = not answered yet) */
  const [verdict, setVerdict] = React.useState<boolean | null>(null);
  const [typed, setTyped] = React.useState('');
  const [graded, setGraded] = React.useState<GradedItem[]>([]);
  const [persisting, setPersisting] = React.useState(false);
  const [ttsOk] = React.useState(
    // The runner only mounts after a user click, never during SSR/hydration,
    // so reading window here is safe (mirrors SpeakerButton's capability check).
    () => typeof window !== 'undefined' && 'speechSynthesis' in window,
  );
  const [phase, setPhase] = React.useState<'run' | 'summary'>('run');

  const item = queue[idx];

  // Listening: speak each item as it becomes current (skipped when TTS absent).
  React.useEffect(() => {
    if (phase !== 'run' || !ttsOk || !item?.ttsText) return;
    speak(item.ttsText);
  }, [idx, phase, ttsOk, item]);

  // ------------------------------------------------------------- persistence
  async function persist(it: DrillItem, correct: boolean, response: string): Promise<boolean> {
    setPersisting(true);
    try {
      const attempt: AttemptRow = {
        id: ulid(),
        ts: Date.now(),
        itemId: it.itemId,
        lessonId: it.lessonId,
        dimension: it.dimension,
        kind: it.kind,
        correct,
        response,
        expected: it.expected,
        exerciseId: `practice:${it.source}`,
      };
      await db.attempts.put(attempt);
      await recordAudit({
        actor: 'user',
        category: 'review',
        action: 'practice-drill',
        subject: `drill:${it.source}`,
        detail: `${DRILL_META[it.source].en} drill — ${correct ? 'correct' : 'wrong'}: ${it.expected.slice(0, 48)}`,
        payload: { drill: it.source, correct, dimension: it.dimension, itemId: it.itemId },
      });
      setGraded((g) => [...g, { item: it, correct, response }]);
      return true;
    } catch (err) {
      toast(
        err instanceof Error
          ? `Attempt not recorded: ${err.message}`
          : 'Attempt could not be written to the ledger — try grading again.',
        'error',
      );
      return false;
    } finally {
      setPersisting(false);
    }
  }

  function advance() {
    if (idx + 1 >= queue.length) {
      setPhase('summary');
    } else {
      setIdx(idx + 1);
      setRevealed(false);
      setVerdict(null);
      setTyped('');
    }
  }

  // ------------------------------------------------------------ interactions
  async function gradeSelf(correct: boolean) {
    if (!item || item.mode !== 'self' || !revealed || persisting) return;
    const ok = await persist(item, correct, `self-assessed: ${correct ? 'correct' : 'wrong'}`);
    if (ok) advance();
  }

  async function answerTone(choice: number) {
    if (!item || item.mode !== 'tone' || verdict !== null || persisting) return;
    const correct = item.tone === choice;
    setVerdict(correct);
    setRevealed(true);
    const ok = await persist(item, correct, `tone ${choice}`);
    if (!ok) {
      setVerdict(null);
      setRevealed(false);
    }
  }

  async function checkTyped() {
    if (!item || item.mode !== 'typed' || verdict !== null || persisting) return;
    const raw = typed.trim();
    let correct = raw !== '' && normalizeForCompare(raw) === normalizeForCompare(item.expected);
    if (!correct && raw !== '') {
      // tolerate traditional spellings via the CC-CEDICT-derived map
      const simplified = await toSimplified(raw);
      correct = normalizeForCompare(simplified) === normalizeForCompare(item.expected);
    }
    setVerdict(correct);
    setRevealed(true);
    const ok = await persist(item, correct, raw || '(empty)');
    if (!ok) {
      setVerdict(null);
      setRevealed(false);
    }
  }

  function repeatWrong() {
    const wrong = graded.filter((g) => !g.correct).map((g) => g.item);
    if (!wrong.length) return;
    setQueue(wrong);
    setIdx(0);
    setRevealed(false);
    setVerdict(null);
    setTyped('');
    setGraded([]);
    setPhase('run');
  }

  // --------------------------------------------------------------- keyboard
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (phase !== 'run' || !item) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return; // the answer input handles its own Enter
      }
      if (e.key === 'Escape') {
        onExit();
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        if (item.mode === 'self') {
          if (!revealed) setRevealed(true);
        } else if (verdict !== null) {
          advance();
        }
        return;
      }
      if (e.key === 'Enter' && item.mode !== 'self' && verdict !== null) {
        advance();
        return;
      }
      if (item.mode === 'self' && revealed) {
        if (e.key === '1') void gradeSelf(false);
        if (e.key === '2') void gradeSelf(true);
        return;
      }
      if (item.mode === 'tone' && verdict === null && ['1', '2', '3', '4'].includes(e.key)) {
        void answerTone(Number(e.key));
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------------------ render
  if (phase === 'summary') {
    return (
      <DrillSummary
        meta={meta}
        results={graded}
        onDone={onExit}
        onRepeatWrong={() => repeatWrong()}
      />
    );
  }

  if (!item) {
    return (
      <section className="sheet flex flex-col items-start gap-3 p-6" aria-label="Drill runner">
        <p className="text-sm text-ink-2">No drill items are available right now.</p>
        <Button variant="outline" size="sm" onClick={onExit}>
          <ArrowLeft size={13} /> All drills
        </Button>
      </section>
    );
  }

  const progress = queue.length > 0 ? ((idx + 1) / queue.length) * 100 : 0;
  const mixedSources = new Set(queue.map((q) => q.source));

  return (
    <section className="sheet flex flex-col gap-5 p-6" aria-label={`${meta.en} drill runner`}>
      {/* runner header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="ghost" size="sm" onClick={onExit} aria-label="Exit drill">
            <ArrowLeft size={13} /> All drills
          </Button>
          <span className="font-mono text-[11px] font-semibold tracking-[0.18em]" style={{ color: meta.accent }}>
            {meta.num}
          </span>
          <span className="font-hanzi text-[17px] font-semibold text-ink">{meta.hanzi}</span>
          <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">{meta.en}</span>
          {meta.key === 'mixed' && (
            <span
              className="rounded-chip border border-hairline bg-subtle px-1.5 py-px font-mono text-[10px] uppercase tracking-wide text-ink-3"
              title={[...mixedSources].join(' · ')}
            >
              {mixedSources.size} sources
            </span>
          )}
        </div>
        <span className="font-mono text-[11px] tabular-nums text-ink-3">
          item {idx + 1} / {queue.length}
        </span>
      </div>
      <div className="h-0.5 w-full bg-rail" role="presentation">
        <div className="h-full state-change" style={{ width: `${progress}%`, background: meta.accent }} />
      </div>

      {/* prompt */}
      <div className="flex flex-col items-center gap-3 py-4 text-center">
        {meta.key === 'mixed' && (
          <span
            className="rounded-chip border border-hairline bg-subtle px-1.5 py-px font-mono text-[10px] uppercase tracking-wide text-ink-3"
          >
            from {DRILL_META[item.source].hanzi} · {DRILL_META[item.source].en}
          </span>
        )}
        {item.mode === 'typed' ? (
          ttsOk ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => item.ttsText && speak(item.ttsText)}
                className="state-change flex h-14 w-14 items-center justify-center rounded-full border border-hairline bg-surface text-ink-2 hover:border-strong hover:text-ink"
                aria-label="Replay audio"
              >
                <Volume2 size={22} />
              </button>
              <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">
                tap to replay · zh-CN · rate 0.92
              </span>
            </div>
          ) : (
            <div className="flex max-w-md flex-col items-center gap-1.5 rounded-card border border-ochre/30 bg-ochre-soft px-4 py-3">
              <span className="font-mono text-[10px] uppercase tracking-wide text-ochre">
                speechSynthesis unavailable
              </span>
              <span className="text-[13px] leading-relaxed text-ink-2">
                This browser exposes no speech synthesis, so the drill shows the pinyin instead of playing audio —
                read it and type the word it says.
              </span>
              <span className="font-mono text-[20px] text-ink">{item.audioSubstitute}</span>
            </div>
          )
        ) : item.source === 'handwriting' ? (
          <div
            className={`tianzige-gold flex items-center justify-center rounded-card ${
              (item.promptHanzi?.length ?? 0) > 1 ? 'h-32 px-6' : 'h-32 w-32'
            }`}
          >
            <span
              className="font-hanzi leading-none text-ink"
              style={{ fontSize: (item.promptHanzi?.length ?? 0) > 1 ? 44 : 64 }}
            >
              {item.promptHanzi}
            </span>
          </div>
        ) : (
          <div className="max-w-[52ch]">
            <span
              className={`font-hanzi font-semibold text-ink ${
                (item.promptHanzi?.length ?? 0) > 12
                  ? 'text-left text-[24px] leading-loose'
                  : (item.promptHanzi?.length ?? 0) > 6
                    ? 'text-[30px] leading-relaxed'
                    : 'text-[44px] leading-tight'
              }`}
            >
              {item.promptHanzi}
            </span>
          </div>
        )}
        {item.promptText && <p className="max-w-md text-sm leading-relaxed text-ink-2">{item.promptText}</p>}
        {item.promptCaption && (
          <p className="font-mono text-[11px] text-ink-3">{item.promptCaption}</p>
        )}
      </div>

      {/* interaction */}
      {item.mode === 'self' && !revealed && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => setRevealed(true)}>
            <Eye size={14} /> Reveal <span className="ml-1 font-mono text-[10px] text-ink-3">space</span>
          </Button>
        </div>
      )}

      {item.mode === 'tone' && verdict === null && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[1, 2, 3, 4].map((t) => (
            <Button
              key={t}
              variant="outline"
              disabled={persisting}
              onClick={() => void answerTone(t)}
              aria-label={`Tone ${t}`}
            >
              <span className="font-mono text-[12px] text-ink-3">{t}</span>
              <span className="font-hanzi text-[16px]">{'āáǎà'[t - 1]}</span>
              <span className="text-xs">Tone {t}</span>
            </Button>
          ))}
        </div>
      )}

      {item.mode === 'typed' && (
        <div className="flex flex-col items-center gap-2">
          <div className="flex w-full max-w-md gap-2">
            <Input
              key={item.uid}
              value={typed}
              autoFocus
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void checkTyped();
                }
              }}
              disabled={verdict !== null || persisting}
              placeholder="type the word in hanzi"
              aria-label="Your answer in hanzi"
              className="text-center"
            />
            {verdict === null && (
              <Button variant="outline" disabled={persisting || !typed.trim()} onClick={() => void checkTyped()}>
                <Check size={14} /> Check
              </Button>
            )}
          </div>
          <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">
            punctuation is ignored · traditional spellings accepted
          </span>
        </div>
      )}

      {/* reveal */}
      {revealed && (
        <div className="recessed flex flex-col gap-2 p-4">
          <div className="seal-label text-ink-3">Reveal</div>
          {item.revealHanzi && (
            <div className="max-h-48 overflow-y-auto text-left">
              <span className="font-hanzi text-[26px] leading-loose text-ink">{item.revealHanzi}</span>
            </div>
          )}
          {item.revealPinyin && <div className="font-mono text-[15px] text-jade">{item.revealPinyin}</div>}
          <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-left">
            {item.revealLines.map((line, i) => (
              <li key={i} className="text-[13px] leading-relaxed text-ink-2">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* verdict + next (auto-graded modes) */}
      {verdict !== null && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className={`flex items-center gap-2 text-[13px] font-medium ${
              verdict ? 'text-jade' : 'text-cinnabar'
            }`}
            role="status"
          >
            {verdict ? <Check size={15} /> : <X size={15} />}
            {verdict ? 'Correct — recorded to your attempt ledger.' : 'Not a match — recorded to your attempt ledger.'}
          </div>
          <Button variant="outline" disabled={persisting} onClick={advance}>
            Next <span className="ml-1 font-mono text-[10px] text-ink-3">space</span>
          </Button>
        </div>
      )}

      {/* self-grade buttons */}
      {item.mode === 'self' && revealed && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="outline"
            disabled={persisting}
            className="border-cinnabar/40 bg-cinnabar-soft text-cinnabar hover:bg-cinnabar-soft"
            onClick={() => void gradeSelf(false)}
          >
            <X size={14} /> Wrong <span className="ml-1 font-mono text-[10px] opacity-70">1</span>
          </Button>
          <Button
            variant="outline"
            disabled={persisting}
            className="border-jade/40 bg-jade-soft text-jade hover:bg-jade-soft"
            onClick={() => void gradeSelf(true)}
          >
            <Check size={14} /> Correct <span className="ml-1 font-mono text-[10px] opacity-70">2</span>
          </Button>
        </div>
      )}

      {/* keyboard legend */}
      <div className="border-t border-hairline pt-2 font-mono text-[10px] uppercase tracking-wide text-ink-3">
        {item.mode === 'self'
          ? 'space reveal · 1 wrong · 2 correct · esc exit'
          : item.mode === 'tone'
            ? '1-4 pick tone · space next · esc exit'
            : 'enter check · space next · esc exit'}
      </div>
    </section>
  );
}
