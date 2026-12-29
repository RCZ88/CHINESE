import { NextResponse } from 'next/server';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';

/**
 * Client -> server snapshot push (MCP read tools source their data here).
 * POST /api/mcp/snapshot  — the app pushes a compact, privacy-scoped summary
 *                           (weak items, due summary, textbook refs, exam
 *                           fingerprints, effectiveness, note titles).
 * GET  /api/mcp/snapshot  — returns the current snapshot (local diagnostics).
 */
const SNAPSHOT_FILE = join(process.cwd(), '.mcp-store', 'snapshot.json');

/**
 * Same-host origin guard: the app may run on ANY port (dev 3000/3001,
 * `next start -p …`, container ports), so a hardcoded port allowlist would
 * 403 the client's own snapshot pump. Accept an Origin when its host matches
 * the request's own Host (any port), plus non-browser clients (no Origin).
 * Cross-site origins are still rejected.
 */
function sameHostOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || origin === 'null') return true; // non-browser / file:// clients
  if (!host) return false;
  try {
    const originHost = new URL(origin).host; // host includes the port
    const originHostname = originHost.split(':')[0];
    const hostHostname = host.split(':')[0];
    return originHostname === hostHostname || originHost === host;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (!sameHostOrigin(origin, host)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  await mkdir(dirname(SNAPSHOT_FILE), { recursive: true });
  const snapshot = { ...body, pushedAt: Date.now() };
  await writeFile(SNAPSHOT_FILE, JSON.stringify(snapshot), 'utf8');
  return NextResponse.json({ ok: true, pushedAt: snapshot.pushedAt });
}

export async function GET() {
  try {
    const raw = await readFile(SNAPSHOT_FILE, 'utf8');
    return NextResponse.json(JSON.parse(raw));
  } catch {
    return NextResponse.json({ ok: false, message: 'No snapshot pushed yet.' }, { status: 200 });
  }
}
