'use client';

/**
 * CandidateStrip — MANDATORY OVERRIDE placement: the ranked-candidate strip sits
 * DIRECTLY ABOVE the canvas (top of the left column). Each candidate renders as
 * a mini 48px Tian-Zi-Ge plate (character drawn from mmah charGraphics st paths)
 * + mono confidence % + stroke count. Click/tap selects → right-column detail.
 * `focusIndex` is the keyboard cursor managed by the studio (←/→ cycle).
 *
 * Refinement §2: touch-friendly hit targets (≥48px plates + padding), uncertain
 * candidates carry a cinnabar dot + dashed outline and the title explains the
 * uncertainty in plain language; stroke counts pending index load show “?”.
 * Rank numerals: each tile carries an explicit mono rank (screen order = rank),
 * giving the keyboard focus index a visible anchor without touching the
 * uncertain dot.
 *
 * V5.7 layout stability: the empty state reserves the SAME min-height (84px =
 * 76px plate + 8px row padding) the ranked row occupies, so the canvas below
 * never jumps when the first candidates land mid-drawing (a mid-draw jump
 * displaced the second and third stroke of every real draw — measured in the
 * DOM audit; strokes 2/3 landed 40–60px high, mangling recognition).
 */
import type { HwCandidate } from '@/lib/hw-recognizer';
import { CharPlate } from '@/components/hwshared/CharSvg';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { scoreToConfidence } from './templates';
import { cn } from '@/lib/utils';
import { Plus } from 'lucide-react';

/** Uncertain-flag renderer: a single 4px cinnabar dot (≤5% area — no flood). */
function UncertainDot() {
  return (
    <span
      className="inline-block size-1 shrink-0 rounded-full bg-cinnabar"
      aria-label="uncertain match"
      title="Uncertain — low confidence or thin margin to the next candidate"
    />
  );
}

export function CandidateStrip({
  candidates,
  selectedChar,
  focusIndex,
  onSelect,
  onAddHandwritingTrack,
  building,
  recognizerInitializing,
}: {
  candidates: HwCandidate[];
  selectedChar: string | null;
  focusIndex: number;
  onSelect: (char: string) => void;
  onAddHandwritingTrack: (char: string) => void;
  building: boolean;
  /** neither provider can answer yet (wasm loading + packs indexing) */
  recognizerInitializing?: boolean;
}) {
  return (
    <section aria-label="Ranked candidate characters" className="w-full">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <SectionLabel>Ranked candidates {candidates.length ? `· ${candidates.length}` : ''}</SectionLabel>
        {selectedChar ? (
          <Button
            size="xs"
            variant="subtle"
            onClick={() => onAddHandwritingTrack(selectedChar)}
            title="Create a handwriting-track FSRS card for this character"
          >
            <Plus size={12} /> Add to review (handwriting track)
          </Button>
        ) : null}
      </div>
      {candidates.length === 0 ? (
        <div
          className="flex min-h-[84px] items-center rounded-card border border-hairline bg-rail px-3 py-2 text-xs text-ink-3"
          role="status"
        >
          {building
            ? 'Ranking candidates…'
            : recognizerInitializing
              ? 'Loading the recognizer module — keep drawing, candidates appear once it is warm.'
              : 'Draw strokes — ranked candidates appear here.'}
        </div>
      ) : (
        <div
          className="flex gap-2 overflow-x-auto pb-2"
          role="listbox"
          aria-label="Candidate characters"
          aria-orientation="horizontal"
        >
          {candidates.map((c, i) => {
            const conf = c.confidence ?? scoreToConfidence(c.score);
            const isSel = selectedChar === c.char;
            const isFocused = i === focusIndex;
            const uncertain = c.uncertain === true;
            const strokeLabel = c.strokeCountMissing ? 'S?' : `S${c.strokeCount}`;
            return (
              <button
                key={c.char}
                type="button"
                role="option"
                aria-selected={isSel}
                onClick={() => onSelect(c.char)}
                className={cn(
                  'state-change flex min-h-[76px] shrink-0 flex-col items-center justify-center gap-1 rounded-card border p-2',
                  // NO focus-visible:outline-none — the keyboard cycling path
                  // (←/→ + ↵) must show the global focus ring (§6 audit #4).
                  isSel ? 'border-jade bg-jade-soft' : 'border-hairline bg-surface hover:border-strong',
                  isFocused && !isSel && 'border-ink',
                  // uncertain: thin dashed cinnabar outline — only when not already
                  // flagged by selection/focus borders (the dot below always shows)
                  uncertain && !isSel && !isFocused && 'border-dashed border-cinnabar/70',
                )}
                title={`${c.char} — ${(conf * 100).toFixed(0)}% confidence${c.strokeCountMissing ? '' : `, ${c.strokeCount} strokes`}${
                  c.provider ? `, via ${c.provider}` : ''
                }${uncertain ? ' (uncertain: low confidence or thin margin to the next candidate)' : ''}`}
              >
                <CharPlate char={c.char} size={48} guides />
                <span className="flex items-center gap-1 font-mono text-[10px] leading-none text-ink-2" aria-hidden>
                  <span className="text-ink-3">{i + 1}</span>
                  {(conf * 100).toFixed(0)}%
                  {uncertain ? <UncertainDot /> : null}
                </span>
                <span className="font-mono text-[10px] leading-none text-ink-3">{strokeLabel}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
