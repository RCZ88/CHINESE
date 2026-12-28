import { NextResponse } from 'next/server';

/**
 * POST /api/ai/photo-ocr — AI-VISION OCR for notebook photos.
 *
 * The notes workflow is IMAGE-first (photographed notebook pages, not PDFs):
 * this route sends the photo to the configured vision-capable model and gets
 * back a structured transcription (full text + per-word confidences) that the
 * client feeds into the SAME OcrResult contract the sidecar uses — the
 * isolation guard (low-confidence quarantine) applies unchanged.
 *
 * Honest behavior:
 *  - no provider key → 503 with setup instructions (never faked text)
 *  - provider returns unusable output → 502 with the real reason
 *  - image too large → 413 (guard: > 8 MB base64)
 */

const MAX_B64 = 8 * 1024 * 1024; // ~8 MB base64 payload

const PROMPT = `You are a precise Chinese OCR engine. Transcribe ALL visible Chinese text (simplified or traditional) in this photo of a notebook/textbook page.

Rules:
- Preserve line breaks and reading order exactly as laid out on the page.
- Include punctuation as written. Do NOT translate, do NOT correct perceived typos — transcribe faithfully.
- For each meaningful Chinese word (1-4 characters, as segmented units), give an honest confidence 0..1 reflecting legibility.
- If the photo contains no legible Chinese text, return an empty fullText and explain in notes.

Return ONLY a JSON object of this exact shape:
{
  "fullText": "the complete transcribed text with line breaks",
  "words": [{ "text": "词语", "confidence": 0.93 }],
  "notes": "short English note about quality/issues found, or empty string"
}`;

export async function POST(req: Request) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.HANZI_LAB_AI_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'provider_not_configured',
        message:
          'Photo OCR needs an AI provider key on the server (OPENAI_API_KEY / HANZI_LAB_AI_KEY with a vision-capable model). Set it in .env, or use the PaddleOCR sidecar / manual entry paths, which stay fully functional.',
      },
      { status: 503 },
    );
  }
  const baseUrl = (process.env.OPENAI_BASE_URL || process.env.HANZI_LAB_AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.HANZI_LAB_AI_VISION_MODEL || process.env.HANZI_LAB_AI_MODEL || 'gpt-4o-mini';

  let body: { imageBase64?: string; mime?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Body must be JSON.' }, { status: 400 });
  }
  const b64 = body.imageBase64;
  const mime = (body.mime || 'image/jpeg').replace(/[^a-z0-9/+.-]/gi, '');
  if (!b64 || typeof b64 !== 'string') {
    return NextResponse.json({ error: 'bad_request', message: 'imageBase64 is required.' }, { status: 400 });
  }
  if (b64.length > MAX_B64) {
    return NextResponse.json(
      { error: 'too_large', message: 'Image exceeds ~8 MB — take a tighter crop of the page, or reduce resolution.' },
      { status: 413 },
    );
  }

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: PROMPT },
              { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const hint =
        res.status === 400 || res.status === 422
          ? ` (model "${model}" may not accept images — set HANZI_LAB_AI_VISION_MODEL to a vision-capable model like gpt-4o-mini)`
          : '';
      return NextResponse.json(
        { error: 'provider_error', message: `Provider returned ${res.status}${detail.slice(0, 160) ? `: ${detail.slice(0, 160)}` : ''}${hint}` },
        { status: 502 },
      );
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[]; model?: string };
    const content = json.choices?.[0]?.message?.content ?? '';
    if (!content.trim()) {
      return NextResponse.json({ error: 'empty_response', message: 'The model returned no content.' }, { status: 502 });
    }

    // tolerant JSON extraction (some providers wrap in prose/fences)
    let raw: unknown = null;
    const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
    for (const c of fenced ? [fenced[1]] : [content, content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)]) {
      try {
        raw = JSON.parse(c);
        break;
      } catch {
        /* next candidate */
      }
    }
    if (!raw || typeof raw !== 'object') {
      return NextResponse.json(
        { error: 'invalid_json', message: `Provider returned non-JSON content: ${content.slice(0, 120)}` },
        { status: 502 },
      );
    }

    const r = raw as { fullText?: unknown; words?: unknown; notes?: unknown };
    const fullText = typeof r.fullText === 'string' ? r.fullText : '';
    const words = Array.isArray(r.words)
      ? (r.words as { text?: unknown; confidence?: unknown }[])
          .filter((w) => typeof w?.text === 'string' && (w.text as string).trim())
          .slice(0, 400)
          .map((w) => {
            const conf = typeof w.confidence === 'number' ? Math.max(0, Math.min(1, w.confidence)) : 0.5;
            return { text: (w.text as string).trim(), confidence: conf, lowConfidence: conf < 0.75 };
          })
      : [];

    return NextResponse.json({
      engine: `ai-vision:${json.model ?? model}`,
      words,
      fullText,
      notes: typeof r.notes === 'string' ? r.notes : '',
      ts: Date.now(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: 'network_error', message: e instanceof Error ? e.message : 'Provider request failed.' },
      { status: 502 },
    );
  }
}
