/**
 * HANZI LAB — recognition ledger statistics (refinement §1).
 *
 * Pure computation over `HwCorrectionRow[]` — used by the Recognition Report
 * panel and unit-tested. Two measurement eras:
 *  - FULL rows (post-refinement): every user selection recorded, including
 *    accepted top-1 picks → genuine top-1 / top-5 accuracy.
 *  - LEGACY rows: corrections-only era → cannot measure accuracy (survivorship
 *    bias), counted separately.
 */
import type { HwCorrectionRow } from '@/lib/domain/types';

export type RealStats = {
  fullRows: number;
  legacyRows: number;
  top1: number;
  top5: number;
  typedMiss: number;
  corrections: number;
  byProvider: Record<string, number>;
  medianDurationMs: number | null;
};

export function computeRealStats(rows: HwCorrectionRow[]): RealStats {
  let fullRows = 0;
  let legacyRows = 0;
  let top1 = 0;
  let top5 = 0;
  let typedMiss = 0;
  let corrections = 0;
  const byProvider: Record<string, number> = {};
  const durations: number[] = [];
  for (const r of rows) {
    if (r.full) {
      fullRows++;
      const key = r.provider ?? 'unknown';
      byProvider[key] = (byProvider[key] ?? 0) + 1;
      if (r.correctedRank === 1) top1++;
      else if (r.correctedRank >= 2 && r.correctedRank <= 5) top5++;
      if (r.correctedRank === 0) typedMiss++;
      if (r.correctedRank !== 1) corrections++;
      if (typeof r.durationMs === 'number') durations.push(r.durationMs);
    } else {
      legacyRows++;
      corrections++;
    }
  }
  durations.sort((a, b) => a - b);
  const medianDurationMs = durations.length ? durations[Math.floor(durations.length / 2)] : null;
  return { fullRows, legacyRows, top1, top5, typedMiss, corrections, byProvider, medianDurationMs };
}
