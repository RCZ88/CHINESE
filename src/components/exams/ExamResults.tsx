'use client';

/**
 * ExamResults — completed-run review (Stream F).
 *
 * Score hero, per-section bars, transparent integrity card, the SHA-256
 * verification hash with a re-verify action (recomputed from the stored run
 * row — deterministic), and the per-item review list (prompt / your response /
 * expected / explanation — no re-editing). Below it sits the Certificate &
 * Share Studio.
 */
import * as React from 'react';
import Link from 'next/link';
import { ShieldCheck, TriangleAlert, ArrowLeft } from 'lucide-react';
import { verificationHashOf } from '@/lib/certs/renderer';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { HSK_TRACK_LABELS } from '@/lib/hsk/tracks';
import { displayedOptions, gradeExamItem, examGradingContext } from './grading';
import { SECTION_LABELS, sectionsOf, pinyinRuleCaption, type ExamItem, type SectionId } from './blueprint';
import { ItemHeader } from './LockedItemView';
import { CertificateStudio } from './CertificateStudio';
import { examToast } from './toast';
import type { ExamRunRow } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

export function ExamResults({ run }: { run: ExamRunRow }) {
  const score = run.score ?? 0;
  const of = run.of ?? run.items.length;
  const pct = of > 0 ? Math.round((score / of) * 100) : 0;

  const sections = React.useMemo(() => sectionsOf(run.items), [run.items]);
  const bySection = React.useMemo(() => {
    const out: Record<string, { c: number; n: number }> = {};
    for (const i of run.items) {
      out[i.section] ??= { c: 0, n: 0 };
      out[i.section].n += 1;
      if (i.correct) out[i.section].c += 1;
    }
    return out;
  }, [run.items]);

  return (
    <div className="mx-auto w-full max-w-[860px] px-4 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/exams"
          className="inline-flex h-7 items-center gap-1 rounded-card border border-hairline bg-surface px-2.5 text-xs font-medium text-ink-2 state-change hover:border-strong hover:text-ink"
        >
          <ArrowLeft size={12} /> Exam launcher
        </Link>
        <span className="text-[13px] font-semibold text-ink">{run.title}</span>
        <SealBadge tone="outline" mono>
          {HSK_TRACK_LABELS[run.hskTrack]} L{run.level}
        </SealBadge>
        <SealBadge tone="jade" mono>
          completed
        </SealBadge>
        <span className="ml-auto font-mono text-[10px] text-ink-3">
          {new Date(run.completedAt ?? run.createdAt).toISOString().slice(0, 16).replace('T', ' ')}
        </span>
      </div>

      {/* score hero */}
      <div className="focal-frame mt-4 bg-surface p-4 sm:p-6">
        <SectionLabel>Composite score</SectionLabel>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className={cn('font-mono text-[44px] font-semibold leading-none', pct >= 85 ? 'text-jade' : pct >= 70 ? 'text-ochre' : 'text-cinnabar')}>
            {score}
            <span className="text-[20px] text-ink-3"> / {of}</span>
          </span>
          <span className="font-mono text-[18px] text-ink-2">{pct}%</span>
          <span className="text-[12px] text-ink-3">
            {run.items.length} items · {pinyinRuleCaption(run.pinyinRule)} · {run.timeLimitMinutes} min limit
          </span>
        </div>
      </div>

      {/* per-section bars + integrity */}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="rounded-card border border-hairline bg-surface p-4">
          <SectionLabel>Section breakdown</SectionLabel>
          <div className="mt-3 space-y-3">
            {sections.map((s) => {
              const st = bySection[s] ?? { c: 0, n: 0 };
              const spct = st.n > 0 ? (st.c / st.n) * 100 : 0;
              const tone = spct >= 85 ? 'bg-jade' : spct >= 70 ? 'bg-ochre' : 'bg-cinnabar';
              const text = spct >= 85 ? 'text-jade' : spct >= 70 ? 'text-ochre' : 'text-cinnabar';
              return (
                <div key={s}>
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-ink">{SECTION_LABELS[s]}</span>
                    <span className={cn('font-mono', text)}>
                      {st.c}/{st.n} · {Math.round(spct)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-chip border border-hairline bg-subtle">
                    <div className={cn('h-full', tone)} style={{ width: `${Math.max(2, spct)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <IntegrityCard run={run} />
      </div>

      {/* per-item review */}
      <div className="mt-4 rounded-card border border-hairline bg-surface p-4">
        <SectionLabel>Item review · {run.items.length} items · no re-editing</SectionLabel>
        <div className="mt-2 max-h-96 overflow-y-auto">
          {run.items.map((item, i) => (
            <ItemReview key={item.id} item={item} index={i} />
          ))}
        </div>
      </div>

      <CertificateStudio run={run} />

      <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
        HANZI LAB Self-Proctored Proficiency Assessment — a practice benchmark with transparent integrity meters, not an official
        Hanban / CTI credential.
      </p>
    </div>
  );
}

function IntegrityCard({ run }: { run: ExamRunRow }) {
  const [verifyState, setVerifyState] = React.useState<'idle' | 'busy' | 'match' | 'mismatch'>('idle');
  async function verify() {
    setVerifyState('busy');
    try {
      const recomputed = await verificationHashOf(run);
      setVerifyState(recomputed === run.verificationHash ? 'match' : 'mismatch');
      if (recomputed !== run.verificationHash) {
        examToast('Stored hash does not match this run row — the record changed after grading.', 'error');
      }
    } catch {
      setVerifyState('mismatch');
    }
  }
  const sectionSeconds = Object.entries(run.sectionTimes ?? {});
  const spent = sectionSeconds.reduce((a, [, v]) => a + v, 0);
  return (
    <div className="rounded-card border border-hairline bg-surface p-4">
      <SectionLabel>Integrity record · transparent self-proctoring</SectionLabel>
      <div className="mt-2 space-y-1 font-mono text-[11px] text-ink-2">
        <div>
          timed {run.integrity.timed ? `${run.timeLimitMinutes}m` : 'no'} · section time spent {Math.round(spent / 60)}m{spent % 60}s
        </div>
        <div>
          tab switches {run.integrity.tabSwitches} · paste events {run.integrity.pasteEvents} · dictionary{' '}
          {run.integrity.dictionaryDisabled ? 'locked' : 'open'}
        </div>
        {run.integrity.novelItemsRatio !== undefined && <div>novel items ratio {Math.round(run.integrity.novelItemsRatio * 100)}%</div>}
      </div>
      <div className="mt-3 rounded-card border border-hairline bg-inspector p-2.5">
        <div className="font-mono text-[10px] text-ink-3">SHA-256 verification hash (canonical attempt JSON)</div>
        <div className="mt-1 break-all font-mono text-[11px] text-ink">#{(run.verificationHash ?? '').toUpperCase()}</div>
        <div className="mt-1 text-[11px] leading-relaxed text-ink-3">
          The hash covers id, blueprint, items (answers + responses + correctness), integrity, score and completion time. Anyone holding
          the run row can recompute it — the button below does exactly that.
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void verify()} disabled={verifyState === 'busy'}>
            {verifyState === 'busy' ? 'recomputing…' : 'Re-verify hash'}
          </Button>
          {verifyState === 'match' && (
            <span className="flex items-center gap-1 text-[12px] font-semibold text-jade">
              <ShieldCheck size={13} /> matches
            </span>
          )}
          {verifyState === 'mismatch' && (
            <span className="flex items-center gap-1 text-[12px] font-semibold text-cinnabar">
              <TriangleAlert size={13} /> mismatch
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function ItemReview({ item, index }: { item: ExamItem; index: number }) {
  const [verdict, setVerdict] = React.useState<string>('');
  React.useEffect(() => {
    let alive = true;
    examGradingContext()
      .then((ctx) => {
        if (!alive) return;
        const g = gradeExamItem(item, ctx);
        if (g) setVerdict(g.verdict);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [item]);
  const opts = displayedOptions(item);
  return (
    <div className={cn('border-b border-hairline py-2.5 last:border-b-0', index > 0 && '')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('font-mono text-[11px] font-semibold', item.correct ? 'text-jade' : 'text-cinnabar')}>
          {item.correct ? '✓' : '×'} {index + 1}
        </span>
        <ItemHeader item={item} />
        <span className="ml-auto font-mono text-[10px] text-ink-3">{SECTION_LABELS[item.section as SectionId]}</span>
      </div>
      <div className="mt-1.5 text-[13px] leading-relaxed text-ink">
        <span className="text-ink-2">prompt:</span> {item.prompt}
        {item.promptHanzi && item.kind !== 'listening' && item.kind !== 'cloze' && <span className="ml-1 font-hanzi">{item.promptHanzi}</span>}
        {item.kind === 'listening' && <span className="ml-1 font-hanzi">{item.promptHanzi}</span>}
      </div>
      <div className="mt-0.5 font-mono text-[11px] leading-relaxed text-ink-2">
        <span className="text-ink-3">your response:</span> {item.response || '(no answer)'}
        <span className="mx-1 text-ink-3">·</span>
        <span className="text-ink-3">expected:</span> {item.answer}
        {opts && item.kind === 'sentence-order' && <span className="ml-1 text-ink-3">(tiles: {opts.join(' ')})</span>}
      </div>
      <div className="mt-0.5 text-[12px] leading-relaxed text-ink-2">
        {item.explanation}
        {verdict && <span className="ml-1 text-ink-3">— {verdict}</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Aborted / stale runs — honest, no fake score
// ---------------------------------------------------------------------------

export function ExamAborted({ run }: { run: ExamRunRow }) {
  const answered = run.items.filter((i) => i.response !== undefined);
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-6">
      <div className="rounded-card border border-hairline bg-surface p-6">
        <div className="seal-label text-ink-3">Aborted run · no score recorded</div>
        <h2 className="mt-1 text-[16px] font-semibold text-ink">{run.title}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
          This run was abandoned before completion, so no score, certificate or verification hash exists for it — fabricating one would
          defeat the integrity model. {answered.length > 0 ? `${answered.length} of ${run.items.length} items were answered before the abort; their integrity record is kept.` : 'No items were answered.'}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link
            href="/exams"
            className="inline-flex h-8 items-center rounded-card border border-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-subtle"
          >
            ← Compose a new exam
          </Link>
        </div>
      </div>
    </div>
  );
}
