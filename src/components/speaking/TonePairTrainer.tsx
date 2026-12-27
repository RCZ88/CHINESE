'use client';

/**
 * TonePairTrainer — Studio A of the Speaking & Tone Studio.
 *
 * 20-pair matrix (1-1 … 4-4) colored by LIVE per-pair accuracy from the
 * persisted confusion matrix (getToneConfusion); sandhi drill chips; per-word
 * drill cards with a two-column "What did you hear?" tone test recording one
 * observation PER SYLLABLE via recordToneObservation; and the confusion
 * heatmap (5×5, heard rows × actual cols) with worstConfusions list and the
 * Chao tone legend. Keyboard: 1-5 answer tones · Enter submit / next.
 */
import * as React from 'react';
import {
  TONE_PAIRS,
  SANDHI_DRILLS,
  drillFor,
  recordToneObservation,
  getToneConfusion,
  worstConfusions,
  confusionTotal,
  type DrillWord,
} from '@/lib/tone-pairs/tone-pairs';
import type { ToneConfusionMatrix } from '@/lib/domain/types';
import { TONE_DESCRIPTIONS } from '@/lib/pinyin/pinyin';
import { Button } from '@/components/ui/button';
import { SectionLabel, Segmented } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SealBadge } from '@/components/ui/SealBadge';
import { KeycapHint } from '@/components/hwshared/bits';
import { ArrowLeft } from 'lucide-react';

type DrillKind = 'pair' | 'sandhi-yi' | 'sandhi-bu' | 'sandhi-33' | 'neutral';

const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];

type PairStats = { correct: number; total: number; acc: number | null };

function pairStats(m: ToneConfusionMatrix, a: number, b: number): PairStats {
  const correct = (m[a]?.[a] ?? 0) + (m[b]?.[b] ?? 0);
  let total = 0;
  for (let h = 1; h <= 5; h++) total += (m[h]?.[a] ?? 0) + (m[h]?.[b] ?? 0);
  return { correct, total, acc: total > 0 ? correct / total : null };
}

function pairToneClass(s: PairStats): string {
  if (s.acc === null) return 'border-indigo/30 bg-indigo-soft text-indigo';
  if (s.acc >= 0.8) return 'border-jade/40 bg-jade-soft text-jade';
  if (s.acc >= 0.5) return 'border-ochre/40 bg-ochre-soft text-ochre';
  return 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar';
}

export function TonePairTrainer() {
  // confusion matrix (live)
  const [matrix, setMatrix] = React.useState<ToneConfusionMatrix | null>(null);
  const [total, setTotal] = React.useState(0);
  const [worst, setWorst] = React.useState<{ heard: number; actual: number; count: number }[]>([]);

  const refresh = React.useCallback(async () => {
    const [m, t, w] = await Promise.all([getToneConfusion(), confusionTotal(), worstConfusions(6)]);
    setMatrix(m);
    setTotal(t);
    setWorst(w);
  }, []);

  React.useEffect(() => {
    void Promise.resolve().then(() => refresh());
  }, [refresh]);

  // drill state
  const [drill, setDrill] = React.useState<{ kind: DrillKind; label: string; words: DrillWord[] } | null>(null);
  const [loadingDrill, setLoadingDrill] = React.useState(false);
  const [wordIdx, setWordIdx] = React.useState(0);
  const [answers, setAnswers] = React.useState<[number | null, number | null]>([null, null]);
  const [result, setResult] = React.useState<{ heard: number[]; tones: number[]; correct: boolean } | null>(null);
  const [score, setScore] = React.useState({ correct: 0, total: 0 });

  const openDrill = React.useCallback(async (kind: DrillKind, label: string) => {
    setLoadingDrill(true);
    try {
      const d = await drillFor(kind, label);
      setDrill({ kind, label, words: d.words as DrillWord[] });
      setWordIdx(0);
      setAnswers([null, null]);
      setResult(null);
      setScore({ correct: 0, total: 0 });
    } finally {
      setLoadingDrill(false);
    }
  }, []);

  const word = drill?.words[wordIdx];
  const isTwoSyl = Boolean(word && word.tones?.length === 2);

  const submit = React.useCallback(async () => {
    if (!word || !drill || !isTwoSyl || result) return;
    const [h1, h2] = answers;
    if (h1 === null || h2 === null) return;
    const heard = [h1, h2];
    const tones = word.tones;
    const correct = heard[0] === tones[0] && heard[1] === tones[1];
    // one observation per syllable — the lib records correct cells internally
    await recordToneObservation(heard[0], tones[0], drill.label);
    await recordToneObservation(heard[1], tones[1], drill.label);
    setResult({ heard, tones, correct });
    setScore((s) => ({ correct: s.correct + (correct ? 1 : 0), total: s.total + 1 }));
    await refresh();
  }, [word, drill, isTwoSyl, answers, result, refresh]);

  const next = React.useCallback(() => {
    if (!drill) return;
    if (wordIdx + 1 >= drill.words.length) {
      // finished — back to the matrix
      setDrill(null);
      setAnswers([null, null]);
      setResult(null);
      return;
    }
    setWordIdx((i) => i + 1);
    setAnswers([null, null]);
    setResult(null);
  }, [drill, wordIdx]);

  // keyboard: 1-5 answer tones · Enter submit / next
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!drill) return;
      const t = e.target as HTMLElement | null;
      if (t && (TYPING_TAGS.includes(t.tagName) || t.isContentEditable)) return;
      if (e.key >= '1' && e.key <= '5') {
        e.preventDefault();
        const tone = Number(e.key);
        setAnswers((a) => (a[0] === null ? [tone, a[1]] : a[1] === null ? [a[0], tone] : a));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (result) {
          next();
        } else if (answers[0] !== null && answers[1] !== null) {
          void submit();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drill, result, answers, next, submit]);

  // ------------------------------------------------------------------ matrix
  if (!drill) {
    return (
      <div className="flex flex-col gap-4">
        <section aria-label="Tone pair matrix">
          <SectionLabel className="mb-2">Tone-pair matrix · live accuracy</SectionLabel>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
            {TONE_PAIRS.map((pair) => {
              const [a, b] = pair.split('-').map(Number);
              const s = matrix ? pairStats(matrix, a, b) : null;
              const cls = s ? pairToneClass(s) : 'border-hairline bg-subtle text-ink-3';
              return (
                <button
                  key={pair}
                  type="button"
                  onClick={() => void openDrill('pair', pair)}
                  className={`flex flex-col items-start gap-0.5 rounded-card border px-2.5 py-2 text-left state-change hover:border-strong ${cls}`}
                  title={`Drill pair ${pair}${s?.acc !== null && s?.acc !== undefined ? ` — ${(s.acc * 100).toFixed(0)}% (${s.total} observations)` : ' — untrained'}`}
                >
                  <span className="font-mono text-sm font-medium leading-none">{pair}</span>
                  <span className="font-mono text-[10px] leading-none opacity-80">
                    {s && s.acc !== null ? `${(s.acc * 100).toFixed(0)}% · ${s.total}` : 'untrained'}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[11px] text-ink-3">
            Cell color = your live accuracy for that pair from recorded observations (jade ≥80% · ochre ≥50% · cinnabar
            &lt;50% · indigo untrained). Click any pair to drill it.
          </p>
        </section>

        <section aria-label="Sandhi drills">
          <SectionLabel className="mb-2">Tone sandhi drills</SectionLabel>
          <div className="flex flex-wrap gap-2">
            {SANDHI_DRILLS.map((s) => (
              <Button key={s.kind} size="sm" variant="outline" onClick={() => void openDrill(s.kind, s.label)} disabled={loadingDrill}>
                {s.label}
              </Button>
            ))}
          </div>
        </section>

        {/* CONFUSION HEATMAP */}
        <section aria-label="Tone confusion heatmap">
          <SectionLabel className="mb-2">Confusion heatmap · {total} observation{total === 1 ? '' : 's'}</SectionLabel>
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1 text-center">
              <caption className="sr-only">Heard tone rows against actual tone columns</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-10" />
                  {[1, 2, 3, 4, 5].map((a) => (
                    <th key={a} scope="col" className="w-12 font-mono text-[10px] font-medium text-ink-3">
                      actual {a}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4, 5].map((heard) => (
                  <tr key={heard}>
                    <th scope="row" className="whitespace-nowrap pr-1 text-right font-mono text-[10px] font-medium text-ink-3">
                      heard {heard}
                    </th>
                    {[1, 2, 3, 4, 5].map((actual) => {
                      const count = matrix?.[heard]?.[actual] ?? 0;
                      const max = Math.max(1, ...[1, 2, 3, 4, 5].flatMap((h) => [matrix?.[h]?.[actual] ?? 0]));
                      const intensity = count === 0 ? 0 : Math.min(60, Math.round((count / max) * 60));
                      const isDiag = heard === actual;
                      const bg =
                        count === 0
                          ? 'var(--subtle)'
                          : isDiag
                            ? `color-mix(in srgb, var(--jade) ${Math.max(18, intensity)}%, transparent)`
                            : `color-mix(in srgb, var(--cinnabar) ${Math.max(14, intensity)}%, transparent)`;
                      return (
                        <td key={actual}>
                          <div
                            className="flex h-9 w-12 items-center justify-center rounded-chip border border-hairline font-mono text-xs text-ink"
                            style={{ backgroundColor: bg }}
                            title={`heard ${heard} / actual ${actual}: ${count}`}
                          >
                            {count || ''}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {worst.length ? (
            <div className="mt-3">
              <SectionLabel className="mb-1.5">Worst confusions</SectionLabel>
              <ul className="flex flex-col gap-1.5">
                {worst.map((w) => (
                  <li key={`${w.heard}-${w.actual}`} className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                    <SealBadge tone="cinnabar" mono>heard {w.heard}</SealBadge>
                    <span aria-hidden>→</span>
                    <SealBadge tone="ochre" mono>actual {w.actual}</SealBadge>
                    <span>
                      You mishear tone {w.heard} as tone {w.actual}
                    </span>
                    <SealBadge tone="outline" mono>
                      {w.count}×
                    </SealBadge>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-2 text-[11px] text-ink-3">
              No observations yet — complete a drill to start the heatmap. Nothing is seeded with fake data.
            </p>
          )}

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            {[1, 2, 3, 4, 5].map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5 text-[11px] text-ink-3">
                <SealBadge tone="outline" mono>
                  T{t}
                </SealBadge>
                {TONE_DESCRIPTIONS[t]}
              </span>
            ))}
          </div>
        </section>

        <KeycapHint items={[{ key: '1–5', label: 'answer tone columns in a drill' }, { key: '↵', label: 'submit / next word' }]} />
      </div>
    );
  }

  // ------------------------------------------------------------------- drill
  if (loadingDrill) {
    return (
      <div className="rounded-card border border-hairline bg-surface p-6 text-xs text-ink-3">Loading drill words…</div>
    );
  }
  if (!drill) return null;
  if (!word) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={() => setDrill(null)}>
            <ArrowLeft size={13} /> Matrix
          </Button>
          <span className="font-mono text-[11px] text-ink-3">{drill.label}</span>
        </div>
        <EmptyStateCard title="No drill words available yet">
          <p>
            No dictionary words match this drill{drill.kind === 'pair' ? ' (tone pair ' + drill.label + ')' : ''} in the local
            index — the dictionary pack may still be indexing on first run. Nothing is faked: real drill words are built
            from CC-CEDICT entries whose tone sequence matches.
          </p>
        </EmptyStateCard>
      </div>
    );
  }

  const finished = wordIdx === drill.words.length - 1 && result !== null && drill.words.length > 0;
  const drillScoreLine = `${score.correct}/${score.total} correct · word ${wordIdx + 1} of ${drill.words.length}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={() => setDrill(null)}>
          <ArrowLeft size={13} /> Matrix
        </Button>
        <span className="font-mono text-[11px] text-ink-3">{drillScoreLine}</span>
      </div>

      <section aria-label="Drill word" className="rounded-card border border-hairline bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <span className="font-hanzi text-[40px] font-semibold leading-none text-ink">{word.word}</span>
            <span className="font-mono text-sm text-ink-2">{word.pinyin}</span>
          </div>
          <div className="flex items-center gap-2">
            <SpeakerButton text={word.word} label={`Hear ${word.word}`} />
            {word.tones ? (
              <span className="font-mono text-[11px] text-ink-3">
                tones {word.tones.join('-')}
              </span>
            ) : null}
          </div>
        </div>
        <p className="mt-2 text-xs text-ink-2">{word.en || '—'}</p>

        {/* THE TEST — two tone-select columns */}
        <div className="mt-4 border-t border-hairline pt-3">
          <SectionLabel className="mb-2">What did you hear?</SectionLabel>
          {isTwoSyl ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[0, 1].map((col) => (
                <div key={col} className="rounded-card border border-hairline bg-inspector p-2">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-ink-2">Syllable {col + 1}</span>
                    {result ? (
                      <span
                        className={`font-mono text-[11px] ${result.heard[col] === result.tones[col] ? 'text-jade' : 'text-cinnabar'}`}
                      >
                        heard {result.heard[col]}, actual {result.tones[col]}
                      </span>
                    ) : null}
                  </div>
                  <Segmented
                    size="sm"
                    value={String(answers[col] ?? '')}
                    onChange={(v) => {
                      const tone = Number(v);
                      setAnswers((a) => (col === 0 ? [tone, a[1]] : [a[0], tone]));
                      setResult(null);
                    }}
                    options={[1, 2, 3, 4, 5].map((t) => ({
                      value: String(t),
                      label: String(t),
                      title: `Tone ${t} — ${TONE_DESCRIPTIONS[t]}`,
                    }))}
                  />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-ink-3">This drill word does not have two syllables — skipping the tone test.</p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!result ? (
              <Button size="sm" variant="primary" onClick={() => void submit()} disabled={!isTwoSyl || answers[0] === null || answers[1] === null}>
                Submit
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={next}>
                {finished ? 'Finish' : 'Next word'} (↵)
              </Button>
            )}
            <span className="font-mono text-[11px] text-ink-3">
              answers {answers[0] ?? '–'} / {answers[1] ?? '–'}
            </span>
          </div>

          {result ? (
            <div
              role="status"
              className={`mt-3 rounded-card border px-3 py-2 text-xs leading-relaxed ${
                result.correct ? 'border-jade/40 bg-jade-soft text-jade' : 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar'
              }`}
            >
              {result.correct ? (
                'Both syllables identified correctly — observation recorded for both cells.'
              ) : (
                <>
                  Mismatch recorded:{' '}
                  {result.heard.map((h, i) =>
                    h === result.tones[i] ? null : (
                      <span key={i} className="font-mono">
                        syllable {i + 1}: heard {h}, actual {result.tones[i]};{' '}
                      </span>
                    ),
                  )}{' '}
                  the confusion matrix and heatmap above update live.
                </>
              )}
            </div>
          ) : null}
        </div>
      </section>

      <KeycapHint items={[{ key: '1–5', label: 'set tone (fills the next column)' }, { key: '↵', label: 'submit, then next word' }]} />
    </div>
  );
}
