/**
 * annotated-sentence — one sentence cut into color-coded annotation spans
 * (`.hl-frame`/`.hl-slotA/B/C` by semantic tone) with hover emphasis
 * (`.hl-hover` — pure CSS) and a label legend underneath. Spans use
 * code-point indexes; overlapping spans resolve first-wins (same rule as
 * sliceBySpans).
 */
import { cn } from '@/lib/utils';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import type { z } from 'zod';
import type { annotationSpanSchema, annotatedSentenceBlockSchema } from '@/lib/lessons/v2/schema';
import { PinyinRuby } from '../../PinyinRuby';

type AnnotatedBlock = z.infer<typeof annotatedSentenceBlockSchema>;
type Annotation = z.infer<typeof annotationSpanSchema>;

/** semantic tone bucket → contract highlight class */
export function annotationToneClass(tone?: Annotation['tone']): string {
  switch (tone) {
    case 'slot':
      return 'hl-slotA';
    case 'highlight':
      return 'hl-slotB';
    case 'error':
      return 'hl-frame hl-underline font-semibold';
    case 'ok':
      return 'hl-slotA hl-underline font-semibold';
    case 'frame':
    default:
      return 'hl-frame';
  }
}

type Piece = { text: string; annotation?: Annotation };

/** Cut the sentence by annotation spans (sorted, first-wins on overlap). */
function cutByAnnotations(sentence: string, annotations: Annotation[]): Piece[] {
  const chars = [...sentence];
  const spans = [...annotations].sort((a, b) => a.start - b.start);
  const pieces: Piece[] = [];
  let cursor = 0;
  for (const span of spans) {
    const start = Math.max(cursor, Math.min(span.start, chars.length));
    const end = Math.max(start, Math.min(span.end, chars.length));
    if (start > cursor) pieces.push({ text: chars.slice(cursor, start).join('') });
    if (end > start) {
      pieces.push({ text: chars.slice(start, end).join(''), annotation: span });
      cursor = end;
    }
  }
  if (cursor < chars.length) pieces.push({ text: chars.slice(cursor).join('') });
  return pieces;
}

export function AnnotatedSentenceBlock({ block }: { block: AnnotatedBlock }) {
  const pieces = cutByAnnotations(block.sentence, block.annotations);

  return (
    <div className="space-y-2.5">
      <div className="flex items-start gap-2">
        <SpeakerButton text={block.sentence} label="Play the annotated sentence" />
        <div className="min-w-0 flex-1">
          <p className="zh-example text-ink">
            {pieces.map((p, i) =>
              p.annotation ? (
                <span
                  key={i}
                  className={cn(annotationToneClass(p.annotation.tone), 'hl-hover')}
                  title={`${p.annotation.label}${p.annotation.note ? ` · ${p.annotation.note}` : ''}`}
                >
                  <PinyinRuby text={p.text} />
                </span>
              ) : (
                <PinyinRuby key={i} text={p.text} />
              ),
            )}
          </p>
          {block.pinyin ? (
            <p className="pinyin-line mt-1 block font-mono text-[12px] leading-relaxed text-ink-3">{block.pinyin}</p>
          ) : null}
          {block.translation ? (
            <p className="mt-1 block text-[13px] leading-relaxed text-ink-2">{block.translation}</p>
          ) : null}
        </div>
      </div>

      {/* annotation legend */}
      <div className="border-t border-hairline pt-2">
        <p className="micro-label mb-1.5 text-ink-3">annotations</p>
        <ul className="flex flex-wrap gap-1.5">
          {block.annotations.map((a, i) => (
            <li key={i}>
              <span
                className={cn(
                  annotationToneClass(a.tone),
                  'hl-hover inline-flex items-baseline gap-1.5 rounded-chip px-1.5 py-0.5',
                )}
                title={a.note}
              >
                <span className="seal-label text-[10px] text-ink-3">{a.label}</span>
                <span className="font-mono text-[11px]">
                  [{a.start},{a.end})
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
