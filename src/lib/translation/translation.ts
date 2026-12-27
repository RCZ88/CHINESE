/**
 * HANZI LAB — Translation provider adapter with honest tiers (patch §2.5).
 *
 * Tier 1 (always available, offline): deterministic word-by-word gloss from the
 * local CC-CEDICT index + grammar pattern tags. This is NOT a natural-sounding
 * translation and does not pretend to be one.
 * Tier 2 (optional, online): natural sentence translation through the server
 * AI adapter (/api/translate) when a provider key is configured. When absent,
 * the offline gloss stands and the UI says so.
 */
import { splitSentences, segmentSentence, ensureSegmenter } from '../segmentation/segment';
import { lookupWord } from '../dictionary/dictionary';
import { numberedToMarked, applyToneSandhi } from '../pinyin/pinyin';
import type { GlossSegment, TranslationResult } from '../domain/types';

/** Deterministic offline word-by-word gloss of a sentence. */
export async function offlineGloss(text: string): Promise<GlossSegment[]> {
  await ensureSegmenter();
  const out: GlossSegment[] = [];
  for (const sentence of splitSentences(text)) {
    for (const tok of segmentSentence(sentence)) {
      if (tok.isPunct) {
        out.push({ text: tok.text, pinyin: '', gloss: tok.text, isPunct: true });
        continue;
      }
      const word = await lookupWord(tok.text);
      const reading = word?.r[0];
      if (reading) {
        out.push({
          text: tok.text,
          pinyin: numberedToMarked(reading.p),
          gloss: reading.d[0] ?? '',
          isPunct: false,
        });
      } else {
        out.push({ text: tok.text, pinyin: '', gloss: '(not in dictionary)', isPunct: false });
      }
    }
  }
  return out;
}

export type TranslateDirection = 'zh-en' | 'en-zh';

/** Refinement §3 — distinct, actionable online-tier failure classes. */
export type OnlineFailureReason = 'network' | 'provider' | 'malformed';

export type OnlineTranslateOutcome =
  | { ok: true; translation: string }
  | { ok: false; reason: OnlineFailureReason; message: string };

/**
 * Natural translation via the server AI adapter. Returns a discriminated outcome
 * instead of a bare null: 'provider' (no key configured / provider-side failure),
 * 'network' (the request could not be reached or the upstream fetch failed),
 * 'malformed' (the provider answered with something unusable). The caller can
 * render each class differently and offer the right recovery action.
 */
export async function translateOnlineOutcome(
  text: string,
  direction: TranslateDirection,
): Promise<OnlineTranslateOutcome> {
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, direction }),
    });
    if (!res.ok) {
      let code = '';
      let message = `Request failed (HTTP ${res.status}).`;
      try {
        const body = (await res.json()) as { error?: string; message?: string };
        code = body.error ?? '';
        if (body.message) message = body.message;
      } catch {
        // non-JSON error body — keep the status-line message
      }
      const reason: OnlineFailureReason =
        res.status === 503 || code === 'provider_not_configured' || code === 'provider_error'
          ? 'provider'
          : code === 'network_error'
            ? 'network'
            : 'malformed'; // invalid_json | empty_translation | empty_response | bad_request | unknown
      return { ok: false, reason, message };
    }
    const json = (await res.json()) as { translation?: string };
    if (!json.translation || !json.translation.trim()) {
      return { ok: false, reason: 'malformed', message: 'The provider response carried no translation.' };
    }
    return { ok: true, translation: json.translation };
  } catch (e) {
    return {
      ok: false,
      reason: 'network',
      message: e instanceof Error ? e.message : 'The request could not be sent.',
    };
  }
}

/** Back-compat shim: null = unavailable (callers that only need the value). */
export async function translateOnline(text: string, direction: TranslateDirection): Promise<string | null> {
  const outcome = await translateOnlineOutcome(text, direction);
  return outcome.ok ? outcome.translation : null;
}

/**
 * Full two-tier translation: tries the online tier first, always returns the
 * deterministic gloss, and states honestly which tier produced the output —
 * including WHICH failure class kept the online tier away, so the UI can show
 * a distinct, actionable state (retry / configure provider / provider bug).
 */
const OFFLINE_NOTES: Record<OnlineFailureReason, string> = {
  network:
    'Offline deterministic word-by-word gloss — the AI tier could not be reached (network). Retry re-requests it; the offline gloss stands meanwhile.',
  provider:
    'Offline deterministic word-by-word gloss — no AI provider is configured or the provider refused the request. Configure one in Settings → AI Providers for natural sentence translation.',
  malformed:
    'Offline deterministic word-by-word gloss — the AI provider returned an unusable response. Retry re-requests it; if it persists, the provider output is malformed.',
};

export async function translateWithTier(
  text: string,
  direction: TranslateDirection = 'zh-en',
): Promise<TranslationResult> {
  const gloss = await offlineGloss(text);
  if (direction === 'zh-en') {
    const outcome = await translateOnlineOutcome(text, direction);
    if (outcome.ok) {
      return {
        tier: 'online-ai',
        translation: outcome.translation,
        gloss,
        note: 'Natural translation produced by the configured AI provider (server adapter).',
      };
    }
    return {
      tier: 'offline-gloss',
      gloss,
      note: OFFLINE_NOTES[outcome.reason],
      onlineError: outcome.reason,
      onlineErrorMessage: outcome.message,
    };
  }
  return {
    tier: 'offline-gloss',
    gloss,
    note: 'Offline deterministic word-by-word gloss — a dictionary lookup, not a natural translation.',
  };
}

/** Citation + spoken (sandhi) pinyin for a short text — used by the reader translation panel. */
export function glossPinyinWithSandhi(segments: GlossSegment[]): { citation: string; spoken: string } {
  const syls = segments
    .filter((s) => !s.isPunct && s.pinyin)
    .flatMap((s) => {
      const hanzi = [...s.text];
      const parts = s.pinyin.split(/\s+/);
      return hanzi.map((h, i) => ({ hanzi: h, pinyin: parts[i] ?? '', tone: Number(parts[i]?.match(/(\d)$/)?.[1] ?? 5) }));
    });
  const sandhi = applyToneSandhi(syls);
  const citation = syls.map((s) => s.pinyin).join(' ');
  const spoken = sandhi.map((s) => (s.rule === 'none' ? s.pinyin : `${s.pinyin.slice(0, -1)}${s.spokenTone}`)).join(' ');
  return { citation, spoken };
}
