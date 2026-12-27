/**
 * HANZI LAB — item-level AI context report (repair §2).
 *
 * The old handoff sent aggregate counts ("1198 tracked items, 0 mastered …") —
 * useless to an AI tutor that needs to know WHICH items the learner knows.
 * This module assembles the learner's ACTUAL knowledge from the database:
 * per-item states, meanings from CC-CEDICT, evidence counts, weak items.
 *
 * Token budgets are honored per scope; the report is markdown lines that both
 * the handoff prompt and the context pack export embed verbatim.
 */
import { db } from '../db/db';
import { lookupWord } from '../dictionary/dictionary';
import type { LearnerItem, Dimension, LearnerState } from '../domain/types';
import { DIMENSION_LABELS } from '../domain/types';

export type ReportScope =
  | { kind: 'complete'; maxItems?: number }
  | { kind: 'weak-skills' }
  | { kind: 'collection'; keys: string[] }
  | { kind: 'curriculum'; chapterId?: string }
  | { kind: 'session'; itemKeys: string[] };

const STATE_RANK: Record<LearnerState, number> = {
  unseen: 0, encountered: 1, learning: 2, familiar: 3, mastered: 4, dormant: 3,
};

/** Compact one-line description of an item for the AI. */
function itemLine(item: LearnerItem, meaning?: string, pinyin?: string): string {
  const overall = item.dimensions.overall?.state ?? 'unseen';
  const dims = (Object.keys(item.dimensions) as Dimension[])
    .filter((d) => d !== 'overall')
    .map((d) => `${d}:${item.dimensions[d]!.state}`)
    .join(',');
  const hsk = item.hsk ? ` HSK${item.hsk}` : '';
  const m = meaning ? ` = ${meaning.slice(0, 60)}` : '';
  const p = pinyin ? ` [${pinyin}]` : '';
  return `- ${item.key}${p}${hsk}${m} → ${overall}${dims ? ` (${dims})` : ''}`;
}

async function meaningFor(key: string): Promise<{ meaning?: string; pinyin?: string }> {
  try {
    const dict = await lookupWord(key);
    if (!dict || !dict.r.length) return {};
    const pinyin = (dict.r[0].p ?? '').replace(/\s+/g, ' ');
    const meaning = dict.r[0].d[0] ?? '';
    return { meaning, pinyin };
  } catch {
    return {};
  }
}

/** Evidence-count per item from db.attempts (bounded query). */
async function evidenceMap(itemIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const id of itemIds) out.set(id, 0);
  try {
    const rows = await db.attempts.where('itemId').anyOf(itemIds).toArray();
    for (const r of rows) {
      if (!r.itemId) continue;
      out.set(r.itemId, (out.get(r.itemId) ?? 0) + 1);
    }
  } catch {
    // attempts table empty/unavailable — evidence stays 0
  }
  return out;
}

/**
 * Build the item-level knowledge report. Groups by state so the AI sees what is
 * genuinely KNOWN vs merely ENCOUNTERED vs never seen.
 */
export async function buildLearnerKnowledgeReport(scope: ReportScope): Promise<string> {
  const items = await db.learnerItems.toArray();
  const filtered = items.filter((i) => {
    switch (scope.kind) {
      case 'complete': return true;
      case 'weak-skills': {
        const states = Object.values(i.dimensions).map((d) => d.state);
        return states.includes('learning') || states.includes('dormant');
      }
      case 'collection': return scope.keys.includes(i.key);
      case 'curriculum': return true; // chapter filtering handled by caller
      case 'session': return scope.itemKeys.includes(i.key);
    }
  });

  const budget = scope.kind === 'complete' ? (scope.maxItems ?? 220) : 120;
  const byState: Record<string, LearnerItem[]> = { mastered: [], familiar: [], learning: [], encountered: [], unseen: [], dormant: [] };
  for (const i of filtered) {
    const s = i.dimensions.overall?.state ?? 'unseen';
    (byState[s] ??= []).push(i);
  }

  const lines: string[] = [];
  const total = filtered.length;
  lines.push(`Learner knowledge — ${total} tracked items, itemized:`);
  lines.push('');

  // strongest first: mastered → familiar → learning → dormant → encountered (unseen = not tracked)
  const order: (keyof typeof byState)[] = ['mastered', 'familiar', 'learning', 'dormant', 'encountered'];
  const labels: Record<string, string> = {
    mastered: 'VERIFIED-KNOWN (mastered — reuse freely, no need to teach)',
    familiar: 'FAMILIAR (solid but not yet mastered — light reuse OK)',
    learning: 'LEARNING (active study — prioritize these in exercises)',
    dormant: 'DORMANT (was known, decaying — reactivate)',
    encountered: 'ENCOUNTERED (seen in reader/notes but NOT studied — teach as new)',
  };

  const evidence = await evidenceMap(filtered.map((i) => i.id));

  for (const state of order) {
    const group = byState[state] ?? [];
    if (!group.length) continue;
    // within a state, most recent + most evidenced first
    const ranked = group.sort((a, b) => (evidence.get(b.id) ?? 0) - (evidence.get(a.id) ?? 0) || b.updatedAt - a.updatedAt);
    const shown = ranked.slice(0, budget);
    lines.push(`### ${labels[state]} — ${group.length} item${group.length === 1 ? '' : 's'}${group.length > shown.length ? ` (showing ${shown.length})` : ''}`);
    for (const item of shown) {
      const { meaning, pinyin } = await meaningFor(item.key);
      lines.push(itemLine(item, meaning, pinyin));
    }
    lines.push('');
  }

  // dimension-level summary (11 dims) with counts only where no item list needed
  const dimCounts: Record<string, Record<string, number>> = {};
  for (const i of items) {
    for (const [dim, rec] of Object.entries(i.dimensions)) {
      dimCounts[dim] ??= {};
      dimCounts[dim][rec.state] = (dimCounts[dim][rec.state] ?? 0) + 1;
    }
  }
  const dimLines = (Object.keys(dimCounts) as Dimension[])
    .filter((d) => d !== 'overall')
    .map((d) => {
      const c = dimCounts[d] ?? {};
      return `${DIMENSION_LABELS[d]}: ${Object.entries(c).map(([s, n]) => `${n} ${s}`).join(', ')}`;
    })
    .filter((s) => !s.endsWith(': '));
  if (dimLines.length) {
    lines.push('### Skill-dimension evidence');
    lines.push(...dimLines.map((l) => `- ${l}`));
  }

  return lines.join('\n');
}

/**
 * Compact "weak item" list with meanings — used by generation prompts to pick
 * exercise content the learner can actually attempt.
 */
export async function buildWeakItemLines(limit = 24): Promise<string[]> {
  const items = await db.learnerItems.toArray();
  const weak = items
    .filter((i) => {
      const states = Object.values(i.dimensions).map((d) => d.state);
      return states.includes('learning') || states.includes('dormant');
    })
    .sort((a, b) => STATE_RANK[(a.dimensions.overall?.state ?? 'unseen')] - STATE_RANK[(b.dimensions.overall?.state ?? 'unseen')] || a.updatedAt - b.updatedAt)
    .slice(0, limit);
  const lines: string[] = [];
  for (const i of weak) {
    const { meaning, pinyin } = await meaningFor(i.key);
    lines.push(`- ${i.key}${pinyin ? ` [${pinyin}]` : ''}${meaning ? ` = ${meaning.slice(0, 60)}` : ''} — state: ${i.dimensions.overall?.state ?? 'unseen'}`);
  }
  return lines;
}

/** Recent wrong attempts (concrete mistakes with the actual answers). */
export async function buildRecentMistakeLines(limit = 10): Promise<string[]> {
  try {
    const rows = await db.attempts.orderBy('ts').reverse().limit(200).toArray();
    const wrong = rows.filter((r) => !r.correct).slice(0, limit);
    return wrong.map((r) => `- Q: ${r.expected.slice(0, 40)} | learner: ${r.response.slice(0, 40) || '(blank)'} | expected: ${r.expected.slice(0, 40)} (${r.dimension})`);
  } catch {
    return [];
  }
}
