import { NextResponse } from 'next/server';

/**
 * POST /api/ai/chat — Context Chat (the "AI that already has my context").
 *
 * A plain conversational endpoint (NOT the JSON task bridge): the client sends
 * the chat history plus the Learner Context Packet it built locally; the server
 * injects the packet as the system prompt so the user never has to re-explain
 * their level, known words, weaknesses or recent mistakes. Plain-text replies —
 * markdown is passed through as-is for the client to render.
 *
 * Honest degradation: no key → 503 with the manual fallback explanation.
 * The packet is bounded by the client builders (KNOWN_LIMIT etc.) — plus a hard
 * server-side size guard here.
 */

const MAX_TURNS = 24;

function contextToPrompt(packet: Record<string, unknown>): string {
  const lines: string[] = [];
  const push = (label: string, value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value) && value.length === 0) return;
    lines.push(`- ${label}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
  };
  const knownVocab = Array.isArray(packet.knownVocab) ? (packet.knownVocab as { word: string }[]).slice(0, 120).map((v) => v.word) : [];
  const weakItems = Array.isArray(packet.weakItems) ? (packet.weakItems as { word: string }[]).slice(0, 24).map((v) => v.word) : [];
  const masteredGrammar = Array.isArray(packet.masteredGrammar) ? (packet.masteredGrammar as string[]).slice(0, 40) : [];
  const prior = Array.isArray(packet.priorLessonSummaries) ? (packet.priorLessonSummaries as { title: string; targets: string[] }[]).slice(0, 8).map((p) => `"${p.title}" (${p.targets.slice(0, 10).join('、')})`) : [];
  push('Learner level', packet.level ?? 'HSK 2-3 (intermediate-low)');
  if (knownVocab.length) lines.push(`- Known vocabulary (reuse freely): ${knownVocab.join('、')}`);
  if (weakItems.length) lines.push(`- Weak items (prioritize): ${weakItems.join('、')}`);
  if (masteredGrammar.length) lines.push(`- Already-mastered grammar (DO NOT re-teach): ${masteredGrammar.join('; ')}`);
  if (prior.length) lines.push(`- Prior lessons (produce something MATERIALLY different): ${prior.join(' | ')}`);
  push('HSK readiness', packet.hskReadiness);
  push('Requested focus', packet.focus);
  return lines.join('\n');
}

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'provider_not_configured',
        message:
          'Context Chat needs a server AI key (OPENAI_API_KEY / HANZI_LAB_AI_KEY). Without it, use the AI Lesson Studio Step 1 prompt — copy it into any free AI chat and paste the answer back.',
      },
      { status: 503 },
    );
  }
  const baseUrl = (process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.HANZI_LAB_AI_CHAT_MODEL || process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';

  let body: {
    messages?: { role?: string; content?: string }[];
    contextPacket?: Record<string, unknown>;
    focus?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Body must be JSON.' }, { status: 400 });
  }

  const history = (body.messages ?? [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_TURNS)
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: (m.content as string).slice(0, 6000) }));
  if (!history.length) {
    return NextResponse.json({ error: 'bad_request', message: 'No message to send.' }, { status: 400 });
  }

  const contextBlock = body.contextPacket ? contextToPrompt(body.contextPacket) : '';
  const systemPrompt = `You are the HANZI LAB study tutor — a precise, encouraging Mandarin coach embedded in a learner's study app. The learner's context is below; you already know it, so NEVER ask for information that is present here (level, known words, weaknesses, past lessons).

Learner Context Packet:
${contextBlock || '(no context provided — ask one short clarifying question about their level, then proceed)'}

Behavior:
- Answer in English, using Chinese (hanzi + pinyin) for all example words and sentences.
- Ground recommendations in the packet: prioritize weak items, reuse known vocabulary, avoid re-teaching mastered grammar.
- Be concrete: examples with pinyin, short drills when asked, clear next steps.
- Keep answers focused (usually under 300 words) unless the learner asks for depth.
- Never invent learner data that is not in the packet.`;

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.5,
        messages: [{ role: 'system', content: systemPrompt }, ...history],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return NextResponse.json(
        { error: 'provider_error', message: `Provider returned ${res.status}${detail.slice(0, 160) ? `: ${detail.slice(0, 160)}` : ''}` },
        { status: 502 },
      );
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      model?: string;
    };
    const reply = json.choices?.[0]?.message?.content ?? '';
    if (!reply.trim()) {
      return NextResponse.json({ error: 'empty_response', message: 'The model returned no content.' }, { status: 502 });
    }
    return NextResponse.json({
      reply,
      model: json.model ?? model,
      usage: { tokens: (json.usage?.prompt_tokens ?? 0) + (json.usage?.completion_tokens ?? 0) },
    });
  } catch (e) {
    return NextResponse.json(
      { error: 'network_error', message: e instanceof Error ? e.message : 'Provider request failed.' },
      { status: 502 },
    );
  }
}
