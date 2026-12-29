'use client';

/**
 * 问师 Answer blocks — the modular rich renderer.
 *
 * Structured replies render as calm modules: summary, per-term nuance cards
 * (hanzi term + mono gold pinyin + register chip + speakable examples), a
 * head-to-head A/B comparison card, audio lines, and 2-4 micro-checks with
 * immediate jade/cinnabar feedback (micro-checks are NOT FSRS reviews — that
 * is stated honestly under the button). Plain replies render as preformatted
 * paragraphs, with any line that is ≥50% CJK treated as a Chinese example and
 * given a play button. Every Chinese string speaks through
 * window.speechSynthesis (zh-CN, rate 0.92, cancel-previous); when the browser
 * has no speechSynthesis the button says so and does nothing.
 */

import * as React from 'react';
import { BookmarkPlus, Check, Volume2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { cjkRatio, type MicroCheckData, type NuanceCardData, type ComparisonData, type ParsedAnswer, type StructuredAnswer } from './tutorModel';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

// ---------------------------------------------------------------------------
// The small speaker — zh-CN, rate 0.92, honestly disabled without TTS
// ---------------------------------------------------------------------------

/** No-op external-store subscription — one-shot capability read, hydration-safe. */
function subscribeNoop(): () => void {
  return () => {};
}

function SpeakButton({ text }: { text: string }) {
  // speechSynthesis availability is read via useSyncExternalStore (server
  // snapshot false, client snapshot real) — no setState-in-effect, no
  // hydration mismatch.
  const supported = React.useSyncExternalStore(
    subscribeNoop,
    () => typeof window !== 'undefined' && 'speechSynthesis' in window,
    () => false,
  );
  const [speaking, setSpeaking] = React.useState(false);

  function speak() {
    if (!supported) return;
    const synth = window.speechSynthesis;
    synth.cancel(); // one voice at a time — cancel the previous utterance
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.92;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  }

  return (
    <button
      type="button"
      onClick={speak}
      disabled={!supported}
      title={supported ? `Listen: ${text}` : 'TTS unavailable'}
      aria-label={supported ? `Listen to ${text}` : 'Text-to-speech unavailable'}
      className={cn(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface text-ink-2 state-change',
        'hover:border-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40',
        speaking && 'border-jade text-jade',
      )}
    >
      <Volume2 size={13} />
    </button>
  );
}

/** A Chinese line + its play button, used by examples and audio lines. */
function ChineseLine({ zh }: { zh: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-card border border-hairline bg-subtle px-3 py-2">
      <SpeakButton text={zh} />
      <p className="zh-example min-w-0 flex-1 text-ink">{zh}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Nuance comparison cards
// ---------------------------------------------------------------------------

function NuanceCardView({ card }: { card: NuanceCardData }) {
  return (
    <article className="rounded-card border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-hanzi text-[28px] font-semibold leading-tight text-ink">{card.term}</span>
        {card.register ? (
          <span
            className="seal-label rounded-chip border px-2 py-0.5"
            style={{
              color: 'var(--accent-plum)',
              borderColor: 'color-mix(in srgb, var(--accent-plum) 38%, transparent)',
              background: 'var(--accent-plum-soft)',
            }}
          >
            {card.register}
          </span>
        ) : null}
      </div>
      {card.pinyin ? (
        <p className="mt-1 font-mono text-[12px]" style={{ color: 'var(--accent-gold)' }}>
          {card.pinyin}
        </p>
      ) : null}
      {card.meaning ? <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{card.meaning}</p> : null}
      {card.examples.length ? (
        <ul className="mt-3 space-y-2">
          {card.examples.map((ex) => (
            <li key={ex.zh}>
              <ChineseLine zh={ex.zh} />
              {ex.en ? <p className="mt-1 px-1 text-[12px] leading-relaxed text-ink-2">{ex.en}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Head-to-head comparison
// ---------------------------------------------------------------------------

function ComparisonView({ comparison }: { comparison: ComparisonData }) {
  return (
    <article className="recessed p-4">
      <SectionLabel>head-to-head · 对比</SectionLabel>
      {comparison.verdict ? (
        <p className="mt-2 text-[13.5px] font-semibold leading-relaxed text-ink">{comparison.verdict}</p>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-card border border-hairline bg-surface p-3.5" style={{ borderTop: '2px solid var(--accent-plum)' }}>
          <div className="flex items-baseline gap-2">
            <span className="seal-label" style={{ color: 'var(--accent-plum)' }}>
              A
            </span>
            <span className="font-hanzi text-[22px] font-semibold leading-tight text-ink">{comparison.a}</span>
          </div>
          {comparison.whenToUseA ? (
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">
              <span className="micro-label mr-1 text-ink-3">use A when</span>
              {comparison.whenToUseA}
            </p>
          ) : null}
        </div>
        <div className="rounded-card border border-hairline bg-surface p-3.5" style={{ borderTop: '2px solid var(--accent-gold)' }}>
          <div className="flex items-baseline gap-2">
            <span className="seal-label" style={{ color: 'var(--accent-gold)' }}>
              B
            </span>
            <span className="font-hanzi text-[22px] font-semibold leading-tight text-ink">{comparison.b}</span>
          </div>
          {comparison.whenToUseB ? (
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">
              <span className="micro-label mr-1 text-ink-3">use B when</span>
              {comparison.whenToUseB}
            </p>
          ) : null}
        </div>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Micro-checks — immediate feedback, honest about what they are
// ---------------------------------------------------------------------------

function MicroCheckView({ check, index }: { check: MicroCheckData; index: number }) {
  const [chosen, setChosen] = React.useState<number | null>(null);
  const [revealed, setRevealed] = React.useState(false);
  const answered = chosen !== null || revealed;

  // the correct option index, resolved from either shape the contract allows
  // (index number or the option text); -1 = no answer key in the reply
  const answerText = typeof check.answer === 'string' ? check.answer : undefined;
  const correctIndex =
    typeof check.answer === 'number'
      ? check.answer
      : answerText !== undefined
        ? check.options.findIndex((o) => o.trim().toLowerCase() === answerText.trim().toLowerCase())
        : -1;
  const verdict = chosen !== null && correctIndex >= 0 ? chosen === correctIndex : null;

  function optionTone(i: number): string {
    if (!answered) return 'border-hairline bg-surface text-ink hover:border-strong';
    if (correctIndex >= 0 && correctIndex === i) return 'border-jade/50 bg-jade-soft text-jade';
    if (i === chosen) {
      // no answer key → neutral: never fake a right/wrong tint
      return verdict === false ? 'border-cinnabar/50 bg-cinnabar-soft text-cinnabar' : 'border-strong bg-surface text-ink';
    }
    return 'border-hairline bg-surface text-ink-3';
  }

  return (
    <li className="rounded-card border border-hairline bg-surface p-3.5">
      <div className="flex items-start gap-2">
        <span className="font-mono text-[10px] text-ink-3">{index + 1}</span>
        <p className="text-[13px] font-medium leading-relaxed text-ink">{check.question}</p>
      </div>

      {check.options.length ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {check.options.map((opt, i) => (
            <button
              key={`${opt}-${i}`}
              type="button"
              onClick={() => {
                if (answered) return;
                setChosen(i);
              }}
              aria-disabled={answered}
              className={cn('rounded-chip border px-2.5 py-1.5 text-left text-[12.5px] leading-snug state-change', optionTone(i))}
            >
              {opt}
            </button>
          ))}
        </div>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          className="mt-2"
          onClick={() => setRevealed(true)}
          disabled={revealed}
        >
          Reveal answer
        </Button>
      )}

      {/* verdict + explanation — only after answering */}
      {answered ? (
        <div className="mt-2.5 space-y-1.5">
          {verdict !== null ? (
            <p className={cn('text-[12px] font-semibold', verdict ? 'text-jade' : 'text-cinnabar')}>
              {verdict ? '对 — correct' : '再想想 — not this one'}
            </p>
          ) : null}
          {answerText !== undefined && (!check.options.length || verdict === false) ? (
            <p className="text-[12.5px] leading-relaxed text-ink-2">
              <span className="micro-label mr-1 text-ink-3">answer</span>
              {answerText}
            </p>
          ) : null}
          {check.explanation ? (
            <p className="rounded-card border border-hairline bg-subtle px-3 py-2 text-[12px] leading-relaxed text-ink-2">
              {check.explanation}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Structured / plain renderers
// ---------------------------------------------------------------------------

function StructuredView({ answer }: { answer: StructuredAnswer }) {
  return (
    <div className="space-y-5">
      {answer.summary ? (
        <div className="recessed p-3.5">
          <SectionLabel>summary · 要点</SectionLabel>
          <p className="mt-1.5 text-[14px] leading-relaxed text-ink">{answer.summary}</p>
        </div>
      ) : null}

      {answer.nuance.length ? (
        <div>
          <SectionLabel>nuance cards · 辨析</SectionLabel>
          <div className={cn('mt-2 grid gap-4', answer.nuance.length > 1 && 'sm:grid-cols-2')}>
            {answer.nuance.map((card) => (
              <NuanceCardView key={card.term} card={card} />
            ))}
          </div>
        </div>
      ) : null}

      {answer.comparison ? <ComparisonView comparison={answer.comparison} /> : null}

      {answer.audioLines.length ? (
        <div>
          <SectionLabel>audio lines · 听</SectionLabel>
          <ul className="mt-2 space-y-2">
            {answer.audioLines.map((line) => (
              <li key={line}>
                <ChineseLine zh={line} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {answer.microChecks.length ? (
        <div>
          <SectionLabel>micro-checks · 小测</SectionLabel>
          <ul className="mt-2 space-y-2.5">
            {answer.microChecks.slice(0, 4).map((check, i) => (
              <MicroCheckView key={`${check.question}-${i}`} check={check} index={i} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function PlainView({ raw }: { raw: string }) {
  const lines = raw.split(/\r?\n/);
  return (
    <div className="space-y-2.5">
      {lines.map((line, i) => {
        const t = line.trim();
        if (!t) return <div key={i} aria-hidden="true" className="h-1.5" />;
        if (/^```/.test(t)) return null; // strip stray fence markers
        const cjkChars = t.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
        if (cjkRatio(t) >= 0.5 && cjkChars >= 2) {
          return (
            <div key={i}>
              <ChineseLine zh={t} />
            </div>
          );
        }
        return (
          <p key={i} className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">
            {t}
          </p>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The answer surface
// ---------------------------------------------------------------------------

export function TutorAnswer({
  question,
  parsed,
  onSaveNote,
  saveState,
  answerRef,
}: {
  question: string;
  parsed: ParsedAnswer | null;
  onSaveNote: () => void;
  saveState: SaveState;
  answerRef: React.RefObject<HTMLElement | null>;
}) {
  if (!parsed) return null;
  return (
    <section ref={answerRef} className="sheet p-4 sm:p-5" aria-label="Tutor answer">
      <header className="mb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="micro-label text-ink-3">answer · 答</span>
          <span
            className="seal-label rounded-chip border px-2 py-0.5"
            style={{
              color: 'var(--accent-plum)',
              borderColor: 'color-mix(in srgb, var(--accent-plum) 38%, transparent)',
              background: 'var(--accent-plum-soft)',
            }}
          >
            {parsed.kind === 'structured' ? 'structured cards' : 'plain text'}
          </span>
        </div>
        <p className="mt-1.5 font-mono text-[10.5px] leading-relaxed text-ink-3">Q — {question.trim() || '(untitled question)'}</p>
      </header>

      {parsed.kind === 'structured' ? <StructuredView answer={parsed.answer} /> : <PlainView raw={parsed.raw} />}

      <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-hairline pt-4">
        <Button
          variant="outline"
          size="sm"
          onClick={onSaveNote}
          disabled={saveState === 'saving' || saveState === 'saved'}
        >
          {saveState === 'saved' ? <Check size={13} /> : <BookmarkPlus size={13} />}
          {saveState === 'saved' ? 'Saved to Notes' : saveState === 'saving' ? 'Saving…' : 'Save to Notes'}
        </Button>
        {saveState === 'saved' ? (
          <span role="status" className="inline-flex items-center gap-1 text-[12px] text-jade state-change">
            <Check size={13} /> Written to 手记 with the tutor tag
          </span>
        ) : saveState === 'error' ? (
          <span role="alert" className="text-[12px] text-cinnabar">
            Could not write the note — nothing was saved. Try again.
          </span>
        ) : (
          <span className="text-[11px] leading-snug text-ink-3">
            Creates a real note in 手记 · micro-checks never write to your review schedule
          </span>
        )}
      </div>
    </section>
  );
}
