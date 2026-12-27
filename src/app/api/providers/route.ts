import { NextResponse } from 'next/server';

/**
 * Server-side provider status — honestly reports which providers are
 * configured via environment variables. Nothing faked: unconfigured means
 * unavailable.
 */
export async function GET() {
  const hasKey = Boolean(process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY);
  const baseUrl = process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';
  return NextResponse.json({
    providers: [
      {
        kind: 'ai',
        id: 'openai-compatible',
        name: 'AI lesson generation (server adapter)',
        available: hasKey,
        detail: hasKey
          ? `Server-side adapter configured (base URL: ${baseUrl}, model: ${model}). Lessons are generated server-side and validated with Zod before import.`
          : 'Not configured. Set OPENAI_API_KEY (or HANZI_LAB_AI_KEY) to enable. Offline Curriculum and Manual ChatGPT Import work fully without credentials.',
        requires: hasKey ? 'server-key' : 'none',
      },
    ],
    baseUrl,
    model,
  });
}
