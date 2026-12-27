'use client';

/**
 * Mode 4 — Writing & Paragraph Structure Clinic (F4).
 * Pick 2-4 targets (weak words + connector presets), write ≥30 chars, submit
 * into the Tier-2 self-assessment rubric, record the attempt honestly, then
 * optionally copy the clinic prompt to a free AI chat and paste the feedback
 * back — advisory only, never mutating mastery.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ClipboardCopy, Check } from 'lucide-react';
import { db } from '@/lib/db/db';
import { buildSimplificationMap } from '@/lib/dictionary/dictionary';
import { gradeExercise } from '@/lib/lessons/grading';
import { buildHandoffFromState } from '@/lib/ai/handoff';
import { ulid } from 'ulid';
import { Button } from '@/components/ui/button';
import { Textarea, SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { StatChip, useToast, copyText } from '@/components/learn/toast';
import type { Exercise, LearnerItem } from '@/lib/domain/types';

const CONNECTORS = ['但是', '因为…所以', '虽然…可是', '不但…而且'] as const;
const MIN_CHARS = 30;

/** Deterministic scaffold woven from the selected targets — honestly labeled as
 *  a structure demonstration, never presented as a native-authored answer. */
function buildSampleAnswer(targets: string[]): string {
  const words = targets.filter((t) => !(CONNECTORS as readonly string[]).includes(t));
  const pick = (i: number) => words[i % Math.max(words.length, 1)] ?? '这个';
  const frames: string[] = [];
  for (const t of targets) {
    switch (t) {
      case '因为…所以':
        frames.push(`因为${pick(0)}很好，所以我很喜欢。`);
        break;
      case '虽然…可是':
        frames.push(`虽然${pick(1)}有一点儿难，可是很有意思。`);
        break;
      case '不但…而且':
        frames.push(`${pick(0)}不但有用，而且很有意思。`);
        break;
      case '但是':
        frames.push(`${pick(0)}很好，但是有一点儿贵。`);
        break;
      default:
        frames.push(`我觉得${t}很有意思。`);
    }
  }
  return frames.join('') || '因为这里很好，所以我常常来。';
}

export function WritingClinic() {
  const toast = useToast();
  const [targets, setTargets] = React.useState<string[]>([]);
  const [text, setText] = React.useState('');
  const [result, setResult] = React.useState<ReturnType<typeof gradeExercise> | null>(null);
  const [rubricTicks, setRubricTicks] = React.useState<Record<string, boolean>>({});
  const [recorded, setRecorded] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState('');
  const [showFeedback, setShowFeedback] = React.useState(false);
  const [simplify, setSimplify] = React.useState<((s: string) => string) | undefined>();

  const weakItems = useLiveQuery(
    async () => {
      const items = await db.learnerItems.toArray();
      return items.filter((i) => i.type === 'word' && i.dimensions.overall?.state === 'learning').slice(0, 8) as LearnerItem[];
    },
    [],
    [] as LearnerItem[],
  );

  React.useEffect(() => {
    let alive = true;
    buildSimplificationMap()
      .then((m) => {
        if (alive) setSimplify(() => (s: string) => [...s].map((ch) => m.get(ch) ?? ch).join(''));
      })
      .catch(() => {
        /* grading still works without the map */
      });
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (t: string) => {
    setResult(null);
    setRecorded(null);
    setRubricTicks({});
    setTargets((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  };

  const inRange = targets.length >= 2 && targets.length <= 4;
  const charCount = [...text.trim()].length;

  const exercise: Exercise = React.useMemo(
    () => ({
      kind: 'free-writing',
      id: 'writing-clinic',
      prompt: `Write a short Chinese paragraph using at least two of your targets: ${targets.join('、') || '(pick targets first)'}.`,
      minChars: MIN_CHARS,
      sampleAnswer: buildSampleAnswer(targets),
      explanation:
        'Structure hint — Time → Place → Manner → Verb, and topic-comment sentence frames. Compare with the sample honestly before ticking the rubric.',
      dimension: 'production',
    }),
    [targets],
  );

  function submit() {
    if (!inRange) return;
    const res = gradeExercise(exercise, text, simplify ? { simplify } : {});
    setResult(res);
    setRubricTicks({});
    setRecorded(null);
  }

  function record() {
    if (!result) return;
    const allOk = (result.rubric ?? []).every((r) => rubricTicks[r.id]);
    void db.attempts.put({
      id: ulid(),
      ts: Date.now(),
      dimension: 'production',
      kind: 'lesson-exercise',
      exerciseId: 'writing-clinic',
      correct: allOk,
      response: text,
      expected: result.expected,
    });
    setRecorded(allOk ? 'Recorded — all rubric checks pass.' : 'Recorded — rubric has open issues (honest).');
    toast('Clinic attempt recorded to the attempts ledger (production dimension).', 'jade');
  }

  async function copyClinicPrompt() {
    const prompt = await buildHandoffFromState({
      sessionKind: 'lesson',
      errors: [
        {
          prompt: `clinic — write a natural Chinese paragraph using: ${targets.join('、')}`,
          response: text || '(nothing written yet)',
          expected: 'natural Chinese paragraph',
        },
      ],
      targets: targets.map((t) => ({ word: t })),
      focusNote: 'paragraph structure: Time → Place → Manner → Verb; topic-comment',
    });
    const ok = await copyText(prompt);
    toast(
      ok ? 'Clinic prompt copied — paste into any AI chat, then paste the feedback below.' : 'Clipboard blocked.',
      ok ? 'jade' : 'cinnabar',
    );
  }

  return (
    <div className="space-y-6">
      {/* target selection */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="wc-targets">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="wc-targets" className="text-[15px] font-semibold text-ink">
            Choose 2-4 targets
          </h2>
          <StatChip label="selected" value={`${targets.length}/2-4`} tone={inRange ? 'jade' : 'ochre'} />
        </div>

        {weakItems.length ? (
          <div className="mt-3">
            <SectionLabel className="mb-1.5">your weak words (Learning state)</SectionLabel>
            <div className="flex flex-wrap gap-1.5">
              {weakItems.map((i) => {
                const on = targets.includes(i.key);
                return (
                  <button
                    key={i.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(i.key)}
                    className={`state-change rounded-chip border px-2 py-1 font-hanzi text-[15px] ${
                      on ? 'border-ochre bg-ochre-soft text-ochre' : 'border-hairline bg-surface text-ink-2 hover:border-strong'
                    }`}
                  >
                    {i.key}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-ink-3">
            No Learning-state words yet — pick connectors only, or add words to review elsewhere first.
          </p>
        )}

        <div className="mt-3">
          <SectionLabel className="mb-1.5">connector presets</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {CONNECTORS.map((c) => {
              const on = targets.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(c)}
                  className={`state-change rounded-chip border px-2 py-1 font-hanzi text-[15px] ${
                    on ? 'border-indigo bg-indigo-soft text-indigo' : 'border-hairline bg-surface text-ink-2 hover:border-strong'
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>
        {!inRange ? (
          <p className="mt-2 text-xs text-ochre">Pick at least 2 targets (max 4) to unlock the writing area.</p>
        ) : null}
      </section>

      {/* writing area */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="wc-write">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="wc-write" className="text-[15px] font-semibold text-ink">
            Write
          </h2>
          <StatChip label="chars" value={`${charCount}/${MIN_CHARS}`} tone={charCount >= MIN_CHARS ? 'jade' : 'neutral'} />
        </div>
        <p className="mt-1 text-xs leading-relaxed text-ink-3">
          Sample structure — Time → Place → Manner → Verb; topic-comment sentences. Minimum {MIN_CHARS} characters.
        </p>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          disabled={!inRange}
          placeholder="因为这家饭馆很近，所以我常常去。虽然菜有点辣，但是很好吃…"
          className="mt-3 font-hanzi text-[16px] leading-[1.9]"
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm" disabled={!inRange || charCount === 0} onClick={submit}>
            Submit for self-assessment
          </Button>
          {result ? <StatChip label="tier" value={result.tier} tone="ochre" /> : null}
        </div>
      </section>

      {/* rubric verdict */}
      {result ? (
        <section className="rounded-card border border-hairline bg-inspector p-4 sm:p-5" aria-labelledby="wc-rubric">
          <h2 id="wc-rubric" className="text-[15px] font-semibold text-ink">
            Self-assessment rubric
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{result.verdict}</p>
          <ul className="mt-3 space-y-1.5">
            {(result.rubric ?? []).map((r) => (
              <li key={r.id} className="flex items-start gap-2">
                <input
                  id={`wc-${r.id}`}
                  type="checkbox"
                  checked={Boolean(rubricTicks[r.id])}
                  onChange={(e) => setRubricTicks((t) => ({ ...t, [r.id]: e.target.checked }))}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--jade)]"
                />
                <label htmlFor={`wc-${r.id}`} className="cursor-pointer">
                  <span className="text-[13px] font-medium text-ink-2">{r.label}</span>
                  <span className="ml-2 text-[11px] text-ink-3">{r.hint}</span>
                </label>
              </li>
            ))}
          </ul>
          <details className="mt-3 rounded-card border border-hairline bg-surface px-3 py-2">
            <summary className="cursor-pointer text-[13px] font-medium text-ink-2">Reveal sample answer</summary>
            <p className="mt-1.5 font-hanzi text-[15px] leading-relaxed text-ink-2">{result.expected}</p>
            <p className="mt-1 text-[11px] text-ink-3">Honest note — the sample is built from your targets, not a native-authored model answer.</p>
          </details>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={record}>
              <Check size={14} /> Record attempt {recorded ? 'again' : ''}
            </Button>
            {recorded ? <span className="text-xs text-jade">{recorded}</span> : null}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
            The recorded row goes to db.attempts (kind lesson-exercise, dimension production, correct = your rubric
            ticks). It never auto-mutates mastery — only graded FSRS reviews do.
          </p>
        </section>
      ) : null}

      {/* AI feedback paste-back */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="wc-ai">
        <h2 id="wc-ai" className="text-[15px] font-semibold text-ink">
          Ask a free AI chat (optional)
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
          Copy the clinic prompt with your written text and targets attached, paste it into any ChatGPT/Claude chat,
          then paste the feedback below.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={!text.trim()} onClick={copyClinicPrompt}>
            <ClipboardCopy size={14} /> Copy clinic prompt to AI
          </Button>
          {targets.length ? <SealBadge tone="ochre" mono>targets: {targets.join('、')}</SealBadge> : null}
        </div>
        <Textarea
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          rows={5}
          placeholder="Paste the AI feedback here…"
          className="mt-3"
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={!feedback.trim()} onClick={() => setShowFeedback((s) => !s)}>
            {showFeedback ? 'Hide feedback' : 'Show feedback'}
          </Button>
        </div>
        {showFeedback && feedback.trim() ? (
          <div className="mt-3 rounded-card border border-hairline bg-inspector p-3">
            <SealBadge tone="ochre" mono>
              AI feedback (advisory only — never mutates mastery)
            </SealBadge>
            <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">{feedback}</p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
