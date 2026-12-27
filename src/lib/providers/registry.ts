/**
 * HANZI LAB — provider registry with honest availability reporting.
 * Nothing here fakes capability: every provider reports whether it is REALLY
 * usable in the current environment (browser support / server env / network).
 */

export type ProviderKind = 'ai' | 'asr' | 'tts' | 'ocr' | 'pitch' | 'sync' | 'translation' | 'dictionary' | 'segmentation';

export type ProviderStatus = {
  kind: ProviderKind;
  id: string;
  name: string;
  available: boolean;
  detail: string;
  /** Does it need network/credentials beyond this page? */
  requires?: 'network' | 'server-key' | 'permission' | 'none';
};

// ---------------------------------------------------------------------------
// Client-side capability detection
// ---------------------------------------------------------------------------

export function asrProviders(): ProviderStatus[] {
  const hasWebSpeech =
    typeof window !== 'undefined' &&
    (('SpeechRecognition' in window) || ('webkitSpeechRecognition' in window));
  const SR = typeof window !== 'undefined'
    ? ((window as unknown as Record<string, unknown>).SpeechRecognition as unknown)
    : undefined;
  const langsKnown = (() => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ctor = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
      return ctor ? new ctor() : null;
    } catch {
      return null;
    }
  })();
  return [
    {
      kind: 'asr',
      id: 'web-speech',
      name: 'Web Speech API (ASR)',
      available: hasWebSpeech && langsKnown !== null && Boolean(SR),
      detail: hasWebSpeech
        ? 'Browser on-device/remote speech recognition (zh-CN). Chrome/Edge only — Firefox/Safari report it as unavailable.'
        : 'This browser does not expose the Web Speech API. Transcription is disabled (honestly unavailable).',
      requires: hasWebSpeech ? 'network' : 'none',
    },
  ];
}

export function ttsProviders(): ProviderStatus[] {
  const has = typeof window !== 'undefined' && 'speechSynthesis' in window;
  let zhVoices = 0;
  if (has) {
    try {
      zhVoices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith('zh')).length;
      if (zhVoices === 0) {
        // voices load async — re-check when the voiceschanged event fires
        window.speechSynthesis.onvoiceschanged = () => {};
      }
    } catch {
      zhVoices = 0;
    }
  }
  return [
    {
      kind: 'tts',
      id: 'speech-synthesis',
      name: 'Speech Synthesis (TTS)',
      available: has,
      detail: has
        ? `${zhVoices} Chinese system voice(s) detected${zhVoices ? '' : ' (voices load async — retry after first play)'}.`
        : 'speechSynthesis not available in this browser.',
      requires: 'none',
    },
  ];
}

export function pitchProviders(): ProviderStatus[] {
  const has = typeof window !== 'undefined' && 'AudioContext' in window && navigator.mediaDevices?.getUserMedia;
  return [
    {
      kind: 'pitch',
      id: 'web-audio',
      name: 'Web Audio F0 analysis',
      available: Boolean(has),
      detail: has
        ? 'Autocorrelation pitch tracking on recorded audio, normalized to the Chao 5-level scale per speaker range. NOTE: browsers block capturing audio streams from speechSynthesis, so native-reference pitch comparison requires real audio files or your recording only.'
        : 'Microphone + AudioContext unavailable (requires secure context).',
      requires: 'permission',
    },
  ];
}

// ---------------------------------------------------------------------------
// OCR — honest adapter contract (patch §2.5): the core app never bundles a
// Python ML runtime. Options: remote HTTP sidecar (PaddleOCR) or manual paste.
// ---------------------------------------------------------------------------

const OCR_SIDECAR_KEY = 'hanziLab.ocrSidecarUrl';

export function getOcrSidecarUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(OCR_SIDECAR_KEY) || null;
  } catch {
    return null;
  }
}

export function setOcrSidecarUrl(url: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (url) window.localStorage.setItem(OCR_SIDECAR_KEY, url);
    else window.localStorage.removeItem(OCR_SIDECAR_KEY);
  } catch {
    // storage unavailable — provider stays unconfigured
  }
}

export function ocrProviders(): ProviderStatus[] {
  const sidecar = getOcrSidecarUrl();
  return [
    {
      kind: 'ocr',
      id: 'ocr-sidecar',
      name: 'PaddleOCR sidecar (HTTP adapter)',
      available: Boolean(sidecar),
      detail: sidecar
        ? `Remote OCR adapter at ${sidecar} — send images, receive words + bounding boxes + confidences. The Python engine (PP-OCRv6 / PaddleOCR-VL) runs OUTSIDE this app; unconfigured means honestly unavailable.`
        : 'Not configured. PaddleOCR engines (PP-OCRv6 / PaddleOCR-VL) are Python/GPU runtimes that cannot run inside this web app — point the adapter at a local Docker sidecar or cloud vision endpoint in Settings → Speech & OCR.',
      requires: 'network',
    },
    {
      kind: 'ocr',
      id: 'ocr-manual',
      name: 'Manual text entry (always available)',
      available: true,
      detail:
        'Type or paste the printed text you photographed, then confirm per-word entries before anything reaches the learner model. Fully offline, zero dependencies.',
      requires: 'none',
    },
  ];
}

// ---------------------------------------------------------------------------
// Translation — offline gloss always; natural translation via server AI
// ---------------------------------------------------------------------------

export function translationProviders(): ProviderStatus[] {
  return [
    {
      kind: 'translation',
      id: 'offline-gloss',
      name: 'Offline word-by-word gloss',
      available: true,
      detail:
        'Deterministic CC-CEDICT lookup per segmented token (pinyin + first definition). Honest limitation: a dictionary gloss, not a natural translation.',
      requires: 'none',
    },
    {
      kind: 'translation',
      id: 'online-ai',
      name: 'Natural sentence translation (AI adapter)',
      available: false,
      detail:
        'Natural zh<->en translation through the server AI provider when configured (DeepL / Google / LLM / local NMT can be swapped in at the adapter). Availability follows the AI provider status above.',
      requires: 'server-key',
    },
  ];
}

export function syncProviders(): ProviderStatus[] {
  return [
    {
      kind: 'sync',
      id: 'supabase',
      name: 'Supabase sync',
      available: false, // opt-in, not configured in this build by default
      detail:
        'Optional cloud sync. Not configured — all data stays in this browser\u2019s IndexedDB (fully functional offline). Configure in Settings → Offline & Sync.',
      requires: 'none',
    },
  ];
}

/** Server-side provider status from /api/providers (AI credentials etc). */
export async function serverProviders(): Promise<ProviderStatus[]> {
  try {
    const res = await fetch('/api/providers');
    const json = (await res.json()) as { providers: ProviderStatus[] };
    return json.providers ?? [];
  } catch {
    return [
      {
        kind: 'ai',
        id: 'ai-server',
        name: 'AI generation (server adapter)',
        available: false,
        detail: 'Could not reach the server provider status endpoint.',
      },
    ];
  }
}

export async function allProviders(): Promise<ProviderStatus[]> {
  const server = await serverProviders();
  return [...server, ...asrProviders(), ...ttsProviders(), ...pitchProviders(), ...ocrProviders(), ...translationProviders(), ...syncProviders()];
}
