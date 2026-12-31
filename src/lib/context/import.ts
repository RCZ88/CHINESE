/**
 * HANZI LAB — context pack IMPORT engine (repair §2, workstream AGENT-CTX).
 *
 * Idempotent, conflict-aware, dry-run-first import of learner context from
 * three input kinds, detected automatically:
 *   a) a HANZI_LAB_CONTEXT v1 pack (JSON, contextPackSchema)
 *   b) the app's own full backup JSON (table-name keys → learnerItems rows)
 *   c) pasted structured text (an AI tutoring session report)
 *
 * Contract rules (binding, from schema.ts + learner model):
 * - planContextImport NEVER writes; applyContextImport is the only writer and
 *   goes exclusively through ensureItem / setDimensionState.
 * - Importing NEVER creates db.attempts rows: imported claims are recorded
 *   with updatedBy 'import' and can only INITIALIZE a state. Evidence-backed
 *   local records are never silently downgraded (conflict policy governs).
 * - Identical re-imports are detected by a SHA-256 hash of the canonicalized
 *   pack (db.meta 'contextImportHashes', cap 50) and resolve to zero writes.
 */
import { db, getMeta, setMeta } from '../db/db';
import { lookupWord } from '../dictionary/dictionary';
import { logEvents } from '../events/events';
import { recordAudit } from '../audit/audit';
import { ensureItem, getItem, setDimensionState } from '../learner/model';
import { canonicalJson, sha256Hex, stateScore } from './export';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  BACKUP_TABLES,
  CONTEXT_FORMAT,
  CONTEXT_SCHEMA_VERSION,
  contextPackSchema,
  fullArchiveSchema,
  type BackupTable,
  type ConflictPolicy,
  type ContextDimensionScore,
  type ContextItem,
  type ContextPack,
  type ImportOptions,
  type ImportPlan,
  type ImportPlanItemResolution,
} from './schema';
import type { Dimension, DimensionRecord, LearnerEntityType, LearnerItem, LearnerState } from '../domain/types';
import { LEARNER_STATES } from '../domain/types';

function isLearnerState(s: string | undefined): s is LearnerState {
  return typeof s === 'string' && (LEARNER_STATES as readonly string[]).includes(s);
}

/** Validated overall state of a pack item (invalid/absent → 'unseen'). */
function overallState(item: ContextItem): LearnerState {
  const s = item.dimensions?.overall?.state;
  return isLearnerState(s) ? s : 'unseen';
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** The three recognized input kinds (plus 'unknown' when nothing parses). */
export type ImportFormat = 'context-pack' | 'app-backup' | 'ai-text' | 'unknown';

export type AppliedCounts = ImportPlan['counts'];

/** The plan as computed — ImportPlan (schema contract) + what apply needs. */
export type PlannedImport = ImportPlan & {
  /** which of the three input kinds was detected */
  detected: ImportFormat;
  /** normalized pack the plan resolves against (null when parse failed) */
  pack: ContextPack | null;
  /** SHA-256 of the canonicalized pack (null when parse failed) */
  hash: string | null;
  /** true when this exact pack was already imported (idempotency marker) */
  duplicate: boolean;
};

/** Per-item user confirmations collected by the UI wizard before apply. */
export type ImportConfirmations = {
  /** `${type}:${key}` of unresolved items the user explicitly kept */
  unresolvedKeys?: string[];
  /** per-item conflict policy overrides (`${type}:${key}` → policy), used when
   *  the plan's policy is 'ask' so the UI's per-conflict selector decides */
  conflictChoices?: Record<string, ConflictPolicy>;
};

export const IMPORT_FORMAT_LABELS: Record<ImportFormat, string> = {
  'context-pack': 'Learner context pack',
  'app-backup': 'App backup data',
  'ai-text': 'AI tutoring report',
  unknown: 'Unrecognized input',
};

// ---------------------------------------------------------------------------
// Shared state ladder (mirrors report.ts)
// ---------------------------------------------------------------------------

const STATE_RANK: Record<LearnerState, number> = {
  unseen: 0,
  encountered: 1,
  learning: 2,
  familiar: 3,
  mastered: 4,
  dormant: 3,
};

const ITEM_KEY = (type: string, key: string) => `${type}:${key}`;

/** clamp imported states to 'encountered' (baseline import semantics). */
function effectiveState(state: LearnerState, capAtEncountered?: boolean): LearnerState {
  if (capAtEncountered && state !== 'unseen' && STATE_RANK[state] > STATE_RANK.encountered) return 'encountered';
  return state;
}

// ---------------------------------------------------------------------------
// Input detection & parsing
// ---------------------------------------------------------------------------

const BACKUP_TABLE_HINTS = [
  'learnerItems',
  'settings',
  'reviewCards',
  'reviewLogs',
  'attempts',
  'auditEvents',
  'events',
  'lessons',
  'lessonProgress',
  'passages',
  'notes',
  'documents',
  'extractions',
  'examRuns',
  'stagedChangesets',
  'aiActions',
  // knowledge layer (db v7) — full backups carry these keys too
  'noteSections',
  'vocabGroups',
  'aiEnrichments',
  'passageAnalyses',
  // V4 intelligent learning environment (db v8) — Stream D extension
  'curriculumNodes',
  'lessonRelations',
  'knowledgeEdges',
  'tutorPlans',
  'completionSummaries',
  'practiceSessions',
];

/** updatedBy → score kind mapping for DimensionRecord-form dimensions (backup path). */
const BACKUP_SCORE_KIND: Record<string, ContextDimensionScore['scoreKind']> = {
  attempt: 'measured',
  import: 'imported-estimate',
  'manual-override': 'self-assessed',
};

function isBackupPayload(v: unknown): boolean {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return BACKUP_TABLE_HINTS.some((t) => Array.isArray(o[t]));
}

/** Validated dimension map for a pack item (empty when none survive). */
function packDimensions(
  dims: ContextItem['dimensions'] | undefined,
): Record<string, ContextDimensionScore> {
  const out: Record<string, ContextDimensionScore> = {};
  for (const [dim, ds] of Object.entries(dims ?? {})) {
    if (!ds || !isLearnerState(ds.state)) continue;
    const rec: ContextDimensionScore = { state: ds.state };
    // scoreKind REQUIRED whenever score is present; it may also stand alone
    // (backup conversion produces kind-only claims for unevidenced states)
    if (typeof ds.score === 'number') {
      rec.score = ds.score;
      rec.scoreKind = ds.scoreKind ?? 'imported-estimate';
    } else if (ds.scoreKind) {
      rec.scoreKind = ds.scoreKind;
    }
    if (typeof ds.confidence === 'number') rec.confidence = ds.confidence;
    if (typeof ds.evidenceCount === 'number' && ds.evidenceCount > 0) rec.evidenceCount = ds.evidenceCount;
    if (typeof ds.lastInteraction === 'number') rec.lastInteraction = ds.lastInteraction;
    out[dim] = rec;
  }
  return out;
}

// ---------------------------------------------------------------------------
// (b) app backup JSON → pack conversion
// ---------------------------------------------------------------------------

function backupToPack(value: Record<string, unknown>): { pack: ContextPack; issues: string[] } {
  const issues: string[] = [];
  const rows = Array.isArray(value.learnerItems) ? (value.learnerItems as unknown[]) : [];
  const items: ContextItem[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as Partial<LearnerItem> | null;
    if (!row || typeof row !== 'object') {
      issues.push(`learnerItems[${i}]: not an object — skipped`);
      continue;
    }
    if (typeof row.key !== 'string' || !row.key) {
      issues.push(`learnerItems[${i}]: missing key — skipped`);
      continue;
    }
    if (row.type !== 'word' && row.type !== 'character' && row.type !== 'grammar') {
      issues.push(`learnerItems[${i}] "${row.key}": unknown type ${String(row.type)} — skipped`);
      continue;
    }
    const dimensions: Record<string, ContextDimensionScore> = {};
    for (const [dim, rec] of Object.entries((row.dimensions ?? {}) as Record<string, DimensionRecord | undefined>)) {
      if (!rec || !isLearnerState(rec.state)) continue;
      dimensions[dim] = {
        state: rec.state,
        scoreKind: BACKUP_SCORE_KIND[rec.updatedBy] ?? 'imported-estimate',
        ...(typeof rec.updatedAt === 'number' ? { lastInteraction: rec.updatedAt } : {}),
      };
    }
    items.push({
      type: row.type,
      key: row.key,
      ...(row.traditional ? { traditional: row.traditional } : {}),
      ...(typeof row.hsk === 'number' ? { hsk: row.hsk } : {}),
      dimensions,
      ...(typeof row.updatedAt === 'number' ? { lastInteraction: row.updatedAt } : {}),
      provenance: { source: 'app-backup', ...(typeof row.createdAt === 'number' ? { at: row.createdAt } : {}) },
    });
  }
  const otherTables = BACKUP_TABLE_HINTS.filter((t) => t !== 'learnerItems' && Array.isArray(value[t]));
  if (otherTables.length) {
    issues.push(
      `app backup: converted ${items.length} learner items; ${otherTables.length} other table(s) (${otherTables.join(', ')}) are ignored by this non-destructive context import`,
    );
  } else {
    issues.push(`app backup: converted ${items.length} learner items`);
  }
  return {
    pack: {
      format: CONTEXT_FORMAT,
      schemaVersion: CONTEXT_SCHEMA_VERSION,
      exportedAt: Date.now(),
      source: { app: 'HANZI LAB', origin: 'external' },
      scope: 'complete',
      items,
    },
    issues,
  };
}

// ---------------------------------------------------------------------------
// (c) pasted structured text → pack conversion (tolerant line parser)
// ---------------------------------------------------------------------------

const CJK_TOKEN_RE = /([\u3400-\u9fff]+)/;
const LATINISH = 'A-Za-z\\u00C0-\\u024F';
const STATE_MATCHERS: [RegExp, LearnerState][] = [
  [/mastered/i, 'mastered'],
  [/familiar/i, 'familiar'],
  [/learning/i, 'learning'],
  [/encountered/i, 'encountered'],
  [/dormant/i, 'dormant'],
  [/new/i, 'unseen'],
];

function matchState(line: string): LearnerState | undefined {
  for (const [re, state] of STATE_MATCHERS) {
    if (new RegExp(`(?:^|[^a-z])${re.source}(?:[^a-z]|$)`, 'i').test(line)) return state;
  }
  return undefined;
}

/** single CJK char: prefer an existing local item, then dictionary presence. */
async function resolveTextType(key: string): Promise<LearnerEntityType> {
  if ([...key].length > 1) return 'word';
  try {
    const word = await db.learnerItems.where('[type+key]').equals(['word', key]).first();
    if (word) return 'word';
    const character = await db.learnerItems.where('[type+key]').equals(['character', key]).first();
    if (character) return 'character';
  } catch {
    // index unavailable — fall through to dictionary
  }
  try {
    const dict = await lookupWord(key);
    if (dict) return 'word';
  } catch {
    // dictionary unavailable — treat as character
  }
  return 'character';
}

async function parseAiText(text: string): Promise<{ items: ContextItem[]; issues: string[] }> {
  const items: ContextItem[] = [];
  const issues: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s/.test(trimmed) || trimmed === '---' || trimmed.startsWith('```')) continue; // structure
    const line = trimmed.replace(/^[-*•·]\s+/, '').replace(/^\d+[.)]\s+/, '').replace(/[*_`]/g, '');
    const cjk = line.match(CJK_TOKEN_RE);
    if (!cjk || cjk.index === undefined) {
      issues.push(`line ${i + 1}: no CJK token — skipped`);
      continue;
    }
    const key = cjk[1]!;
    const state = matchState(line);
    if (!state) {
      issues.push(`line ${i + 1}: no state word (mastered/familiar/learning/encountered/dormant/new) — skipped`);
      continue;
    }

    // pinyin: parenthesized/bracketed right after the key, else bare latin token
    let remainder = line.slice((cjk.index ?? 0) + key.length);
    let pinyin: string | undefined;
    const paren = remainder.match(new RegExp(`^\\s*[(\\[]\\s*([${LATINISH}0-9\\s'’.:\\-]+?)\\s*[)\\]]`));
    if (paren) {
      pinyin = paren[1]!.trim().replace(/\s+/g, ' ');
      remainder = remainder.slice(paren[0].length);
    } else {
      const bare = remainder.match(new RegExp(`^\\s+([${LATINISH}]+(?:[ \\-’'][${LATINISH}0-9]+)*)`));
      if (bare) {
        pinyin = bare[1]!.trim().replace(/\s+/g, ' ');
        remainder = remainder.slice(bare[0].length);
      }
    }

    // meaning: quoted span first, else what follows '=' up to a separator
    let meaning: string | undefined;
    const quoted = remainder.match(/["“]([^"”]{2,})["”]/) ?? remainder.match(/'([^']{2,})'/);
    if (quoted) {
      meaning = quoted[1]!.trim();
    } else {
      const afterEq = remainder.match(/=\s*(.+?)(?=\s+[—–-]\s|\s*::?\s|$)/);
      if (afterEq) meaning = afterEq[1]!.trim();
    }
    if (meaning) {
      meaning = meaning.replace(/(?:^|\s)(mastered|familiar|learning|encountered|dormant|new)\b.*$/i, '').trim();
    }

    const type = await resolveTextType(key);
    const dimensions: Record<string, ContextDimensionScore> = {};
    const score = stateScore(state);
    dimensions.overall = score !== undefined ? { state, score, scoreKind: 'ai-suggested' } : { state };
    items.push({
      type,
      key,
      ...(pinyin ? { pinyin } : {}),
      ...(meaning ? { meaning } : {}),
      dimensions,
      provenance: { source: 'ai-chat' },
    });
  }
  return { items, issues };
}

// ---------------------------------------------------------------------------
// Parse + normalize any input text to a pack
// ---------------------------------------------------------------------------

async function parseInput(text: string): Promise<{ detected: ImportFormat; pack: ContextPack | null; issues: string[] }> {
  if (!text || !text.trim()) {
    return { detected: 'unknown', pack: null, issues: ['empty input — nothing to import'] };
  }
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (e) {
      return { detected: 'unknown', pack: null, issues: [`input looks like JSON but does not parse: ${e instanceof Error ? e.message : String(e)}`] };
    }
    const packResult = contextPackSchema.safeParse(parsed);
    if (packResult.success) {
      return { detected: 'context-pack', pack: packResult.data, issues: [] };
    }
    if (isBackupPayload(parsed)) {
      const { pack, issues } = backupToPack(parsed as Record<string, unknown>);
      return { detected: 'app-backup', pack, issues };
    }
    const firstIssue = packResult.error.issues[0];
    return {
      detected: 'unknown',
      pack: null,
      issues: [
        `JSON does not validate as HANZI_LAB_CONTEXT v1 (${firstIssue ? `${firstIssue.path.join('.')}: ${firstIssue.message}` : 'schema mismatch'}) and contains no HANZI LAB backup tables`,
      ],
    };
  }
  const { items, issues } = await parseAiText(trimmed);
  if (!items.length) {
    return { detected: 'unknown', pack: null, issues: [...issues, 'no parsable item lines found'] };
  }
  return {
    detected: 'ai-text',
    pack: {
      format: CONTEXT_FORMAT,
      schemaVersion: CONTEXT_SCHEMA_VERSION,
      exportedAt: Date.now(),
      source: { app: 'pasted-text', origin: 'ai-chat' },
      scope: 'session',
      items,
    },
    issues,
  };
}

/** Deduplicate (type, key) pairs inside one pack — first occurrence wins. */
function dedupePack(pack: ContextPack): { pack: ContextPack; issues: string[] } {
  const seen = new Set<string>();
  const items: ContextItem[] = [];
  const issues: string[] = [];
  for (const item of pack.items) {
    const k = ITEM_KEY(item.type, item.key);
    if (seen.has(k)) {
      issues.push(`duplicate item ${k} in pack — first occurrence kept`);
      continue;
    }
    seen.add(k);
    items.push({ ...item, dimensions: packDimensions(item.dimensions) });
  }
  return { pack: { ...pack, items }, issues };
}

/** Idempotency fingerprint: SHA-256 of the canonicalized pack (exportedAt normalized). */
async function packHash(pack: ContextPack): Promise<string> {
  const stable = { ...pack, exportedAt: 0 };
  return sha256Hex(canonicalJson(stable));
}

// ---------------------------------------------------------------------------
// Resolution: per-item, per-dimension
// ---------------------------------------------------------------------------

/** a dimension where the import claims a WEAKER state than local evidence. */
function isConflicting(localRec: DimensionRecord, importedState: LearnerState): boolean {
  return localRec.updatedBy === 'attempt' && STATE_RANK[importedState] < STATE_RANK[localRec.state];
}

/** does the imported dim add information the local item lacks? */
function dimAddsInfo(localRec: DimensionRecord | undefined, importedState: LearnerState): boolean {
  if (!localRec) return importedState !== 'unseen';
  if (localRec.state === importedState) return false;
  if (localRec.state === 'unseen') return true;
  if (localRec.updatedBy === 'attempt') return true; // stronger claim on an evidenced record (policy-gated)
  return STATE_RANK[importedState] >= STATE_RANK[localRec.state]
    ? true // advance or lateral claim on an unevidenced record
    : false; // weaker than the unevidenced local claim — adds nothing
}

/** Should this dim be written under the given policy? (apply-time decision) */
function dimShouldWrite(localRec: DimensionRecord | undefined, importedState: LearnerState, policy: ConflictPolicy): boolean {
  if (!localRec) return true;
  if (localRec.state === importedState) return false;
  if (localRec.state === 'unseen') return true;
  const localRank = STATE_RANK[localRec.state];
  const importedRank = STATE_RANK[importedState];
  if (localRec.updatedBy === 'attempt') {
    // evidence-backed record — never silently overwritten:
    // weaker imported claim  → only 'prefer-import' applies it (conflict path)
    // stronger imported claim → 'prefer-import' or 'max-merge' (higher rank wins)
    if (importedRank < localRank) return policy === 'prefer-import';
    return policy === 'prefer-import' || (policy === 'max-merge' && importedRank > localRank);
  }
  if (importedRank > localRank) return true; // initialize/advance an unevidenced state
  if (importedRank < localRank) return policy === 'prefer-import'; // downgrade blocked by default
  return true; // equal rank, different state (e.g. dormant ↔ familiar)
}

/** unresolved: a word we can neither resolve in the dictionary nor identify. */
async function isUnresolvedItem(item: ContextItem, local: LearnerItem | undefined): Promise<boolean> {
  if (item.type !== 'word') return false;
  if (item.meaning && item.meaning.trim()) return false;
  if (local) return false; // already tracked locally — resolvable
  try {
    const dict = await lookupWord(item.key);
    if (dict && dict.r.length) return false;
  } catch {
    // dictionary unavailable — treat as unresolvable
  }
  return true;
}

type ItemResolutionRow = {
  key: string;
  type: string;
  resolution: ImportPlanItemResolution;
  localState?: string;
  importedState?: string;
};

async function resolveItem(
  item: ContextItem,
  options: ImportOptions,
): Promise<{ row: ItemResolutionRow; unresolved: boolean; conflict: boolean }> {
  const local = await getItem(item.type, item.key);
  const k = ITEM_KEY(item.type, item.key);
  const localOverall = local?.dimensions.overall?.state ?? 'unseen';
  const importedOverall = effectiveState(overallState(item), options.capAtEncountered);

  if (await isUnresolvedItem(item, local)) {
    return {
      row: {
        key: k,
        type: item.type,
        resolution: { outcome: 'unresolved', reason: 'word not in the local dictionary and no meaning provided — confirm to import anyway' },
        localState: localOverall,
        importedState: importedOverall,
      },
      unresolved: true,
      conflict: false,
    };
  }

  if (!local) {
    return { row: { key: k, type: item.type, resolution: { outcome: 'add' } }, unresolved: false, conflict: false };
  }

  const conflictDims: string[] = [];
  let addsInfo = false;
  for (const [dim, ds] of Object.entries(packDimensions(item.dimensions))) {
    const importedState = effectiveState(ds.state as LearnerState, options.capAtEncountered);
    const localRec = local.dimensions[dim as Dimension];
    if (localRec && isConflicting(localRec, importedState)) conflictDims.push(`${dim}:${localRec.state}->${importedState}`);
    if (dimAddsInfo(localRec, importedState)) addsInfo = true;
  }

  if (conflictDims.length) {
    return {
      row: {
        key: k,
        type: item.type,
        resolution: {
          outcome: 'conflict',
          local: conflictDims.map((c) => c.split('->')[0]).join(' '),
          imported: conflictDims.map((c) => c.split('->')[1]).join(' '),
        },
        localState: localOverall,
        importedState: importedOverall,
      },
      unresolved: false,
      conflict: true,
    };
  }
  if (addsInfo) {
    return {
      row: {
        key: k,
        type: item.type,
        resolution: { outcome: 'update', reason: 'imported dimensions add information the local item lacks' },
        localState: localOverall,
        importedState: importedOverall,
      },
      unresolved: false,
      conflict: false,
    };
  }
  return {
    row: { key: k, type: item.type, resolution: { outcome: 'unchanged' }, localState: localOverall, importedState: importedOverall },
    unresolved: false,
    conflict: false,
  };
}

// ---------------------------------------------------------------------------
// planContextImport — parse + validate + match. NEVER writes.
// ---------------------------------------------------------------------------

export async function planContextImport(text: string, options: ImportOptions): Promise<PlannedImport> {
  const { detected, pack: rawPack, issues: parseIssues } = await parseInput(text);

  if (detected === 'unknown' || !rawPack) {
    return {
      ok: false,
      formatVersion: null,
      totalItems: 0,
      counts: { added: 0, updated: 0, unchanged: 0, conflicts: 0, unresolved: 0 },
      details: [],
      issues: parseIssues,
      detected: 'unknown',
      pack: null,
      hash: null,
      duplicate: false,
    };
  }

  const { pack, issues: dedupeIssues } = dedupePack(rawPack);
  const hash = await packHash(pack);
  const seen = (await getMeta<string[]>('contextImportHashes')) ?? [];
  const duplicate = seen.includes(hash);
  const issues = [...parseIssues, ...dedupeIssues];

  const counts = { added: 0, updated: 0, unchanged: 0, conflicts: 0, unresolved: 0 };
  const details: ImportPlan['details'] = [];
  let addsListed = 0;

  if (duplicate) {
    // identical pack already imported — every item resolves 'unchanged', zero writes
    for (const item of pack.items) {
      const local = await getItem(item.type, item.key);
      const localOverall = local?.dimensions.overall?.state ?? 'unseen';
      const importedOverall = effectiveState(overallState(item), options.capAtEncountered);
      counts.unchanged++;
      details.push({ key: ITEM_KEY(item.type, item.key), type: item.type, resolution: { outcome: 'unchanged' }, localState: localOverall, importedState: importedOverall });
    }
    issues.push('identical pack already imported (hash match) — resolves to zero writes');
  } else {
    for (const item of pack.items) {
      const { row, unresolved, conflict } = await resolveItem(item, options);
      if (unresolved) counts.unresolved++;
      else if (conflict) counts.conflicts++;
      else if (row.resolution.outcome === 'add') counts.added++;
      else if (row.resolution.outcome === 'update') counts.updated++;
      else counts.unchanged++;
      if (row.resolution.outcome !== 'add' || addsListed < 200) {
        details.push(row);
        if (row.resolution.outcome === 'add') addsListed++;
      }
    }
  }

  return {
    ok: true,
    formatVersion: detected === 'context-pack' ? pack.schemaVersion : null,
    totalItems: pack.items.length,
    counts,
    details,
    issues,
    detected,
    pack,
    hash,
    duplicate,
  };
}

// ---------------------------------------------------------------------------
// applyContextImport — the only writing step
// ---------------------------------------------------------------------------

export async function applyContextImport(
  plan: PlannedImport,
  options: ImportOptions,
  confirmations: ImportConfirmations = {},
): Promise<AppliedCounts> {
  if (!plan.ok || !plan.pack) {
    throw new Error('applyContextImport requires a successfully parsed plan (planContextImport returned ok:false)');
  }
  const counts: AppliedCounts = { added: 0, updated: 0, unchanged: 0, conflicts: 0, unresolved: 0 };

  if (options.dryRun) {
    // a dry-run apply performs no writes and logs nothing — the plan IS the preview
    return { ...plan.counts };
  }

  const label = options.label;
  const policy = options.conflictPolicy;
  const confirmedUnresolved = new Set(confirmations.unresolvedKeys ?? []);
  const choices = confirmations.conflictChoices ?? {};
  const sourceRef = `context:${label}`;

  if (plan.duplicate) {
    // identical re-import: zero writes; still record the attempt honestly
    counts.unchanged = plan.pack.items.length;
    await logContextImported(plan.detected, label, counts);
    return counts;
  }

  for (const item of plan.pack.items) {
    const local = await getItem(item.type, item.key);
    const k = ITEM_KEY(item.type, item.key);

    if (await isUnresolvedItem(item, local)) {
      if (!confirmedUnresolved.has(k)) {
        counts.unresolved++;
        continue;
      }
    }

    const dims = packDimensions(item.dimensions);
    if (!local) {
      const created = await ensureItem(item.type, item.key, {
        hsk: item.hsk,
        traditional: item.traditional,
        source: { kind: 'manual', ref: sourceRef, at: Date.now() },
      });
      for (const [dim, ds] of Object.entries(dims)) {
        const state = effectiveState(ds.state as LearnerState, options.capAtEncountered);
        await setDimensionState(created.id, dim as Dimension, state, 'import', sourceRef);
      }
      counts.added++;
      continue;
    }

    // existing item: re-decide every dimension against the CURRENT local state
    let writes = 0;
    let hadConflict = false;
    for (const [dim, ds] of Object.entries(dims)) {
      const importedState = effectiveState(ds.state as LearnerState, options.capAtEncountered);
      const localRec = local.dimensions[dim as Dimension];
      if (localRec && isConflicting(localRec, importedState)) hadConflict = true;
      const effectivePolicy: ConflictPolicy = choices[k] ?? (policy === 'ask' ? 'keep-local' : policy);
      if (dimShouldWrite(localRec, importedState, effectivePolicy)) {
        await setDimensionState(local.id, dim as Dimension, importedState, 'import', sourceRef);
        writes++;
      }
    }
    if (hadConflict) counts.conflicts++;
    if (writes > 0) counts.updated++;
    else counts.unchanged++;
  }

  // record the idempotency hash ONLY when the pack was fully processed — a pack
  // with unresolved items left out can legitimately be re-imported with the
  // user's explicit confirmations (bounded at 50 — most recent kept)
  if (plan.hash && counts.unresolved === 0) {
    const seen = (await getMeta<string[]>('contextImportHashes')) ?? [];
    if (!seen.includes(plan.hash)) {
      await setMeta('contextImportHashes', [...seen, plan.hash].slice(-50));
    }
  }

  await logContextImported(plan.detected, label, counts);
  return counts;
}

// helper to log the single ContextImported event + import audit row
async function logContextImported(detected: ImportFormat, label: string, counts: AppliedCounts): Promise<void> {
  await logEvents({
    type: 'ContextImported',
    label,
    source: detected,
    added: counts.added,
    updated: counts.updated,
    unchanged: counts.unchanged,
    unresolved: counts.unresolved,
    conflicts: counts.conflicts,
  });
  await recordAudit({
    actor: 'import',
    category: 'import',
    action: 'context-import',
    subject: label,
    detail: `Imported ${detected} "${label}" — added ${counts.added}, updated ${counts.updated}, unchanged ${counts.unchanged}, unresolved ${counts.unresolved}, conflicts ${counts.conflicts}`,
    payload: { format: detected, ...counts },
  });
}

// ---------------------------------------------------------------------------
// Full-archive restore (backup format v2) — V4 Stream D extension (db v8)
// ---------------------------------------------------------------------------

/** How a full-archive payload was recognized. */
export type FullArchiveFormat = 'full-archive' | 'legacy-backup' | 'unknown';

/** The plan as computed — parse + table inventory only; NEVER writes. */
export type FullArchiveImportPlan = {
  ok: boolean;
  /** v2 marker present → 'full-archive'; unmarked v1 shape → 'legacy-backup' */
  detected: FullArchiveFormat;
  schemaVersion: number | null;
  tables: { table: BackupTable; rows: number }[];
  totalRows: number;
  issues: string[];
  /** the parsed payload rows (null when parsing failed) — the ONLY source apply reads */
  payload: Partial<Record<BackupTable, unknown[]>> | null;
};

const MARKER_KEYS = ['format', 'schemaVersion', 'exportedAt', 'app', 'version'];

function unknownArchivePlan(issues: string[]): FullArchiveImportPlan {
  return {
    ok: false,
    detected: 'unknown',
    schemaVersion: null,
    tables: [],
    totalRows: 0,
    issues,
    payload: null,
  };
}

/**
 * Parse + plan a full-archive restore (v2 marked payload or legacy v1
 * table-name-keyed backup). NEVER writes. Older payloads without the six
 * db-v8 tables are fully supported — absent tables are simply not in the plan.
 */
export function planFullArchiveImport(input: string | unknown): FullArchiveImportPlan {
  let value: unknown = input;
  if (typeof input === 'string') {
    if (!input.trim()) return unknownArchivePlan(['empty input — nothing to import']);
    try {
      value = JSON.parse(input);
    } catch (e) {
      return unknownArchivePlan([
        `input looks like JSON but does not parse: ${e instanceof Error ? e.message : String(e)}`,
      ]);
    }
  }
  const parsed = fullArchiveSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return unknownArchivePlan([
      `no recognizable HANZI LAB backup tables in the payload${issue ? ` (${issue.message})` : ''}`,
    ]);
  }
  const o = value as Record<string, unknown>;
  const detected: FullArchiveFormat = o.format === BACKUP_FORMAT ? 'full-archive' : 'legacy-backup';
  const tables: { table: BackupTable; rows: number }[] = [];
  const payload: Partial<Record<BackupTable, unknown[]>> = {};
  let totalRows = 0;
  for (const t of BACKUP_TABLES) {
    if (!Array.isArray(o[t])) continue; // absent table — "not carried", never an error
    payload[t] = o[t] as unknown[];
    tables.push({ table: t, rows: payload[t]!.length });
    totalRows += payload[t]!.length;
  }
  if (!tables.length) {
    return unknownArchivePlan(['no recognizable HANZI LAB backup tables in the payload']);
  }
  const issues: string[] = [];
  if (detected === 'legacy-backup') {
    issues.push('legacy v1 backup (no format marker) — db-v8 tables absent from the file are left untouched');
  }
  const schemaVersion = typeof o.schemaVersion === 'number' ? o.schemaVersion : null;
  if (schemaVersion !== null && schemaVersion > BACKUP_SCHEMA_VERSION) {
    issues.push(`payload reports format version ${schemaVersion} (newer than supported ${BACKUP_SCHEMA_VERSION}) — only whitelisted tables are restored`);
  }
  const unknownArrays = Object.keys(o).filter(
    (k) => !MARKER_KEYS.includes(k) && !(BACKUP_TABLES as readonly string[]).includes(k) && Array.isArray(o[k]),
  );
  if (unknownArrays.length) {
    issues.push(
      `${unknownArrays.length} unrecognized table key(s) (${unknownArrays.slice(0, 5).join(', ')}) are ignored by this restore`,
    );
  }
  return { ok: true, detected, schemaVersion, tables, totalRows, issues, payload };
}

/** Per-table restored-row counts from applyFullArchiveImport. */
export type FullArchiveCounts = { table: string; rows: number }[];

/**
 * Apply a planned full-archive restore — NON-DESTRUCTIVE get→put upsert:
 * rows carried by the payload overwrite rows with the same primary key,
 * local rows NOT in the payload are kept, and NOTHING is cleared. Idempotent:
 * applying the same plan twice converges to the same database state. Lesson
 * rows are written as-stored, so the V2 `sections` field survives intact.
 */
export async function applyFullArchiveImport(
  plan: FullArchiveImportPlan,
  opts: { label?: string } = {},
): Promise<FullArchiveCounts> {
  if (!plan.ok || !plan.payload) {
    throw new Error('applyFullArchiveImport requires a successfully parsed plan (planFullArchiveImport returned ok:false)');
  }
  const label = opts.label ?? 'full-archive-restore';
  const counts: FullArchiveCounts = [];
  for (const { table } of plan.tables) {
    const rows = plan.payload[table] ?? [];
    try {
      if (rows.length) await db.table(table).bulkPut(rows);
      counts.push({ table, rows: rows.length });
    } catch (err) {
      throw new Error(
        `restoring table “${table}” failed after ${counts.length} table(s) — data may be partially restored: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  await recordAudit({
    actor: 'import',
    category: 'import',
    action: 'full-archive-import',
    subject: label,
    detail: `Full-archive restore (${plan.detected}) — ${plan.tables.length} table(s), ${plan.totalRows} row(s) upserted (get→put, nothing cleared).`,
    payload: { detected: plan.detected, schemaVersion: plan.schemaVersion, tables: plan.tables },
  });
  return counts;
}
