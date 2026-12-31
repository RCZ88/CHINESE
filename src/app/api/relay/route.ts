import { NextResponse } from 'next/server';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { relayPlanSchema, isReadOp, type RelayPlan, type RelayOp } from '@/lib/relay/plan';
import { buildSpecManifest } from '@/lib/relay/spec';

/**
 * /api/relay — the hanzi.plan.v1 Round-by-Round Relay endpoint (V5.8 §1.9).
 *
 * POST body: a full hanzi.plan.v1 plan. Per round:
 *   - READ ops (query_lessons) are answered in-band from the privacy-scoped
 *     client snapshot (.mcp-store/snapshot.json — the AppShell pump keeps it
 *     fresh, including a compact lesson index).
 *   - WRITE ops (create_passage / create_lesson / link_lessons / ask_human)
 *     are appended to the same staged queue the MCP server uses; the client
 *     pump imports them into the Dexie review queue. NOTHING is applied
 *     directly — the human inspects the diff and approves.
 *
 * Guardrails mirror /api/mcp exactly: Origin allowlist (DNS-rebinding
 * defense), scoped bearer token from .mcp-store/token.txt, 30 req/min.
 *
 * GET returns the machine-readable spec manifest (routes + ops + workflow)
 * so a client can bootstrap without the UI.
 */

const STORE_DIR = join(process.cwd(), '.mcp-store');
const QUEUE_FILE = join(STORE_DIR, 'queue.json');
const SNAPSHOT_FILE = join(STORE_DIR, 'snapshot.json');
const TOKEN_FILE = join(STORE_DIR, 'token.txt');

const ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'null',
]);

async function readJson(file: string, fallback: unknown): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function appendQueue(entries: unknown[]): Promise<void> {
  await mkdir(STORE_DIR, { recursive: true });
  const queue = (await readJson(QUEUE_FILE, [])) as unknown[];
  queue.push(...entries);
  await writeFile(QUEUE_FILE, JSON.stringify(queue), 'utf8');
}

async function getOrCreateToken(): Promise<string> {
  await mkdir(STORE_DIR, { recursive: true });
  try {
    return (await readFile(TOKEN_FILE, 'utf8')).trim();
  } catch {
    const token = createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 32);
    await writeFile(TOKEN_FILE, token, 'utf8');
    return token;
  }
}

const rateBuckets = new Map<string, { minute: number; count: number }>();

function rateLimited(token: string): boolean {
  const nowMinute = Math.floor(Date.now() / 60000);
  const b = rateBuckets.get(token);
  if (!b || b.minute !== nowMinute) {
    rateBuckets.set(token, { minute: nowMinute, count: 1 });
    return false;
  }
  b.count += 1;
  return b.count > 30;
}

type OpResult = { op: string; ok: boolean; staged?: boolean; data?: unknown; error?: string };

/** READ executor — serves from the last client snapshot, honestly. */
async function execRead(op: Extract<RelayOp, { op: 'query_lessons' }>): Promise<OpResult> {
  const snap = (await readJson(SNAPSHOT_FILE, {})) as {
    lessons?: { id: string; title: string; level?: string; sectionId?: string; updatedAt?: number }[];
  };
  let lessons = snap.lessons ?? [];
  if (op.filter?.level) lessons = lessons.filter((l) => l.level === op.filter?.level);
  if (op.filter?.sectionId) lessons = lessons.filter((l) => l.sectionId === op.filter?.sectionId);
  const limit = op.filter?.limit ?? 50;
  return {
    op: 'query_lessons',
    ok: true,
    data: {
      count: lessons.length,
      lessons: lessons.slice(0, limit).map((l) => ({ id: l.id, title: l.title, level: l.level, sectionId: l.sectionId })),
      note: lessons.length === 0 ? 'No lessons in the last snapshot — open the app once, then retry.' : undefined,
    },
  };
}

/** WRITE op → staged queue entry (task type = the bridge's own queue). */
function stageEntry(op: RelayOp, goal: string): { id: string; task: string; artifact: unknown; stagedAt: number; stagedBy: string; relayGoal: string } | { error: string } {
  const id = createHash('sha256').update(JSON.stringify(op) + Date.now()).digest('hex').slice(0, 12);
  switch (op.op) {
    case 'create_passage':
      return {
        id,
        task: 'passage',
        artifact: { title: op.title ?? `Relay passage · ${goal.slice(0, 60)}`, text: op.text, source: 'paste' },
        stagedAt: Date.now(),
        stagedBy: 'relay',
        relayGoal: goal,
      };
    case 'create_lesson': {
      const lesson = op.lesson as { sections?: unknown[]; source?: string };
      return {
        id,
        task: lesson.sections && lesson.sections.length > 0 ? 'lesson-v2' : 'lesson',
        artifact: { ...lesson, source: lesson.source ?? 'ai-generated' },
        stagedAt: Date.now(),
        stagedBy: 'relay',
        relayGoal: goal,
      };
    }
    case 'link_lessons':
      return {
        id,
        task: 'lesson-link',
        artifact: { fromLessonId: op.fromLessonId, toLessonId: op.toLessonId, relation: op.relation, note: op.note },
        stagedAt: Date.now(),
        stagedBy: 'relay',
        relayGoal: goal,
      };
    case 'ask_human':
      return {
        id,
        task: 'ask-human',
        artifact: { question: op.question, context: op.context },
        stagedAt: Date.now(),
        stagedBy: 'relay',
        relayGoal: goal,
      };
    default:
      return { error: `non_write_op:${(op as { op: string }).op}` };
  }
}

export async function POST(req: Request) {
  // Guardrail 1: origin (DNS-rebinding defense)
  const origin = req.headers.get('origin');
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return NextResponse.json({ error: 'forbidden_cross_origin' }, { status: 403 });
  }
  // Guardrail 2: scoped bearer token (shared with /api/mcp)
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const expected = await getOrCreateToken();
  if (!token || token !== expected) {
    return NextResponse.json(
      { error: 'unauthorized', hint: 'Send "Authorization: Bearer <token>" — the token lives in .mcp-store/token.txt (created on first boot).' },
      { status: 401 },
    );
  }
  // Guardrail 3: rate limit
  if (rateLimited(token)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'bad_json' }, { status: 400 });
  }

  const parsed = relayPlanSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_plan', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      { status: 422 },
    );
  }
  const plan: RelayPlan = parsed.data;

  const roundResults: {
    round: number;
    mode: string;
    results: OpResult[];
    stop?: boolean;
    stopReason?: string;
  }[] = [];

  for (const round of plan.rounds) {
    const results: OpResult[] = [];
    const stagedEntries: unknown[] = [];
    let asked = false;
    for (const op of round.ops) {
      if (isReadOp(op)) {
        if (op.op === 'query_lessons') results.push(await execRead(op));
      } else {
        const entry = stageEntry(op, plan.goal);
        if ('error' in entry) {
          results.push({ op: (op as { op: string }).op, ok: false, error: entry.error });
        } else {
          stagedEntries.push(entry);
          results.push({
            op: (op as { op: string }).op,
            ok: true,
            staged: true,
            data: { changesetId: entry.id, note: 'Staged for user review — the app will badge it in the AI Bridge for Inspect → Approve & Apply.' },
          });
          if (op.op === 'ask_human') asked = true;
        }
      }
    }
    if (stagedEntries.length > 0) await appendQueue(stagedEntries);
    roundResults.push(
      asked
        ? { round: round.round, mode: round.mode, results, stop: true, stopReason: 'ask_human staged — the human must answer before the next round.' }
        : { round: round.round, mode: round.mode, results },
    );
  }

  return NextResponse.json({
    schema: 'hanzi.plan.v1',
    accepted: true,
    goal: plan.goal,
    rounds: roundResults,
    workflow: 'READ returns data in-band · WRITE stages changesets for human approval · STOP hands control back',
  });
}

export async function GET() {
  return NextResponse.json(buildSpecManifest());
}
