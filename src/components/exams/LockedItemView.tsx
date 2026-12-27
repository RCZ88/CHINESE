'use client';

/**
 * LockedItemView — the LOCK-MODE exam item renderer (Stream F).
 *
 * Lock is enforced structurally: hanzi renders as plain text spans (never
 * buttons, never WordInspector / clickable tokens), no dictionary popovers,
 * and pinyin appears only where the run's `pinyinRule` allows it — the tones
 * section never shows pinyin (it would leak the answer) and listening items
 * reveal their transcript + pinyin only after the answer is submitted.
 */
import * as React from 'react';
import { Volume2 } from 'lucide-react';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { Input } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { pinyinForText } from '@/lib/pinyin/pinyin';
import type { ExamRunRow } from '@/lib/domain/types';
import type { ExamItem } from './blueprint';
import { cn } from '@/lib/utils';

export type ItemAnswer = { selected: number | null; text: string; order: string[] };

export const EMPTY_ANSWER: ItemAnswer = { selected: null, text: '', order: [] };

/** Where the run's pinyinRule allows pinyin for this item. */
export function pinyinVisibleFor(item: ExamItem, rule: ExamRunRow['pinyinRule']): boolean {
  if (item.section === 'tones') return false; // the tone pair IS the answer
  if (item.kind === 'grammar-correction') return false; // no clean hanzi field
  if (!item.promptHanzi) return false;
  switch (rule) {
    case 'full':
      return true;
    case 'reading-only':
      return item.section === 'reading';
    case 'writing-blanks-only':
      return item.section === 'writing';
    case 'none':
      return false;
  }
}

const KIND_LABELS: Record<ExamItem['kind'], string> = {
  mcq: 'MCQ',
  cloze: 'Cloze',
  'sentence-order': 'Sentence order',
  listening: 'Listening',
  translation: 'Translation',
  'grammar-correction': 'Grammar fix',
};

export function ItemHeader({ item }: { item: ExamItem }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <SealBadge tone="indigo" mono>
        {KIND_LABELS[item.kind]}
      </SealBadge>
      <SealBadge tone="outline" mono>
        {item.dimension}
      </SealBadge>
    </div>
  );
}

/** Mixed hanzi / latin prompt — hanzi runs get the Noto Serif SC reading face. */
function MixedText({ text, className }: { text: string; className?: string }) {
  const parts = React.useMemo(() => splitRuns(text), [text]);
  return (
    <span className={className}>
      {parts.map((p, i) =>
        p.cjk ? (
          <span key={i} className="font-hanzi text-[20px] leading-relaxed">
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}

const CJK_CHAR = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;

function splitRuns(text: string): { text: string; cjk: boolean }[] {
  const out: { text: string; cjk: boolean }[] = [];
  let buf = '';
  let cjk = false;
  for (const ch of text) {
    const isCjk = CJK_CHAR.test(ch);
    if (buf && isCjk !== cjk) {
      out.push({ text: buf, cjk });
      buf = '';
    }
    cjk = isCjk;
    buf += ch;
  }
  if (buf) out.push({ text: buf, cjk });
  return out;
}

function PinyinLine({ hanzi }: { hanzi: string }) {
  const pinyin = React.useMemo(() => pinyinForText(hanzi, 'tone').join(' '), [hanzi]);
  if (!pinyin.trim()) return null;
  return <div className="font-mono text-[12px] leading-relaxed text-ink-2">{pinyin}</div>;
}

function PromptBlock({ item, pinyinOk, revealHanzi }: { item: ExamItem; pinyinOk: boolean; revealHanzi: boolean }) {
  const hanzi = item.promptHanzi ?? '';
  const showHanzi = hanzi && revealHanzi;
  const showPinyin = showHanzi && pinyinOk;
  return (
    <div className="mt-3 space-y-1.5">
      <div className="text-[14px] leading-relaxed text-ink">
        <MixedText text={item.prompt} />
      </div>
      {showHanzi && (
        <div className="rounded-card border border-hairline bg-inspector px-3 py-2">
          <div className="font-hanzi text-[22px] leading-[1.9] text-ink">{hanzi}</div>
          {showPinyin && <PinyinLine hanzi={hanzi} />}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The locked renderer
// ---------------------------------------------------------------------------

export function LockedItemView({
  item,
  options,
  rule,
  value,
  onChange,
  submitted,
  onPaste,
  onSubmit,
}: {
  item: ExamItem;
  options: string[] | null;
  rule: ExamRunRow['pinyinRule'];
  value: ItemAnswer;
  onChange: (v: ItemAnswer) => void;
  submitted: boolean;
  onPaste: () => void;
  /** Enter in the entry field submits (IME composition safe). */
  onSubmit: () => void;
}) {
  const pinyinOk = pinyinVisibleFor(item, rule);
  switch (item.kind) {
    case 'mcq':
      return (
        <McqBody
          item={item}
          options={options ?? []}
          value={value}
          onChange={onChange}
          submitted={submitted}
          pinyinOk={pinyinOk}
        />
      );
    case 'listening':
      return <ListeningBody item={item} options={options ?? []} value={value} onChange={onChange} submitted={submitted} pinyinOk={pinyinOk} />;
    case 'cloze':
      return <ClozeBody item={item} value={value} onChange={onChange} submitted={submitted} onPaste={onPaste} onSubmit={onSubmit} pinyinOk={pinyinOk} />;
    case 'sentence-order':
      return <OrderBody item={item} options={item.options ?? []} value={value} onChange={onChange} submitted={submitted} />;
    case 'translation':
      return <TextBody item={item} value={value} onChange={onChange} submitted={submitted} onPaste={onPaste} rows={3} pinyinOk={pinyinOk} />;
    case 'grammar-correction':
      return <TextBody item={item} value={value} onChange={onChange} submitted={submitted} onPaste={onPaste} rows={2} pinyinOk={false} />;
  }
}

// ---------------------------------------------------------------------------
// MCQ (incl. tones) + Listening
// ---------------------------------------------------------------------------

function McqBody({
  item,
  options,
  value,
  onChange,
  submitted,
  pinyinOk,
}: {
  item: ExamItem;
  options: string[];
  value: ItemAnswer;
  onChange: (v: ItemAnswer) => void;
  submitted: boolean;
  pinyinOk: boolean;
}) {
  return (
    <div>
      <PromptBlock item={item} pinyinOk={pinyinOk} revealHanzi />
      <div className="mt-3 space-y-1.5" role="radiogroup" aria-label="Options">
        {options.map((opt, idx) => {
          const selected = value.selected === idx;
          const isAnswer = submitted && opt === item.answer;
          const wrongPick = submitted && selected && opt !== item.answer;
          return (
            <button
              key={`${idx}-${opt}`}
              role="radio"
              aria-checked={selected}
              disabled={submitted}
              onClick={() => onChange({ ...value, selected: idx })}
              className={cn(
                'flex w-full items-start gap-2.5 rounded-card border px-3 py-2.5 text-left state-change',
                selected && !submitted && 'border-indigo/50 bg-indigo-soft',
                !selected && !submitted && 'border-hairline bg-surface hover:border-strong',
                isAnswer && 'border-jade/50 bg-jade-soft',
                wrongPick && 'border-cinnabar/50 bg-cinnabar-soft',
                submitted && !isAnswer && !wrongPick && 'border-hairline bg-surface opacity-70',
              )}
            >
              <span className="keycap mt-0.5 shrink-0">{Math.min(idx + 1, 9)}</span>
              <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink">
                {item.section === 'tones' ? <span className="font-mono">{opt}</span> : opt}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ListeningBody({
  item,
  options,
  value,
  onChange,
  submitted,
  pinyinOk,
}: {
  item: ExamItem;
  options: string[];
  value: ItemAnswer;
  onChange: (v: ItemAnswer) => void;
  submitted: boolean;
  pinyinOk: boolean;
}) {
  const audioText = item.promptHanzi ?? (/[\u4e00-\u9fff]/.test(item.prompt) ? item.prompt : '');
  return (
    <div>
      <div className="mt-3 flex items-center gap-3 rounded-card border border-hairline bg-inspector px-3 py-3">
        <SpeakerButton text={audioText} label="Play the exam audio" />
        <div className="min-w-0">
          <div className="text-[13px] text-ink">{item.prompt}</div>
          {!submitted ? (
            <div className="mt-0.5 text-[11px] text-ink-3">audio only — the transcript stays hidden until you answer</div>
          ) : (
            <div className="mt-1 font-hanzi text-[18px] text-ink">{audioText}</div>
          )}
        </div>
        {submitted && pinyinOk && audioText && (
          <div className="ml-auto hidden max-w-[40%] font-mono text-[11px] leading-relaxed text-ink-2 sm:block">
            <PinyinLine hanzi={audioText} />
          </div>
        )}
        {audioText === '' && <Volume2 size={14} className="ml-auto text-ink-3" />}
      </div>
      <div className="mt-3 space-y-1.5" role="radiogroup" aria-label="Translation options">
        {options.map((opt, idx) => {
          const selected = value.selected === idx;
          const isAnswer = submitted && opt === item.answer;
          const wrongPick = submitted && selected && opt !== item.answer;
          return (
            <button
              key={`${idx}-${opt}`}
              role="radio"
              aria-checked={selected}
              disabled={submitted}
              onClick={() => onChange({ ...value, selected: idx })}
              className={cn(
                'flex w-full items-start gap-2.5 rounded-card border px-3 py-2.5 text-left state-change',
                selected && !submitted && 'border-indigo/50 bg-indigo-soft',
                !selected && !submitted && 'border-hairline bg-surface hover:border-strong',
                isAnswer && 'border-jade/50 bg-jade-soft',
                wrongPick && 'border-cinnabar/50 bg-cinnabar-soft',
                submitted && !isAnswer && !wrongPick && 'border-hairline bg-surface opacity-70',
              )}
            >
              <span className="keycap mt-0.5 shrink-0">{Math.min(idx + 1, 9)}</span>
              <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink">{opt}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cloze
// ---------------------------------------------------------------------------

function ClozeBody({
  item,
  value,
  onChange,
  submitted,
  onPaste,
  onSubmit,
  pinyinOk,
}: {
  item: ExamItem;
  value: ItemAnswer;
  onChange: (v: ItemAnswer) => void;
  submitted: boolean;
  onPaste: () => void;
  onSubmit: () => void;
  pinyinOk: boolean;
}) {
  const segments = item.prompt.split('____');
  return (
    <div>
      <div className="mt-3 rounded-card border border-hairline bg-inspector px-3 py-2">
        <div className="font-hanzi text-[22px] leading-[1.9] text-ink">
          {segments.map((seg, i) => (
            <React.Fragment key={i}>
              {i > 0 && (
                <span className="mx-1 inline-block h-[1.4em] w-14 translate-y-[2px] border-b-2 border-strong align-baseline" aria-label="blank" />
              )}
              {seg}
            </React.Fragment>
          ))}
        </div>
        {pinyinOk && item.promptHanzi && <PinyinLine hanzi={item.promptHanzi.replace(/____/g, ' ')} />}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="seal-label text-ink-3">Answer</span>
        <Input
          value={value.text}
          disabled={submitted}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && !submitted) onSubmit();
          }}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          placeholder="type the word for the blank"
          className="w-56 font-hanzi text-[16px]"
          aria-label="Cloze answer"
        />
        <span className="text-[11px] text-ink-3">hanzi input · IME welcome</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sentence order (click + drag tiles)
// ---------------------------------------------------------------------------

function OrderBody({
  item,
  options,
  value,
  onChange,
  submitted,
}: {
  item: ExamItem;
  options: string[];
  value: ItemAnswer;
  onChange: (v: ItemAnswer) => void;
  submitted: boolean;
}) {
  const [dragIdx, setDragIdx] = React.useState<number | null>(null);
  const [overIdx, setOverIdx] = React.useState<number | null>(null);
  const pool = React.useMemo(() => remainder(options, value.order), [options, value.order]);

  function moveToAnswer(poolIdx: number) {
    if (submitted) return;
    const tile = pool[poolIdx];
    if (tile === undefined) return;
    onChange({ ...value, order: [...value.order, tile] });
  }

  function removeFromAnswer(idx: number) {
    if (submitted) return;
    const next = value.order.filter((_, i) => i !== idx);
    onChange({ ...value, order: next });
  }

  function dropAt(target: number) {
    if (submitted || dragIdx === null) return;
    const next = [...value.order];
    const [moved] = next.splice(dragIdx, 1);
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    onChange({ ...value, order: next });
    setDragIdx(null);
    setOverIdx(null);
  }

  return (
    <div>
      <div className="mt-3 text-[13px] leading-relaxed text-ink">
        <MixedText text={item.prompt} />
      </div>
      <div className="mt-2 rounded-card border border-hairline bg-inspector p-3">
        <div className="seal-label text-ink-3">Pool</div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {pool.length === 0 && <span className="text-[11px] text-ink-3">all tiles placed</span>}
          {pool.map((tile, i) => (
            <button
              key={`${tile}-${i}`}
              disabled={submitted}
              onClick={() => moveToAnswer(i)}
              className="rounded-chip border border-hairline bg-surface px-2 py-1 font-hanzi text-[16px] leading-relaxed text-ink state-change hover:border-strong"
            >
              {tile}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 rounded-card border border-hairline bg-surface p-3">
        <div className="seal-label text-ink-3">Your sentence · click a tile to remove, drag to reorder</div>
        <div
          className="mt-1.5 flex min-h-[3rem] flex-wrap items-center gap-1.5 rounded-card border border-dashed border-strong bg-inspector p-2"
          onDragOver={(e) => {
            if (!submitted) e.preventDefault();
          }}
          aria-label="Assembled sentence"
        >
          {value.order.length === 0 && <span className="px-1 text-[11px] text-ink-3">click pool tiles to build the sentence…</span>}
          {value.order.map((tile, i) => (
            <button
              key={`${tile}-${i}`}
              draggable={!submitted}
              onDragStart={() => setDragIdx(i)}
              onDragEnd={() => {
                setDragIdx(null);
                setOverIdx(null);
              }}
              onDragOver={(e) => {
                if (submitted) return;
                e.preventDefault();
                setOverIdx(i);
              }}
              onDrop={(e) => {
                e.preventDefault();
                dropAt(i);
              }}
              disabled={submitted}
              onClick={() => removeFromAnswer(i)}
              className={cn(
                'rounded-chip border px-2 py-1 font-hanzi text-[16px] leading-relaxed text-ink state-change',
                dragIdx === i ? 'border-strong bg-subtle opacity-60' : 'border-hairline bg-surface hover:border-strong',
                overIdx === i && dragIdx !== null && dragIdx !== i && 'border-jade/60',
              )}
              aria-label={`tile ${tile}, position ${i + 1}`}
            >
              {tile}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function remainder(pool: string[], taken: string[]): string[] {
  const counts = new Map<string, number>();
  for (const t of taken) counts.set(t, (counts.get(t) ?? 0) + 1);
  const out: string[] = [];
  for (const p of pool) {
    const used = counts.get(p) ?? 0;
    if (used > 0) counts.set(p, used - 1);
    else out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Translation / grammar-correction (text entry)
// ---------------------------------------------------------------------------

function TextBody({
  item,
  value,
  onChange,
  submitted,
  onPaste,
  rows,
  pinyinOk,
}: {
  item: ExamItem;
  value: ItemAnswer;
  onChange: (v: ItemAnswer) => void;
  submitted: boolean;
  onPaste: () => void;
  rows: number;
  pinyinOk: boolean;
}) {
  const isZhPrompt = /[\u4e00-\u9fff]/.test(item.prompt);
  return (
    <div>
      <div className="mt-3 rounded-card border border-hairline bg-inspector px-3 py-2">
        <div className={cn(isZhPrompt ? 'font-hanzi text-[20px] leading-[1.9]' : 'text-[14px] leading-relaxed', 'text-ink')}>
          {item.prompt}
        </div>
        {pinyinOk && item.promptHanzi && <PinyinLine hanzi={item.promptHanzi} />}
      </div>
      <div className="mt-3">
        <textarea
          value={value.text}
          disabled={submitted}
          rows={rows}
          onPaste={onPaste}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          placeholder="type your answer — punctuation and case differences are tolerated"
          className="w-full resize-none rounded-card border border-hairline bg-surface px-3 py-2 text-[14px] text-ink placeholder:text-ink-3 focus:border-strong focus:outline-none"
          aria-label="Answer"
        />
        <div className="mt-1 text-[11px] text-ink-3">paste attempts are recorded by the integrity meter</div>
      </div>
    </div>
  );
}
