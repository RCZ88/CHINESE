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

export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  if (origin && origin !== 'http://localhost:3000' && origin !== 'http://127.0.0.1:3000' && origin !== 'null') {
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
