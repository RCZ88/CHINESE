/**
 * HANZI LAB — AI-vision photo OCR client helper (notes-first workflow).
 *
 * The notebook is IMAGES, not PDFs: this helper sends a photographed page to
 * /api/ai/photo-ocr (vision model on the server — the key never reaches the
 * browser) and returns the SAME OcrResult shape the PaddleOCR sidecar uses.
 * Honest degradation everywhere: no key → 503 with setup steps; oversized →
 * 413; provider trouble → 502 with the real message. Nothing is ever faked.
 */
import type { OcrResult } from '@/lib/domain/types';

export type PhotoOcrOutcome =
  | { ok: true; result: OcrResult & { notes?: string } }
  | { ok: false; kind: 'no-key' | 'too-large' | 'provider' | 'network'; message: string };

const MAX_FILE_BYTES = 6 * 1024 * 1024; // 6 MB raw file guard (base64 inflates ~33%)

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') && /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name);
}

/** Read a File to the {base64, mime} pair the API route expects. */
export function fileToBase64(file: File): Promise<{ imageBase64: string; mime: string }> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_FILE_BYTES) {
      reject(new Error('Image is larger than 6 MB — crop the page or reduce resolution, then retry.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      const comma = url.indexOf(',');
      const meta = url.slice(5, comma); // data:image/jpeg;base64
      const mime = meta.split(';')[0] || 'image/jpeg';
      resolve({ imageBase64: url.slice(comma + 1), mime });
    };
    reader.onerror = () => reject(new Error('Could not read the image file.'));
    reader.readAsDataURL(file);
  });
}

/** Run AI-vision OCR on one image File. Never throws — honest outcome object. */
export async function photoOcr(file: File): Promise<PhotoOcrOutcome> {
  let payload: { imageBase64: string; mime: string };
  try {
    payload = await fileToBase64(file);
  } catch (e) {
    return { ok: false, kind: 'too-large', message: e instanceof Error ? e.message : String(e) };
  }
  try {
    const res = await fetch('/api/ai/photo-ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 503) {
      return {
        ok: false,
        kind: 'no-key',
        message:
          'Photo OCR needs a server AI key (OPENAI_API_KEY / HANZI_LAB_AI_KEY with a vision model like gpt-4o-mini). Until then: paste the page text via "Paste text", or configure the PaddleOCR sidecar in Settings → Speech & OCR.',
      };
    }
    if (res.status === 413) {
      const j = (await res.json().catch(() => ({}))) as { message?: string };
      return { ok: false, kind: 'too-large', message: j.message ?? 'Image too large.' };
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { message?: string };
      return { ok: false, kind: 'provider', message: j.message ?? `OCR request failed (${res.status}).` };
    }
    const j = (await res.json()) as OcrResult & { notes?: string };
    if (!j || !Array.isArray(j.words)) {
      return { ok: false, kind: 'provider', message: 'The OCR response was malformed — nothing was imported.' };
    }
    return { ok: true, result: j };
  } catch (e) {
    return { ok: false, kind: 'network', message: e instanceof Error ? e.message : 'Network error during OCR.' };
  }
}
