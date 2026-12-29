/**
 * HANZI LAB v5 — Relay Loop compiler (L0–L2 of the pipeline; L3 = policy.ts).
 *
 *   L0  shape validation        — RELAY_PLAN_SCHEMA, failures formatted via
 *                                 z.prettifyError into Tier-0 detail lines
 *                                 (first 3 errors, path + fix hint)
 *   L1  scope / $ref resolution — refs produced earlier in-plan AND the
 *                                 session refMap; per-item partial resolution
 *                                 for link_lessons / upsert_vocab_group
 *   L2  Chinese pedagogical     — (a) real schema validation of embedded
 *      compiler                     lesson/exam/speaking payloads
 *                                 (b) deterministic anchor→span resolution
 *                                 (c) pinyin↔Hanzi syllable parity
 *                                 (d) segmentable dictionary check with
 *                                     Levenshtein "did you mean" hints
 *                                 (e) anti-repeat overlap advisory
 *
 * Everything here is PURE except the small async wrappers that pull the
 * lookup inputs (dictionary / passages / existing lessons) through injected
 * `L2Deps` — the store is never imported. Node-safe.
 */
import { z } from 'zod';
import { validateLessonArtifact, formatIssuePath } from '../lessons/schema';
import type { LessonRow } from '../domain/types';
import { isRecord, isRef, MAX_STEPS_PER_PHASE } from './contracts';
import { RELAY_PLAN_SCHEMA } from './registry';
import type { RelayPlan, RelayStep, RelayWriteStep } from './registry';
import type { PolicyContext, PolicyViolation } from './policy';
import { checkWritePolicy } from './policy';

// ---------------------------------------------------------------------------
// L0 — plan shape validation
// ---------------------------------------------------------------------------

export type L0Result = { ok: true; plan: RelayPlan; notes: string[] } | { ok: false; details: string[]; prettified: string };

/**
 * A compact fix hint for a zod issue message. Mirrors `hintForIssue` from
 * lessons/save.ts — reimplemented here because importing that module would
 * drag the Dexie `db` import into the compiler (forbidden outside store.ts).
 */
export function fixHintForMessage(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid input') && m.includes('expected string')) return 'Wrap this value in quotes ("…").';
  if (m.includes('invalid input') && m.includes('expected number')) return 'Use a plain number — remove any quotes.';
  if (m.includes('invalid input') && m.includes('expected boolean')) return 'Use true or false, lowercase, without quotes.';
  if (m.includes('invalid input') && m.includes('expected array')) return 'Use square brackets [ … ] with a list of items.';
  if (m.includes('invalid enum value')) return 'Set it to exactly one of the allowed values shown in the message.';
  if (m.includes('invalid literal value')) return 'Set it to the exact constant shown in the message.';
  if (m.includes('too small') || m.includes('too_big')) return 'The value is below the allowed minimum — raise it.';
  if (m.includes('too big')) return 'The value is above the allowed maximum — lower it.';
  if (m.includes('received undefined') || m === 'required' || m.includes('field is missing')) return 'This field is missing — add it with the expected type.';
  if (m.includes('unrecognized keys') || m.includes('unrecognized key')) return 'Remove the extra field — the contract lists every allowed key.';
  if (m.includes('expected int')) return 'Use a whole number (no decimals).';
  return 'Match the shape described in the op registry.';
}

/**
 * L0: validate a raw plan payload against RELAY_PLAN_SCHEMA. On failure the
 * Tier-0 detail lines carry the FIRST 3 errors with path + fix hint (and the
 * full z.prettifyError text is returned alongside for escape hatches).
 */
export function validatePlanInput(json: unknown): L0Result {
  const parsed = RELAY_PLAN_SCHEMA.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 3)
      .map((i) => `${formatIssuePath(i.path)}: ${i.message} — ${fixHintForMessage(i.message)}`);
    return { ok: false, details, prettified: z.prettifyError(parsed.error) };
  }
  const notes: string[] = [];
  if (parsed.data.steps.length > MAX_STEPS_PER_PHASE) {
    notes.push(`Plan carries ${parsed.data.steps.length} steps (soft cap ${MAX_STEPS_PER_PHASE}) — consider splitting the round.`);
  }
  return { ok: true, plan: parsed.data, notes };
}

// ---------------------------------------------------------------------------
// L1 — $ref resolution
// ---------------------------------------------------------------------------

/** Refs a step PRODUCES and CONSUMES (symbolic; the executor binds ids later). */
export type StepRefs = { produces?: string; consumes: string[] };

/** Which refs does one step produce / consume? (pure, over validated steps) */
export function stepRefs(step: RelayStep): StepRefs {
  const consumes: string[] = [];
  let produces: string | undefined;
  const pushConsumes = (v: string | undefined) => {
    if (v && isRef(v)) consumes.push(v);
  };
  switch (step.op) {
    case 'create_lesson':
      produces = step.ref;
      break;
    case 'create_practice':
    case 'create_note':
    case 'upsert_vocab_group':
      produces = step.ref;
      break;
    case 'upsert_curriculum_node':
      produces = step.ref;
      for (const r of step.attachLessonRefs ?? []) pushConsumes(r);
      break;
    case 'update_lesson':
    case 'append_note':
    case 'set_note':
    case 'archive_lesson':
    case 'inspect_lesson':
      pushConsumes(step.id);
      break;
    case 'link_lessons':
      for (const e of step.edges) {
        pushConsumes(e.from);
        pushConsumes(e.to);
      }
      break;
    case 'set_recommended_next':
      for (const id of step.lessonIds) pushConsumes(id);
      break;
    case 'role':
      for (const r of step.keyRefs ?? []) pushConsumes(r);
      break;
    default:
      break;
  }
  return { produces, consumes: [...new Set(consumes)] };
}

/** All refs produced anywhere in the plan, in step order. */
export function planRefProducers(plan: RelayPlan): Map<string, number> {
  const out = new Map<string, number>();
  plan.steps.forEach((step, i) => {
    const { produces } = stepRefs(step);
    if (produces && !out.has(produces)) out.set(produces, i);
  });
  return out;
}

/**
 * L1 for one step: symbolic ref validity — every consumed ref must either be
 * produced by an EARLIER step in this plan, or already live in the session
 * refMap. Returns per-item errors for link edges when requested.
 */
export function checkStepRefs(
  step: RelayStep,
  stepIndex: number,
  available: Set<string>,
): { errors: string[] } {
  const errors: string[] = [];
  const { produces, consumes } = stepRefs(step);
  if (produces && available.has(produces)) {
    errors.push(`ref "${produces}" is produced twice in this plan (step ${stepIndex + 1}).`);
  }
  for (const ref of consumes) {
    if (!available.has(ref)) {
      errors.push(`Unknown $ref "${ref}" — not produced by an earlier step of this plan and not in the session refMap.`);
    }
  }
  return { errors };
}

// ---------------------------------------------------------------------------
// L2c — pinyin ↔ Hanzi syllable parity (pure)
// ---------------------------------------------------------------------------

const HANZI_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/g;
const LETTER_RE = /[a-zA-ZüÜ]/;

/** Count Hanzi code points, ignoring punctuation/whitespace/numbers. */
export function countHanzi(text: string): number {
  const matches = text.match(HANZI_RE);
  return matches ? matches.length : 0;
}

/**
 * Count pinyin syllables: whitespace-separated tokens that contain at least
 * one letter (punctuation-only tokens like "。" or "—" are ignored).
 */
export function countPinyinSyllables(pinyin: string): number {
  return pinyin
    .split(/\s+/)
    .filter(Boolean)
    .filter((tok) => LETTER_RE.test(tok)).length;
}

export type ParityVerdict = { level: 'pass' | 'note' | 'fail' | 'skip'; message: string };

/**
 * Pinyin↔Hanzi parity on an annotated pair. Tolerates 儿 merging (a syllable
 * like "zhèr" serving 2 hanzi). Hard-fails mismatches with exact counts.
 */
export function pinyinParity(hanzi: string, pinyin: string): ParityVerdict {
  if (!LETTER_RE.test(pinyin)) {
    return { level: 'skip', message: 'pinyin carries no letters (placeholder gloss) — parity not checked.' };
  }
  const hz = countHanzi(hanzi);
  const syl = countPinyinSyllables(pinyin);
  if (hz === syl) return { level: 'pass', message: `${hz} Hanzi = ${syl} pinyin syllables.` };
  const erh = (hanzi.match(/儿/g) ?? []).length;
  if (hz > syl && hz - syl <= erh) {
    return { level: 'note', message: `${hz} Hanzi vs ${syl} pinyin syllables — consistent with 儿 merging (r-coloring).` };
  }
  return { level: 'fail', message: `${hz} Hanzi vs ${syl} pinyin syllables${hz > syl ? ' (pinyin missing syllables)' : ' (pinyin has extra syllables)'}.` };
}

// ---------------------------------------------------------------------------
// L2b — deterministic anchor → span resolution (pure)
// ---------------------------------------------------------------------------

export type SpanResolution = { ok: true; start: number; end: number } | { ok: false; message: string };

/**
 * Resolve an anchored selector `{parts, occurrence?}` against the real text:
 * the concatenated parts are searched in the text; occurrence = nth match
 * (1-based, default 1). Returns an exact `[start, end)` code-point range.
 *
 * Example: resolveAnchorSpan('我今天在学校学习中文。', ['学校'], 1)
 *   → { start: 4, end: 6 }
 */
export function resolveAnchorSpan(text: string, parts: string[], occurrence = 1): SpanResolution {
  const needle = parts.join('');
  if (!needle) return { ok: false, message: 'Empty anchor: parts concatenated to an empty string.' };
  let seen = 0;
  let idx = text.indexOf(needle);
  const positions: number[] = [];
  while (idx >= 0) {
    seen++;
    positions.push(idx);
    if (seen === occurrence) break;
    idx = text.indexOf(needle, idx + 1);
  }
  if (positions.length < occurrence) {
    const found = positions.length;
    return {
      ok: false,
      message: `Anchor "${needle}" not found${occurrence > 1 ? ` at occurrence ${occurrence}` : ''} (text length ${text.length}${found ? `, ${found} occurrence(s) exist` : ''}). Nearest snippet: "${nearestSnippet(text, needle)}".`,
    };
  }
  const start = positions[positions.length - 1];
  return { ok: true, start, end: start + needle.length };
}

/** Verify an explicit `{start, end}` index span against the real text. */
export function verifyIndexSpan(text: string, start: number, end: number): SpanResolution {
  const len = text.length;
  if (!(0 <= start && start < end && end <= len)) {
    return {
      ok: false,
      message: `Span [${start},${end}) is out of bounds (text length ${len}). Nearest snippet: "${nearestSnippet(text, '')}".`,
    };
  }
  return { ok: true, start, end };
}

/** A short centered snippet for failure details. */
function nearestSnippet(text: string, needle: string): string {
  const chars = [...text];
  if (needle) {
    const at = text.indexOf(needle);
    if (at >= 0) {
      const from = Math.max(0, at - 6);
      return chars.slice(from, at + [...needle].length + 6).join('');
    }
  }
  return chars.slice(0, 24).join('') + (chars.length > 24 ? '…' : '');
}

// ---------------------------------------------------------------------------
// L2d — segmentable dictionary check + Levenshtein (pure over lookup results)
// ---------------------------------------------------------------------------

/** Pure Levenshtein edit distance (small; candidates are short strings). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Ranked "did you mean" suggestions from a candidate set. */
export function didYouMean(target: string, candidates: string[], max = 3): string[] {
  const scored = candidates
    .filter((c) => c && c !== target)
    .map((c) => ({ c, d: levenshtein(target, c) }))
    .sort((x, y) => x.d - y.d);
  return scored.filter((s) => s.d <= Math.max(2, Math.floor([...target].length / 2))).slice(0, max).map((s) => s.c);
}

export type HanziVerdictLevel = 'pass' | 'pass-note' | 'warn' | 'fail';

export type HanziVerdict = { level: HanziVerdictLevel; message: string };

/**
 * Segmentable check for one word, PURE over pre-fetched lookups:
 *   exact CC-CEDICT hit                          → PASS
 *   compound missing from CC-CEDICT but every
 *   constituent Hanzi exists in charMeta         → PASS with note
 *   Hanzi-looking but unknown (no dict, unknown
 *   char)                                        → WARN + "did you mean"
 *   no Hanzi at all (non-Hanzi garbage)         → FAIL
 */
export function hanziVerdict(
  word: string,
  lookups: { word: unknown; charMeta: Record<string, unknown> },
  candidates: string[],
): HanziVerdict {
  if (![...word].some((ch) => HANZI_RE.test(ch))) {
    return { level: 'fail', message: `"${word}" contains no Hanzi — not a legal Chinese entity.` };
  }
  if (lookups.word) return { level: 'pass', message: `"${word}" — exact CC-CEDICT hit.` };
  const chars = [...word];
  const missing = chars.filter((ch) => !lookups.charMeta[ch]);
  if (missing.length === 0) {
    return { level: 'pass-note', message: `"${word}" missing from CC-CEDICT but every constituent char exists — treated as a legal compound.` };
  }
  const hints = didYouMean(word, candidates);
  return {
    level: 'warn',
    message: `"${word}" unknown: char ${missing.map((m) => `"${m}"`).join(', ')} not in charMeta${hints.length ? ` — did you mean ${hints.map((h) => `'${h}'`).join(' / ')}?` : ''}.`,
  };
}

// ---------------------------------------------------------------------------
// L2e — anti-repeat overlap (pure)
// ---------------------------------------------------------------------------

export type OverlapReport = { overlapped: string[]; total: number; lines: string[] };

/**
 * Advisory overlap of a new lesson's targetVocab against existing lessons:
 * "2/7 already taught in les_xxx".
 */
export function antiRepeatOverlap(newTargets: string[], existingLessons: LessonRow[]): OverlapReport {
  const byWord = new Map<string, { id: string; title: string }>();
  for (const lesson of existingLessons) {
    for (const v of lesson.targetVocab ?? []) {
      if (!byWord.has(v.word)) byWord.set(v.word, { id: lesson.id, title: lesson.title });
    }
  }
  const overlapped: string[] = [];
  const lines: string[] = [];
  for (const t of newTargets) {
    const hit = byWord.get(t);
    if (hit) {
      overlapped.push(t);
      lines.push(`${t} already taught in ${hit.id} ("${hit.title}")`);
    }
  }
  return { overlapped, total: newTargets.length, lines };
}

// ---------------------------------------------------------------------------
// L2 dependencies (injected lookups — the executor wires them to the store)
// ---------------------------------------------------------------------------

export type L2Deps = {
  /** exact CC-CEDICT lookup (undefined when the environment has no dictionary) */
  lookupWord?: (word: string) => Promise<unknown>;
  /** charMeta lookup per constituent character */
  lookupCharMeta?: (char: string) => Promise<unknown>;
  /** the real passage text for analyze_passage span resolution */
  getPassage?: (passageId: string) => Promise<{ text: string; title: string } | undefined>;
  /** existing lessons for the anti-repeat advisory */
  existingLessons?: LessonRow[];
  /** learner vocabulary — the candidate set for "did you mean" hints */
  candidateVocab?: string[];
};

// ---------------------------------------------------------------------------
// L2 payload validation (a) + the per-op compile
// ---------------------------------------------------------------------------

/** Validate an embedded lesson payload via the existing lessonSchema, with
 *  the identity placeholders the client owns injected (same pattern as the
 *  autonomous bundle's candidate construction). */
export function validateLessonPayload(
  payload: unknown,
  version: number,
): { ok: true; lesson: unknown } | { ok: false; issues: string[] } {
  const candidate = isRecord(payload)
    ? {
        ...payload,
        id: typeof payload.id === 'string' && payload.id ? payload.id : `relay_placeholder`,
        source: typeof payload.source === 'string' && payload.source ? payload.source : 'ai-generated',
        createdAt: typeof payload.createdAt === 'number' ? payload.createdAt : Date.now(),
        updatedAt: typeof payload.updatedAt === 'number' ? payload.updatedAt : Date.now(),
        schemaVersion: typeof payload.schemaVersion === 'number' ? payload.schemaVersion : version,
      }
    : payload;
  return validateLessonArtifact(candidate);
}

/** One compiled (validated) grammar structure with resolved index spans. */
export type CompiledGrammarStructure = { pattern: string; spans: { start: number; end: number }[]; explanation: string };

/** The op-specific compile output consumed by executor Phase-1 materialization. */
export type CompiledWritePayload =
  | { op: 'create_lesson'; lesson: unknown }
  | { op: 'update_lesson' }
  | { op: 'link_lessons' }
  | { op: 'upsert_curriculum_node' }
  | { op: 'set_recommended_next' }
  | { op: 'create_practice'; lesson: unknown }
  | { op: 'create_exam' }
  | { op: 'create_note' }
  | { op: 'append_note' }
  | { op: 'set_note' }
  | { op: 'upsert_vocab_group'; items: VocabGroupItemInput[]; droppedCount: number }
  | { op: 'analyze_passage'; grammarStructures: CompiledGrammarStructure[] }
  | { op: 'enrich_word' }
  | { op: 'update_exclusions' }
  | { op: 'archive_lesson' };

/** A validated vocab-group item (per-item partial resolution survives to Phase 1). */
export type VocabGroupItemInput = { entityType: 'character' | 'word' | 'structure'; key: string; personalNote?: string };

export type WriteCompileResult =
  | { ok: true; compiled: CompiledWritePayload; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[]; perItemErrors?: { index: number; message: string }[] };

/**
 * L1+L2+L3 for ONE validated write step. `refContext` supplies the symbolic
 * ref availability (earlier in-plan producers + session refMap); `policyCtx`
 * drives the L3 gate. Pure except the injected L2Deps lookups.
 */
export async function compileWriteStep(
  step: RelayWriteStep,
  stepIndex: number,
  refContext: { available: Set<string> },
  deps: L2Deps,
  policyCtx: PolicyContext,
): Promise<WriteCompileResult> {
  const warnings: string[] = [];

  // ---- L1: symbolic $ref availability ------------------------------------
  const l1 = checkStepRefs(step, stepIndex, refContext.available);
  if (l1.errors.length) return { ok: false, errors: l1.errors, warnings };

  // ---- L2 per op ----------------------------------------------------------
  const errors: string[] = [];

  switch (step.op) {
    case 'create_lesson': {
      // (a) real schema validation of the embedded lesson payload
      const verdict = validateLessonPayload(step.lesson, step.version);
      if (!verdict.ok) return { ok: false, errors: verdict.issues.slice(0, 6), warnings };
      const lesson = verdict.lesson as {
        targetVocab: { word: string; pinyin: string }[];
        grammarRefs: string[];
        blocks: { type: string; items?: { hanzi: string; pinyin: string }[]; lines?: { hanzi: string; pinyin: string }[]; exercise?: { kind: string; phrase?: string; pinyin?: string } }[];
      };
      // (c) pinyin parity on annotated pairs: targetVocab + example sentences,
      //     dialogue lines and speaking drills inside blocks
      for (const [i, v] of lesson.targetVocab.entries()) {
        const p = pinyinParity(v.word, v.pinyin);
        if (p.level === 'fail') errors.push(`targetVocab[${i}] ${p.message}`);
      }
      for (const [bi, block] of lesson.blocks.entries()) {
        if (block.type === 'examples') {
          for (const [ii, item] of (block.items ?? []).entries()) {
            const p = pinyinParity(item.hanzi, item.pinyin);
            if (p.level === 'fail') errors.push(`blocks[${bi}].items[${ii}] ${p.message}`);
          }
        }
        if (block.type === 'dialogue') {
          for (const [li, line] of (block.lines ?? []).entries()) {
            const p = pinyinParity(line.hanzi, line.pinyin);
            if (p.level === 'fail') errors.push(`blocks[${bi}].lines[${li}] ${p.message}`);
          }
        }
        if (block.type === 'exercise' && block.exercise?.kind === 'speaking') {
          const p = pinyinParity(block.exercise.phrase ?? '', block.exercise.pinyin ?? '');
          if (p.level === 'fail') errors.push(`blocks[${bi}].exercise ${p.message}`);
        }
      }
      // (d) segmentable dictionary check per target word
      for (const v of lesson.targetVocab) {
        const dv = await dictionaryVerdict(v.word, deps);
        if (dv.level === 'fail') errors.push(dv.message);
        else if (dv.level === 'warn') warnings.push(dv.message);
        else if (dv.level === 'pass-note') warnings.push(dv.message);
      }
      // (e) anti-repeat advisory
      const overlap = antiRepeatOverlap(
        lesson.targetVocab.map((v) => v.word),
        deps.existingLessons ?? [],
      );
      if (overlap.overlapped.length) {
        warnings.push(`Anti-repeat: ${overlap.overlapped.length}/${overlap.total} already taught (${overlap.lines.slice(0, 3).join('; ')}).`);
      }
      if (errors.length) return { ok: false, errors, warnings };
      return { ok: true, compiled: { op: 'create_lesson', lesson }, warnings };
    }

    case 'create_practice': {
      // exercises embedded in practice drills: pinyin parity on speaking items
      const exercises = step.exercises ?? [];
      for (const ex of exercises) {
        if (isRecord(ex) && typeof ex.phrase === 'string' && typeof ex.pinyin === 'string') {
          const p = pinyinParity(ex.phrase, ex.pinyin);
          if (p.level === 'fail') errors.push(`practice exercise ${String(ex.id ?? '?')} ${p.message}`);
        }
      }
      if (errors.length) return { ok: false, errors, warnings };
      return { ok: true, compiled: { op: 'create_practice', lesson: step }, warnings };
    }

    case 'create_exam': {
      // (a) structural re-assertions beyond the registry shape
      for (const [i, item] of step.items.entries()) {
        if ((item.kind === 'mcq' || item.kind === 'listening') && (item.options?.length ?? 0) < 2) {
          errors.push(`exam item [${i}] (${item.kind}) needs at least 2 options.`);
        }
      }
      if (errors.length) return { ok: false, errors, warnings };
      return { ok: true, compiled: { op: 'create_exam' }, warnings };
    }

    case 'analyze_passage': {
      // spans resolve against the REAL passage text
      const passage = deps.getPassage ? await deps.getPassage(step.passageId) : undefined;
      if (!passage) {
        return { ok: false, errors: [`Passage "${step.passageId}" not found locally — cannot anchor spans.`], warnings };
      }
      const compiledStructures: CompiledGrammarStructure[] = [];
      for (const gs of step.grammarSpans ?? []) {
        const spans: { start: number; end: number }[] = [];
        for (const [i, sel] of gs.spans.entries()) {
          if ('parts' in sel) {
            const r = resolveAnchorSpan(passage.text, sel.parts, sel.occurrence ?? 1);
            if (!r.ok) errors.push(`grammarSpans "${gs.pattern}" span [${i}]: ${r.message}`);
            else spans.push({ start: r.start, end: r.end });
          } else {
            const r = verifyIndexSpan(passage.text, sel.start, sel.end);
            if (!r.ok) errors.push(`grammarSpans "${gs.pattern}" span [${i}]: ${r.message}`);
            else spans.push({ start: r.start, end: r.end });
          }
        }
        if (spans.length && !errors.length) compiledStructures.push({ pattern: gs.pattern, spans, explanation: gs.explanation });
      }
      if (errors.length) return { ok: false, errors, warnings };
      // vocabNotes dictionary check (per-item: invalid items report, siblings proceed)
      const itemIssues: string[] = [];
      for (const vn of step.vocabNotes ?? []) {
        const dv = await dictionaryVerdict(vn.word, deps);
        if (dv.level === 'fail') errors.push(dv.message);
        else if (dv.level === 'warn') itemIssues.push(dv.message);
      }
      if (errors.length) return { ok: false, errors, warnings };
      return {
        ok: true,
        compiled: { op: 'analyze_passage', grammarStructures: compiledStructures },
        warnings: [...warnings, ...itemIssues],
      };
    }

    case 'upsert_vocab_group': {
      // (d) per-item segmentable check — valid siblings proceed
      const validItems: VocabGroupItemInput[] = [];
      const itemIssues: string[] = [];
      const itemErrors: { index: number; message: string }[] = [];
      for (const [i, item] of step.items.entries()) {
        const dv = await dictionaryVerdict(item.key, deps);
        if (dv.level === 'fail') itemErrors.push({ index: i, message: dv.message });
        else {
          validItems.push({ entityType: item.entityType, key: item.key, personalNote: item.personalNote });
          if (dv.level === 'warn') itemIssues.push(dv.message);
        }
      }
      if (itemErrors.length && validItems.length === 0) {
        return { ok: false, errors: itemErrors.map((e) => `items[${e.index}]: ${e.message}`), warnings, perItemErrors: itemErrors };
      }
      if (itemErrors.length) {
        warnings.push(`${itemErrors.length} item(s) dropped (invalid keys) — valid siblings proceed.`);
      }
      return {
        ok: true,
        compiled: { op: 'upsert_vocab_group', items: validItems, droppedCount: itemErrors.length },
        warnings: [...warnings, ...itemIssues],
      };
    }

    case 'enrich_word': {
      const dv = await dictionaryVerdict(step.word, deps);
      if (dv.level === 'fail') return { ok: false, errors: [dv.message], warnings };
      if (dv.level === 'warn') warnings.push(dv.message);
      for (const ex of step.examples ?? []) {
        if (ex.pinyin) {
          const p = pinyinParity(ex.zh, ex.pinyin);
          if (p.level === 'fail') errors.push(`example "${ex.zh.slice(0, 12)}…" ${p.message}`);
        }
      }
      if (errors.length) return { ok: false, errors, warnings };
      return { ok: true, compiled: { op: 'enrich_word' }, warnings };
    }

    default: {
      // ops without embedded Chinese payloads (link/note/node/exclusions/…)
      const opName: CompiledWritePayload['op'] = step.op;
      return { ok: true, compiled: { op: opName } as CompiledWritePayload, warnings };
    }
  }
}

/** Dictionary verdict wrapper fetching the lookups for one word. */
async function dictionaryVerdict(word: string, deps: L2Deps): Promise<HanziVerdict> {
  if (!deps.lookupWord || !deps.lookupCharMeta) {
    return { level: 'pass-note', message: `dictionary unavailable — "${word}" not checked (offline compile).` };
  }
  const hit = await deps.lookupWord(word);
  const charMeta: Record<string, unknown> = {};
  if (!hit) {
    for (const ch of [...word]) {
      if (!(ch in charMeta)) charMeta[ch] = await deps.lookupCharMeta(ch);
    }
  }
  return hanziVerdict(word, { word: hit, charMeta }, deps.candidateVocab ?? []);
}

// ---------------------------------------------------------------------------
// L3 re-export (the pipeline entry the executor calls)
// ---------------------------------------------------------------------------

export function policyGate(step: RelayWriteStep, stepIndex: number, ctx: PolicyContext): PolicyViolation[] {
  return checkWritePolicy(step, stepIndex, ctx);
}
