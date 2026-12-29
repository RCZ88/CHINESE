import { NextResponse } from 'next/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { CAPABILITY_MANIFEST } from '@/lib/aibridge/manifest';
import { autonomousBundleSchema } from '@/lib/aibridge/bundle-schema';
// V5 relay loop transports — 3 registry-backed tools (get_op_registry /
// run_relay_plan / get_relay_session). All Node-safe: the McpBridgeStore
// reads an injected plain snapshot; writes only STAGE through the queue.
import { opJsonSchemas, opListSummary } from '@/lib/relay/registry';
import { validatePlanInput } from '@/lib/relay/compiler';
import { executeRelayPlan } from '@/lib/relay/executor';
import { McpBridgeStore, type RelaySnapshot, type RelayStageFn } from '@/lib/relay/store';
import { RELAY_REPORT_CAP_DEFAULT, sessionHistoryLines } from '@/lib/relay/report';
import { isRecord } from '@/lib/relay/contracts';

/**
 * AIBridge Mode C — MCP server (expansion §1.1.C, §1.2.4).
 *
 * Streamable HTTP transport on POST /api/mcp. Guardrails are enforced here:
 *  - Origin header validation (403 on cross-origin — DNS rebinding defense)
 *  - Scoped bearer token (auto-generated locally, required on requests)
 *  - Per-minute rate limiting
 *  - Read-only tools + stage_* tools that ONLY queue changesets — never apply
 *  - Credentials redacted from every tool response
 *
 * Local stdio hosting guidance (Claude Desktop etc.) ships in README-MCP.md:
 * run `npm run mcp:stdio` for the loopback stdio variant.
 */

const STORE_DIR = join(process.cwd(), '.mcp-store');
const QUEUE_FILE = join(STORE_DIR, 'queue.json');
const SNAPSHOT_FILE = join(STORE_DIR, 'snapshot.json');
const TOKEN_FILE = join(STORE_DIR, 'token.txt');

const ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'null', // some MCP clients send Origin: null from file:// contexts
]);

async function ensureStore() {
  await mkdir(STORE_DIR, { recursive: true });
}

async function readJson(file: string, fallback: unknown): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await ensureStore();
  await writeFile(file, JSON.stringify(data), 'utf8');
}

/** Locally generated scoped bearer token (auto-created on first boot). */
async function getOrCreateToken(): Promise<string> {
  await ensureStore();
  try {
    return (await readFile(TOKEN_FILE, 'utf8')).trim();
  } catch {
    const token = createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 32);
    await writeFile(TOKEN_FILE, token, 'utf8');
    return token;
  }
}

// per-minute rate limiter (per token)
const rateBuckets = new Map<string, { minute: number; count: number }>();
const RATE_LIMIT_PER_MIN = 60;

function rateLimited(token: string): boolean {
  const nowMinute = Math.floor(Date.now() / 60000);
  const b = rateBuckets.get(token);
  if (!b || b.minute !== nowMinute) {
    rateBuckets.set(token, { minute: nowMinute, count: 1 });
    return false;
  }
  b.count += 1;
  return b.count > RATE_LIMIT_PER_MIN;
}

function redact<T>(value: T): T {
  // MCP tool responses must never echo credentials
  const json = JSON.stringify(value)?.replace(/(sk-[A-Za-z0-9_-]{6,})|(Bearer\s+[\w.-]+)/g, '[REDACTED]');
  return JSON.parse(json) as T;
}

// (stateless — no shared instance; a fresh server+transport is built per request)

async function buildServer(): Promise<McpServer> {
  const server = new McpServer(
    { name: 'hanzi-lab', version: '1.1.0' },
    { capabilities: { resources: {}, tools: {} } },
  );

  // ------------------------- read-only resources/tools -------------------------
  server.tool(
    'get_learner_context_packet',
    'Versioned learner context: level, weak items, mistakes, textbook citations (from the last client snapshot)',
    {},
    async () => {
      const snap = (await readJson(SNAPSHOT_FILE, {})) as Record<string, unknown>;
      return { content: [{ type: 'text', text: redact(JSON.stringify(snap.context ?? snap, null, 2)) }] };
    },
  );

  server.tool(
    'search_dictionary',
    'Search the local CC-CEDICT dictionary (hanzi/pinyin/english)',
    { query: z.string().describe('search query'), limit: z.number().optional().default(10) },
    async ({ query, limit }) => {
      const dict = (await readJson(join(process.cwd(), 'public', 'data', 'dictionary.json'), { entries: [] })) as {
        entries: { s: string; t?: string; r: { p: string; d: string[] }[]; f?: number }[];
      };
      const q = query.toLowerCase();
      const hits = dict.entries
        .filter((e) => e.s.includes(query) || e.r.some((r) => r.p.replace(/\s|\d/g, '').includes(q.replace(/\s|\d/g, '')) || r.d.some((d) => d.toLowerCase().includes(q))))
        .sort((a, b) => (b.f ?? 0) - (a.f ?? 0))
        .slice(0, limit);
      const out = hits.map((h) => ({ word: h.s, pinyin: h.r[0]?.p, definitions: h.r[0]?.d.slice(0, 3), freqPerMillion: h.f }));
      return { content: [{ type: 'text', text: redact(JSON.stringify(out, null, 2)) }] };
    },
  );

  server.tool(
    'get_due_reviews_summary',
    'FSRS due-review summary by track (from the last client snapshot)',
    {},
    async () => {
      const snap = (await readJson(SNAPSHOT_FILE, {})) as Record<string, unknown>;
      return { content: [{ type: 'text', text: redact(JSON.stringify(snap.due ?? {}, null, 2)) }] };
    },
  );

  server.tool(
    'get_textbook_references',
    'Indexed private textbooks + chapter/page references (from the last client snapshot)',
    {},
    async () => {
      const snap = (await readJson(SNAPSHOT_FILE, {})) as Record<string, unknown>;
      return { content: [{ type: 'text', text: redact(JSON.stringify(snap.textbooks ?? [], null, 2)) }] };
    },
  );

  server.tool(
    'get_prior_exam_fingerprints',
    'Verification hashes of completed exams — used to force 100% novel item generation',
    {},
    async () => {
      const snap = (await readJson(SNAPSHOT_FILE, {})) as Record<string, unknown>;
      return { content: [{ type: 'text', text: redact(JSON.stringify(snap.priorExamFingerprints ?? [], null, 2)) }] };
    },
  );

  server.tool(
    'get_effectiveness_metrics',
    'Learning effectiveness snapshot (memory ROI, fatigue, modality balance)',
    {},
    async () => {
      const snap = (await readJson(SNAPSHOT_FILE, {})) as Record<string, unknown>;
      return { content: [{ type: 'text', text: redact(JSON.stringify(snap.effectiveness ?? {}, null, 2)) }] };
    },
  );

  server.tool(
    'get_capability_manifest',
    'The full HANZI LAB system capability manifest — every action you may combine in ONE ai-autonomous-bundle JSON (lessons, links, curriculum nodes, exclusions, practice, exams, notes, recommended-next, context requests)',
    {},
    async () => {
      const text = `${CAPABILITY_MANIFEST}

NOTE: stage your complete bundle with the stage_autonomous_bundle tool — it queues the whole multi-action proposal for user review (per-action checkboxes + 1-click undo), never applies directly.`;
      return { content: [{ type: 'text', text: redact(text) }] };
    },
  );

  server.tool(
    'search_notes',
    'Search learner note titles/tags (bodies stay private; only titles+tags snapshot)',
    { query: z.string() },
    async ({ query }) => {
      const snap = (await readJson(SNAPSHOT_FILE, {})) as { notes?: { title: string; tags: string[] }[] };
      const q = query.toLowerCase();
      const hits = (snap.notes ?? []).filter((n) => n.title.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q)));
      return { content: [{ type: 'text', text: redact(JSON.stringify(hits, null, 2)) }] };
    },
  );

  // ------------------------- staged write tools (never apply) -------------------------
  const stageTool = (
    name: string,
    description: string,
    artifactSchema: Record<string, z.ZodTypeAny>,
    task: string,
  ) => {
    server.tool(
      name,
      `${description} — stages a changeset for user approval in HANZI LAB (never applies directly)`,
      artifactSchema,
      async (args) => {
        const queue = (await readJson(QUEUE_FILE, [])) as { task: string; artifact: unknown; stagedAt: number }[];
        const entry = {
          id: createHash('sha256').update(JSON.stringify(args) + Date.now()).digest('hex').slice(0, 12),
          task,
          artifact: args,
          stagedAt: Date.now(),
          stagedBy: 'mcp',
        };
        queue.push(entry);
        await writeJson(QUEUE_FILE, queue);
        return {
          content: [
            {
              type: 'text',
              text: redact(
                `Staged ${task} changeset ${entry.id} into the pending-review queue. The HANZI LAB UI will badge it for Inspect Diff → Approve & Apply / Reject. Nothing has been applied yet.`,
              ),
            },
          ],
        };
      },
    );
  };

  stageTool('stage_generated_lesson', 'Stage a generated lesson', { lesson: z.record(z.string(), z.unknown()) }, 'lesson');
  stageTool('stage_dynamic_exam', 'Stage a dynamic exam', { exam: z.record(z.string(), z.unknown()) }, 'dynamic-exam');
  stageTool('stage_curriculum_grouping', 'Stage a curriculum module grouping', { grouping: z.record(z.string(), z.unknown()) }, 'curriculum-grouping');
  stageTool('stage_exercise_feedback', 'Stage exercise/paragraph feedback', { feedback: z.record(z.string(), z.unknown()) }, 'exercise-feedback');
  stageTool('stage_note_extractions', 'Stage note/textbook extractions', { extractions: z.record(z.string(), z.unknown()) }, 'note-extractions');

  // v5 WS-2: the AUTONOMOUS bundle tool — validate the full multi-action
  // bundle server-side against the ai-autonomous-bundle contract, then queue
  // it under task 'autonomous-bundle' (the client applies it with the user's
  // per-action checkbox selection). Schema failures return the issue list so
  // the calling agent can repair its own JSON.
  server.tool(
    'stage_autonomous_bundle',
    'Stage a complete autonomous bundle (create_lessons + link_lessons + update_exclusions + create_practice + create_exam + create_notes_or_groups + set_recommended_next + request_more_context) — validated against the ai-autonomous-bundle contract and queued for user review (never applied directly)',
    { bundle: z.record(z.string(), z.unknown()) },
    async ({ bundle }) => {
      const parsed = autonomousBundleSchema.safeParse(bundle);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
        return {
          content: [
            {
              type: 'text',
              text: redact(
                `The bundle failed ai-autonomous-bundle validation (${issues.length} issue(s)) — nothing was staged. Repair your JSON and call stage_autonomous_bundle again:\n${issues
                  .slice(0, 20)
                  .map((i) => `- ${i}`)
                  .join('\n')}`,
              ),
            },
          ],
        };
      }
      const queue = (await readJson(QUEUE_FILE, [])) as { task: string; artifact: unknown; stagedAt: number }[];
      const entry = {
        id: createHash('sha256').update(JSON.stringify(bundle) + Date.now()).digest('hex').slice(0, 12),
        task: 'autonomous-bundle',
        artifact: parsed.data,
        stagedAt: Date.now(),
        stagedBy: 'mcp',
      };
      queue.push(entry);
      await writeJson(QUEUE_FILE, queue);
      const counts = [
        parsed.data.create_lessons?.length ?? 0,
        parsed.data.link_lessons?.length ?? 0,
        parsed.data.update_exclusions?.length ?? 0,
        parsed.data.create_practice?.length ?? 0,
        parsed.data.create_exam?.length ?? 0,
        parsed.data.create_notes_or_groups?.length ?? 0,
      ];
      return {
        content: [
          {
            type: 'text',
            text: redact(
              `Staged autonomous-bundle changeset ${entry.id} into the pending-review queue (${counts[0]} lesson(s), ${counts[1]} link(s), ${counts[2]} exclusion update(s), ${counts[3]} practice drill(s), ${counts[4]} exam(s), ${counts[5]} note(s)/group(s)). The HANZI LAB AI Copilot will show every action with an individual checkbox before anything is applied — and the whole set is 1-click undoable. Nothing has been applied yet.`,
            ),
          },
        ],
      };
    },
  );

  // ------------------------- V5 relay loop tools (registry-backed) -------------------------

  /**
   * The staged-write pump for relay rounds. McpBridgeStore.commitAtomic hands
   * the compiled write set here; it lands in the SAME pending-review queue
   * every other stage_* tool uses (task 'autonomous-bundle', stagedBy
   * 'mcp-relay'). How staged writes reach the browser: the AppShell pump
   * polls GET /api/mcp/staged (drain-on-read) and stages each artifact into
   * db.stagedChangesets via stageValidated — the drawer badges it, and ONLY
   * a human Approve & Apply touches any table (1-click undoable).
   */
  const relayStageFn: RelayStageFn = async (_task, artifactJson, _transport, meta) => {
    const queue = (await readJson(QUEUE_FILE, [])) as unknown[];
    queue.push({
      id: createHash('sha256').update(JSON.stringify(artifactJson) + Date.now()).digest('hex').slice(0, 12),
      task: 'autonomous-bundle',
      artifact: artifactJson,
      stagedAt: Date.now(),
      stagedBy: meta?.stagedBy ?? 'mcp-relay',
    });
    await writeJson(QUEUE_FILE, queue);
    return { ok: true, issues: [] };
  };

  /**
   * McpBridgeStore + the ONE override the relay executor needs on Node: rounds
   * that do not commit (read-only, or staged/always-pause rounds) still call
   * putRelaySession — Node cannot write IndexedDB, so the session row is a
   * documented MCP limit (the browser's aiRelaySessions stays the source of
   * truth; it re-syncs on the next snapshot push). Committing rounds ride the
   * stageFn above instead and never hit this method.
   */
  class McpRelayStore extends McpBridgeStore {
    async putRelaySession(): Promise<void> {
      // documented no-op — see note above
      await Promise.resolve();
    }
  }

  /** The relay snapshot the browser pushed under snapshot.json's `relay` key. */
  async function readRelaySnapshot(): Promise<{ snapshot: RelaySnapshot; synced: boolean }> {
    const snap = (await readJson(SNAPSHOT_FILE, {})) as Record<string, unknown>;
    const relay = isRecord(snap) && isRecord(snap.relay) ? (snap.relay as unknown as RelaySnapshot) : {};
    return { snapshot: relay, synced: isRecord(snap) && isRecord(snap.relay) };
  }

  server.tool(
    'get_op_registry',
    'The HANZI LAB relay op registry — all 31 ops (flow / read / write / stop) with one-line summaries and risk levels, plus the round rules. Call again with {"op":"<name>"} to fetch that single op JSON Schema on demand (the full schema dump is intentionally NOT returned in one piece).',
    { op: z.string().optional() },
    async ({ op }) => {
      const schemas = opJsonSchemas();
      if (op) {
        const schema = schemas[op];
        if (!schema) {
          return { content: [{ type: 'text', text: redact(`Unknown op "${op}". Known ops: ${Object.keys(schemas).join(', ')}.`) }] };
        }
        return { content: [{ type: 'text', text: redact(JSON.stringify(schema, null, 2)) }] };
      }
      return {
        content: [
          {
            type: 'text',
            text: redact(
              `${opListSummary()}\n\nPER-OP JSON SCHEMAS: call again with {"op":"<name>"} to fetch exactly one op schema. Round rules: read before write; stop ops are ask_human/fixbatch only; steps are strictly validated (unknown keys fail).`,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    'run_relay_plan',
    'Validate and execute a hanzi.plan.v1 relay plan against the last synced local snapshot. READ ops run live; WRITE ops compile and STAGE into the browser pending-review queue (a human approves before anything applies — never applied directly). Returns the hanzi.report.v1 round report, compressed to the 12,000-char cap.',
    { plan: z.record(z.string(), z.unknown()) },
    async ({ plan }) => {
      const l0 = validatePlanInput(plan);
      if (!l0.ok) {
        return {
          content: [
            {
              type: 'text',
              text: redact(
                `The plan failed hanzi.plan.v1 validation (L0) — nothing ran. Repair your JSON and call again:\n${l0.details
                  .map((d) => `- ${d}`)
                  .join('\n')}\n${l0.prettified.split('\n').slice(0, 8).join('\n')}`,
              ),
            },
          ],
        };
      }
      const { snapshot, synced } = await readRelaySnapshot();
      const store = new McpRelayStore(snapshot, relayStageFn, { stagedBy: 'mcp:run_relay_plan' });
      try {
        // fastRelay: every compiled write round stages ATOMICALLY through the
        // injected stageFn (the McpBridgeStore commit path); always-pause ops
        // (archive_lesson / replace updates) still come back waiting-human.
        const outcome = await executeRelayPlan({ plan: l0.plan }, store, {
          transport: 'mcp',
          fastRelay: true,
          reportCap: RELAY_REPORT_CAP_DEFAULT,
        });
        const notes: string[] = [];
        if (!synced) {
          notes.push(
            'NOTE: no relay snapshot is synced — READs above ran against an EMPTY snapshot. Open the Relay tab (AI Copilot drawer) in HANZI LAB so the browser pushes one, then re-run the plan.',
          );
        }
        if (outcome.writeCount > 0) {
          notes.push(
            ` ${outcome.writeCount} write(s) STAGED into the pending-review queue — the browser applies them only after human approval (1-click undoable).`,
          );
        } else if (outcome.stagedPreview) {
          notes.push(
            ' Writes compiled but the round waits for a human (always-pause op present) — paste the plan into the HANZI LAB Relay tab to review and commit it there.',
          );
        }
        const text = `${JSON.stringify(outcome.report)}${notes.length ? `\n\n${notes.join('')}` : ''}`;
        return { content: [{ type: 'text', text: redact(text) }] };
      } catch (e) {
        return {
          content: [
            { type: 'text', text: redact(`Relay execution failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`) },
          ],
        };
      }
    },
  );

  server.tool(
    'get_relay_session',
    'Read one relay taskGroup from the last synced snapshot: rounds so far, sessionHistory lines, the $ref alias map, and the last round report (hanzi.report.v1).',
    { taskGroupId: z.string() },
    async ({ taskGroupId }) => {
      const { snapshot, synced } = await readRelaySnapshot();
      const sessions = snapshot.relaySessions ?? [];
      const found = sessions.find((s) => s.id === taskGroupId);
      if (!found) {
        const known = sessions.map((s) => s.id);
        return {
          content: [
            {
              type: 'text',
              text: redact(
                synced
                  ? `Relay session "${taskGroupId}" is not in the synced snapshot.${known.length ? ` Synced sessions: ${known.slice(0, 10).join(', ')}.` : ' The snapshot carries no relay sessions yet.'} Open the Relay tab (AI Copilot drawer) in HANZI LAB and sync the MCP snapshot, then retry.`
                  : `No relay snapshot is synced with the MCP server yet — relay sessions live in the browser IndexedDB (aiRelaySessions), so the server can only read what the browser pushed. Open the Relay tab (AI Copilot drawer) in HANZI LAB to sync a snapshot, then retry.`,
              ),
            },
          ],
        };
      }
      const last = [...found.rounds].sort((a, b) => b.round - a.round)[0];
      const payload = {
        taskGroupId: found.id,
        taskTitle: found.taskTitle,
        status: found.status,
        rounds: found.rounds.length,
        sessionHistory: sessionHistoryLines(found.rounds),
        refMap: found.refMap,
        lastRoundReport: last?.report ?? null,
      };
      return { content: [{ type: 'text', text: redact(JSON.stringify(payload, null, 2)) }] };
    },
  );

  return server;
}

async function getServer(): Promise<{ server: McpServer; transport: WebStandardStreamableHTTPServerTransport }> {
  // Stateless Streamable HTTP: the transport CANNOT be reused across requests —
  // build a fresh server + transport per request and close it after handling.
  const server = await buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless mode
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return { server, transport };
}

export async function POST(req: Request) {
  // ---- Guardrail 1: Origin validation (DNS-rebinding defense) ----
  const origin = req.headers.get('origin');
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return NextResponse.json(
      { jsonrpc: '2.0', error: { code: -32000, message: 'Forbidden: cross-origin MCP requests are rejected.' } },
      { status: 403 },
    );
  }
  // ---- Guardrail 2: scoped bearer token ----
  const auth = req.headers.get('authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  const expected = await getOrCreateToken();
  if (!token || token !== expected) {
    return NextResponse.json(
      { jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized: scoped bearer token required (see .mcp-store/token.txt).' } },
      { status: 401 },
    );
  }
  // ---- Guardrail 3: per-minute rate limit ----
  if (rateLimited(token)) {
    return NextResponse.json({ jsonrpc: '2.0', error: { code: -32002, message: 'Rate limit exceeded (60/min).' } }, { status: 429 });
  }

  try {
    const { server, transport } = await getServer();
    // Web-standard transport: Request -> Response, including the JSON-RPC body
    const res = await transport.handleRequest(req);
    const out = new NextResponse(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
    // stateless: close this per-request instance
    void server.close().catch(() => undefined);
    return out;
  } catch (e) {
    return NextResponse.json(
      { jsonrpc: '2.0', error: { code: -32603, message: e instanceof Error ? e.message : 'MCP error' } },
      { status: 500 },
    );
  }
}

export async function GET() {
  // Streamable HTTP: GET is for SSE streams — stateless mode has none
  return new NextResponse(null, { status: 405 });
}

export async function DELETE() {
  return new NextResponse(null, { status: 405 });
}

/** Non-MCP helper endpoints for the client (snapshot push + staged pull). */
export { readJson, writeJson, QUEUE_FILE, SNAPSHOT_FILE, TOKEN_FILE };
