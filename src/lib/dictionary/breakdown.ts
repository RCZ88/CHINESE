/**
 * Breakdown strip logic for the Dictionary workspace (v5.5 §5.1 fix).
 *
 * The defect: typing a multi-hanzi sentence (我想学习中文) showed the 拆字
 * breakdown strip, but clicking a chip only opened that character's detail
 * panel — it never ran the full dictionary search the way typing the same
 * character into the search bar does.
 *
 * The fix decouples two terms:
 *  - `sentenceQuery`  — the FULL multi-hanzi input as typed. It drives the
 *    breakdown strip and is what the strip collapses back to on reset.
 *  - `activeSearchTerm` — the term actually queried against the offline
 *    index. Typing updates BOTH; clicking a chip updates ONLY this one.
 *
 * Pure helpers here (no React, no db) so the state machine is unit-testable:
 *  - `resolveBreakdownFocus` — the chip-focus state machine.
 *  - `extractBreakdownChips` — segmentation tokens → chip terms, with
 *    multi-character segments kept as single word chips only when they are
 *    REAL dictionary headwords (verified by the caller's `isWord` predicate);
 *    everything else falls back to single-character chips, deduped in
 *    first-appearance order (the pre-existing extractHanzi rule).
 *  - `breakdownChipsFor` — the async pipeline the workspace runs: segmentit
 *    segmentation + CC-CEDICT headword verification.
 */
import { ensureSegmenter, segmentSentence } from '../segmentation/segment';
import { ensureIndex, lookupWord } from './dictionary';

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** One breakdown chip: a single character or a verified dictionary word. */
export type BreakdownChip = {
  /** the chip term (single hanzi, or a multi-hanzi dictionary headword) */
  term: string;
  /** true when the term is a multi-character dictionary word (vs a single char) */
  word: boolean;
};

// ---------------------------------------------------------------------------
// Chip extraction (pure)
// ---------------------------------------------------------------------------

/**
 * Segmentation tokens → chip terms.
 *
 * Rules (spec §5.1 — “every word and constituent character”):
 *  - non-CJK tokens (punctuation, latin) never produce chips;
 *  - a MULTI-character token that the caller verified as a dictionary
 *    headword (`isWord`) becomes ONE word chip — 学习, 中文 — AND each of
 *    its constituent characters also becomes a single-char chip, so the
 *    learner can step through 学 and 习 individually next to 学习;
 *  - every other multi-character token is split into single-character chips
 *    (segmentit occasionally over-merges non-words like 我想);
 *  - single characters dedupe in first-appearance order (the old
 *    extractHanzi rule) — repeated chips collapse to the first occurrence.
 */
export function extractBreakdownChips(
  tokens: readonly string[],
  isWord: (term: string) => boolean = () => false,
): BreakdownChip[] {
  const seen = new Set<string>();
  const out: BreakdownChip[] = [];
  const push = (term: string, word: boolean) => {
    if (!term || seen.has(term)) return;
    seen.add(term);
    out.push({ term, word });
  };
  for (const raw of tokens) {
    const token = raw.trim();
    if (!token || !CJK_RE.test(token)) continue;
    const chars = [...token];
    if (chars.length > 1 && isWord(token)) {
      push(token, true);
      for (const ch of chars) {
        if (CJK_RE.test(ch)) push(ch, false);
      }
    } else {
      for (const ch of chars) {
        if (CJK_RE.test(ch)) push(ch, false);
      }
    }
  }
  return out;
}

/** Unique CJK characters of a string, first-appearance order (the strip rule). */
export function uniqueHanzi(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ch of text) {
    if (!CJK_RE.test(ch) || seen.has(ch)) continue;
    seen.add(ch);
    out.push(ch);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Focus state machine (pure)
// ---------------------------------------------------------------------------

export type BreakdownView = {
  /** the term queried against the offline index (chip term, or the full sentence) */
  activeSearchTerm: string;
  /** the strip renders when the typed input holds 2+ unique CJK characters */
  stripVisible: boolean;
  /** the chip to highlight (null = the full-sentence view is active) */
  activeChip: string | null;
};

/**
 * The chip-focus state machine.
 *
 * `sentenceQuery` is the full typed input (strip driver). `clickedChip` is the
 * chip the learner focused, or null. Clicking a chip focuses ONLY the search
 * term — the strip (and its sentenceQuery) stays exactly as it was.
 */
export function resolveBreakdownFocus(sentenceQuery: string, clickedChip: string | null): BreakdownView {
  const stripVisible = uniqueHanzi(sentenceQuery).length >= 2;
  const activeChip = stripVisible && clickedChip ? clickedChip : null;
  return {
    activeSearchTerm: activeChip ?? sentenceQuery,
    stripVisible,
    activeChip,
  };
}

// ---------------------------------------------------------------------------
// Async pipeline (what the workspace runs per typed sentence)
// ---------------------------------------------------------------------------

/**
 * The full chip pipeline for a typed sentence:
 *   segmentit segmentation → non-punct CJK tokens → multi-char tokens
 *   verified against the CC-CEDICT index → chips.
 *
 * While the segmenter or index is still warming up this is simply awaited —
 * the workspace renders the per-character fallback strip meanwhile.
 */
export async function breakdownChipsFor(sentence: string): Promise<BreakdownChip[]> {
  const q = sentence.trim();
  if (!q) return [];
  await ensureSegmenter();
  await ensureIndex();
  const tokens = segmentSentence(q)
    .filter((t) => !t.isPunct && CJK_RE.test(t.text))
    .map((t) => t.text);
  // dictionary verification for multi-char candidates only — one indexed
  // lookup each (single chars always stay single chips)
  const candidates = [...new Set(tokens.filter((t) => [...t].length > 1))];
  const rows = await Promise.all(candidates.map((t) => lookupWord(t)));
  const headwords = new Set(candidates.filter((_, i) => rows[i] !== undefined));
  return extractBreakdownChips(tokens, (t) => headwords.has(t));
}
