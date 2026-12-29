import { NextResponse } from 'next/server';
import { compileFullAutonomyPrompt } from '@/lib/aibridge/manifest';
import { normalizeToBundle, bundleIsContextRequest } from '@/lib/aibridge/bundle-schema';

/**
 * AIBridge Mode B — the AUTONOMOUS run endpoint (v5 WS-2).
 *
 * One call runs the full autonomy loop server-side: compile the capability
 * manifest + learner context + network topology into the autonomous prompt,
 * call the configured provider, and normalize the reply into an
 * ai-autonomous-bundle (a bare lesson JSON is auto-detected too).
 *
 * Multi-step agentic loop: when the AI replies with a `request_more_context`
 * bundle, the SERVER cannot answer (Dexie/IndexedDB is client-only) — it
 * returns `{ needsContext: true, requests }` and the CLIENT fetches the local
 * data (context-fetchers) and re-POSTs with `contextAnswers` appended. The
 * loop is bounded at 3 turns server-side AND client-side.
 *
 * The final bundle returns for client-side STAGING (two-phase commit) — never
 * applied directly. This route NEVER imports the local db.
 */
const usage = new Map<string, number>();
const MAX_CONTEXT_TURNS = 3;

/** Server-side robust JSON extraction (fenced / prose-wrapped replies).
 *  Local copy — lessons/save pulls in the client-only db and must not load here. */
function extractJsonLoose(text: string): unknown {
  const trimmed = text.trim();
  const candidates: string[] = [];
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) candidates.push(fence[1]);
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  for (const c of candidates) {
    try {
      return JSON.parse(c) as unknown;
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'provider_not_configured',
        message:
          'No AI provider key on the server. Mode A (Manual web-chat exchange) and Mode C (MCP staging) remain fully available — use "Let AI Decide Next Step" + Copy.',
      },
      { status: 503 },
    );
  }
  const baseUrl = process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1';
  const defaultModel = process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';

  let body: {
    userRequest?: string;
    contextPacket?: Record<string, unknown>;
    networkTopology?: string;
    spendCapUsd?: number;
    model?: string;
    contextAnswers?: string;
    turns?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  const spendCap = body.spendCapUsd ?? 10;
  const month = new Date().toISOString().slice(0, 7);
  if ((usage.get(month) ?? 0) >= spendCap) {
    return NextResponse.json(
      { error: 'spend_cap_exceeded', message: `Monthly spend cap of $${spendCap} reached.` },
      { status: 429 },
    );
  }
  const turns = typeof body.turns === 'number' ? body.turns : 0;

  // Compile the full autonomy prompt. The client normally sends the packet
  // built from the live learner model (buildAutonomyPacket) + the network
  // topology; a minimal fallback keeps the endpoint usable standalone.
  const packetVersion = body.contextPacket?.['version'];
  const context =
    body.contextPacket && typeof body.contextPacket === 'object' && typeof packetVersion === 'number' && packetVersion >= 1
      ? (body.contextPacket as Parameters<typeof compileFullAutonomyPrompt>[0]['context'])
      : { version: 1, level: 'HSK 3' };
  const compiled = compileFullAutonomyPrompt({
    context,
    networkTopology: typeof body.networkTopology === 'string' ? body.networkTopology : undefined,
    userRequest: body.userRequest,
  });

  let prompt = compiled.prompt;
  if (typeof body.contextAnswers === 'string' && body.contextAnswers.trim()) {
    prompt = `${prompt}\n\n## REQUESTED LOCAL DATA (you asked for this — read it, then decide)\n${body.contextAnswers.trim()}\n\nNow return the COMPLETE ai-autonomous-bundle JSON per the contract above.`;
  }

  const attempt = async (temperature: number, userContent: string) =>
    fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: body.model ?? defaultModel,
        temperature,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are the HANZI LAB curriculum director with full authority. Inspect the learner state and decide everything yourself. You output ONLY valid JSON.',
          },
          { role: 'user', content: userContent },
        ],
      }),
    });

  let content: string | undefined;
  let parsedJson: unknown;
  try {
    const res = await attempt(0.4, prompt);
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    content = json.choices?.[0]?.message?.content ?? '';
    parsedJson = extractJsonLoose(content);
  } catch {
    return NextResponse.json(
      { error: 'provider_unreachable', message: 'The provider call failed — no reply was received.' },
      { status: 502 },
    );
  }
  // schema-repair retry (exactly one) on malformed JSON
  if (!parsedJson) {
    const retryPrompt = `${prompt}\n\nIMPORTANT: your previous reply was not valid JSON. Return ONLY the raw ai-autonomous-bundle JSON object — no prose, no markdown fences.`;
    try {
      const res = await attempt(0.2, retryPrompt);
      const json2 = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      content = json2.choices?.[0]?.message?.content ?? '';
      parsedJson = extractJsonLoose(content);
    } catch {
      return NextResponse.json(
        { error: 'invalid_json', message: 'Provider returned non-JSON content after one repair retry.' },
        { status: 502 },
      );
    }
  }
  if (!parsedJson) {
    return NextResponse.json({ error: 'empty_response' }, { status: 502 });
  }

  // Normalize (bare lesson JSON auto-detected → 1-lesson bundle) + validate
  const normalized = normalizeToBundle(parsedJson);
  if (!normalized.ok) {
    return NextResponse.json(
      {
        error: 'invalid_bundle',
        message: 'The reply did not satisfy the ai-autonomous-bundle contract.',
        issues: normalized.issues,
      },
      { status: 502 },
    );
  }
  const bundle = normalized.bundle;

  // Multi-step agentic loop: the server cannot answer context requests (the
  // local Dexie db is client-only) — hand them back to the client, bounded.
  if (bundleIsContextRequest(bundle)) {
    if (turns >= MAX_CONTEXT_TURNS) {
      return NextResponse.json(
        {
          error: 'context_loop_exceeded',
          message: `The AI kept requesting more context for ${MAX_CONTEXT_TURNS} turns — ask it to decide with what it has, or paste the prompt into a web chat manually.`,
        },
        { status: 422 },
      );
    }
    return NextResponse.json({
      needsContext: true,
      requests: bundle.request_more_context ?? [],
      rationale: bundle.rationale ?? '',
      turns: turns + 1,
      transport: 'api',
    });
  }

  const tokens = Math.ceil((prompt.length + (content?.length ?? 0)) / 4);
  usage.set(month, (usage.get(month) ?? 0) + (tokens / 1_000_000) * 2.5);

  return NextResponse.json({
    artifact: bundle,
    issues: [],
    usage: { tokens, monthSpendUsd: usage.get(month) ?? 0 },
    transport: 'api',
  });
}
