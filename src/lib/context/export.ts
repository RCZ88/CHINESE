/**
 * HANZI LAB — context pack EXPORT (repair §2, workstream AGENT-CTX).
 *
 * Builds HANZI_LAB_CONTEXT v1 packs from the LIVE database: every learner item
 * becomes a ContextItem with dictionary-enriched resolution aids, per-dimension
 * scores whose kind reflects how each number was obtained, a learner profile
 * (hsk track + per-dimension proficiency summary), and a bounded event digest.
 *
 * Honesty rules (binding, from schema.ts):
 * - Scores are deterministic state→probability mappings, documented and stable.
 * - A score's KIND is derived from the evidence behind the state:
 *     manual-override → 'self-assessed', graded attempts → 'measured',
 *     anything else → 'imported-estimate'.
 * - confidence + evidenceCount appear ONLY when graded attempts back the
 *   dimension (missing stays missing — never fabricated).
 */
import { db, getMeta } from '../db/db';
import { lookupWord } from '../dictionary/dictionary';
import { logEvents } from '../events/events';
import { dimensionStateCounts } from '../learner/model';
import { buildLearnerKnowledgeReport, type ReportScope } from './report';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  BACKUP_TABLES,
  CONTEXT_FORMAT,
  CONTEXT_SCHEMA_VERSION,
  type ContextItem,
  type ContextDimensionScore,
  type ContextPack,
  type ContextScoreKind,
  type FullArchivePayload,
} from './schema';
import type {
  Dimension,
  DimensionRecord,
  HskTrack,
  LearnerItem,
  LearnerState,
} from '../domain/types';

/** Export scope mirrors the report scope exactly (complete / weak-skills / …). */
export type ExportScope = ReportScope;

export type ExportOptions = {
  /** app name recorded in pack.source (default 'HANZI LAB') */
  app?: string;
  /** app version recorded in pack.source (omitted when unknown) */
  version?: string;
  /** what produced this pack — default 'app-export' */
  origin?: ContextPack['source']['origin'];
};

// ---------------------------------------------------------------------------
// Documented score semantics — stable across export/import/AI/analytics
// ---------------------------------------------------------------------------

/** state ladder position → estimated probability of a correct answer, 0..1. */
export const STATE_SCORE: Partial<Record<LearnerState, number>> = {
  mastered: 0.9,
  familiar: 0.75,
  learning: 0.5,
  encountered: 0.25,
  dormant: 0.6,
};

export function stateScore(state: LearnerState): number | undefined {
  return STATE_SCORE[state];
}

// ---------------------------------------------------------------------------
// Canonical JSON + SHA-256 (idempotency fingerprints; see import.ts)
// ---------------------------------------------------------------------------

/** Deterministic JSON: object keys sorted recursively, no incidental ordering. */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        o[k] = walk((v as Record<string, unknown>)[k]);
      }
      return o;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

/** Full SHA-256 hex digest (crypto.subtle pattern from aibridge/tasks.ts). */
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Scope filtering (mirrors report.ts semantics)
// ---------------------------------------------------------------------------

/** Curriculum scope: items introduced by curriculum lessons — either through a
 *  lesson sighting source or membership in a catalogue lesson's targets. */
async function curriculumItems(items: LearnerItem[]): Promise<LearnerItem[]> {
  const lessons = await db.lessons.toArray();
  const curriculumLessons = lessons.filter((l) => l.kind === 'curriculum' || l.chapterId);
  const targetKeys = new Set<string>();
  for (const l of curriculumLessons) {
    for (const v of l.targetVocab) targetKeys.add(v.word);
    for (const g of l.grammarRefs) targetKeys.add(g);
  }
  return items.filter(
    (i) => i.sources.some((s) => s.kind === 'lesson') || targetKeys.has(i.key) || targetKeys.has(`grammar:${i.key}`),
  );
}

export function filterByScope(items: LearnerItem[], scope: ExportScope): LearnerItem[] {
  switch (scope.kind) {
    case 'complete':
      return items;
    case 'weak-skills':
      return items.filter((i) =>
        Object.values(i.dimensions).some((d) => d.state === 'learning' || d.state === 'dormant'),
      );
    case 'collection':
      return items.filter((i) => scope.keys.includes(i.key));
    case 'curriculum':
      return items; // lesson/chapter filtering handled by caller (curriculumItems)
    case 'session':
      return items.filter((i) => scope.itemKeys.includes(i.key));
  }
}

/** Compact scope name for events + pack.scope. */
export function scopeName(scope: ExportScope): string {
  switch (scope.kind) {
    case 'complete':
      return 'complete';
    case 'weak-skills':
      return 'weak-skills';
    case 'collection':
      return `collection:${scope.keys.length}`;
    case 'curriculum':
      return 'curriculum';
    case 'session':
      return `session:${scope.itemKeys.length}`;
  }
}

// ---------------------------------------------------------------------------
// Evidence map (per item × dimension, from db.attempts only)
// ---------------------------------------------------------------------------

async function evidenceByItemDim(itemIds: string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  try {
    const rows = itemIds.length ? await db.attempts.where('itemId').anyOf(itemIds).toArray() : [];
    for (const r of rows) {
      if (!r.itemId) continue;
      let dims = out.get(r.itemId);
      if (!dims) {
        dims = new Map<string, number>();
        out.set(r.itemId, dims);
      }
      dims.set(r.dimension, (dims.get(r.dimension) ?? 0) + 1);
    }
  } catch {
    // attempts table unavailable — evidence stays absent (never fabricated)
  }
  return out;
}

// ---------------------------------------------------------------------------
// Score assembly
// ---------------------------------------------------------------------------

function scoreKindFor(rec: DimensionRecord, evidenceCount: number): ContextScoreKind {
  if (rec.updatedBy === 'manual-override') return 'self-assessed';
  return evidenceCount > 0 ? 'measured' : 'imported-estimate';
}

/** Evidence-derived confidence: posterior-style n/(n+2), capped at 0.9. */
function confidenceFor(evidenceCount: number): number | undefined {
  if (evidenceCount <= 0) return undefined;
  return Math.min(0.9, evidenceCount / (evidenceCount + 2));
}

function dimensionScore(rec: DimensionRecord, evidenceCount: number): ContextDimensionScore {
  const score: ContextDimensionScore = {
    state: rec.state,
    lastInteraction: rec.updatedAt,
  };
  if (evidenceCount > 0) score.evidenceCount = evidenceCount;
  const s = stateScore(rec.state);
  if (s !== undefined) {
    score.score = s;
    score.scoreKind = scoreKindFor(rec, evidenceCount);
    const c = confidenceFor(evidenceCount);
    if (c !== undefined) score.confidence = c;
  }
  return score;
}

// ---------------------------------------------------------------------------
// Item → ContextItem
// ---------------------------------------------------------------------------

async function enrichFromDictionary(item: LearnerItem): Promise<{ pinyin?: string; meaning?: string; traditional?: string; hsk?: number }> {
  try {
    const dict = await lookupWord(item.key);
    if (!dict || !dict.r.length) return {};
    const pinyin = (dict.r[0].p ?? '').replace(/\s+/g, ' ').trim() || undefined;
    const meaning = dict.r[0].d[0]?.trim() || undefined;
    return { pinyin, meaning, traditional: item.traditional ?? dict.t, hsk: item.hsk ?? dict.h ?? dict.r[0].h };
  } catch {
    return {};
  }
}

async function toContextItem(item: LearnerItem, evidence: Map<string, Map<string, number>>): Promise<ContextItem> {
  const enriched = await enrichFromDictionary(item);
  const dimensions: ContextItem['dimensions'] = {};
  for (const [dim, rec] of Object.entries(item.dimensions)) {
    dimensions[dim] = dimensionScore(rec, evidence.get(item.id)?.get(dim) ?? 0);
  }
  const lastSource = item.sources.at(-1);
  const ci: ContextItem = {
    type: item.type,
    key: item.key,
    traditional: enriched.traditional,
    hsk: enriched.hsk,
    pinyin: enriched.pinyin,
    meaning: enriched.meaning,
    dimensions,
    lastInteraction: item.updatedAt,
    provenance: { source: lastSource?.kind ?? 'learner-db', at: lastSource?.at ?? item.createdAt },
  };
  return ci;
}

// ---------------------------------------------------------------------------
// Learner profile + history digest
// ---------------------------------------------------------------------------

/** Honest level string derived from the tracked items' HSK distribution. */
function deriveLevel(items: LearnerItem[]): string | undefined {
  const hskValues = items.map((i) => i.hsk).filter((h): h is number => typeof h === 'number');
  if (!hskValues.length) return undefined;
  const sorted = [...hskValues].sort((a, b) => a - b);
  return `HSK ${sorted[Math.floor(sorted.length / 2)]}`;
}

async function learnerProfile(items: LearnerItem[]): Promise<NonNullable<ContextPack['learner']>> {
  const hskTrack = await getMeta<HskTrack>('hskTrack');
  const counts = await dimensionStateCounts();
  const proficiencySummary = (Object.keys(counts) as Dimension[])
    .filter((d) => d !== 'overall')
    .map((d) => ({ dimension: d, stateCounts: counts[d] }));
  return {
    level: deriveLevel(items),
    hskTrack,
    proficiencySummary,
  };
}

function eventDetail(e: { type: string } & Record<string, unknown>): string | undefined {
  switch (e.type) {
    case 'ContextImported':
      return `label ${String(e.label)}`;
    case 'ContextExported':
      return `scope ${String(e.scope)}`;
    case 'ReviewAttemptLogged':
      return `${String(e.dimension)} ${e.correct ? 'correct' : 'wrong'}`;
    case 'ManualStateOverridden':
      return `${String(e.itemKey)} ${String(e.dimension)}`;
    case 'LessonCompleted':
      return `lesson ${String(e.lessonId)}`;
    case 'BaselineImported':
      return `label ${String(e.label)}`;
    case 'SightingRecorded':
      return String(e.itemKey);
    default:
      return undefined;
  }
}

async function historyDigest() {
  const [eventsTotal, gradedAttempts] = await Promise.all([db.events.count(), db.attempts.count()]);
  const recent = await db.events.orderBy('id').reverse().limit(12).toArray();
  return {
    eventsTotal,
    gradedAttempts,
    recentHighlights: recent.reverse().map((e) => ({
      type: e.type,
      at: e.ts,
      detail: eventDetail(e as { type: string } & Record<string, unknown>),
    })),
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build a full HANZI_LAB_CONTEXT pack from the live DB for the given scope.
 * Logs ONE ContextExported event with the scope name + item count.
 */
export async function exportContextPack(scope: ExportScope, opts: ExportOptions = {}): Promise<ContextPack> {
  const allItems = await db.learnerItems.toArray();
  const scoped =
    scope.kind === 'curriculum' ? await curriculumItems(allItems) : filterByScope(allItems, scope);

  const evidence = await evidenceByItemDim(scoped.map((i) => i.id));
  const items: ContextItem[] = [];
  for (const item of scoped) {
    items.push(await toContextItem(item, evidence));
  }

  const pack: ContextPack = {
    format: CONTEXT_FORMAT,
    schemaVersion: CONTEXT_SCHEMA_VERSION,
    exportedAt: Date.now(),
    source: {
      app: opts.app ?? 'HANZI LAB',
      version: opts.version,
      origin: opts.origin ?? 'app-export',
    },
    scope: scope.kind,
    learner: await learnerProfile(allItems),
    items,
    history: await historyDigest(),
  };

  await logEvents({ type: 'ContextExported', scope: scopeName(scope), items: items.length });
  return pack;
}

/** Blob-download the pack as `hanzi-lab-context-YYYYMMDD.json` (browser only). */
export function downloadContextPack(pack: ContextPack): void {
  if (typeof window === 'undefined') return;
  const json = JSON.stringify(pack, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = `hanzi-lab-context-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

/** Human + machine header size of a pack (for honest byte counts in the UI). */
export function packJsonSize(pack: ContextPack): number {
  return new TextEncoder().encode(JSON.stringify(pack, null, 2)).length;
}

/**
 * Paste-anywhere AI context: the item-level knowledge report (markdown) plus a
 * compact one-line JSON header of the pack (format, learner profile, counts).
 * Also logs the ContextExported event (an export genuinely happened).
 */
export async function buildAiContextText(scope: ExportScope): Promise<string> {
  const [report, pack] = await Promise.all([
    buildLearnerKnowledgeReport(scope),
    exportContextPack(scope),
  ]);
  const header = {
    format: pack.format,
    schemaVersion: pack.schemaVersion,
    exportedAt: pack.exportedAt,
    origin: pack.source.origin,
    scope: pack.scope,
    learner: pack.learner,
    itemCount: pack.items.length,
    history: pack.history,
  };
  return `${report}\n---\nHANZI_LAB_CONTEXT header: ${JSON.stringify(header)}`;
}

// ---------------------------------------------------------------------------
// Full archive (backup format v2) — V4 Stream D extension (db v8)
// ---------------------------------------------------------------------------

export type FullArchiveOptions = {
  /** app name recorded in the payload marker (default 'HANZI LAB') */
  app?: string;
  /** app version recorded in the payload marker (omitted when unknown) */
  version?: string;
};

/**
 * Serialize EVERY whitelisted table (BACKUP_TABLES) — including the six
 * db-v8 tables — into one v2 full-archive payload. Rows are serialized
 * as-stored, so the lessons table's V2 `sections` field round-trips intact.
 * Tables that a v1 consumer does not know are simply extra top-level keys.
 */
export async function exportFullArchive(opts: FullArchiveOptions = {}): Promise<FullArchivePayload> {
  const payload: FullArchivePayload = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: Date.now(),
    app: opts.app ?? 'HANZI LAB',
    ...(opts.version ? { version: opts.version } : {}),
  };
  for (const t of BACKUP_TABLES) {
    payload[t] = await db.table(t).toArray();
  }
  return payload;
}

/** JSON size of a full archive (for honest byte counts in the UI). */
export function fullArchiveJsonSize(payload: FullArchivePayload): number {
  return new TextEncoder().encode(JSON.stringify(payload)).length;
}
