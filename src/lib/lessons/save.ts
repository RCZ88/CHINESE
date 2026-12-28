/**
 * HANZI LAB — ONE shared lesson save path (WS-3, structure-formula pass).
 *
 * Every surface that persists an AI/manual lesson goes through
 * `saveLessonArtifact`: AiStudio (Mode A paste + Mode B direct), ManualImport,
 * the BridgeDrawer staged-queue apply, and the MCP staged apply path in
 * aibridge/bridge.ts. One contract:
 *   1. validate against lessonSchema (via validateLessonArtifact — human-readable
 *      issues, never throws),
 *   2. assign a FRESH uuid id + createdAt/updatedAt = now (a re-pasted artifact
 *      can never overwrite an existing row),
 *   3. normalize blocks/fields through the Zod parse (unknown keys stripped),
 *   4. write exactly one db.lessons row and return its id.
 *
 * Source labels are preserved: transports ('manual' | 'api' | 'mcp') map onto
 * the lesson row source enum ('manual-import' | 'ai-generated'); existing
 * lesson sources ('offline-curriculum' | 'ai-generated' | 'manual-import')
 * pass through unchanged.
 *
 * This module also hosts the shared paste-exchange helpers used by the 3-step
 * studios: a robust JSON extractor (fenced / prose-wrapped / trailing
 * garbage), friendly zod-issue fix hints, and the "Fix-JSON prompt" builder
 * that asks an external AI to repair a rejected reply.
 */
import { ulid } from 'ulid';
import { db } from '../db/db';
import { validateLessonArtifact } from './schema';
import { validateLessonV2Artifact, toLessonRow, LESSON_V2_SCHEMA_VERSION, type LessonV2 } from './v2/schema';
import { jsonContractFor } from '../aibridge/tasks';
import type { AiTaskType, AiTransport } from '../aibridge/types';
import type { LessonRow } from '../domain/types';

// ---------------------------------------------------------------------------
// saveLessonArtifact — the ONE shared save path
// ---------------------------------------------------------------------------

/** A transport label or a raw lesson-source label — all preserved honestly. */
export type LessonSaveSource = AiTransport | LessonRow['source'];

export type LessonSaveOutcome =
  | { ok: true; id: string; lesson: LessonRow }
  | { ok: false; issues: string[] };

/** Transport → lesson-row source mapping (lesson schema enum is the contract). */
export function lessonSourceFor(source: LessonSaveSource): LessonRow['source'] {
  switch (source) {
    case 'manual':
      return 'manual-import';
    case 'api':
    case 'mcp':
      return 'ai-generated';
    default:
      return source;
  }
}

/** Fresh uuid (crypto.randomUUID with a ulid fallback for odd runtimes). */
function freshLessonId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fall through to the ulid fallback
  }
  return `les_${ulid().toLowerCase()}`;
}

/**
 * Validate, normalize and persist ONE lesson artifact. Never throws on
 * malformed input — rejects with the friendly issue list so the UI can show
 * the Fix-JSON prompt. A fresh id/timestamps means the same artifact pasted
 * twice creates two rows (never a silent overwrite).
 *
 * V4: artifacts with schemaVersion 2 (or a `sections` array) validate against
 * the LessonV2 contract, are normalized via toLessonRow (flattened blocks +
 * sections preserved) and save through this same single path.
 */
export async function saveLessonArtifact(
  lesson: unknown,
  source: LessonSaveSource = 'manual',
): Promise<LessonSaveOutcome> {
  const v2 = looksLikeV2(lesson) ? validateLessonV2Artifact(lesson) : null;
  const rowSource = lessonSourceFor(source);
  const now = Date.now();
  let base: LessonRow;
  if (v2) {
    if (!v2.ok) {
      return { ok: false, issues: v2.issues };
    }
    const asRow = toLessonRow(v2.lesson as LessonV2, {
      origin: source === 'manual' ? 'manual-paste' : 'api',
      now,
    });
    base = asRow;
  } else {
    const verdict = validateLessonArtifact(lesson);
    if (!verdict.ok) {
      return { ok: false, issues: verdict.issues };
    }
    // The Zod parse already stripped unknown keys recursively (objects
    // default to strip), so blocks/fields here are the normalized shape.
    const parsed = verdict.lesson as unknown as LessonRow & {
      provenance?: LessonRow['provenance'];
      kind?: LessonRow['kind'];
      pedagogy?: unknown;
    };
    base = parsed;
  }
  const parsedRow = base as LessonRow & { provenance?: LessonRow['provenance']; kind?: LessonRow['kind'] };
  const row: LessonRow = {
    ...parsedRow,
    id: freshLessonId(),
    source: rowSource,
    kind: parsedRow.kind ?? 'standalone',
    createdAt: now,
    updatedAt: now,
    provenance: {
      ...(parsedRow.provenance ?? {}),
      provider: source === 'mcp' ? 'mcp' : parsedRow.provenance?.provider,
      importedBy:
        rowSource === 'manual-import'
          ? 'manual-paste'
          : rowSource === 'ai-generated'
            ? parsedRow.provenance?.importedBy ?? 'api'
            : parsedRow.provenance?.importedBy,
    },
  };
  await db.lessons.put(row);
  return { ok: true, id: row.id, lesson: row };
}

/** Heuristic: is this artifact a V2 (sections-based) lesson? */
function looksLikeV2(lesson: unknown): boolean {
  if (!lesson || typeof lesson !== 'object') return false;
  const l = lesson as { schemaVersion?: unknown; sections?: unknown };
  return l.schemaVersion === LESSON_V2_SCHEMA_VERSION || Array.isArray(l.sections);
}

/**
 * Version-aware ARTIFACT validation for the studios' live paste feedback:
 * V2 artifacts validate against the LessonV2 contract (normalized to a row via
 * toLessonRow so downstream previews keep working on flattened blocks);
 * everything else validates against the V1 contract exactly as before.
 */
export function validateLessonArtifactAny(
  json: unknown,
): { ok: true; lesson: LessonRow; semanticIssues?: string[] } | { ok: false; issues: string[] } {
  if (looksLikeV2(json)) {
    const v2 = validateLessonV2Artifact(json);
    if (!v2.ok) return { ok: false, issues: v2.issues };
    const row = toLessonRow(v2.lesson as LessonV2, { origin: 'manual-paste' });
    return {
      ok: true,
      lesson: row,
      semanticIssues: v2.semanticIssues.map((i) => `[${i.severity}] ${i.path ?? ''}: ${i.message}`),
    };
  }
  const verdict = validateLessonArtifact(json);
  if (!verdict.ok) return { ok: false, issues: verdict.issues };
  // the zod-inferred lesson shape widens a few union fields (e.g. legacy
  // contrast-table rows) — the same normalize-through-cast the original
  // save path applies
  return { ok: true, lesson: verdict.lesson as unknown as LessonRow };
}

// ---------------------------------------------------------------------------
// Robust JSON extraction from pasted AI-chat output
// ---------------------------------------------------------------------------

export type ExtractedJson = { json: unknown; raw: string };

/** Collect every balanced <open…close> substring (string-aware, escaped quotes honored). */
function balancedSubstrings(text: string, open: string, close: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === close && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

/**
 * Extract the JSON payload from a pasted web-chat reply. Order of preference:
 *   1. ``` / ```json fenced blocks (contents are themselves scanned when the
 *      fence carries prose + JSON),
 *   2. every balanced {...} or [...] substring of the text (multiple objects
 *      and trailing garbage are handled naturally),
 * and the LARGEST successfully JSON.parse-d candidate wins. Returns null only
 * when nothing parses at all.
 */
export function extractJsonCandidate(text: string): ExtractedJson | null {
  const sources: string[] = [];
  const fences = [...text.matchAll(/```[a-zA-Z0-9_-]*[ \t]*\r?\n?([\s\S]*?)```/g)].map((m) => m[1]);
  sources.push(...fences, text);
  const candidates: string[] = [];
  for (const src of sources) {
    candidates.push(...balancedSubstrings(src, '{', '}'), ...balancedSubstrings(src, '[', ']'));
  }
  let best: ExtractedJson | null = null;
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const json = JSON.parse(trimmed) as unknown;
      if (!best || trimmed.length > best.raw.length) best = { json, raw: trimmed };
    } catch {
      // not this candidate — keep scanning
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Friendly fix hints + the Fix-JSON prompt
// ---------------------------------------------------------------------------

/** Map a zod issue message to a concrete learner-facing fix suggestion. */
export function hintForIssue(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid input') && m.includes('expected string')) return 'Wrap this value in quotes ("…").';
  if (m.includes('invalid input') && m.includes('expected number')) return 'Use a plain number — remove any quotes.';
  if (m.includes('invalid input') && m.includes('expected boolean')) return 'Use true or false, lowercase, without quotes.';
  if (m.includes('invalid input') && m.includes('expected array')) return 'Use square brackets [ … ] with a list of items.';
  if (m.includes('invalid input') && m.includes('expected object')) return 'Use curly braces { … } with the named fields.';
  if (m.includes('invalid enum value')) return 'Set it to exactly one of the allowed values shown in the message.';
  if (m.includes('invalid literal value')) return 'Set it to the exact constant shown in the message.';
  if (m.includes('too small') || m.includes('too_small')) return 'The value is below the allowed minimum — raise it.';
  if (m.includes('too big') || m.includes('too_big')) return 'The value is above the allowed maximum — lower it.';
  if (m.includes('received undefined') || m === 'required' || m.includes('field is missing'))
    return 'This field is missing — add it with the expected type.';
  if (m.includes('received nan')) return 'Remove NaN — use a real number.';
  if (m.includes('received null')) return 'Remove null — provide the expected value.';
  if (m.includes('expected string, received string') || m.includes('invalid_string'))
    return 'Fix the format of this value to match the schema.';
  if (m.includes('unrecognized keys') || m.includes('unrecognized key'))
    return 'Remove the extra field — the contract lists every allowed key.';
  if (m.includes('expected int')) return 'Use a whole number (no decimals).';
  if (m.includes('expected date')) return 'Use an epoch-milliseconds number.';
  return 'Match the shape described in the JSON contract below.';
}

/**
 * Append a fix hint to each "path: message" issue line (works for
 * validateLessonArtifact, parseTaskArtifact and validateLesson outputs).
 */
export function friendlyIssues(issues: string[]): string[] {
  return issues.map((line) => {
    const sep = line.indexOf(': ');
    if (sep < 0) return `${line} — ${hintForIssue(line)}`;
    const message = line.slice(sep + 2);
    return `${line} — ${hintForIssue(message)}`;
  });
}

/**
 * The repair prompt for "Copy Fix-JSON Prompt": asks the external AI to fix its
 * own rejected output against the exact task contract (issues + JSON contract +
 * the broken reply).
 */
export function buildFixJsonPrompt(task: AiTaskType, issues: string[], pastedRaw: string): string {
  const lines: string[] = [
    `You answered a HANZI LAB "${task}" prompt, but the JSON you returned failed our validation.`,
    '',
    `## VALIDATION ISSUES (${issues.length})`,
    ...issues.map((i) => `- ${i}`),
    '',
    '## THE JSON CONTRACT THE OUTPUT MUST SATISFY',
    jsonContractFor(task),
    '',
    '## YOUR PREVIOUS OUTPUT (the broken JSON, possibly wrapped in prose)',
    pastedRaw.trim().slice(0, 12_000),
    '',
    'Repair the JSON so it satisfies the contract exactly: fix every listed issue and keep all valid content',
    'unchanged. Return ONLY the corrected JSON object — no prose, no markdown fences, no trailing commas.',
  ];
  return lines.join('\n');
}
