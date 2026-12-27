/**
 * HANZI LAB — deterministic fallback syntax highlighter (WS2 renderer).
 *
 * Lessons saved BEFORE the structure-first pass (no `segments` / `spans` /
 * `pinyinSpans` / `enSpans`) still get color-coded examples — derived here by
 * DETERMINISTIC SUBSTRING MATCHING ONLY:
 *
 *  1. Frame markers come from the lesson itself (hanzi runs inside
 *     `grammarRefs` + the frame pieces of every word-order-formula block)
 *     plus a small fixed list of high-frequency frame markers
 *     (对, 来说, 当, 的时候, 着, 更 …).
 *  2. Slot roles come from a formula's bracket structure via the “sandwich”
 *     rule: the text located BETWEEN two consecutively-located frame markers
 *     of the pattern takes the role of the slot piece between them. Pure
 *     index arithmetic on located substrings — nothing guessed.
 *  3. Everything else stays neutral. No heuristics beyond substring search.
 *
 * All indices are CODE POINT indices (the schema's charSpan contract:
 * `start` inclusive, `end` exclusive, indexing the string's code points).
 * Pure functions: same input → identical output (no Date / Math.random).
 */
import type { Lesson, SlotRole } from './schema';

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

/** A derived span — same shape as the schema's charSpan (zh-side only). */
export type FallbackSpan = { start: number; end: number; role: SlotRole; label?: string };

/** One piece of a structure formula (parsed or authored). */
export type FormulaPiece =
  | { kind: 'frame'; text: string }
  | { kind: 'slot'; role: SlotRole; label?: string; text: string }
  | { kind: 'text'; text: string };

/** Map key for a block item / dialogue line: `<blockId>#<itemIndex>`. */
export function fallbackKey(blockId: string, itemIndex: number): string {
  return `${blockId}#${itemIndex}`;
}

/** Fixed high-frequency frame markers (kept to unambiguous grammar glue). */
export const DEFAULT_FRAME_MARKERS: readonly string[] = ['对', '来说', '当', '的时候', '着', '更'];

const SLOT_ROLES: SlotRole[] = ['slotA', 'slotB', 'slotC'];
const ROLE_LETTER: Record<SlotRole, string> = { frame: '', slotA: 'A', slotB: 'B', slotC: 'C' };

/** Han (CJK ideograph) run — also covers ext-A + compatibility blocks. */
const HAN_RUN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/g;
const HAN_CHAR = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
/** Bracketed slot placeholders: [A] · [Topic] · （A） · (B) … */
const SLOT_BRACKETS = /[[［（(]([^\]］）)]*)[\]］）)]/g;

// ---------------------------------------------------------------------------
// Formula parsing (segments-preferred, string-parse fallback)
// ---------------------------------------------------------------------------

/** Parse a formula STRING like `对 [Topic] 来说` into ordered pieces. */
export function parseFormula(formula: string): FormulaPiece[] {
  const pieces: FormulaPiece[] = [];
  let last = 0;
  let slotIdx = 0;
  for (const m of formula.matchAll(SLOT_BRACKETS)) {
    pushHanRuns(formula.slice(last, m.index), pieces);
    const inner = (m[1] ?? '').trim();
    if (slotIdx < SLOT_ROLES.length) {
      const role = SLOT_ROLES[slotIdx++];
      pieces.push({ kind: 'slot', role, label: inner || undefined, text: `[${ROLE_LETTER[role]}]` });
    } else {
      // more than 3 brackets — the schema only knows slotA/B/C; keep it visible
      pieces.push({ kind: 'text', text: m[0] });
    }
    last = m.index + m[0].length;
  }
  pushHanRuns(formula.slice(last), pieces);
  return pieces;
}

/** Authored `segments` (role-tagged) → pieces, verbatim. */
export function parseSegments(
  segments: readonly { text: string; role?: SlotRole; label?: string }[],
): FormulaPiece[] {
  return segments.map((s) => {
    if (s.role === 'frame') return { kind: 'frame' as const, text: s.text };
    if (s.role) return { kind: 'slot' as const, role: s.role, label: s.label, text: s.text };
    return { kind: 'text' as const, text: s.text };
  });
}

/** Han runs of a non-bracket formula stretch become frame pieces. */
function pushHanRuns(s: string, pieces: FormulaPiece[]): void {
  if (!s) return;
  for (const m of s.matchAll(HAN_RUN)) pieces.push({ kind: 'frame', text: m[0] });
}

// ---------------------------------------------------------------------------
// Core: fallbackSpans
// ---------------------------------------------------------------------------

/**
 * Deterministic span derivation for lessons without explicit spans.
 * Keys: `fallbackKey(block.id, itemIndex)` for `examples` items and
 * `dialogue` lines. Items that already carry authored spans are skipped.
 */
export function fallbackSpans(lesson: Lesson): Map<string, FallbackSpan[]> {
  const out = new Map<string, FallbackSpan[]>();
  const markers = sortedMarkers(collectFrameMarkers(lesson));
  // formula patterns in block order — segments preferred over string parsing
  const patterns: FormulaPiece[][] = [];
  for (const block of lesson.blocks) {
    if (block.type !== 'word-order-formula') continue;
    patterns.push(block.segments?.length ? parseSegments(block.segments) : parseFormula(block.formula));
  }

  for (const block of lesson.blocks) {
    if (block.type === 'examples') {
      block.items.forEach((item, i) => {
        // authored spans win — no fallback needed for this item
        if (item.spans?.length) return;
        const spans = deriveSpans(item.hanzi, patterns, markers);
        if (spans.length) out.set(fallbackKey(block.id, i), spans);
      });
    } else if (block.type === 'dialogue') {
      block.lines.forEach((line, i) => {
        if (line.spans?.length) return;
        const spans = deriveSpans(line.hanzi, patterns, markers);
        if (spans.length) out.set(fallbackKey(block.id, i), spans);
      });
    }
  }
  return out;
}

/** Frame marker pool: lesson-derived ∪ the fixed default list. */
function collectFrameMarkers(lesson: Lesson): Set<string> {
  const set = new Set<string>(DEFAULT_FRAME_MARKERS);
  for (const ref of lesson.grammarRefs) {
    for (const m of ref.matchAll(HAN_RUN)) set.add(m[0]);
  }
  for (const block of lesson.blocks) {
    if (block.type !== 'word-order-formula') continue;
    const pieces = block.segments?.length ? parseSegments(block.segments) : parseFormula(block.formula);
    for (const p of pieces) if (p.kind === 'frame') set.add(p.text);
  }
  return set;
}

/** Deterministic marker order: longest first, then lexicographic. */
function sortedMarkers(set: Set<string>): string[] {
  return [...set].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
}

// ---------------------------------------------------------------------------
// Span derivation internals (code-point indexed)
// ---------------------------------------------------------------------------

function codePoints(s: string): string[] {
  return Array.from(s);
}

/** First index ≥ `from` where `needle`'s code points appear in `chars`. */
function findFrom(chars: readonly string[], needle: string, from: number): number {
  const needleCps = codePoints(needle);
  if (!needleCps.length) return -1;
  outer: for (let i = Math.max(0, from); i <= chars.length - needleCps.length; i++) {
    for (let j = 0; j < needleCps.length; j++) {
      if (chars[i + j] !== needleCps[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function overlaps(spans: readonly FallbackSpan[], start: number, end: number): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

/** The [start,end) sub-range (inside [a,b)) that actually contains hanzi. */
function hanziBounds(chars: readonly string[], a: number, b: number): { start: number; end: number } | null {
  let start = -1;
  let end = -1;
  for (let k = a; k < b; k++) {
    if (HAN_CHAR.test(chars[k])) {
      if (start < 0) start = k;
      end = k + 1;
    }
  }
  return start < 0 ? null : { start, end };
}

function deriveSpans(zh: string, patterns: readonly FormulaPiece[][], markers: readonly string[]): FallbackSpan[] {
  const chars = codePoints(zh);
  const spans: FallbackSpan[] = [];

  // 1) sandwich rule — slot roles from the located frame pairs of each pattern
  for (const pieces of patterns) {
    if (!pieces.some((p) => p.kind === 'frame')) continue;
    const found: FallbackSpan[] = [];
    let cursor = 0;
    let pending: { role: SlotRole; label?: string } | null = null;
    let ok = true;
    for (const piece of pieces) {
      if (piece.kind === 'text') continue;
      if (piece.kind === 'slot') {
        pending = { role: piece.role, label: piece.label };
        continue;
      }
      const p = findFrom(chars, piece.text, cursor);
      if (p < 0) {
        ok = false; // a frame is missing → this pattern is not located; abort it
        break;
      }
      if (pending) {
        const bounds = hanziBounds(chars, cursor, p);
        if (bounds) found.push({ start: bounds.start, end: bounds.end, role: pending.role, label: pending.label });
        pending = null;
      }
      cursor = p + codePoints(piece.text).length;
    }
    if (!ok) continue;
    if (pending) {
      // trailing slot: from the last frame to the sentence end
      const bounds = hanziBounds(chars, cursor, chars.length);
      if (bounds) found.push({ start: bounds.start, end: bounds.end, role: pending.role, label: pending.label });
    }
    for (const s of found) if (!overlaps(spans, s.start, s.end)) spans.push(s);
  }

  // 2) frame pass — every located marker occurrence, non-overlapping
  for (const marker of markers) {
    let from = 0;
    for (;;) {
      const p = findFrom(chars, marker, from);
      if (p < 0) break;
      const end = p + codePoints(marker).length;
      if (!overlaps(spans, p, end)) spans.push({ start: p, end, role: 'frame', label: marker });
      from = p + 1;
    }
  }

  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  return spans;
}

// ---------------------------------------------------------------------------
// String → role-tagged pieces (renderer-facing, code-point safe)
// ---------------------------------------------------------------------------

export type TextPiece = { text: string; role?: SlotRole; label?: string };

/**
 * Cut `text` into pieces at span boundaries (code-point indices). Invalid or
 * overlapping spans are clamped / dropped deterministically (first wins).
 * A missing/empty span list yields one neutral piece.
 */
export function sliceBySpans(
  text: string,
  spans?: readonly { start: number; end: number; role: SlotRole; label?: string }[] | null,
): TextPiece[] {
  const chars = codePoints(text);
  if (!spans || !spans.length) return chars.length ? [{ text }] : [];
  const valid = [...spans]
    .filter((s) => Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.end > s.start)
    .map((s) => ({ ...s, start: Math.min(s.start, chars.length), end: Math.min(s.end, chars.length) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const out: TextPiece[] = [];
  let cursor = 0;
  for (const s of valid) {
    if (s.start < cursor) continue; // overlap — earlier span wins
    if (s.start > cursor) out.push({ text: chars.slice(cursor, s.start).join('') });
    out.push({ text: chars.slice(s.start, s.end).join(''), role: s.role, label: s.label });
    cursor = s.end;
  }
  if (cursor < chars.length) out.push({ text: chars.slice(cursor).join('') });
  return out;
}
