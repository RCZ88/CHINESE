import { NextResponse } from 'next/server';
import { ulid } from 'ulid';
import { lessonSchema, semanticValidate, type SemanticIssue } from '@/lib/lessons/schema';
import { buildGenerationSpec, LESSON_GEN_SPEC_VERSION } from '@/lib/lessons/genspec';

/**
 * Server-side AI lesson generation (provider-independent adapter).
 *
 * - Credentials NEVER reach the browser; the client only posts the compact
 *   Learner Context Packet + lesson request.
 * - Output is Zod-validated + semantically checked server-side before import.
 * - Hard monthly spend cap enforced from the request payload.
 * - Repair §4: the system prompt IS the single versioned generation contract
 *   (lib/lessons/genspec.ts, shared with the manual handoff + bridge), and a
 *   failed validation triggers ONE repair retry that receives the actual Zod
 *   issues — never a generic "try again".
 */

// NOTE: the previous behavior-neutral `export const runtime = 'nodejs'` line
// was removed by SWARM-B — `cacheComponents: true` rejects that segment config
// (compile error poisoned the whole dev build → every route 500s). Node.js is
// already the default Route Handler runtime.

const SYSTEM_PROMPT = `You are a precise Chinese teaching engine for HANZI LAB.\n\n${buildGenerationSpec()}`;

type ContextPacket = {
  objective?: string;
  level?: string;
  focus?: string;
  knownVocab?: string[];
  weakVocab?: { word: string; pinyin?: string; meaning?: string }[];
  grammarTargets?: string[];
  recentMistakes?: string[];
  noteExcerpts?: string[];
  preferences?: string;
  passage?: string;
  /** already-generated lesson summaries — the model must not repeat them (repair §3) */
  priorLessons?: { title: string; targets: string[] }[];
};

type RequestBody = {
  contextPacket: ContextPacket;
  request: { topic?: string; titleHint?: string; level?: string; instructions?: string };
  spendCapUsd?: number;
  model?: string;
};

// in-memory usage ledger (per month) — honest local accounting
const usage = new Map<string, number>();

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: 'provider_not_configured', message: 'No AI provider key configured on the server. Offline Curriculum and Manual ChatGPT Import remain fully functional.' },
      { status: 503 },
    );
  }
  const baseUrl = process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }

  // spend cap enforcement (estimated, conservative: $2.5 / 1M tokens)
  const spendCap = body.spendCapUsd ?? 10;
  const month = new Date().toISOString().slice(0, 7);
  const spentUsd = usage.get(month) ?? 0;
  if (spentUsd >= spendCap) {
    return NextResponse.json(
      { error: 'spend_cap_exceeded', message: `Monthly spend cap of $${spendCap} reached (estimated $${spentUsd.toFixed(2)}). Raise the cap in Settings → AI Providers.` },
      { status: 429 },
    );
  }

  const context = body.contextPacket ?? {};
  const contextLines = [
    `- Objective: ${context.objective ?? 'progress toward intermediate practical Chinese'}`,
    `- Learner level: ${context.level ?? 'HSK 2-3 (intermediate-low)'}`,
    context.focus ? `- Requested focus: ${context.focus}` : '',
    context.knownVocab?.length ? `- Known vocabulary (reuse freely): ${context.knownVocab.slice(0, 120).join('、')}` : '',
    context.weakVocab?.length
      ? `- Weak vocabulary (prioritize, with meanings): ${context.weakVocab.slice(0, 30).map((v) => `${v.word}(${v.meaning ?? ''})`).join('、')}`
      : '',
    context.grammarTargets?.length ? `- Grammar targets: ${context.grammarTargets.join('; ')}` : '',
    context.recentMistakes?.length ? `- Recent mistakes to address: ${context.recentMistakes.slice(0, 12).join('; ')}` : '',
    context.noteExcerpts?.length ? `- Relevant learner notes: ${context.noteExcerpts.slice(0, 8).join(' | ')}` : '',
    context.passage ? `- Passage to build the lesson from: ${context.passage.slice(0, 600)}` : '',
    context.preferences ? `- Preferences: ${context.preferences}` : '',
    context.priorLessons?.length
      ? `- Already-generated lessons — produce a MATERIALLY DIFFERENT lesson, do not re-teach these targets: ${context.priorLessons.slice(0, 8).map((p) => `"${p.title}" (${p.targets.slice(0, 12).join('、')})`).join(' | ')}`
      : '',
  ].filter(Boolean);

  const userPrompt = `Create ONE lesson as JSON only.\n\nLearner Context Packet (version 2):\n${contextLines.join('\n')}\n\nLesson request: ${body.request?.topic ?? body.request?.titleHint ?? 'a lesson that best advances this learner now'}${body.request?.instructions ? ` — ${body.request.instructions}` : ''}${body.request?.level ? ` at level ${body.request.level}` : ''}.`;

  const callProvider = async (extraRepair?: string) => {
    const messages: { role: string; content: string }[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: extraRepair ? `${userPrompt}\n\nREPAIR REQUIRED — your previous reply failed validation. Fix EXACTLY these issues and return the corrected full JSON object:\n${extraRepair}` : userPrompt },
    ];
    return fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: body.model ?? model,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages,
      }),
    });
  };

  try {
    let res = await callProvider();
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return NextResponse.json(
        { error: 'provider_error', message: `Provider returned ${res.status}${detail.slice(0, 200) ? `: ${detail.slice(0, 200)}` : ''}` },
        { status: 502 },
      );
    }
    let json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      model?: string;
    };
    let content = json.choices?.[0]?.message?.content;
    if (!content) {
      return NextResponse.json({ error: 'empty_response' }, { status: 502 });
    }

    // account usage (estimate 1 token ~ 4 chars; conservative price)
    let tokens = (json.usage?.prompt_tokens ?? 0) + (json.usage?.completion_tokens ?? Math.ceil(content.length / 4));

    // parse + validate — with ONE repair retry fed the ACTUAL Zod issues (repair §4)
    for (let attempt = 0; attempt < 2; attempt++) {
      let raw: unknown;
      try {
        raw = JSON.parse(content);
      } catch {
        return NextResponse.json({ error: 'invalid_json', message: 'Provider returned non-JSON content.' }, { status: 502 });
      }
      const now = Date.now();
      const candidate = {
        ...(raw as Record<string, unknown>),
        id: `lesson_${ulid().toLowerCase()}`,
        schemaVersion: 1,
        source: 'ai-generated',
        createdAt: now,
        updatedAt: now,
        promptVersion: LESSON_GEN_SPEC_VERSION,
        provenance: {
          provider: 'openai-compatible',
          model: json.model ?? model,
          contextPacketVersion: 2,
          promptSummary: userPrompt.slice(0, 140),
          rawJsonSize: content.length,
          importedBy: 'api',
        },
      };
      const parsed = lessonSchema.safeParse(candidate);
      if (parsed.success) {
        const cost = (tokens / 1_000_000) * 2.5;
        usage.set(month, (usage.get(month) ?? 0) + cost);
        // semantic checks that don't need the local dictionary (server has none)
        const semanticIssues: SemanticIssue[] = await semanticValidate(parsed.data, {});
        return NextResponse.json({
          lesson: parsed.data,
          semanticIssues,
          usage: { tokens, estimatedCostUsd: cost, monthSpendUsd: usage.get(month) ?? 0, repairRetries: attempt },
        });
      }
      const issues = parsed.error.issues.slice(0, 12).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
      if (attempt === 0) {
        // one repair retry with the actual issues
        const repaired = await callProvider(issues.join('\n'));
        if (!repaired.ok) continue; // fall through to validation failure response
        const rjson = (await repaired.json()) as typeof json;
        const rcontent = rjson.choices?.[0]?.message?.content;
        if (!rcontent) continue;
        content = rcontent;
        json = rjson;
        tokens += (rjson.usage?.prompt_tokens ?? 0) + (rjson.usage?.completion_tokens ?? Math.ceil(rcontent.length / 4));
        continue;
      }
      return NextResponse.json(
        {
          error: 'schema_validation_failed',
          message: 'AI output failed lesson schema validation (repair retry also failed).',
          issues,
        },
        { status: 422 },
      );
    }
    // unreachable — loop returns in both branches
    return NextResponse.json({ error: 'schema_validation_failed', message: 'AI output failed lesson schema validation.' }, { status: 422 });
  } catch (e) {
    return NextResponse.json(
      { error: 'network_error', message: e instanceof Error ? e.message : 'Provider request failed.' },
      { status: 502 },
    );
  }
}
