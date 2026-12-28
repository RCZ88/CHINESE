import { NextResponse } from 'next/server';

/**
 * AIBridge Mode B — generic server-side AI task adapter (expansion §1.1.B).
 *
 * One endpoint serves EVERY task type with its strict JSON contract; malformed
 * JSON gets exactly ONE schema-repair retry; usage is logged and hard spend
 * caps enforced. The artifact comes back for client-side STAGING (two-phase),
 * never direct application.
 */
const usage = new Map<string, number>();

const INTENTS: Record<string, string> = {
  lesson: 'Generate a structured Chinese lesson',
  'lesson-v2': 'Generate a V2 flexible-content lesson (sections + concept-chosen block kinds)',
  'dynamic-exam': 'Compile a dynamic, novel-item proficiency exam',
  'curriculum-grouping': 'Group ungrouped material into coherent learning modules',
  'exercise-feedback': 'Evaluate a learner-written Chinese paragraph',
  'note-extractions': 'Extract vocabulary from a learner note/textbook passage',
  'speaking-practice': 'Generate one short structured speaking-practice exercise from the learner\u2019s level, target vocabulary, grammar and weaknesses',
  'passage-analysis': 'Analyze a reading passage: sentence translations, spanned grammar structures and vocab notes',
  'word-enrichment': 'Produce deep usage guidance for one Chinese word (usage guide, synonyms, collocations, mistakes, personalized examples)',
  'hsk-assignment': 'Decide the learner\u2019s next exact HSK study step (level, unit topic, structures, vocabulary, material) and justify it from readiness evidence',
  'notes-organize': 'Organize the learner\u2019s notes into coherent groups with additive enrichments',
  'note-lesson': 'Build a full structure-first lesson from the learner\u2019s notes',
  // V4 planner pass (Stream A) — one-line append so Mode B accepts tutor-plan;
  // the canonical label lives in aibridge/tasks.ts TUTOR_PLAN_INTENT.
  'tutor-plan': 'Interpret the learner\u2019s raw request into a TutorPlan learning plan',
};

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'provider_not_configured',
        message: 'No AI provider key on the server. Mode A (Manual web-chat exchange) and Mode C (MCP staging) remain fully available — every AI button offers the manual Bridge Exchange drawer.',
      },
      { status: 503 },
    );
  }
  const baseUrl = process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';

  let body: {
    task?: string;
    intent?: string;
    contextPacket?: Record<string, unknown>;
    params?: Record<string, unknown>;
    spendCapUsd?: number;
    model?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  const task = body.task ?? 'lesson';
  if (!(task in INTENTS)) {
    return NextResponse.json({ error: 'unknown_task', message: `Unknown AI task "${task}".` }, { status: 400 });
  }
  const spendCap = body.spendCapUsd ?? 10;
  const month = new Date().toISOString().slice(0, 7);
  if ((usage.get(month) ?? 0) >= spendCap) {
    return NextResponse.json(
      { error: 'spend_cap_exceeded', message: `Monthly spend cap of $${spendCap} reached.` },
      { status: 429 },
    );
  }

  // Reuse the shared task contract compilers (isomorphic lib code)
  const { compileBridgePrompt, jsonContractFor } = await import('@/lib/aibridge/tasks');
  const compiled = compileBridgePrompt({
    task: task as never,
    intent: body.intent ?? INTENTS[task],
    context: (body.contextPacket ?? {}) as never,
    params: body.params,
  });

  const attempt = async () =>
    fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: body.model ?? model,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `You are the HANZI LAB curriculum engine. Task type: ${task}. ${jsonContractFor(task as never).split('\n')[0]}` },
          { role: 'user', content: compiled.prompt },
        ],
      }),
    });

  let res = await attempt();
  let content: string | undefined;
  let parsedJson: unknown;
  let parseFailed = false;
  try {
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    content = json.choices?.[0]?.message?.content;
    parsedJson = content ? JSON.parse(content) : undefined;
  } catch {
    parseFailed = true;
  }
  // schema-repair retry (exactly one) on malformed JSON
  if (parseFailed || !parsedJson) {
    const retryPrompt = `${compiled.prompt}\n\nIMPORTANT: your previous reply was not valid JSON. Return ONLY the raw JSON object, no prose, no markdown fences.`;
    try {
      res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: body.model ?? model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'You output ONLY valid JSON.' },
            { role: 'user', content: retryPrompt },
          ],
        }),
      });
      const json2 = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      content = json2.choices?.[0]?.message?.content;
      parsedJson = content ? JSON.parse(content) : undefined;
    } catch {
      return NextResponse.json({ error: 'invalid_json', message: 'Provider returned non-JSON content after one repair retry.' }, { status: 502 });
    }
  }
  if (!parsedJson) {
    return NextResponse.json({ error: 'empty_response' }, { status: 502 });
  }

  const tokens = Math.ceil((compiled.prompt.length + (content?.length ?? 0)) / 4);
  usage.set(month, (usage.get(month) ?? 0) + (tokens / 1_000_000) * 2.5);

  return NextResponse.json({
    artifact: parsedJson,
    usage: { tokens, monthSpendUsd: usage.get(month) ?? 0 },
    transport: 'api',
  });
}
