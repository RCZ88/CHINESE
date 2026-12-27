'use client';

/**
 * HANZI LAB — microphone permission + speaking recorder hooks (refinement §4).
 *
 * Explicitly separates the states the instruction demands:
 *  - speech synthesis (TTS) availability — ProviderStatusBanner / SpeakerButton
 *  - speech recognition (ASR) availability — asrProviders() registry
 *  - microphone permission — useMicPermission() below
 *  - pitch analysis — AudioContext F0 pipeline in useSpeakingRecorder()
 *
 * The permission hook NEVER leaves the user at a dead end: a prior denial is
 * detected via the Permissions API where the browser exposes it, and the
 * denied state carries browser-specific recovery instructions plus a retry
 * action (getUserMedia re-attempt — some browsers re-prompt from the address
 * bar icon; Chrome shows the blocked-mic path in its own settings UI).
 */
import * as React from 'react';
import { extractF0, toChaoScale, smoothLevels } from '@/lib/audio/f0';

export type MicPermissionState =
  | 'unknown' // not asked yet this session
  | 'prompt' // Permissions API says not decided
  | 'granted'
  | 'denied' // previously denied — needs browser-settings recovery or re-prompt
  | 'unavailable'; // no getUserMedia API (insecure context / old browser)

export type MicPermission = {
  state: MicPermissionState;
  /** true while the getUserMedia request is in flight */
  requesting: boolean;
  /** ask for the microphone — resolves to the new state */
  request: () => Promise<MicPermissionState>;
  /** last error detail (diagnostics only) */
  detail: string | null;
};

export function useMicPermission(): MicPermission {
  const [state, setState] = React.useState<MicPermissionState>('unknown');
  const [requesting, setRequesting] = React.useState(false);
  const [detail, setDetail] = React.useState<string | null>(null);

  // Probe the Permissions API so a PREVIOUSLY denied grant shows recovery text
  // immediately instead of a useless re-ask.
  React.useEffect(() => {
    let alive = true;
    (async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (alive) setState('unavailable');
        return;
      }
      try {
        const perms = (navigator as unknown as { permissions?: { query: (d: { name: PermissionName }) => Promise<PermissionStatus> } }).permissions;
        if (!perms) return;
        const status = await perms.query({ name: 'microphone' as PermissionName });
        if (!alive) return;
        setState(status.state === 'granted' ? 'granted' : status.state === 'denied' ? 'denied' : 'prompt');
      } catch {
        /* Firefox/Safari: 'microphone' permission name unsupported — stays 'unknown' */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const request = React.useCallback(async (): Promise<MicPermissionState> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setState('unavailable');
      return 'unavailable';
    }
    setRequesting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop()); // permission check only — recorder opens its own stream
      setState('granted');
      setDetail(null);
      return 'granted';
    } catch (err) {
      const name = err instanceof Error ? err.name : String(err);
      const denied = name === 'NotAllowedError' || name === 'PermissionDeniedError';
      const next: MicPermissionState = denied ? 'denied' : 'unavailable';
      setState(next);
      setDetail(name);
      return next;
    } finally {
      setRequesting(false);
    }
  }, []);

  return { state, requesting, request, detail };
}

/**
 * Browser-specific recovery text for the denied state — never a bare
 * "permission required" without an action (§4).
 */
export function micDeniedRecoveryHint(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = navigator.userAgent;
  const isChromium = /Chrome|Edg|Chromium|Brave/.test(ua) && !/Firefox/.test(ua);
  const isFirefox = /Firefox/.test(ua);
  const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua);
  if (isFirefox) {
    return 'Firefox: click the crossed-out mic icon left of the address bar → remove the block for this site → reload, or open Settings → Privacy & Security → Permissions → Microphone and reset it.';
  }
  if (isSafari) {
    return 'Safari: Settings (⌘,) → Websites → Microphone → set this site to Allow, then reload the page. If it was blocked earlier, Safari remembers per-site — clearing it here re-enables the prompt.';
  }
  if (isChromium) {
    return 'Chrome/Edge: click the mic/lock icon in the address bar → Microphone → Allow (or Site settings → Microphone → Allow), then reload. Browsers do not expose a direct settings link — recovery goes through the address-bar site controls.';
  }
  return 'The browser blocked microphone access for this site. Open the site permissions from the address bar controls, allow the microphone, and reload the page.';
}

export type RecorderState = 'idle' | 'requesting' | 'recording' | 'processing';

export type RecordingResult = {
  levels: { t: number; level: number }[];
  durationMs: number;
  blob: Blob | null;
};

/**
 * Recorder + pitch analysis (local F0 → Chao scale). On stop, decodes the
 * blob and computes the learner contour. When AudioContext is unavailable the
 * blob is still returned — ASR/manual assessment remain usable.
 */
export function useSpeakingRecorder(onResult: (r: RecordingResult) => void) {
  const [recState, setRecState] = React.useState<RecorderState>('idle');
  const mrRef = React.useRef<MediaRecorder | null>(null);
  const chunks = React.useRef<Blob[]>([]);
  const mic = useMicPermission();

  const processBlob = React.useCallback(
    async (blob: Blob) => {
      setRecState('processing');
      try {
        const Ctor =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) {
          onResult({ levels: [], durationMs: 0, blob });
          return;
        }
        const ctx = new Ctor();
        const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
        const samples = buf.getChannelData(0);
        const points = extractF0(samples, buf.sampleRate);
        const smoothed = smoothLevels(toChaoScale(points));
        onResult({ levels: smoothed, durationMs: Math.round(buf.duration * 1000), blob });
        await ctx.close();
      } catch {
        onResult({ levels: [], durationMs: 0, blob });
      } finally {
        setRecState('idle');
      }
    },
    [onResult],
  );

  const start = React.useCallback(async (): Promise<boolean> => {
    if (mrRef.current) return true;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }
    try {
      setRecState('requesting');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunks.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.current.push(e.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        mrRef.current = null;
        const blob = new Blob(chunks.current, { type: mr.mimeType || 'audio/webm' });
        void processBlob(blob);
      };
      mr.start();
      mrRef.current = mr;
      setRecState('recording');
      return true;
    } catch {
      setRecState('idle');
      return false;
    }
  }, [processBlob]);

  const stop = React.useCallback(() => {
    const mr = mrRef.current;
    if (mr && mr.state !== 'inactive') mr.stop();
    else {
      mrRef.current = null;
      setRecState('idle');
    }
  }, []);

  React.useEffect(() => {
    return () => {
      // stop any live recorder when the panel unmounts mid-recording
      const mr = mrRef.current;
      if (mr && mr.state !== 'inactive') {
        mr.onstop = null;
        mr.stop();
      }
    };
  }, []);

  return { recState, start, stop, mic };
}
