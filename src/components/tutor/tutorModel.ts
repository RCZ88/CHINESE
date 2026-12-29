/**
 * HANZI LAB v5.5 — AI Tutor (问师) domain model.
 *
 * The tutor is the calm zero-key flow: ONE question in, ONE compiled prompt
 * out (copy it into any free AI chat), ONE reply pasted back and rendered as
 * modular answer cards. Everything here is local and honest:
 *
 *  - `readIntent` — the transparent intent read: simple, visible keyword
 *    rules plus CJK term extraction (never a hidden "AI understands you"
 *    claim). Pinyin comes from the shared pinyin util.
 *  - `compileTutorContext` / `compileTutorPrompt` — the LEAN learner context
 *    for a single question (level, verified-vocab counts, weak dimensions,
 *    due count) plus the DO-NOT-RETEACH lines REUSED from the exclusion store
 *    (`effectiveExclusions` + `exclusionPromptLines`) and a JSON answer
 *    contract. Deliberately NOT the full Master Transfer Briefing — a
 *    one-question tutor exchange travels lean.
 *  - `parseTutorReply` — tolerant reply parsing: direct JSON.parse, then the
 *    studio's proven `extractJsonCandidate` (```json fences / prose-wrapped
 *    objects), then field aliasing (term/word/hanzi, whenToUseA/useA, …) so
 *    near-miss JSON still renders. Anything else renders as plain text.
 *  - `saveTutorNote` — a real NoteRow via the existing `createNote` helper
 *    (ulid id, audit event, tags ['tutor']). No FSRS writes, ever.
 */

import { db } from '@/lib/db/db';
import { pinyinForText } from '@/lib/pinyin/pinyin';
import { DIMENSION_LABELS, type Dimension, type NoteRow } from '@/lib/domain/types';
import { effectiveExclusions, exclusionPromptLines } from '@/lib/exclusions/store';
import { extractJsonCandidate } from '@/lib/lessons/save';
import { createNote } from '@/lib/notes/clips';

// ---------------------------------------------------------------------------
// Intent read — transparent, keyword-ruled, locally computed
// ---------------------------------------------------------------------------

export type TutorIntent =
  | 'nuance-comparison'
  | 'grammar-explanation'
  | 'pronunciation-tones'
  | 'translation'
  | 'general';

export const INTENT_LABELS: Record<TutorIntent, string> = {
  'nuance-comparison': 'nuance comparison — A vs B wording with two hanzi terms',
  'grammar-explanation': 'grammar explanation — structure / particle / word-order wording',
  'pronunciation-tones': 'pronunciation & tones — tone / pinyin / pronunciation wording',
  translation: 'translation — "how do I say" / translate wording',
  general: 'general — no specific rule matched',
};

export type IntentReadResult = {
  intent: TutorIntent;
  /** the transparent, human-readable reason shown next to the chip */
  reason: string;
  /** all CJK substrings found in the question, with pinyin */
  terms: { term: string; pinyin: string }[];
};

/** All distinct CJK substrings, bounded for display. */
export function extractChineseTerms(question: string): string[] {
  const found = question.match(/[\u4e00-\u9fff]+/g) ?? [];
  return [...new Set(found)].slice(0, 10);
}

function termsWithPinyin(terms: string[]): { term: string; pinyin: string }[] {
  return terms.map((term) => ({ term, pinyin: pinyinForText(term).join(' ') }));
}

/**
 * The intent read — simple, honest keyword rules, evaluated in this exact
 * order (the order is part of the contract shown to the learner):
 *   1. "vs"/versus/区别/difference wording + ≥2 hanzi terms → nuance-comparison
 *   2. tone / pinyin / 声调 / pronunciation wording            → pronunciation-tones
 *   3. grammar / 语法 / structure / particle wording           → grammar-explanation
 *   4. translate / how do I say / 怎么说 wording                → translation
 *   5. otherwise                                               → general
 */
export function readIntent(question: string): IntentReadResult | null {
  const q = question.trim();
  if (!q) return null; // nothing typed — NOTHING rendered (no fake data)
  const terms = termsWithPinyin(extractChineseTerms(q));

  const hasVs = /\bvs\.?\b/i.test(q) || /\bversus\b/i.test(q);
  const hasDifference = /区别|差别|不同|difference|distinguish/i.test(q);
  if ((hasVs || hasDifference) && terms.length >= 2) {
    return {
      intent: 'nuance-comparison',
      reason: 'two hanzi terms + "vs"/difference wording',
      terms,
    };
  }
  if (/tone|pinyin|声调|发音|拼音|pronunciation|pitch|accent/i.test(q)) {
    return { intent: 'pronunciation-tones', reason: 'mentions tone / pinyin / pronunciation', terms };
  }
  if (/grammar|语法|结构|句型|pattern|word order|语序|particle|助词|aspect/i.test(q)) {
    return { intent: 'grammar-explanation', reason: 'mentions grammar / structure / particles', terms };
  }
  if (/translate|translation|how do (i|you) say|怎么说|翻译|in english/i.test(q)) {
    return { intent: 'translation', reason: 'asks to translate / "how do I say"', terms };
  }
  return { intent: 'general', reason: 'no specific keyword rule matched', terms };
}

// ---------------------------------------------------------------------------
// Structured answer contract (what the compiled prompt asks for, and what the
// renderer tolerantly accepts)
// ---------------------------------------------------------------------------

export type TutorExample = { zh: string; en?: string };

export type NuanceCardData = {
  term: string;
  pinyin?: string;
  meaning?: string;
  register?: string;
  examples: TutorExample[];
};

export type ComparisonData = {
  a: string;
  b: string;
  verdict?: string;
  whenToUseA?: string;
  whenToUseB?: string;
};

export type MicroCheckData = {
  question: string;
  options: string[];
  /** correct option index, or the correct option text — undefined = reveal-only */
  answer?: number | string;
  explanation?: string;
};

export type StructuredAnswer = {
  summary?: string;
  nuance: NuanceCardData[];
  comparison?: ComparisonData;
  microChecks: MicroCheckData[];
  audioLines: string[];
};

export type ParsedAnswer =
  | { kind: 'structured'; answer: StructuredAnswer }
  | { kind: 'plain'; raw: string };

// --- tolerant field readers -------------------------------------------------

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined;
}

function normalizeExample(v: unknown): TutorExample | null {
  if (typeof v === 'string') return { zh: v };
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const zh = str(o.hanzi) ?? str(o.zh) ?? str(o.chinese) ?? str(o.sentence);
    if (!zh) return null;
    return { zh, en: str(o.translation) ?? str(o.en) };
  }
  return null;
}

function normalizeNuanceCard(v: unknown): NuanceCardData | null {
  if (typeof v === 'string') return { term: v, examples: [] };
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const term = str(o.term) ?? str(o.word) ?? str(o.hanzi);
  if (!term) return null;
  const examples = (Array.isArray(o.examples) ? o.examples : [])
    .map(normalizeExample)
    .filter((e): e is TutorExample => e !== null);
  return {
    term,
    pinyin: str(o.pinyin) ?? str(o.py),
    meaning: str(o.meaning) ?? str(o.definition),
    register: str(o.register),
    examples,
  };
}

function normalizeComparison(v: unknown): ComparisonData | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const a = str(o.a) ?? str(o.aTerm) ?? str(o.termA);
  const b = str(o.b) ?? str(o.bTerm) ?? str(o.termB);
  if (!a || !b) return null;
  return {
    a,
    b,
    verdict: str(o.verdict) ?? str(o.ruleOfThumb),
    whenToUseA: str(o.whenToUseA) ?? str(o.useA) ?? str(o.whenA),
    whenToUseB: str(o.whenToUseB) ?? str(o.useB) ?? str(o.whenB),
  };
}

function normalizeMicroCheck(v: unknown): MicroCheckData | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const question = str(o.question) ?? str(o.prompt) ?? str(o.q);
  if (!question) return null;
  const options = (Array.isArray(o.options) ? o.options : [])
    .map((opt) => (typeof opt === 'string' ? opt : String(opt)))
    .filter((opt) => opt.trim())
    .slice(0, 6);
  const answer =
    typeof o.answer === 'number'
      ? o.answer
      : typeof o.answer === 'string' && o.answer.trim()
        ? o.answer.trim()
        : undefined;
  return { question, options, answer, explanation: str(o.explanation) ?? str(o.why) };
}

/** One-level-deep unwrap: { result | answer | data: {…} } → inner object. */
function unwrapCandidate(v: unknown): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  for (const key of ['result', 'answer', 'data']) {
    if (o[key] && typeof o[key] === 'object' && !Array.isArray(o[key])) return o[key];
  }
  return v;
}

function normalizeStructuredAnswer(v: unknown): StructuredAnswer | null {
  const o = unwrapCandidate(v) as Record<string, unknown>;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const summary = str(o.summary) ?? str(o.overview);
  const nuance = (Array.isArray(o.nuance) ? o.nuance : [])
    .map(normalizeNuanceCard)
    .filter((c): c is NuanceCardData => c !== null);
  const comparison = o.comparison ? normalizeComparison(o.comparison) ?? undefined : undefined;
  const microChecks = (Array.isArray(o.microChecks) ? o.microChecks : [])
    .map(normalizeMicroCheck)
    .filter((c): c is MicroCheckData => c !== null);
  const audioLines = (Array.isArray(o.audioLines) ? o.audioLines : [])
    .map((l) => str(l))
    .filter((l): l is string => l !== undefined);
  const looksStructured = Boolean(summary || nuance.length || comparison || microChecks.length || audioLines.length);
  if (!looksStructured) return null;
  return { summary, nuance, comparison, microChecks, audioLines };
}

/**
 * Parse the pasted AI reply, tolerant of the real world: direct JSON first,
 * then the studio's fenced/prose-wrapped `extractJsonCandidate`, then field
 * aliasing. If nothing structured emerges, the text renders as plain
 * paragraphs (with Chinese-line play buttons upstream).
 */
export function parseTutorReply(text: string): ParsedAnswer | null {
  const raw = text.trim();
  if (!raw) return null;

  let candidate: unknown = null;
  try {
    candidate = JSON.parse(raw);
  } catch {
    // not direct JSON — try tolerant extraction below
  }
  if (candidate === null || candidate === undefined) {
    try {
      candidate = extractJsonCandidate(raw)?.json ?? null;
    } catch {
      candidate = null;
    }
  }
  if (candidate !== null && candidate !== undefined) {
    const structured = normalizeStructuredAnswer(candidate);
    if (structured) return { kind: 'structured', answer: structured };
  }
  return { kind: 'plain', raw };
}

/** Share of CJK characters among non-space chars (≥0.5 → treat as Chinese line). */
export function cjkRatio(line: string): number {
  const chars = line.replace(/\s/g, '');
  if (!chars.length) return 0;
  const cjk = chars.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
  return cjk / chars.length;
}

// ---------------------------------------------------------------------------
// The lean compiled prompt (zero-key Mode A)
// ---------------------------------------------------------------------------

export type TutorContextSnapshot = {
  level?: string;
  knownCount: number;
  learningCount: number;
  dueCount: number;
  weakDimensions: { dimension: string; count: number }[];
  weakSample: string[];
  exclusionLines: string[];
};

/** Most recent lesson level — the learner's effective level tag (same rule as the aibridge packets). */
async function levelFromLessons(): Promise<string | undefined> {
  try {
    const lessons = await db.lessons.toArray();
    const recent = lessons.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return recent?.level;
  } catch {
    return undefined;
  }
}

async function learnerItemStats(): Promise<{
  knownCount: number;
  learningCount: number;
  weakDimensions: { dimension: string; count: number }[];
  weakSample: string[];
}> {
  try {
    const items = await db.learnerItems.toArray();
    let knownCount = 0;
    let learningCount = 0;
    const dimCounts = new Map<string, number>();
    const weakSample: string[] = [];
    for (const item of items) {
      const s = item.dimensions.overall?.state;
      if (s === 'mastered' || s === 'familiar') knownCount += 1;
      if (s === 'learning' || s === 'dormant') {
        learningCount += 1;
        if (weakSample.length < 10) weakSample.push(item.key);
      }
      for (const [dim, rec] of Object.entries(item.dimensions)) {
        if (dim === 'overall') continue;
        if (rec.state === 'learning' || rec.state === 'dormant') {
          dimCounts.set(dim, (dimCounts.get(dim) ?? 0) + 1);
        }
      }
    }
    const weakDimensions = [...dimCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([dimension, count]) => ({
        dimension: DIMENSION_LABELS[dimension as Dimension] ?? dimension,
        count,
      }));
    return { knownCount, learningCount, weakDimensions, weakSample };
  } catch {
    return { knownCount: 0, learningCount: 0, weakDimensions: [], weakSample: [] };
  }
}

async function dueReviewCount(): Promise<number> {
  try {
    const now = new Date();
    return await db.reviewCards.filter((r) => !r.suspended && new Date(r.card.due) <= now).count();
  } catch {
    return 0;
  }
}

/**
 * The lean learner context for ONE question. The DO-NOT-RETEACH lines are
 * REUSED verbatim from the exclusion store so the tutor and every other AI
 * surface speak with one voice.
 */
export async function compileTutorContext(): Promise<TutorContextSnapshot> {
  const [level, stats, dueCount, exclusionLines] = await Promise.all([
    levelFromLessons(),
    learnerItemStats(),
    dueReviewCount(),
    (async () => {
      try {
        const state = await effectiveExclusions();
        return exclusionPromptLines(state);
      } catch {
        return ['- DO-NOT-RETEACH: exclusion state unavailable — review is permitted.'];
      }
    })(),
  ]);
  return { ...stats, level, dueCount, exclusionLines };
}

/** The JSON answer contract embedded in every compiled tutor prompt. */
export const TUTOR_ANSWER_CONTRACT = `{
  "summary": "2-3 sentence direct answer, plain language, no fluff",
  "nuance": [
    { "term": "着", "pinyin": "zhe", "meaning": "core meaning in this context", "register": "neutral", "examples": ["one natural Chinese sentence", "another sentence"] }
  ],
  "comparison": { "a": "着", "b": "过", "verdict": "one-line rule of thumb", "whenToUseA": "…", "whenToUseB": "…" },
  "microChecks": [
    { "question": "short check question", "options": ["option A", "option B", "option C"], "answer": 0, "explanation": "why, in one or two sentences" }
  ],
  "audioLines": ["one extra Chinese sentence worth hearing aloud"]
}`;

/** Assemble the full copy-out prompt: question + lean context + answer contract. */
export function compileTutorPrompt(question: string, ctx: TutorContextSnapshot): string {
  const lines: string[] = [];
  lines.push(
    'You are a calm, precise Mandarin tutor advising a HANZI LAB learner. Answer ONE question with honest, standard modern usage (default to mainland Mandarin; flag register or regional variation when it matters).',
  );
  lines.push('');
  lines.push('## THE QUESTION');
  lines.push(question.trim());
  lines.push('');
  lines.push('## LEARNER CONTEXT (local, evidence-based — never flatter, never reteach mastered material)');
  lines.push(`- Level: ${ctx.level ?? 'not yet established — assume early intermediate'}`);
  lines.push(
    `- Verified vocabulary: ${ctx.knownCount} known/familiar items, ${ctx.learningCount} in learning, ${ctx.dueCount} due for review`,
  );
  if (ctx.weakDimensions.length) {
    lines.push(`- Weakest dimensions: ${ctx.weakDimensions.map((d) => `${d.dimension} (${d.count})`).join(', ')}`);
  }
  if (ctx.weakSample.length) {
    lines.push(`- Currently weak items (weave in where natural): ${ctx.weakSample.join('、')}`);
  }
  lines.push('');
  lines.push('## DO-NOT-RETEACH');
  lines.push(...ctx.exclusionLines);
  lines.push('');
  lines.push('## ANSWER CONTRACT — reply with ONE JSON object and nothing else');
  lines.push(TUTOR_ANSWER_CONTRACT);
  lines.push('');
  lines.push(
    'Rules: "summary" is always included; include "comparison" only for A-vs-B questions; include "nuance" cards when specific terms are asked about; give 2-3 "microChecks" with "answer" as the correct option index; examples and audioLines are natural, self-contained Chinese sentences (hanzi only — no pinyin inside sentences).',
  );
  return lines.join('\n');
}

/** Rough token estimate — same heuristic as the aibridge compilers. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ---------------------------------------------------------------------------
// Session history (component state only — no new tables)
// ---------------------------------------------------------------------------

/** One rendered exchange from this session, restorable on click. */
export type TutorExchange = {
  id: string; // ulid
  question: string;
  /** the compiled prompt snapshot at ask time */
  prompt: string;
  /** the pasted answer text */
  answerRaw: string;
  askedAt: number;
};

// ---------------------------------------------------------------------------
// Save to Notes — a real NoteRow through the existing createNote helper
// ---------------------------------------------------------------------------

/**
 * Persist the exchange as a real note: ulid id + audit event via `createNote`
 * (the same path every other note-creation surface uses), title = question
 * excerpt, tags ['tutor'], body = the pasted answer text under the question.
 */
export async function saveTutorNote(question: string, answerRaw: string): Promise<NoteRow> {
  const q = question.trim() || '问师 · untitled question';
  const title = q.length > 64 ? `${q.slice(0, 64)}…` : q;
  const body = [`> 问 · ${q}`, '', answerRaw.trim()].join('\n');
  return createNote({ title, body, tags: ['tutor'] });
}
