'use client';

/**
 * SectionRenderer (Stream B) — renders the V2 lesson structure:
 * `LessonSectionV2[]` nested up to 3 levels, each section headed by its
 * `.micro-label` title + `.divider-classical` + optional summary, then its
 * blocks through the shared v2 dispatcher (V1 kinds → the existing
 * BlockRenderer registry; the 27 new kinds → the v2 components; unknown →
 * the red out-of-sync card). Every block sits in a `.sheet-tactile +
 * .frame-double` shell with a global n/total counter, mirroring the runner's
 * BlockCard rhythm.
 *
 * Also exports `useSectionAnchors` for host pages that need a table of
 * contents / jump navigation over the rendered sections.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import type { FallbackSpan } from '@/lib/lessons/highlight';
import type { KnowledgeEntityRef } from '@/lib/domain/types';
import type { LessonSectionV2, V2Block } from '@/lib/lessons/v2/schema';
import type { StoredResult, ExerciseResultHandler } from '../blocks/ExerciseRunner';
import { renderV2Block, type V2BlockContext } from '../blocks/v2/dispatch';
import { V2BlockShell } from '../blocks/v2/shell';
import { PinyinSectionToggle } from '../PinyinRuby';
import { usePinyinPrefs } from '@/lib/pinyin/prefs';

export type SectionRendererProps = {
  /** the lesson's section tree (nested ≤ 3 levels) */
  sections: LessonSectionV2[];
  simplify?: (s: string) => string;
  /** stored exercise result re-display (the host page passes the relevant one) */
  storedResult?: StoredResult;
  /** lesson id — preserved as the notes backlink on Pin-to-Notes clips */
  sourceLessonId?: string;
  onExerciseResult?: ExerciseResultHandler;
  onCompleteLesson?: () => void;
  /** opens a knowledge entity referenced by knowledge-link blocks */
  onOpenEntity?: (ref: KnowledgeEntityRef) => void;
  /** lesson-completion flag for recap badges */
  completed?: boolean;
  /** deterministic fallback spans for legacy examples/dialogue blocks */
  fallback?: Map<string, FallbackSpan[]>;
};

/** Depth-first count of every block in the tree (for the n/total header). */
function countBlocks(sections: LessonSectionV2[]): number {
  let n = 0;
  for (const s of sections) {
    n += s.blocks.length;
    if (s.sections) n += countBlocks(s.sections);
  }
  return n;
}

function SectionRendererInner({
  sections,
  ctx,
  counter,
  total,
  depth = 0,
}: {
  sections: LessonSectionV2[];
  ctx: V2BlockContext;
  counter: { i: number };
  total: number;
  depth?: number;
}) {
  return (
    <>
      {sections.map((section) => {
        const hasHeader = Boolean(section.title || section.summary);
        const Heading = (depth === 0 ? 'h2' : depth === 1 ? 'h3' : 'h4') as 'h2' | 'h3' | 'h4';
        return (
          <SectionPinyinGate key={section.id} sectionId={section.id}>
            <section
              id={`section-${section.id}`}
              aria-labelledby={section.title ? `section-${section.id}-title` : undefined}
              className={cn(
                'space-y-4',
                // nested sections indent along a hairline rail
                depth === 1 && 'ml-3 border-l-2 border-hairline pl-4',
                depth >= 2 && 'ml-3 border-l-2 border-hairline pl-4 sm:ml-4',
              )}
            >
              {hasHeader ? (
                <header className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {section.title ? (
                      <Heading id={`section-${section.id}-title`} className="micro-label text-ink-2">
                        {section.title}
                      </Heading>
                    ) : null}
                    {/* V5.8 §1.2 — independent per-section Pinyin toggle */}
                    <PinyinSectionToggle sectionId={section.id} />
                  </div>
                  <div className="divider-classical max-w-[240px]" aria-hidden />
                  {section.summary ? (
                    <p className="text-[13px] leading-relaxed text-ink-2">{section.summary}</p>
                  ) : null}
                </header>
              ) : null}

              <div className="space-y-4">
                {section.blocks.map((block) => {
                  const index = counter.i++;
                  return (
                    <V2BlockShell key={block.id} kind={block.type} index={index} total={total}>
                      {renderV2Block(block as V2Block, ctx)}
                    </V2BlockShell>
                  );
                })}
              </div>

              {section.sections?.length ? (
                <SectionRendererInner
                  sections={section.sections}
                  ctx={ctx}
                  counter={counter}
                  total={total}
                  depth={depth + 1}
                />
              ) : null}
            </section>
          </SectionPinyinGate>
        );
      })}
    </>
  );
}

/**
 * Per-section CSS gate: adds .section-pinyin-off when the section's
 * effective pinyin visibility is OFF (independent of the master toggle —
 * V5.8 §1.2). The class fades every descendant <ruby rt> to opacity 0
 * with zero layout shift.
 */
function SectionPinyinGate({ sectionId, children }: { sectionId: string; children: React.ReactNode }) {
  const off = usePinyinPrefs((s) => (s.sections[sectionId] ?? s.master) === false);
  return <div className={cn(off && 'section-pinyin-off')}>{children}</div>;
}

export function SectionRenderer(props: SectionRendererProps) {
  const ctx: V2BlockContext = {
    simplify: props.simplify,
    storedResult: props.storedResult,
    sourceLessonId: props.sourceLessonId,
    onExerciseResult: props.onExerciseResult,
    onCompleteLesson: props.onCompleteLesson,
    onOpenEntity: props.onOpenEntity,
    completed: props.completed,
    fallback: props.fallback,
    depth: 0,
  };
  const total = countBlocks(props.sections);

  return (
    <div className="space-y-6">
      <SectionRendererInner sections={props.sections} ctx={ctx} counter={{ i: 0 }} total={total} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// useSectionAnchors — TOC / jump navigation over rendered sections
// ---------------------------------------------------------------------------

/**
 * Collects DOM anchors for the given section ids (each rendered section has
 * `id="section-{id}"`) and scrolls to one on demand. Falls back silently
 * when the id is not currently mounted.
 */
export function useSectionAnchors(sectionIds: string[]) {
  const refs = React.useRef<Map<string, HTMLElement | null>>(new Map());

  React.useEffect(() => {
    // drop anchors for sections that went away
    const live = new Set(sectionIds);
    for (const id of refs.current.keys()) {
      if (!live.has(id)) refs.current.delete(id);
    }
  }, [sectionIds]);

  const setRef = React.useCallback((id: string) => {
    return (el: HTMLElement | null) => {
      if (el) refs.current.set(id, el);
      else refs.current.delete(id);
    };
  }, []);

  const scrollTo = React.useCallback((id: string) => {
    const el = refs.current.get(id) ?? (typeof document === 'undefined' ? null : document.getElementById(`section-${id}`));
    if (!el) return false;
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    return true;
  }, []);

  return { setRef, scrollTo };
}
