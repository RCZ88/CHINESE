'use client';

/**
 * tone-contour — per-syllable tone-shape curves drawn as simple SVG paths
 * (tones 0–5) with pinyin chips and tone numbers. Clicking/tapping a syllable
 * pins it (cinnabar accent + its note); the full row reads as a tone drill.
 * V4 (Stream H): a small link under the row opens the same characters in the
 * Speaking Studio's Sentence Studio (/speaking?chars=…) for recording + pitch
 * overlay practice.
 */
import * as React from 'react';
import Link from 'next/link';
import { AudioLines } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { speakingCharsHref } from '@/components/inspector/practice-links';
import type { z } from 'zod';
import type { toneContourBlockSchema } from '@/lib/lessons/v2/schema';

type ToneBlock = z.infer<typeof toneContourBlockSchema>;

/** Pitch-contour path per tone (viewBox 0 0 40 32, y-down; high pitch = low y). */
export function toneContourPath(tone: number): string {
  switch (tone) {
    case 1:
      return 'M 4 8 L 36 8'; // high flat
    case 2:
      return 'M 4 26 Q 22 30 36 6'; // rising
    case 3:
      return 'M 4 14 Q 13 30 20 24 Q 27 18 36 8'; // dipping (fall–rise)
    case 4:
      return 'M 4 6 L 36 26'; // falling
    case 0:
    case 5:
    default:
      return 'M 8 26 L 26 26'; // neutral — short, low, unstressed
  }
}

export function toneName(tone: number): string {
  switch (tone) {
    case 1:
      return 'high level';
    case 2:
      return 'rising';
    case 3:
      return 'falling-rising';
    case 4:
      return 'falling';
    default:
      return 'neutral';
  }
}

function ToneCurve({ tone, active }: { tone: number; active: boolean }) {
  return (
    <svg viewBox="0 0 40 32" width={56} height={44} role="img" aria-label={`Tone ${tone} contour — ${toneName(tone)}`}>
      {/* pitch guides: top (high) + mid hairlines */}
      <line x1={2} y1={8} x2={38} y2={8} stroke="var(--hairline)" strokeWidth={1} />
      <line x1={2} y1={16} x2={38} y2={16} stroke="var(--hairline)" strokeWidth={1} strokeDasharray="2 3" />
      <line x1={2} y1={24} x2={38} y2={24} stroke="var(--hairline)" strokeWidth={1} />
      <path
        d={toneContourPath(tone)}
        fill="none"
        stroke={active ? 'var(--cinnabar)' : 'var(--ink)'}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ToneContourBlock({ block }: { block: ToneBlock }) {
  const [active, setActive] = React.useState<number | null>(null);
  const chars = React.useMemo(() => block.syllables.map((s) => s.char), [block.syllables]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <SectionLabel>{block.title ?? 'Tone contours'}</SectionLabel>
        <SealBadge tone="outline" mono>
          {block.syllables.length} syllable{block.syllables.length === 1 ? '' : 's'}
        </SealBadge>
      </div>

      <ul className="flex flex-wrap gap-2" role="list">
        {block.syllables.map((s, i) => {
          const isActive = active === i;
          const dimmed = active !== null && !isActive;
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => setActive(isActive ? null : i)}
                aria-pressed={isActive}
                title={`${s.pinyin} — tone ${s.tone} (${toneName(s.tone)})${s.note ? ` · ${s.note}` : ''}`}
                className={cn(
                  'state-change sheet-tactile flex flex-col items-center gap-1 rounded-card border px-2.5 py-2',
                  isActive ? 'border-cinnabar bg-cinnabar-soft' : 'border-hairline bg-surface hover:border-strong',
                  dimmed && 'opacity-60',
                )}
              >
                <span className="font-hanzi text-[22px] leading-[1.3] text-ink">{s.char}</span>
                <ToneCurve tone={s.tone} active={isActive} />
                <span className="flex items-baseline gap-1.5">
                  <span className="font-mono text-[12px] text-ink-2">{s.pinyin}</span>
                  <span
                    className={cn(
                      'seal-carved rounded-chip border px-1 font-mono text-[10px] leading-[1.4]',
                      isActive ? 'border-cinnabar/40 text-cinnabar' : 'border-strong text-ink-3',
                    )}
                  >
                    {s.tone}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {active !== null && block.syllables[active]?.note ? (
        <p role="status" className="rounded-card border border-cinnabar/30 bg-cinnabar-soft px-3 py-2 text-[13px] leading-relaxed text-ink-2">
          <span className="seal-label mr-1.5 text-cinnabar">
            {block.syllables[active].char} · tone {block.syllables[active].tone}
          </span>
          {block.syllables[active].note}
        </p>
      ) : null}

      {block.note ? <p className="text-[12px] leading-relaxed text-ink-3">{block.note}</p> : null}
      <p className="font-mono text-[11px] text-ink-3">tap a syllable to pin its contour — guides mark high / mid / low pitch</p>

      {/* V4: take the same syllables into the Sentence Studio for recording +
          pitch-overlay practice (multi-character tone-sequence session) */}
      {chars.length > 0 && (
        <div>
          <Link
            href={speakingCharsHref(chars)}
            title="Open these characters in the Sentence Studio — per-syllable pinyin, recording and pitch contour overlay"
            className="state-change inline-flex items-center gap-1.5 rounded-card border border-hairline bg-surface px-2 py-1 text-[11px] text-ink-2 hover:border-strong"
          >
            <AudioLines size={12} aria-hidden /> Practice these in the Speaking Studio
          </Link>
        </div>
      )}
    </div>
  );
}
