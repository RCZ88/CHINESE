/**
 * WS4 — pure helpers for rendering a persisted 'passage-analysis' artifact on
 * the Reader canvas. The AI reports char-index spans into the RAW passage
 * text; the Reader renders per-sentence segmented tokens, so these helpers
 * bridge the two coordinate systems:
 *
 *   raw text --(sequential indexOf, mirrors lib/analysis/analyze.ts)--> sentence offsets
 *            --> token [start,end) ranges
 *            --> which tokens each grammar structure's spans cover
 *
 * Everything here is deterministic and unit-tested (tests/ws4-surfaces.test.ts);
 * no db access, no React.
 */
import type { PassageAnalysisArtifact } from '@/components/aibridge/stores';
import type { PassageAnalysisPayload } from '@/lib/domain/types';

/** Structural slice of ReaderSentence — enough to compute char ranges. */
export type SpannedSentence = {
  i: number;
  text: string;
  tokens: { i: number; text: string; isPunct: boolean; learnerState?: string }[];
};

/** Punctuation/whitespace the AI may or may not include when echoing sentences. */
const NORM_STRIP = /[\s,.!?;:、。，！？；：""''…—·．《》「」【】()（）]/g;

export function normalizeZh(s: string): string {
  return s.replace(NORM_STRIP, '');
}

/** Token key used by the span index — same key the Reader uses for data-token. */
export const tokenKey = (si: number, ti: number) => `${si}:${ti}`;

/**
 * Offset of each sentence inside the raw text — sequential `indexOf` with a
 * monotonic cursor, the same algorithm lib/analysis/analyze.ts used when the
 * passage was segmented (so the stored sentences resolve exactly). Sentences
 * that cannot be found verbatim get -1 (their tokens get no span coverage).
 */
export function sentenceOffsets(text: string, sentenceTexts: string[]): number[] {
  const out: number[] = [];
  let cursor = 0;
  for (const st of sentenceTexts) {
    if (!st) {
      out.push(-1);
      continue;
    }
    const idx = text.indexOf(st, cursor);
    if (idx < 0) {
      out.push(-1);
      continue;
    }
    out.push(idx);
    cursor = idx + st.length;
  }
  return out;
}

/** Char range of every token, keyed `${si}:${ti}` — ranges into the raw text. */
export function computeTokenCharRanges(
  text: string,
  sentences: SpannedSentence[],
): Map<string, { start: number; end: number }> {
  const offsets = sentenceOffsets(
    text,
    sentences.map((s) => s.text),
  );
  const out = new Map<string, { start: number; end: number }>();
  sentences.forEach((s, si) => {
    const base = offsets[si] ?? -1;
    if (base < 0) return; // sentence not locatable — no ranges for its tokens
    let cursor = 0;
    for (const t of s.tokens) {
      const start = base + cursor;
      cursor += t.text.length;
      out.set(tokenKey(si, t.i), { start, end: start + t.text.length });
    }
  });
  return out;
}

export type StructureSpanIndex = {
  /** per token key → indices into payload.grammarStructures covering it */
  tokenHits: Map<string, number[]>;
  /** per sentence index → indices of structures occurring in it */
  sentenceStructures: Map<number, number[]>;
  /** per structure index → resolved in-range spans (clamped, start<end) */
  structureSpans: Map<number, { start: number; end: number }[]>;
  /** honest warnings for dropped spans/structures (never silently ignored) */
  warnings: string[];
};

/**
 * Resolve the artifact's grammar structure spans onto Reader tokens.
 * Out-of-range spans are clamped; empty/reversed spans are dropped with a
 * warning — nothing is invented.
 */
export function computeStructureSpans(
  text: string,
  sentences: SpannedSentence[],
  payload: PassageAnalysisPayload,
): StructureSpanIndex {
  const ranges = computeTokenCharRanges(text, sentences);
  const tokenHits = new Map<string, number[]>();
  const sentenceStructures = new Map<number, number[]>();
  const structureSpans = new Map<number, { start: number; end: number }[]>();
  const warnings: string[] = [];
  const textLen = text.length; // JS slice semantics — UTF-16 code units

  payload.grammarStructures.forEach((g, gi) => {
    const kept: { start: number; end: number }[] = [];
    for (const sp of g.spans) {
      const start = Math.max(0, Math.min(sp.start, textLen));
      const end = Math.max(0, Math.min(sp.end, textLen));
      if (start >= end) {
        warnings.push(`Structure "${g.pattern}": span [${sp.start},${sp.end}) empty or reversed after clamping — dropped.`);
        continue;
      }
      kept.push({ start, end });
    }
    if (kept.length === 0) {
      warnings.push(`Structure "${g.pattern}" had no usable span inside the passage — dropped entirely.`);
      return;
    }
    structureSpans.set(gi, kept);
    // which tokens does each kept span cover?
    for (const sp of kept) {
      for (const s of sentences) {
        for (const t of s.tokens) {
          if (t.isPunct || !t.text.trim()) continue;
          const r = ranges.get(tokenKey(s.i, t.i));
          if (!r) continue;
          if (r.start < sp.end && r.end > sp.start) {
            if (r.start >= textLen) continue;
            const list = tokenHits.get(tokenKey(s.i, t.i)) ?? [];
            if (!list.includes(gi)) list.push(gi);
            tokenHits.set(tokenKey(s.i, t.i), list);
            const sList = sentenceStructures.get(s.i) ?? [];
            if (!sList.includes(gi)) sList.push(gi);
            sentenceStructures.set(s.i, sList);
          }
        }
      }
    }
  });

  return { tokenHits, sentenceStructures, structureSpans, warnings };
}

/**
 * Match the artifact's sentenceTranslations to Reader sentences (the prompt
 * contract demands verbatim zh echoes; punctuation drift is tolerated via
 * normalization). Map: sentence index → English translation.
 */
export function matchTranslations(
  sentences: SpannedSentence[],
  translations: { zh: string; en: string }[],
): Map<number, string> {
  const out = new Map<number, string>();
  sentences.forEach((s, si) => {
    const norm = normalizeZh(s.text);
    const hit = translations.find((t) => normalizeZh(t.zh) === norm);
    if (hit) out.set(si, hit.en);
  });
  return out;
}

/**
 * Sanitize a raw validated artifact into the persisted payload: keep ONLY
 * translations/notes that actually correspond to this passage and spans that
 * are in range. Every dropped item is reported — nothing silently faked.
 */
export function sanitizePassageAnalysis(
  artifact: PassageAnalysisArtifact,
  text: string,
  sentences: SpannedSentence[],
): { payload: PassageAnalysisPayload; warnings: string[] } {
  const warnings: string[] = [];
  const normText = normalizeZh(text);

  const sentenceTranslations = artifact.sentenceTranslations.filter((t) => {
    if (normText.includes(normalizeZh(t.zh))) return true;
    warnings.push(`Translation for "${t.zh.slice(0, 24)}…" dropped — its zh sentence does not appear in the passage.`);
    return false;
  });

  const { structureSpans, warnings: spanWarnings } = computeStructureSpans(text, sentences, artifact);
  warnings.push(...spanWarnings);
  const grammarStructures = artifact.grammarStructures
    .map((g, gi) => ({ g, spans: structureSpans.get(gi) }))
    .filter((x) => x.spans !== undefined)
    .map((x) => ({ pattern: x.g.pattern, spans: x.spans as { start: number; end: number }[], explanation: x.g.explanation }));

  const vocabNotes = artifact.vocabNotes.filter((n) => {
    if (text.includes(n.word)) return true;
    warnings.push(`Vocab note for "${n.word}" dropped — the word does not appear in the passage.`);
    return false;
  });

  return {
    payload: {
      sentenceTranslations,
      grammarStructures,
      vocabNotes,
      generatedAt: artifact.generatedAt,
    },
    warnings,
  };
}

/**
 * Vocabulary for the "Turn This Passage Into a Structure Lesson" prefill:
 * unknown (unseen) + still-learning words plus the analysis's noted words —
 * deduped, capped.
 */
export function notableVocabulary(
  sentences: SpannedSentence[],
  vocabNotes: { word: string; note: string }[],
  cap = 24,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    for (const t of s.tokens) {
      if (t.isPunct || !t.text.trim()) continue;
      if (t.learnerState === 'unseen' || t.learnerState === 'learning') {
        if (!seen.has(t.text)) {
          seen.add(t.text);
          out.push(t.text);
        }
      }
    }
  }
  for (const n of vocabNotes) {
    if (!seen.has(n.word)) {
      seen.add(n.word);
      out.push(n.word);
    }
  }
  return out.slice(0, cap);
}

/** Color class for a structure index — cycles the four hl-* slot classes. */
export const HL_CLASSES = ['hl-frame', 'hl-slotA', 'hl-slotB', 'hl-slotC'] as const;
export function hlClassFor(structureIdx: number): string {
  return HL_CLASSES[structureIdx % HL_CLASSES.length];
}
