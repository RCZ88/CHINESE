/**
 * HANZI LAB v5 — System Capability Manifest (Workstream 2).
 *
 * A crisp, machine-readable catalog of EVERYTHING HANZI LAB can execute,
 * embedded in full prompts (Mode A), the direct API (Mode B) and the MCP
 * server (Mode C tool `get_capability_manifest`). It tells the AI it has
 * FULL AUTHORITY to choose one or multiple actions in a single
 * `ai-autonomous-bundle` JSON payload: what to teach, how many lessons, how
 * they branch/connect, difficulty, exclusions, practice, exams, notes.
 *
 * The human stays in control through: selective preview checkboxes,
 * toggleable exclusions, and 1-click undo — never through mandatory forms.
 */
import type { LearnerContextPacket } from './types';

/** The actions + JSON shapes the AI may combine in ONE response. */
export const CAPABILITY_MANIFEST = `## HANZI LAB — SYSTEM CAPABILITY MANIFEST (you have FULL authority)

You are the curriculum director of HANZI LAB. Inspect the learner state below and DECIDE EVERYTHING yourself:
what to teach next, how MANY lessons (1..N), how they branch and connect, the difficulty of each lesson,
which patterns to exclude, and which practice/exams to stage. Do NOT ask the learner to pick task types,
levels, focus areas or vocabulary — that is YOUR job. The learner only steers with an optional free-text
request and reviews your proposal before it is applied (every action is individually checkable + 1-click undo).

You may combine ANY of these actions in ONE response (return a single "ai-autonomous-bundle" JSON):

1. create_lessons — Array of 1..N full lessons. Each object = a complete lesson (contract below) PLUS:
   - "refId": string — your temporary client reference for THIS lesson (e.g. "ref_1"), used by link_lessons;
   - "difficulty": "foundational" | "standard" | "challenging" | "stretch" — YOUR call, per lesson;
   - "chapterTitle"?: string, "trackId"?: string — optional placement you choose.
2. link_lessons — Array of graph edges wiring the network: { "fromRef": string, "toRef": string,
   "relationType": "prerequisite" | "continuation" | "deepens" | "contrasts" | "branch" | "related" }.
   fromRef/toRef may be a NEW refId from create_lessons in this same bundle OR an EXISTING lesson id
   from the provided lesson network topology — link onto existing nodes instead of duplicating them.
3. upsert_curriculum_nodes — Array organizing tracks/chapters/branches:
   { "id"?: string, "parentId"?: string|null, "kind": "path"|"track"|"chapter"|"section"|"milestone"|"branch",
     "title": string, "track"?: string, "order"?: number, "attachLessonRefs"?: string[] }.
4. update_exclusions — Array proposing do-not-reteach changes with a reason:
   { "action": "add" | "remove", "key": string, "kind": "word" | "grammar" | "topic", "reason"?: string }.
   e.g. add with reason "Demonstrated mastery across 3 lessons", or remove when you want to re-teach something.
5. create_practice — Array of targeted drills: { "refId"?: string, "title": string,
   "drill": "tones" | "cloze" | "mistakes" | "writing", "focus"?: string[], "note"?: string,
   "exercises"?: [<exercise objects>] }.
6. create_exam — Array of dynamic checkpoint exams (shape below).
7. create_notes_or_groups — Array: { "kind": "note" | "group", "title": string, "body"?: string,
   "items"?: string[], "lessonRef"?: string }.
8. set_recommended_next — Array of lesson ids or new refIds the dashboard should highlight next.
9. request_more_context — Multi-step agentic loop: instead of (or before) generating, ask for more local
   data: { "fetch": "fetch_lesson_details" | "fetch_weak_attempts" | "fetch_dictionary_entries" |
   "fetch_notes_by_tag" | "fetch_hsk_gaps", "lessonIds"?: string[], "words"?: string[], "tags"?: string[],
   "why"?: string }. HANZI LAB answers from the local database; you then return the full bundle.

DESIGN RULES:
- Difficulty and progression are YOURS to decide: choose per-lesson tiers that fit the learner state,
  design sensible progression, and handle multiple lessons at once (branch, sequence, contrast).
- Respect the DO-NOT-RETEACH list (unless it is explicitly OFF, in which case review is permitted).
- Link lessons you create onto EXISTING network nodes (prerequisite/continuation/deepens) instead of
  building isolated islands; use "branch" edges for elective/fork paths.
- Multiple lessons in one bundle are applied together and undoable together.`;

/** The strict JSON contract of the bundle response. */
export function bundleJsonContract(): string {
  return `${CAPABILITY_MANIFEST}

## OUTPUT CONTRACT — return ONLY one JSON object (an "ai-autonomous-bundle")

{
  "bundleVersion": 1,
  "rationale": string (why you chose this exact next step for THIS learner),
  "create_lessons": [ { "refId": string, "title": string, "level": string, "objectives": string[],
      "prerequisites": string[], "targetVocab": [ { "word": string, "pinyin": string, "meaning": string } ],
      "grammarRefs": string[], "blocks": [ <full lesson blocks — see the LESSON SUB-CONTRACT> ],
      "difficulty": "foundational"|"standard"|"challenging"|"stretch",
      "chapterTitle"?: string, "trackId"?: string } ],
  "link_lessons": [ { "fromRef": string, "toRef": string,
      "relationType": "prerequisite"|"continuation"|"deepens"|"contrasts"|"branch"|"related", "note"?: string } ],
  "upsert_curriculum_nodes": [ { "id"?: string, "parentId"?: string|null,
      "kind": "path"|"track"|"chapter"|"section"|"milestone"|"branch", "title": string,
      "track"?: string, "order"?: number, "attachLessonRefs"?: string[] } ],
  "update_exclusions": [ { "action": "add"|"remove", "key": string, "kind": "word"|"grammar"|"topic", "reason"?: string } ],
  "create_practice": [ { "refId"?: string, "title": string, "drill": "tones"|"cloze"|"mistakes"|"writing",
      "focus"?: string[], "note"?: string, "exercises"?: [ { "kind": "mcq"|"cloze"|"sentence-order"|"translation"|"grammar-correction"|"free-writing"|"listening"|"speaking", "id": string, "prompt": string, "explanation": string, "dimension": string, ...kind-specific fields } ] } ],
  "create_exam": [ { "title": string, "blueprint": "hsk-mock"|"weakness-checkpoint"|"module-checkpoint",
      "hskTrack": "2"|"3"|"26", "level": number, "pinyinRule": "full"|"reading-only"|"writing-blanks-only"|"none",
      "timeLimitMinutes": number, "items": [ { "kind": "mcq"|"cloze"|"sentence-order"|"listening"|"translation"|"grammar-correction",
      "id": string, "section": "listening"|"reading"|"writing"|"tones", "prompt": string, "answer": string,
      "explanation": string, "dimension": string, "options"?: string[], "accepted"?: string[] } ] } ],
  "create_notes_or_groups": [ { "kind": "note"|"group", "title": string, "body"?: string, "items"?: string[], "lessonRef"?: string } ],
  "set_recommended_next": [ string ],
  "request_more_context": [ { "fetch": "fetch_lesson_details"|"fetch_weak_attempts"|"fetch_dictionary_entries"|"fetch_notes_by_tag"|"fetch_hsk_gaps",
      "lessonIds"?: string[], "words"?: string[], "tags"?: string[], "why"?: string } ]
}

LESSON SUB-CONTRACT — every lesson in create_lessons must be a complete structure-first lesson:
{ "schemaVersion": 1, "title": string, "level": string, "objectives": string[], "prerequisites": string[],
  "targetVocab": [ { "word": string, "pinyin": string, "meaning": string } ] (4-8 items),
  "grammarRefs": string[] (1-3 reusable structures), "blocks": [ ... ] } with blocks covering the six
  mandatory sections: core intuition FIRST, a color-codable formula, span-annotated examples, a
  ❌/✅ contrast, a dialogue or mini-passage, and active production exercises (mcq / cloze
  sentence-answer translation / sentence-order / grammar-correction / free-writing). 100% novel
  sentences — never reuse prior artifacts. "id" / "source" / "createdAt" / "updatedAt" are OPTIONAL
  on bundle lessons — the app assigns fresh ones on save; your "refId" is the only identity you need.

ALL keys except "bundleVersion" are optional — include only the actions you choose. Return ONLY the JSON object.`;
}

/**
 * Compile the FULL autonomous prompt (Tier 2 / fresh chat): capability
 * manifest + learner context + network topology + output contract.
 */
export function compileFullAutonomyPrompt(opts: {
  context: LearnerContextPacket;
  networkTopology?: string;
  userRequest?: string;
}): { prompt: string; estimatedTokens: number } {
  const lines: string[] = [];
  // NOTE: do NOT prepend CAPABILITY_MANIFEST here — bundleJsonContract() at
  // the end already embeds it verbatim right above the OUTPUT CONTRACT, so a
  // second copy would duplicate ~2K tokens in every full prompt.
  lines.push('You are talking to HANZI LAB — a local-first Chinese-learning workstation. The full capability manifest + JSON contract follow at the end of this prompt; read them before deciding.');
  lines.push('');
  lines.push('## LEARNER CONTEXT');
  if (opts.context.level) lines.push(`- Level: ${opts.context.level}`);
  if (opts.context.hskReadiness) lines.push(`- HSK readiness: ${opts.context.hskReadiness}`);
  if (opts.context.knownVocab?.length) {
    lines.push(`- Known vocabulary (state): ${opts.context.knownVocab.slice(0, 150).map((v) => `${v.word}${v.state ? `[${v.state}]` : ''}`).join('、')}`);
  }
  if (opts.context.weakItems?.length) {
    lines.push(`- Weak items (prioritize): ${opts.context.weakItems.slice(0, 24).map((w) => `${w.word}(${w.dimension}:${w.state})`).join('、')}`);
  }
  if (opts.context.recentMistakes?.length) {
    lines.push(`- Recent mistakes: ${opts.context.recentMistakes.slice(0, 10).map((m) => `Q:${m.prompt} → ${m.response} (expected: ${m.expected})`).join(' | ')}`);
  }
  if (opts.context.masteredGrammar?.length) {
    lines.push(`- DO-NOT-RETEACH exclusions: ${opts.context.masteredGrammar.slice(0, 60).join('、')}`);
  }
  if (opts.context.priorLessonSummaries?.length) {
    lines.push('- Existing lessons (DO NOT duplicate; link onto them by id):');
    for (const p of opts.context.priorLessonSummaries.slice(0, 12)) {
      lines.push(`  · ${p.title} — targets: ${p.targets.slice(0, 10).join('、')}`);
    }
  }
  if (opts.networkTopology) {
    lines.push('');
    lines.push('## CURRENT LESSON NETWORK TOPOLOGY (ids + completion + edges)');
    lines.push(opts.networkTopology);
  }
  lines.push('');
  lines.push('## THE LEARNER REQUEST (optional — when empty, you decide everything)');
  lines.push(opts.userRequest?.trim() || 'Choose my next optimal step/lessons and return an Autonomous Bundle JSON.');
  lines.push('');
  lines.push(bundleJsonContract());
  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: Math.ceil(prompt.length / 4) };
}

/**
 * Compile the LEAN continuation prompt (Tier 1): the active AI chat already
 * has the instructions, contract and learner profile — send ONLY the delta.
 */
export function compileLeanAutonomyPrompt(opts: {
  userRequest?: string;
  deltaLines: string[];
  networkDelta?: string;
}): { prompt: string; estimatedTokens: number } {
  const lines: string[] = [];
  lines.push('Continuing our HANZI LAB session — you already have the system instructions, the ai-autonomous-bundle JSON contract, and my learner profile.');
  lines.push('');
  lines.push('## STATE DELTA SINCE LAST SYNC');
  if (opts.deltaLines.length) lines.push(...opts.deltaLines);
  else lines.push('- No state changes since last sync.');
  if (opts.networkDelta) {
    lines.push('');
    lines.push('## NETWORK CHANGES');
    lines.push(opts.networkDelta);
  }
  lines.push('');
  lines.push('## REQUEST');
  lines.push(opts.userRequest?.trim() || 'Choose my next optimal step/lessons and return an Autonomous Bundle JSON.');
  lines.push('');
  lines.push('Reminder: return a valid ai-autonomous-bundle JSON matching our established contract (root keys create_lessons / link_lessons / update_exclusions / …). Return ONLY the JSON.');
  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: Math.ceil(prompt.length / 4) };
}
