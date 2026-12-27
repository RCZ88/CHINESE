'use client';

/**
 * ContrastCompare (WS2) — Common Mistake vs Natural Chinese as a split
 * 2-column visual comparison (NOT a plain table): a soft cinnabar-tinted ✗
 * Avoid side vs a soft jade-tinted ✓ Natural side, deterministic diff
 * highlighting of the differing substrings (common-prefix/suffix trim —
 * trivially computable only, never a fuzzy diff), and the per-row `why` as an
 * explanation line. Legacy tuple rows render identically (no `why`).
 */
import { SectionLabel } from '@/components/ui/controls';
import type { LessonBlockType } from '@/lib/lessons/schema';

type ContrastBlock = Extract<LessonBlockType, { type: 'contrast-table' }>;
type Row = { left: string; right: string; why?: string };

function normalizeRow(r: Row | [string, string]): Row {
  return Array.isArray(r) ? { left: r[0], right: r[1] } : { left: r.left, right: r.right, why: r.why };
}

/** Deterministic mid-diff: trim the common prefix + suffix, return the middles. */
export function diffMid(left: string, right: string): { leftMid: string; rightMid: string } | null {
  if (left === right) return null;
  const a = Array.from(left);
  const b = Array.from(right);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const leftMid = a.slice(p, a.length - s).join('');
  const rightMid = b.slice(p, b.length - s).join('');
  if (!leftMid && !rightMid) return null;
  return { leftMid, rightMid };
}

/** Render one side with its differing substring marked. */
function DiffText({ text, mid, tone }: { text: string; mid: string | null; tone: 'cinnabar' | 'jade' }) {
  if (mid === null || !mid) {
    return <span>{text}</span>;
  }
  const idx = text.indexOf(mid);
  if (idx < 0) {
    return <span>{text}</span>;
  }
  return (
    <span>
      {text.slice(0, idx)}
      <strong
        className={
          tone === 'cinnabar'
            ? 'rounded-chip bg-surface px-0.5 font-semibold text-cinnabar underline decoration-cinnabar/50 underline-offset-4'
            : 'rounded-chip bg-surface px-0.5 font-semibold text-jade underline decoration-jade/50 underline-offset-4'
        }
      >
        {mid}
      </strong>
      {text.slice(idx + mid.length)}
    </span>
  );
}

export function ContrastCompare({ block }: { block: ContrastBlock }) {
  const rows = block.rows.map(normalizeRow);
  return (
    <div className="space-y-2">
      <SectionLabel>{block.title}</SectionLabel>

      {/* column headers — ❌ avoid vs ✅ natural */}
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex items-center gap-1.5 rounded-chip border border-cinnabar/30 bg-cinnabar-soft px-2 py-1">
          <span className="text-[13px] font-bold text-cinnabar">✗</span>
          <span className="seal-label text-cinnabar">{block.columns[0]}</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-chip border border-jade/30 bg-jade-soft px-2 py-1">
          <span className="text-[13px] font-bold text-jade">✓</span>
          <span className="seal-label text-jade">{block.columns[1]}</span>
        </div>
      </div>

      {rows.map((r, i) => {
        const mid = diffMid(r.left, r.right);
        return (
          <div key={i} className="grid gap-1.5 sm:grid-cols-2">
            <div className="rounded-card border border-cinnabar/25 bg-cinnabar-soft px-3 py-2">
              <p className="font-hanzi text-[16px] leading-[1.7] text-ink">
                <DiffText text={r.left} mid={mid?.leftMid ?? null} tone="cinnabar" />
              </p>
            </div>
            <div className="rounded-card border border-jade/25 bg-jade-soft px-3 py-2">
              <p className="font-hanzi text-[16px] leading-[1.7] text-ink">
                <DiffText text={r.right} mid={mid?.rightMid ?? null} tone="jade" />
              </p>
            </div>
            {r.why ? (
              <p className="text-xs leading-relaxed text-ink-2 sm:col-span-2">
                <span className="seal-label mr-1.5 text-ink-3">why</span>
                {r.why}
              </p>
            ) : null}
          </div>
        );
      })}

      {block.note ? <p className="text-xs leading-relaxed text-ink-3">{block.note}</p> : null}
    </div>
  );
}
