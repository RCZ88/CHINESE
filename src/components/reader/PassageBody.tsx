'use client';

/**
 * PassageBody — the reading canvas: sentences in .hanzi-reader style, each
 * word token a ruby-annotated button colored by learner state (jade/ochre/
 * ink/indigo), due-dot markers, focal-frame selection, dotted-underline
 * unknowns, editable boundaries mode and per-sentence translation lines.
 *
 * WS4 (AI Passage Mode): when a persisted passage-analysis exists and AI
 * rendering is toggled on, tokens covered by a detected grammar structure
 * get color-coded .hl-* highlight pills, each sentence lists its structures
 * as color-coded chips (click-to-inspect explanation popover), and the
 * persisted natural English translation renders alongside every matched
 * sentence — all from db.passageAnalyses, no AI call needed on reload.
 */
import * as React from 'react';
import { Sparkles, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SentenceTranslation } from '@/components/reader/SentenceTranslation';
import { rubyFor, stateTextClass, type PinyinMode, type ReaderAnalysis } from '@/components/reader/readerModel';
import { hlClassFor, tokenKey, type StructureSpanIndex } from '@/components/reader/passageAnalysis';
import type { PassageAnalysisPayload } from '@/lib/domain/types';

export type Selection = { si: number; ti: number } | null;

export function PassageBody({
  analysis,
  pinyinMode,
  underlineUnknown,
  editBoundaries,
  translationOn,
  selection,
  onSelect,
  onBoundaryOp,
  aiAnalysis,
  aiShow,
  structureIndex,
  aiTranslations,
}: {
  analysis: ReaderAnalysis;
  pinyinMode: PinyinMode;
  underlineUnknown: boolean;
  editBoundaries: boolean;
  translationOn: boolean;
  selection: Selection;
  onSelect: (si: number, ti: number) => void;
  onBoundaryOp: (si: number, ti: number, op: 'merge' | 'split') => void;
  /** persisted AI passage analysis (db.passageAnalyses), if one exists */
  aiAnalysis: PassageAnalysisPayload | null;
  /** master toggle for rendering the AI analysis (translations + structure highlights) */
  aiShow: boolean;
  /** resolved token/sentence structure coverage (computed by the workspace) */
  structureIndex: StructureSpanIndex | null;
  /** matched sentence index → persisted AI translation */
  aiTranslations: Map<number, string> | null;
}) {
  // click-to-inspect: the sentence/structure whose explanation card is open
  const [openExplain, setOpenExplain] = React.useState<{ si: number; gi: number } | null>(null);
  // reset the popover when the passage (analysis object identity) changes
  const [prevAnalysis, setPrevAnalysis] = React.useState(analysis);
  if (prevAnalysis !== analysis) {
    setPrevAnalysis(analysis);
    setOpenExplain(null);
  }

  return (
    <article className="hanzi-reader mx-auto max-w-3xl px-1 py-6 sm:px-2" aria-label="Passage text">
      {analysis.sentences.map((s) => {
        const structureIdxs = aiShow && structureIndex ? structureIndex.sentenceStructures.get(s.i) : undefined;
        return (
          <div key={s.i} data-sentence={s.i}>
            <p className="mb-3">{s.tokens.map((t) => renderToken(s.i, t))}</p>
            {structureIdxs && structureIdxs.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5" aria-label={`Detected grammar structures in sentence ${s.i + 1}`}>
                {structureIdxs.map((gi) => {
                  const g = aiAnalysis?.grammarStructures[gi];
                  if (!g) return null;
                  const open = openExplain?.si === s.i && openExplain?.gi === gi;
                  return (
                    <button
                      key={gi}
                      type="button"
                      onClick={() => setOpenExplain(open ? null : { si: s.i, gi })}
                      aria-expanded={open}
                      title={`${g.pattern} — click to inspect the explanation`}
                      className={cn(
                        'hl-hover micro-label state-change inline-flex items-center gap-0.5 border',
                        hlClassFor(gi),
                        open ? 'border-strong' : 'border-transparent',
                      )}
                    >
                      <Sparkles size={9} aria-hidden /> {g.pattern}
                    </button>
                  );
                })}
              </div>
            )}
            {openExplain && openExplain.si === s.i && aiAnalysis?.grammarStructures[openExplain.gi] ? (
              <div className="mb-2 rounded-card border border-strong bg-surface p-3 sheet-tactile" role="dialog" aria-label="Grammar structure explanation">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={cn('micro-label border border-transparent', hlClassFor(openExplain.gi))}>
                    {aiAnalysis.grammarStructures[openExplain.gi].pattern}
                  </span>
                  <button onClick={() => setOpenExplain(null)} className="rounded-chip p-1 text-ink-3 hover:bg-subtle" aria-label="Close explanation">
                    <X size={12} />
                  </button>
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">
                  {aiAnalysis.grammarStructures[openExplain.gi].explanation}
                </p>
                {structureIndex?.structureSpans.get(openExplain.gi)?.length ? (
                  <p className="mt-1 font-mono text-[10px] text-ink-3">
                    {structureIndex.structureSpans.get(openExplain.gi)!.length} span
                    {structureIndex.structureSpans.get(openExplain.gi)!.length === 1 ? '' : 's'} highlighted in this passage
                  </p>
                ) : null}
              </div>
            ) : null}
            {aiShow && aiTranslations?.has(s.i) ? (
              <div className="mt-1 mb-4 rounded-card border border-hairline bg-surface p-3" aria-label="AI sentence translation">
                <div className="text-[13px] leading-relaxed text-ink">{aiTranslations.get(s.i)}</div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="seal-label text-jade">AI passage mode · persisted</span>
                  <span className="font-mono text-[10px] text-ink-3">
                    survives reload — re-run from the AI Passage Mode button
                  </span>
                </div>
              </div>
            ) : null}
            {translationOn && <SentenceTranslation key={s.text} sentence={s.text} />}
          </div>
        );
      })}
    </article>
  );

  function renderToken(si: number, t: ReaderAnalysis['sentences'][number]['tokens'][number]): React.ReactNode {
    const ti = t.i;
    const ruby = rubyFor(t, pinyinMode);
    const colorClass = stateTextClass(t.learnerState);
    const isSel = selection !== null && selection.si === si && selection.ti === ti;
    const title = editBoundaries
      ? t.isPunct
        ? 'boundary edit: click to merge with the next token'
        : t.text.length > 1
          ? 'boundary edit: click = merge with next · shift-click = split after first char'
          : 'boundary edit: click = merge with next'
      : undefined;

    const underlineClass = (() => {
      // encountered: base identity is ink + faint ochre underline hint
      if (t.learnerState === 'encountered' && !t.isPunct) {
        return 'underline decoration-ochre/60 decoration-dotted decoration-1 underline-offset-[6px]';
      }
      if (underlineUnknown && (t.learnerState === 'learning' || t.learnerState === 'unseen')) {
        return cn(
          'underline decoration-dotted decoration-2 underline-offset-[6px]',
          t.learnerState === 'learning' ? 'decoration-ochre' : 'decoration-indigo',
        );
      }
      return null;
    })();

    // AI structure coverage: first covering structure colors the token pill
    const hits = aiShow && structureIndex ? structureIndex.tokenHits.get(tokenKey(si, ti)) : undefined;
    const hlClass = hits && hits.length > 0 ? hlClassFor(hits[0]) : null;

    if (t.isPunct && !editBoundaries) {
      return (
        <span key={ti} className="text-ink-2">
          {t.text}
        </span>
      );
    }

    const rubyEl = (
      <ruby className={cn('ruby-word relative', colorClass, !t.isPunct && underlineClass)}>
        {t.text}
        {ruby ? <rt>{ruby}</rt> : null}
      </ruby>
    );

    return (
      <button
        key={ti}
        type="button"
        data-token={`${si}-${ti}`}
        onClick={(e) => {
          if (editBoundaries) {
            onBoundaryOp(si, ti, e.shiftKey ? 'split' : 'merge');
            return;
          }
          // AI mode: clicking a structure-covered token ALSO opens its explanation
          if (hits && hits.length > 0 && aiShow) setOpenExplain({ si, gi: hits[0] });
          onSelect(si, ti);
        }}
        aria-label={
          editBoundaries
            ? `${t.text} — boundary edit`
            : `${t.text}${ruby ? `, ${ruby}` : ''}, ${t.learnerState}${hlClass ? ', grammar structure' : ''}`
        }
        title={title ?? (hlClass ? 'covered by a detected grammar structure — click to inspect its explanation' : undefined)}
        className={cn(
          'state-change relative rounded-chip px-1 -mx-1',
          editBoundaries && 'cursor-text hover:bg-subtle',
          isSel && 'focal-frame',
        )}
      >
        {/* hl-* pill wraps the ruby span (the contract's own display:inline target) */}
        {hlClass ? <span className={cn(hlClass, 'hl-underline')}>{rubyEl}</span> : rubyEl}
        {t.due && (
          <span aria-label="due for review" title="due for review" className="absolute bottom-0.5 right-0 h-1 w-1 bg-cinnabar" />
        )}
        {isSel && <span className="sr-only">selected</span>}
      </button>
    );
  }
}
