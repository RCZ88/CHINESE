import { NextResponse } from 'next/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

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
    { name: 'hanzi-lab', version: '1.0.0' },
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
