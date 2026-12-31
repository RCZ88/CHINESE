import { NextResponse } from 'next/server';
import { compileInterpretationPrompt, compileTutorLessonPrompt, parseTutorAnswer } from '@/lib/planner/prompts';
import { parseTutorPlan, TEACHING_MODES } from '@/lib/planner/types';
import type { TutorPlan } from '@/lib/planner/types';
import { validateLessonV2Artifact } from '@/lib/lessons/v2/schema';
import type { LearnerContextPacket } from '@/lib/aibridge/types';
import type { TutorPreferences } from '@/lib/domain/types';

/**
 * HANZI LAB V4 — Mode B tutor interpretation + teaching endpoint (Stream A).
 *
 * POST { request, teachingMode?, contextPacket?, plan?, prefs?, sourceText?,
 *        spendCapUsd?, model? }
 *
 * Two paths, same provider plumbing as /api/ai/generate:
 *  - `plan` given  → validate it (parseTutorPlan), compile the TEACHING prompt
 *    (depth-aware: LessonV2 contract for lesson/chapter/masterclass,
 *    TutorAnswer contract for quick-answer/explanation/activity) and return
 *    { artifact, usage, transport }.
 *  - no plan       → compile the INTERPRETATION prompt (taxonomy + plan
 *    contract + context packet + raw request) and return
 *    { plan (validated via parseTutorPlan), usage, transport }.
 *
 * Honest errors: 503 no key, 429 spend cap, 502 provider/network errors,
 * 400 malformed body / invalid plan, 422 schema validation failed after the
 * single repair retry (which is fed the ACTUAL Zod issues).
 */

type RequestBody = {
  request?: string;
  teachingMode?: string;
  contextPacket?: LearnerContextPacket;
  plan?: unknown;
  prefs?: TutorPreferences;
  sourceText?: string;
  spendCapUsd?: number;
  model?: string;
};

// in-memory usage ledger (per month) — honest local accounting
const usage = new Map<string, number>();

function callProvider(
  baseUrl: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  temperature: number,
) {
  return fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      temperature,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
}

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'provider_not_configured',
        message: 'No AI provider key configured on the server. Mode A (Manual web-chat exchange) and Mode C (MCP staging) remain fully available — every AI button offers the manual Bridge Exchange drawer.',
      },
      { status: 503 },
    );
  }
  const baseUrl = process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Malformed JSON body.' }, { status: 400 });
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

  // ————————————————————————————————————————————————————————————————
  // Path 1: a plan is given → compile the TEACHING prompt and generate.
  // —————————————————————————————————————————————————————————————————
  if (body.plan !== undefined) {
    const planCheck = parseTutorPlan(body.plan);
    if (!planCheck.ok) {
      return NextResponse.json(
        { error: 'invalid_plan', message: 'The provided plan failed TutorPlan validation.', issues: planCheck.issues },
        { status: 400 },
      );
    }
    const plan: TutorPlan = planCheck.plan;
    const prompt = compileTutorLessonPrompt(plan, {
      packet: body.contextPacket,
      prefs: body.prefs,
      sourceText: body.sourceText,
      requestText: body.request,
    });
    const lessonFamily =
      plan.depth === 'lesson' || plan.depth === 'multi-lesson' || plan.depth === 'chapter' || plan.intent === 'masterclass';
    const systemPrompt = lessonFamily
      ? 'You are a precise Chinese teaching engine for HANZI LAB. You output ONLY valid LessonV2 JSON objects.'
      : 'You are the HANZI LAB tutor engine. You output ONLY valid TutorAnswer JSON objects.';

    try {
      let tokens = 0;
      let repairRetries = 0;
      let parsedJson: unknown;
      let validationIssues: string[] = [];

      for (let attempt = 0; attempt < 2; attempt++) {
        const userContent =
          attempt === 0
            ? prompt
            : `${prompt}\n\nREPAIR REQUIRED — your previous reply failed validation. Fix EXACTLY these issues and return the corrected full JSON object:\n${validationIssues.join('\n')}`;
        const res = await callProvider(baseUrl, apiKey, body.model ?? model, systemPrompt, userContent, attempt === 0 ? 0.4 : 0.2);
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          return NextResponse.json(
            { error: 'provider_error', message: `Provider returned ${res.status}${detail.slice(0, 200) ? `: ${detail.slice(0, 200)}` : ''}` },
            { status: 502 },
          );
        }
        const json = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const content = json.choices?.[0]?.message?.content;
        if (!content) {
          return NextResponse.json({ error: 'empty_response', message: 'Provider returned no content.' }, { status: 502 });
        }
        tokens +=
          (json.usage?.prompt_tokens ?? 0) +
          (json.usage?.completion_tokens ?? Math.ceil(content.length / 4));
        try {
          parsedJson = JSON.parse(content);
        } catch {
          return NextResponse.json(
            { error: 'invalid_json', message: 'Provider returned non-JSON content.' },
            { status: 502 },
          );
        }
        // depth-aware validation
        if (lessonFamily) {
          const check = validateLessonV2Artifact(parsedJson);
          if (check.ok) {
            const cost = (tokens / 1_000_000) * 2.5;
            usage.set(month, (usage.get(month) ?? 0) + cost);
            return NextResponse.json({
              artifact: check.lesson,
              semanticIssues: check.semanticIssues,
              usage: { tokens, estimatedCostUsd: cost, monthSpendUsd: usage.get(month) ?? 0, repairRetries },
              transport: 'api',
            });
          }
          validationIssues = check.issues;
        } else {
          const check = parseTutorAnswer(parsedJson);
          if (check.ok) {
            const cost = (tokens / 1_000_000) * 2.5;
            usage.set(month, (usage.get(month) ?? 0) + cost);
            return NextResponse.json({
              artifact: check.answer,
              usage: { tokens, estimatedCostUsd: cost, monthSpendUsd: usage.get(month) ?? 0, repairRetries },
              transport: 'api',
            });
          }
          validationIssues = check.issues;
        }
        repairRetries = attempt + 1;
      }
      return NextResponse.json(
        {
          error: 'schema_validation_failed',
          message: lessonFamily
            ? 'AI output failed LessonV2 validation (repair retry also failed).'
            : 'AI output failed TutorAnswer validation (repair retry also failed).',
          issues: validationIssues.slice(0, 12),
        },
        { status: 422 },
      );
    } catch (e) {
      return NextResponse.json(
        { error: 'network_error', message: e instanceof Error ? e.message : 'Provider request failed.' },
        { status: 502 },
      );
    }
  }

  // ————————————————————————————————————————————————————————————————
  // Path 2: no plan → interpret the raw request into a TutorPlan.
  // —————————————————————————————————————————————————————————————————
  const request = body.request;
  if (!request || !request.trim()) {
    return NextResponse.json(
      { error: 'bad_request', message: 'Provide a "request" (raw learner text) or a "plan" (validated TutorPlan).' },
      { status: 400 },
    );
  }
  if (body.teachingMode !== undefined && !(TEACHING_MODES as readonly string[]).includes(body.teachingMode)) {
    return NextResponse.json(
      { error: 'bad_request', message: `Unknown teaching mode "${body.teachingMode}". Valid: ${TEACHING_MODES.join(', ')}.` },
      { status: 400 },
    );
  }
  const prompt = compileInterpretationPrompt(
    body.teachingMode ? `${request}\n\n(Learner-selected teaching mode: ${body.teachingMode})` : request,
    body.contextPacket ?? { version: 2 },
  );

  try {
    let tokens = 0;
    let repairRetries = 0;
    let parsedJson: unknown;
    let validationIssues: string[] = [];

    for (let attempt = 0; attempt < 2; attempt++) {
      const userContent =
        attempt === 0
          ? prompt
          : `${prompt}\n\nREPAIR REQUIRED — your previous reply failed TutorPlan validation. Fix EXACTLY these issues and return the corrected full JSON object:\n${validationIssues.join('\n')}`;
      const res = await callProvider(
        baseUrl,
        apiKey,
        body.model ?? model,
        'You are the HANZI LAB request interpreter. You output ONLY valid TutorPlan JSON objects.',
        userContent,
        attempt === 0 ? 0.3 : 0.2,
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        return NextResponse.json(
          { error: 'provider_error', message: `Provider returned ${res.status}${detail.slice(0, 200) ? `: ${detail.slice(0, 200)}` : ''}` },
          { status: 502 },
        );
      }
      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content) {
        return NextResponse.json({ error: 'empty_response', message: 'Provider returned no content.' }, { status: 502 });
      }
      tokens +=
        (json.usage?.prompt_tokens ?? 0) +
        (json.usage?.completion_tokens ?? Math.ceil(content.length / 4));
      try {
        parsedJson = JSON.parse(content);
      } catch {
        return NextResponse.json(
          { error: 'invalid_json', message: 'Provider returned non-JSON content.' },
          { status: 502 },
        );
      }
      const check = parseTutorPlan(parsedJson);
      if (check.ok) {
        const cost = (tokens / 1_000_000) * 2.5;
        usage.set(month, (usage.get(month) ?? 0) + cost);
        return NextResponse.json({
          plan: check.plan,
          usage: { tokens, estimatedCostUsd: cost, monthSpendUsd: usage.get(month) ?? 0, repairRetries },
          transport: 'api',
        });
      }
      validationIssues = check.issues;
      repairRetries = attempt + 1;
    }
    return NextResponse.json(
      {
        error: 'schema_validation_failed',
        message: 'AI output failed TutorPlan validation (repair retry also failed).',
        issues: validationIssues.slice(0, 12),
      },
      { status: 422 },
    );
  } catch (e) {
    return NextResponse.json(
      { error: 'network_error', message: e instanceof Error ? e.message : 'Provider request failed.' },
      { status: 502 },
    );
  }
}
