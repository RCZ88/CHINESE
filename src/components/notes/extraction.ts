'use client';

/**
 * Deterministic extraction ledger runner for ingested documents:
 *   splitSentences -> segmentSentence per sentence -> lookupWord per token.
 *
 * - token with a dictionary entry        -> provenance "deterministic", confidence 1.0
 * - token NOT in the dictionary           -> skipped, UNLESS it occurs >= 2 times
 *    in the document, then it becomes a "manual" candidate (confidence 0.5)
 *    flagged "frequent in text, not in dictionary" — never labelled as AI.
 * Rows are stored once per document (idempotent on re-select).
 */
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { ensureSegmenter, segmentSentence, splitSentences } from '@/lib/segmentation/segment';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import type { DocumentRow, ExtractionRow } from '@/lib/domain/types';

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;

export type ExtractionResult = {
  rows: ExtractionRow[];
  created: boolean;
  scanned: number;
};

/** Run (or load) the extraction ledger for a document. */
export async function runExtraction(document: DocumentRow): Promise<ExtractionResult> {
  const existing = await db.extractions.where('documentId').equals(document.id).toArray();
  if (existing.length > 0) {
    return { rows: existing, created: false, scanned: existing.length };
  }
  if (!document.content.trim()) {
    return { rows: [], created: false, scanned: 0 };
  }

  await ensureSegmenter();

  const sentences = splitSentences(document.content);
  type Acc = { value: string; count: number; position?: { start: number; end: number } };
  const tokens = new Map<string, Acc>();
  let cursor = 0;

  for (const sentence of sentences) {
    const base = document.content.indexOf(sentence, cursor);
    const offset = base >= 0 ? base : cursor;
    if (base >= 0) cursor = base + sentence.length;
    for (const token of segmentSentence(sentence)) {
      if (token.isPunct) continue;
      if (!CJK_RE.test(token.text)) continue;
      const acc = tokens.get(token.text);
      if (acc) {
        acc.count++;
      } else {
        tokens.set(token.text, {
          value: token.text,
          count: 1,
          position: base >= 0 ? { start: offset + token.start, end: offset + token.end } : undefined,
        });
      }
    }
  }

  const values = [...tokens.keys()];
  const dicts = await Promise.all(values.map((v) => lookupWord(v)));

  const rows: ExtractionRow[] = [];
  for (let i = 0; i < values.length; i++) {
    const acc = tokens.get(values[i])!;
    const dict = dicts[i];
    if (dict) {
      rows.push({
        id: ulid(),
        documentId: document.id,
        type: 'word',
        value: acc.value,
        pinyin: numberedToMarked(dict.r[0]?.p ?? ''),
        meaning: dict.r[0]?.d[0] ?? '(no definition)',
        provenance: 'deterministic',
        confidence: 1.0,
        confirmed: false,
        state: 'extracted',
        position: acc.position,
        createdAt: Date.now(),
      });
    } else if (acc.count >= 2) {
      rows.push({
        id: ulid(),
        documentId: document.id,
        type: 'word',
        value: acc.value,
        meaning: 'frequent in text, not in dictionary',
        provenance: 'manual',
        confidence: 0.5,
        confirmed: false,
        state: 'extracted',
        position: acc.position,
        createdAt: Date.now(),
      });
    }
    // single-occurrence unknown tokens are skipped — no dictionary hit, no frequency evidence.
  }

  if (rows.length) {
    await db.extractions.bulkAdd(rows);
  }
  return { rows, created: true, scanned: rows.length };
}

/** Batch-confirm gate: only deterministic rows with confidence >= 0.9. */
export function isBatchEligible(row: ExtractionRow): boolean {
  return row.provenance === 'deterministic' && row.confidence >= 0.9 && !row.confirmed;
}
