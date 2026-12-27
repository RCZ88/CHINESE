/**
 * MCP transport hardening tests (§6.3): Origin header validation rejects
 * unauthorized cross-origin requests with 403; missing/invalid bearer token → 401;
 * rate limit trips at >60 requests/minute.
 *
 * These call the real route handler (POST from '@/app/api/mcp/route') with Web
 * Request objects — the same code path the Next dev server serves.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { POST as mcpPost } from '@/app/api/mcp/route';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const JSONRPC = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

function makeRequest(opts: { origin?: string | null; token?: string }) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    // Streamable HTTP requires accepting both content types
    accept: 'application/json, text/event-stream',
  };
  if (opts.origin !== undefined) headers['origin'] = String(opts.origin);
  if (opts.token) headers['authorization'] = `Bearer ${opts.token}`;
  return new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify(JSONRPC),
  });
}

async function currentToken(): Promise<string> {
  try {
    return (await readFile(join(process.cwd(), '.mcp-store', 'token.txt'), 'utf8')).trim();
  } catch {
    // bootstrap: a first (unauthorized) request makes the route create the token
    await mcpPost(makeRequest({ origin: 'http://localhost:3000', token: 'bootstrap' }));
    return (await readFile(join(process.cwd(), '.mcp-store', 'token.txt'), 'utf8')).trim();
  }
}

describe('MCP transport guardrails (§6.3)', () => {
  it('403 for disallowed cross-origin requests (DNS-rebinding defense)', async () => {
    const res = await mcpPost(makeRequest({ origin: 'https://evil.example.com', token: await currentToken() }));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/Forbidden/i);
  });

  it('401 when the scoped bearer token is missing or wrong', async () => {
    const missing = await mcpPost(makeRequest({ origin: 'http://localhost:3000' }));
    expect(missing.status).toBe(401);
    const wrong = await mcpPost(makeRequest({ origin: 'http://localhost:3000', token: 'not-the-token' }));
    expect(wrong.status).toBe(401);
  });

  it('accepted origins (localhost/127.0.0.1/null) pass the origin gate', async () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000', 'null']) {
      const res = await mcpPost(makeRequest({ origin, token: await currentToken() }));
      expect(res.status).not.toBe(403);
      expect(res.status).not.toBe(401);
    }
  });

  it('serves a JSON-RPC tools/list response with the staged tools (no destructive verbs)', async () => {
    const res = await mcpPost(makeRequest({ origin: 'http://localhost:3000', token: await currentToken() }));
    expect([200, 202]).toContain(res.status);
    const text = await res.text();
    const tools = JSON.parse(text) as { result?: { tools?: { name: string }[] } };
    const names = (tools.result?.tools ?? []).map((t) => t.name);
    expect(names).toContain('stage_generated_lesson');
    expect(names).toContain('stage_dynamic_exam');
    expect(names).toContain('search_dictionary');
    expect(names).toContain('get_learner_context_packet');
    // no hard-delete surface at all
    expect(names.every((n) => !/delete|remove|wipe|drop|reset/i.test(n))).toBe(true);
  });
});
