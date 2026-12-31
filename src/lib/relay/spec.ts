/**
 * Copy AI Spec manifest (V5.8 §1.9) — the complete, self-contained brief an
 * external AI chat needs to drive HANZI LAB: every route and what it does,
 * the Round-by-Round Relay workflow, and copy-paste-valid hanzi.plan.v1
 * JSON payload examples for all five ops.
 *
 * buildSpecManifest() → structured object (GET /api/relay, tests)
 * buildSpecText()      → the markdown text the modal copies to the clipboard
 */
import { ALL_ROUTES, wingOf } from '@/lib/nav/wings';

const PAGE_DOCS: Record<string, { what: string; where: string }> = {
  '/': { what: 'Adaptive command center: due counts, next-action recommendation, skill matrix, activity ledger', where: 'Daily' },
  '/atlas': { what: '2.5D wings hub — the four regional courtyards; pin/unpin top-bar shortcuts from the route rows', where: 'Daily' },
  '/review': { what: 'FSRS-6 spaced repetition: spoiler-free blind fronts, five exercise kinds, 1–4 rating', where: 'Daily' },
  '/tutor': { what: 'Conversational AI tutor (plans → staged changesets, nothing auto-applied)', where: 'Daily' },
  '/learn': { what: 'Curriculum + lesson studio: library, network graph, runner with sections/blocks/exercises', where: 'Workbench' },
  '/reader': { what: 'Annotated reader: ruby pinyin, learner-state coloring, boundary editing, AI passage analysis', where: 'Workbench' },
  '/dictionary': { what: 'CC-CEDICT multi-word dictionary + character lab (radicals, strokes, constellations)', where: 'Workbench' },
  '/notes': { what: 'Notes & knowledge ingestion: sections, vocab groups, extraction ledger', where: 'Workbench' },
  '/context': { what: 'Context management: knowledge inspector, import/export packs, event history', where: 'Workbench' },
  '/practice': { what: 'Targeted practice sessions built from weak dimensions', where: 'Practice' },
  '/handwriting': { what: 'Handwriting lab: guided strokes, free draw with recognition scoring, quiz', where: 'Practice' },
  '/handwriting/ocr': { what: 'Photo OCR: capture/extract hanzi from photos into tracked items', where: 'Practice' },
  '/speaking': { what: 'Speaking & tone studio: sentence drills, tone-pair practice, recording', where: 'Practice' },
  '/exams': { what: 'Exams & certificates: dynamic blueprints, integrity runs, verification hashes', where: 'Practice' },
  '/progress': { what: 'Progress observatory: auditable learner model, effectiveness, exclusions', where: 'System' },
  '/settings': { what: 'Settings: providers, data packs, FSRS knobs, preferences (motion, pinyin, tour)', where: 'System' },
};

export type SpecManifest = {
  app: string;
  version: string;
  routes: { href: string; label: string; zh: string; wing: string; what: string }[];
  relay: {
    endpoint: string;
    auth: string;
    workflow: string;
    ops: string[];
    schema: string;
    examples: { op: string; json: string }[];
  };
  principles: string[];
};


const ROUTE_WHAT: Record<string, string> = {
  '/': 'The daily dashboard — due counts, next best action, skill matrix',
  '/atlas': 'The four-wing Courtyard Atlas navigation home (pin/unpin shortcuts)',
  '/review': 'FSRS spaced repetition session (blind front, zero spoilers)',
  '/tutor': 'Ask the AI tutor anything — intent reading → plan → surface',
  '/learn': 'The Lesson Network 经络课图 — graph, skill tree, lesson database',
  '/reader': 'Intelligent reader with per-word inspector and pinyin modes',
  '/dictionary': 'Dictionary & Character Lab — search, constellations, inspectors',
  '/notes': 'Master notes board with OCR/PDF ingestion',
  '/context': 'Context studio — knowledge, import/export, history',
  '/practice': 'Targeted drills seeded from real learner evidence',
  '/handwriting': 'Handwriting practice lab (free draw + guided strokes)',
  '/handwriting/ocr': 'Photo OCR — recognize printed/handwritten Chinese',
  '/speaking': 'Speaking & tone studio with mic recovery',
  '/exams': 'Dynamic exams & certificate studio',
  '/progress': 'Auditable learner model — matrix, overrides, analytics',
  '/settings': 'Settings, providers & data sovereignty',
};

export function buildSpecManifest(): SpecManifest {
  const routes = ALL_ROUTES.map((r) => ({
    href: r.href,
    label: r.label,
    zh: r.zh,
    wing: wingOf(r.id)?.en ?? 'HANZI LAB',
    what: ROUTE_WHAT[r.href] ?? `Open the ${r.label} workspace`,
  }));

  const examples = [
    {
      op: 'query_lessons (READ)',
      json: JSON.stringify(
        {
          schema: 'hanzi.plan.v1',
          version: 1,
          goal: 'See what lessons exist, then plan a reading passage.',
          rounds: [
            {
              round: 1,
              mode: 'READ',
              ops: [{ op: 'query_lessons', filter: { level: 'HSK 3', limit: 20 } }],
            },
          ],
        },
        null,
        2,
      ),
    },
    {
      op: 'create_passage (WRITE)',
      json: JSON.stringify(
        {
          schema: 'hanzi.plan.v1',
          version: 1,
          goal: 'Give the learner a short HSK-3 reading passage.',
          rounds: [
            {
              round: 1,
              mode: 'WRITE',
              ops: [
                {
                  op: 'create_passage',
                  title: '人工智能与坚持',
                  text: '虽然人工智能发展得很快，但是我们仍然坚持每天学习中文。',
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
    },
    {
      op: 'create_lesson (WRITE)',
      json: JSON.stringify(
        {
          schema: 'hanzi.plan.v1',
          version: 1,
          goal: 'Stage a lesson on the continuous-state 着 particle.',
          rounds: [
            {
              round: 1,
              mode: 'WRITE',
              ops: [
                {
                  op: 'create_lesson',
                  lesson: {
                    title: '持续状态「着」',
                    schemaVersion: 1,
                    targetVocab: [{ s: '亮', py: 'liàng' }],
                    blocks: [
                      {
                        type: 'examples',
                        intro: 'Continuous state with 着',
                        items: [{ zh: '门开着，灯也亮着。', en: 'The door is open and the lamp is lit.' }],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
    },
    {
      op: 'link_lessons (WRITE)',
      json: JSON.stringify(
        {
          schema: 'hanzi.plan.v1',
          version: 1,
          goal: 'Connect the 着 lesson to its prerequisite.',
          rounds: [
            {
              round: 1,
              mode: 'WRITE',
              ops: [
                {
                  op: 'link_lessons',
                  fromLessonId: 'lesson-le-01',
                  toLessonId: 'lesson-zhe-01',
                  relation: 'prerequisite',
                  note: '了 (change of state) before 着 (continuous state)',
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
    },
    {
      op: 'ask_human (STOP)',
      json: JSON.stringify(
        {
          schema: 'hanzi.plan.v1',
          version: 1,
          goal: 'Need the learner preference before writing a lesson.',
          rounds: [
            {
              round: 1,
              mode: 'STOP',
              ops: [
                {
                  op: 'ask_human',
                  question: 'Do you want the 着 lesson with pinyin on every word, or only on new words?',
                  context: 'Your reader history shows ruby pinyin set to "learning only".',
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
    },
  ];

  return {
    app: 'HANZI LAB',
    version: '5.8',
    routes,
    relay: {
      endpoint: 'POST /api/relay  (GET /api/relay returns this manifest)',
      auth: 'Authorization: Bearer <token> — token file: .mcp-store/token.txt (auto-created on first boot). Same scoped token as /api/mcp.',
      workflow: 'Round-by-round: READ returns data in the HTTP response · WRITE stages a changeset the human must inspect and approve in the AI Bridge · STOP (or ask_human) hands control back to the human. Nothing is ever auto-applied.',
      ops: ['query_lessons', 'create_passage', 'create_lesson', 'link_lessons', 'ask_human'],
      schema: 'hanzi.plan.v1 (see examples)',
      examples,
    },
    principles: [
      'Two-phase commit only: WRITE ops queue a changeset; the user Inspects → Approves & Applies (1-click undo ledger).',
      'Privacy: reads are served from the locally pushed snapshot; no learner data leaves the machine except through your own chat.',
      'Relay lesson artifacts are validated against the same zod lesson schema the app uses (reject = 422 with issue paths).',
      'One plan per POST; max 20 rounds, max 12 ops per round, 30 requests per minute.',
    ],
  };
}

/** The markdown text the modal's Copy Manifest button puts on the clipboard. */
export function buildSpecText(): string {
  const m = buildSpecManifest();
  const lines: string[] = [];
  lines.push(`# ${m.app} ${m.version} — AI Spec & Relay Manifest`);
  lines.push('');
  lines.push('## Routes');
  for (const r of m.routes) {
    lines.push(`- ${r.href} — ${r.label} (${r.zh}) · wing: ${r.wing}${r.what ? ` — ${r.what}` : ''}`);
  }
  lines.push('');
  lines.push('## Round-by-Round Relay workflow (READ → WRITE → STOP)');
  lines.push(`- Endpoint: ${m.relay.endpoint}`);
  lines.push(`- Auth: ${m.relay.auth}`);
  lines.push(`- ${m.relay.workflow}`);
  lines.push(`- Ops: ${m.relay.ops.join(', ')}`);
  lines.push('');
  lines.push('## Principles');
  for (const p of m.principles) lines.push(`- ${p}`);
  lines.push('');
  lines.push('## Valid hanzi.plan.v1 payloads');
  for (const ex of m.relay.examples) {
    lines.push('');
    lines.push(`### ${ex.op}`);
    lines.push('```json');
    lines.push(ex.json);
    lines.push('```');
  }
  lines.push('');
  lines.push('Send one plan per POST to /api/relay with the bearer token; read the per-op results and adapt your next round.');
  return lines.join('\n');
}
