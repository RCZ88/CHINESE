import { NextResponse } from 'next/server';

/**
 * Translation adapter (online tier) — natural sentence translation through the
 * configured server AI provider. Honest contract: without a provider key this
 * route returns 503 and the client keeps the offline deterministic gloss.
 */

// NOTE: `cacheComponents: true` in next.config.ts rejects `export const runtime`
// (compile error poisons the whole dev build → every route 500s). The Node.js
// runtime is ALREADY the default for Route Handlers, so the previous
// behavior-neutral `export const runtime = 'nodejs'` line was removed by
// SWARM-B to unblock the app.

const usage = new Map<string, number>();

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'provider_not_configured',
        message: 'No AI provider key configured. The offline word-by-word gloss remains available.',
      },
      { status: 503 },
    );
  }
  const baseUrl = process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';

  let body: { text?: string; direction?: 'zh-en' | 'en-zh' };
  try {
    body = (await req.json()) as { text?: string; direction?: 'zh-en' | 'en-zh' };
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  const text = (body.text ?? '').trim();
  if (!text || text.length > 4000) {
    return NextResponse.json({ error: 'bad_request', message: 'Provide 1-4000 chars of text.' }, { status: 400 });
  }
  const direction = body.direction ?? 'zh-en';

  const system = `You are a professional ${direction === 'zh-en' ? 'Chinese-to-English' : 'English-to-Chinese'} translator. Return ONLY a JSON object: { "translation": string }. The translation must be natural and idiomatic, register-appropriate, and preserve numbers and proper nouns. Use simplified Chinese characters.`;

  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!res.ok) {
      return NextResponse.json({ error: 'provider_error', message: `Provider returned ${res.status}.` }, { status: 502 });
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      return NextResponse.json({ error: 'empty_response' }, { status: 502 });
    }
    let parsed: { translation?: string };
    try {
      parsed = JSON.parse(content) as { translation?: string };
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 502 });
    }
    if (!parsed.translation) {
      return NextResponse.json({ error: 'empty_translation' }, { status: 502 });
    }
    // honest local spend accounting
    const tokens = (json.usage?.prompt_tokens ?? 0) + (json.usage?.completion_tokens ?? 0);
    const month = new Date().toISOString().slice(0, 7);
    usage.set(month, (usage.get(month) ?? 0) + (tokens / 1_000_000) * 2.5);
    return NextResponse.json({ translation: parsed.translation, usage: { tokens } });
  } catch (e) {
    return NextResponse.json(
      { error: 'network_error', message: e instanceof Error ? e.message : 'Provider request failed.' },
      { status: 502 },
    );
  }
}
