'use client';

/**
 * Character Anatomy (F5) — root character on a big Tian-Zi-Ge plate with a
 * component tree. Each component row = mini plate (36px) + role badge
 * (semantic = jade, phonetic = ochre, component = indigo) + collapsible note.
 * When the block ships no components array, the tree is DERIVED from the
 * character metadata decomposition string (ideographic description chars are
 * shown as the structure label, remaining chars as components; the radical
 * from charMeta is surfaced honestly).
 */
import * as React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { db } from '@/lib/db/db';
import { lookupCharMeta } from '@/lib/dictionary/dictionary';
import { TianZiGe } from '@/components/ui/TianZiGe';
import { SealBadge } from '@/components/ui/SealBadge';
import { SectionLabel } from '@/components/ui/controls';
import type { CharacterMeta, LessonBlock } from '@/lib/domain/types';

type AnatomyBlock = Extract<LessonBlock, { type: 'character-anatomy' }>;
type Component = { char: string; role: 'semantic' | 'phonetic' | 'component'; note?: string };

/** IDC (U+2FF0..U+2FFB) → human structure label. */
const IDC_LABELS: Record<string, string> = {
  '\u2FF0': 'left-right',
  '\u2FF1': 'above-below',
  '\u2FF2': 'left-middle-right',
  '\u2FF3': 'above-middle-below',
  '\u2FF4': 'full surround',
  '\u2FF5': 'surround from above',
  '\u2FF6': 'surround from below',
  '\u2FF7': 'surround from left',
  '\u2FF8': 'surround from upper-left',
  '\u2FF9': 'surround from upper-right',
  '\u2FFA': 'surround from lower-left',
  '\u2FFB': 'overlaid',
};

function isIdc(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x2ff0 && code <= 0x2ffb;
}

/** Parse "⿰讠吾" → { structure: 'left-right', components: [...] }. */
function deriveFromDecomposition(dec: string, radical: string | null | undefined) {
  const chars = [...dec];
  const idcs: string[] = [];
  const comps: Component[] = [];
  for (const ch of chars) {
    if (isIdc(ch)) idcs.push(ch);
    else comps.push({ char: ch, role: ch === radical ? 'semantic' : 'component' });
  }
  const structure = idcs.map((c) => IDC_LABELS[c] ?? 'compound').join(' + ') || 'compound';
  return { structure, components: comps, idcString: idcs.join('') };
}

const roleTone = {
  semantic: 'jade',
  phonetic: 'ochre',
  component: 'indigo',
} as const;

const roleTitle: Record<Component['role'], string> = {
  semantic: 'semantic — carries meaning',
  phonetic: 'phonetic — carries sound',
  component: 'component — structural part',
};

export function CharacterAnatomyBlock({ block }: { block: AnatomyBlock }) {
  const [meta, setMeta] = React.useState<CharacterMeta | null | undefined>(undefined); // undefined = loading
  const [openIdx, setOpenIdx] = React.useState<number | null>(null);
  const [hasGraphics, setHasGraphics] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    lookupCharMeta(block.char)
      .then((m) => {
        if (!cancelled) setMeta(m ?? null);
      })
      .catch(() => {
        if (!cancelled) setMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [block.char]);

  const resolved: Component[] = React.useMemo(() => {
    if (block.components && block.components.length) return block.components;
    if (meta?.decomposition) return deriveFromDecomposition(meta.decomposition, meta.radical).components;
    return [];
  }, [block.components, meta]);

  React.useEffect(() => {
    if (!resolved.length) return;
    let cancelled = false;
    Promise.all(resolved.map((c) => db.charGraphics.get(c.char)))
      .then((rows) => {
        if (!cancelled) setHasGraphics(rows.every(Boolean));
      })
      .catch(() => {
        if (!cancelled) setHasGraphics(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resolved]);

  const derived = !(block.components && block.components.length);
  const structure = meta?.decomposition ? deriveFromDecomposition(meta.decomposition, meta.radical) : null;

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div className="shrink-0">
        <TianZiGe char={block.char} size={128} cornerTicks />
        <div className="mt-2 flex w-[128px] flex-col gap-1">
          {meta?.radical ? (
            <SealBadge tone="outline" mono>
              radical {meta.radical}
            </SealBadge>
          ) : null}
          {meta?.strokeCount ? (
            <SealBadge tone="outline" mono>
              {meta.strokeCount} strokes
            </SealBadge>
          ) : null}
          {meta?.fr ? (
            <SealBadge tone="outline" mono>
              freq rank #{meta.fr}
            </SealBadge>
          ) : null}
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <SectionLabel>{resolved.length} components {derived ? '(derived from char metadata)' : '(as authored)'}</SectionLabel>

        {derived && structure ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
            <span className="font-hanzi text-[18px] text-ink-2">{structure.idcString}</span>
            <span>→ {structure.structure} structure</span>
          </div>
        ) : null}

        {resolved.length === 0 ? (
          <p className="text-xs leading-relaxed text-ink-3">
            {meta === undefined
              ? 'Loading character metadata…'
              : 'No decomposition data for this character in the local metadata pack — the plate shows the glyph whole.'}
          </p>
        ) : (
          <ul className="space-y-1">
            {resolved.map((comp, i) => {
              const open = openIdx === i;
              const hasNote = Boolean(comp.note);
              return (
                <li key={`${comp.char}-${i}`} className="rounded-card border border-hairline bg-surface">
                  <button
                    type="button"
                    onClick={() => hasNote && setOpenIdx(open ? null : i)}
                    disabled={!hasNote}
                    aria-expanded={hasNote ? open : undefined}
                    className="state-change flex w-full items-center gap-3 px-2.5 py-2 text-left hover:bg-rail disabled:cursor-default"
                    aria-label={`Component ${comp.char} — ${roleTitle[comp.role]}`}
                  >
                    <TianZiGe char={comp.char} size={36} />
                    <SealBadge tone={roleTone[comp.role]} mono>
                      {comp.role}
                    </SealBadge>
                    <span className="font-mono text-[11px] text-ink-3">{roleTitle[comp.role]}</span>
                    <span className="ml-auto flex items-center text-ink-3">
                      {hasNote ? (
                        open ? (
                          <ChevronDown size={14} />
                        ) : (
                          <ChevronRight size={14} />
                        )
                      ) : null}
                    </span>
                  </button>
                  {hasNote && open ? (
                    <div className="border-t border-hairline px-3 py-2 text-xs leading-relaxed text-ink-2">{comp.note}</div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {block.note ? <p className="text-[13px] leading-relaxed text-ink-2">{block.note}</p> : null}

        <p className="text-[11px] leading-relaxed text-ink-3">
          {hasGraphics === null
            ? 'Checking stroke graphics for components…'
            : hasGraphics
              ? 'Component plates render from the char graphics pack.'
              : 'Some components lack local stroke graphics — plates show the glyph text only. Data: character metadata pack.'}
        </p>
      </div>
    </div>
  );
}
