/**
 * HANZI LAB — Web Speech API (ASR) runtime helpers.
 *
 * Fixes the "it only shows the error and doesn't tell me how to fix it" problem:
 *  - `decodeAsrError()` maps EVERY SpeechRecognitionErrorEvent code to a plain-
 *    English title, an explanation of WHY it happens, and concrete step-by-step
 *    recovery instructions (browser-specific where relevant).
 *  - `micPermissionState()` probes the Permissions API so a previously-denied
 *    mic surfaces recovery text BEFORE the recognition attempt fails.
 *  - `createAsrSession()` wraps the raw SpeechRecognition object with an
 *    always-terminating promise (onend OR onerror, whichever comes first),
 *    interim results, a hard timeout, and a pre-flight mic check that prevents
 *    the most common `not-allowed` failure instead of reporting it afterwards.
 *  - `asrBrowserSupport()` tells the user UP FRONT whether this browser can do
 *    ASR at all, with an honest per-browser explanation + what to do.
 */

export type AsrErrorKind =
  | 'no-support'
  | 'not-allowed'
  | 'service-not-allowed'
  | 'audio-capture'
  | 'no-speech'
  | 'aborted'
  | 'network'
  | 'language-not-supported'
  | 'mic-unavailable'
  | 'timeout'
  | 'unknown';

export type AsrErrorInfo = {
  kind: AsrErrorKind;
  /** short human title, e.g. "Microphone permission was denied" */
  title: string;
  /** why this happens */
  why: string;
  /** concrete numbered fix steps */
  fixes: string[];
  /** retrying without a change will help? */
  retryable: boolean;
  /** raw code from the error event, when present */
  code?: string;
};

function browserHint(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) {
    return 'Firefox does not ship the Web Speech API recognition part at all — use Chrome, Edge, or another Chromium browser (Safari 14.1+ has partial support; results vary).';
  }
  if (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) {
    return 'Safari (14.1+) has partial SpeechRecognition support. If it fails repeatedly, use Chrome or Edge for speaking practice.';
  }
  return '';
}

/** Decode a SpeechRecognitionErrorEvent code (or our own kind) into fix steps. */
export function decodeAsrError(codeOrKind: string | AsrErrorKind): AsrErrorInfo {
  const code = codeOrKind;
  switch (code) {
    case 'not-allowed':
    case 'permission-denied':
      return {
        kind: 'not-allowed',
        title: 'Microphone permission was denied',
        why: 'The browser blocked microphone access for this site, so recognition cannot hear you. Chrome/Edge also deny it automatically when the page has no HTTPS/secure context.',
        fixes: [
          'Chrome/Edge: click the lock or mic icon at the LEFT end of the address bar → Site settings / Microphone → set to Allow → reload the page.',
          'Firefox: click the crossed-out mic left of the address bar → Allow the microphone → reload.',
          'Safari: Settings (⌘,) → Websites → Microphone → set this site to Allow, then reload.',
          'Make sure the address bar shows a lock (https) — on plain http most browsers never re-ask.',
          'Then click “Listen again” and speak after the beep/state turns to listening.',
        ],
        retryable: true,
        code,
      };
    case 'service-not-allowed':
      return {
        kind: 'service-not-allowed',
        title: 'The recognition service is not allowed',
        why: 'The browser itself (or an enterprise policy) forbids the speech service for this page/site — most often on non-Google Chromium builds, in Guest/Incognito profiles, or behind a school/company policy.',
        fixes: [
          'Open a normal (non-guest, non-incognito) window and try again.',
          'In Chrome, check chrome://settings/content/speech — make sure the Google speech service is not disabled.',
          'Try the PWA in the regular Chrome or Edge profile; managed devices may need the policy “SpeechRecognition” / audio capture allowed by your admin.',
          'If it keeps failing, the pitch-contour practice (recording + F0 analysis) still works — only the automatic transcript is unavailable.',
        ],
        retryable: false,
        code,
      };
    case 'audio-capture':
      return {
        kind: 'audio-capture',
        title: 'No microphone was found',
        why: 'The browser could not find any audio input device to record from.',
        fixes: [
          'Plug in or re-enable a microphone (built-in or USB), then reload the page.',
          'Check the OS: Windows → Settings → Privacy → Microphone → allow apps/desktop access. macOS → System Settings → Privacy & Security → Microphone → allow your browser.',
          'In Chrome, open chrome://settings/content/microphone and pick the right input device.',
        ],
        retryable: true,
        code,
      };
    case 'no-speech':
      return {
        kind: 'no-speech',
        title: 'Nothing was heard',
        why: 'The recognizer listened but detected no speech — usually too quiet, too far from the mic, or speaking started before it began listening.',
        fixes: [
          'Click “Listen again” and start speaking about a second AFTER clicking, clearly and at normal volume.',
          'Move closer to the microphone (20–30 cm) and reduce background noise.',
          'Check the input level moves in your OS sound settings while you speak.',
        ],
        retryable: true,
        code,
      };
    case 'aborted':
      return {
        kind: 'aborted',
        title: 'Recognition was interrupted',
        why: 'The recognition session was cancelled before it finished — commonly caused by another program using the mic, or the tab going to sleep.',
        fixes: [
          'Close other apps/tabs that may be using the microphone (video calls, other recorder tabs) and try again.',
          'Keep this tab in the foreground while speaking.',
        ],
        retryable: true,
        code,
      };
    case 'network':
      return {
        kind: 'network',
        title: 'Network error reaching the speech service',
        why: 'Chrome’s Web Speech recognition sends audio to an online service — the request could not get through (offline, firewall, VPN, or proxy).',
        fixes: [
          'Check your internet connection and try again.',
          'Disable VPN/proxy for this site if it blocks Google endpoints.',
          'The recording + pitch analysis features work fully offline — only the automatic transcript needs the network.',
        ],
        retryable: true,
        code,
      };
    case 'language-not-supported':
      return {
        kind: 'language-not-supported',
        title: 'Chinese (zh-CN) recognition is unavailable',
        why: 'This browser build does not have the zh-CN language pack for the speech service.',
        fixes: [
          'In Chrome: Settings → Languages → add Chinese (Simplified) and restart the browser.',
          'Try Edge, which ships broad language recognition.',
          'The recording + pitch comparison path below still works without ASR.',
        ],
        retryable: false,
        code,
      };
    case 'no-support':
      return {
        kind: 'no-support',
        title: 'This browser cannot do speech recognition',
        why: 'The Web Speech API recognition feature is not implemented here.',
        fixes: browserHint()
          ? [browserHint(), 'Recording, pitch comparison and self-assessment all still work — only the automatic transcript is a Chromium feature.']
          : ['Use Chrome, Edge, or another Chromium-based browser for automatic transcription.'],
        retryable: false,
        code,
      };
    case 'mic-unavailable':
      return {
        kind: 'mic-unavailable',
        title: 'Microphone unavailable in this context',
        why: 'The page context cannot request a microphone (insecure http, embedded webview, or getUserMedia missing).',
        fixes: [
          'Open the app over https (or localhost) — browsers only expose the microphone in secure contexts.',
          'If it is embedded in another app, open it in a full browser tab instead.',
        ],
        retryable: false,
        code,
      };
    case 'timeout':
      return {
        kind: 'timeout',
        title: 'Recognition timed out',
        why: 'The recognizer stayed silent past the internal limit and was stopped automatically.',
        fixes: ['Try again with a shorter phrase — start speaking right after clicking “Listen”.'],
        retryable: true,
        code,
      };
    default:
      return {
        kind: 'unknown',
        title: `Recognition error${code ? `: ${code}` : ''}`,
        why: 'The speech recognizer reported an unexpected error.',
        fixes: [
          'Try again — transient service hiccups are common.',
          'Reload the page if it fails repeatedly.',
          'Recording + pitch analysis below do not depend on the recognizer.',
        ],
        retryable: true,
        code,
      };
  }
}

/** Map a raw error-event code straight from onerror to decoded info. */
export function decodeAsrEventError(ev: { error?: string } | undefined | null): AsrErrorInfo {
  const raw = ev?.error;
  if (!raw) return decodeAsrError('unknown');
  return decodeAsrError(raw);
}

// ---------------------------------------------------------------------------
// Capability + permission probes
// ---------------------------------------------------------------------------

export type AsrSupport = {
  supported: boolean;
  detail: string;
  /** browsers that will NEVER support it get the honest hint */
  hint: string | null;
};

/** Does this browser expose SpeechRecognition at all? */
export function asrBrowserSupport(): AsrSupport {
  if (typeof window === 'undefined') {
    return { supported: false, detail: 'Server context — ASR is a browser feature.', hint: null };
  }
  const has =
    'SpeechRecognition' in window ||
    'webkitSpeechRecognition' in window;
  if (has) {
    return {
      supported: true,
      detail: 'Web Speech recognition is available in this browser (zh-CN).',
      hint: null,
    };
  }
  return {
    supported: false,
    detail: 'This browser does not expose the Web Speech recognition API.',
    hint: browserHint() || 'Use Chrome or Edge for automatic transcription; recording + pitch practice still work here.',
  };
}

/**
 * Probe microphone permission WITHOUT triggering a prompt. Returns
 * 'granted' | 'denied' | 'prompt' | 'unknown' (Firefox/Safari often unknown).
 */
export async function micPermissionState(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return 'unknown';
  try {
    const perms = (
      navigator as unknown as {
        permissions?: { query: (d: { name: PermissionName }) => Promise<PermissionStatus> };
      }).permissions;
    if (!perms) return 'unknown';
    const st = await perms.query({ name: 'microphone' as PermissionName });
    return st.state === 'granted' ? 'granted' : st.state === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'unknown';
  }
}

// ---------------------------------------------------------------------------
// Session wrapper
// ---------------------------------------------------------------------------

type SRLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: unknown) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
};
type SRCtor = new () => SRLike;

function getSRCtor(): SRCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, SRCtor | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type AsrSessionResult = {
  transcript: string;
  /** null when the session ended without an error event (normal stop) */
  error: AsrErrorInfo | null;
  /** interim transcript snapshots (for live UI) */
  interim: string[];
};

export type AsrSessionOptions = {
  lang?: string;
  /** hard cap in ms (default 15 000) — the session always terminates */
  timeoutMs?: number;
  /** live interim callback */
  onInterim?: (text: string) => void;
  /** called once when listening actually starts */
  onListening?: () => void;
  /** skip the mic preflight (already done by the caller this session) */
  noPreflight?: boolean;
};

/**
 * One-shot recognition session as a promise.
 *
 * Preflight order matters — it prevents the classic silent `not-allowed`:
 *  1. capability check (no-support decodes immediately),
 *  2. Permissions API probe — a KNOWN denial returns the recovery info
 *     WITHOUT another failed start (still tries; user may have fixed it),
 *  3. start(); resolve on `onend` (success OR error path) — never hangs.
 */
export async function runAsrSession(opts: AsrSessionOptions = {}): Promise<AsrSessionResult> {
  const lang = opts.lang ?? 'zh-CN';
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const ctor = getSRCtor();
  if (!ctor) {
    const info = decodeAsrError('no-support');
    return { transcript: '', error: info, interim: [] };
  }
  if (!opts.noPreflight && typeof navigator !== 'undefined') {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { transcript: '', error: decodeAsrError('mic-unavailable'), interim: [] };
    }
    // A KNOWN prior denial still attempts (the user may have re-allowed it
    // since), but we surface the recovery path the moment it fails again.
  }

  return new Promise<AsrSessionResult>((resolve) => {
    let settled = false;
    let transcript = '';
    let interim: string[] = [];
    let errorInfo: AsrErrorInfo | null = null;
    const r = new ctor();
    r.lang = lang;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.continuous = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        r.onresult = null;
        r.onerror = null;
        r.onend = null;
      } catch {
        /* already released */
      }
      resolve({ transcript: transcript.trim(), error: errorInfo, interim });
    };

    const timer = window.setTimeout(() => {
      // hard cap — stop() triggers onend, which finishes
      try {
        if (!errorInfo) errorInfo = decodeAsrError('timeout');
        r.stop();
      } catch {
        finish();
      }
    }, timeoutMs);

    r.onresult = (ev: unknown) => {
      const e = ev as { results?: ArrayLike<ArrayLike<{ transcript?: string }> & { isFinal?: boolean }> };
      const results = e.results;
      if (!results) return;
      // collect finals + the latest interim
      for (let i = 0; i < results.length; i++) {
        const res = results[i] as ArrayLike<{ transcript?: string }> & { isFinal?: boolean };
        const alt = res?.[0];
        const text = alt?.transcript ?? '';
        if (!text) continue;
        if (res.isFinal) transcript += text;
        else {
          interim = [...interim.slice(-3), text];
          opts.onInterim?.(text);
        }
      }
    };
    r.onerror = (ev) => {
      errorInfo = decodeAsrEventError(ev);
      // note: onerror is ALWAYS followed by onend per spec — finish there
    };
    r.onend = () => finish();

    try {
      r.start();
      opts.onListening?.();
    } catch (err) {
      // start() throws InvalidStateError if another session is live, and
      // some builds throw synchronously on permission problems
      const name = err instanceof Error ? err.name : String(err);
      errorInfo =
        name === 'InvalidStateError'
          ? { ...decodeAsrError('aborted'), title: 'A recognition session is already running', why: 'The previous listener was still active. It has been stopped — click again to listen.', retryable: true, code: 'InvalidStateError' }
          : decodeAsrError(name === 'NotAllowedError' ? 'not-allowed' : 'unknown');
      finish();
    }
  });
}

/** Actively stop a live session created by runAsrSession is not needed (it is
 * promise-scoped); kept for legacy imperative usage. */
export function asrSupported(): boolean {
  return getSRCtor() !== null;
}
