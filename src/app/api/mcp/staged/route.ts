import { NextResponse } from 'next/server';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';

/**
 * Staged-changeset pump: the client polls GET /api/mcp/staged to import
 * artifacts staged by MCP tools into its local Dexie queue (where the UI badges
 * them for Inspect Diff → Approve & Apply). Consume semantics: items are
 * cleared from the server queue once handed to a client.
 */
const QUEUE_FILE = join(process.cwd(), '.mcp-store', 'queue.json');

export async function GET() {
  try {
    const raw = await readFile(QUEUE_FILE, 'utf8');
    const queue = JSON.parse(raw) as unknown[];
    // drain-on-read: the client takes custody of the items
    await mkdir(dirname(QUEUE_FILE), { recursive: true });
    await writeFile(QUEUE_FILE, '[]', 'utf8');
    return NextResponse.json({ items: queue });
  } catch {
    return NextResponse.json({ items: [] });
  }
}

export async function POST() {
  return NextResponse.json({ error: 'method_not_allowed' }, { status: 405 });
}
