'use client';

/**
 * Settings → Speech & OCR — the speech/OCR capability panel.
 *
 * ASR, TTS and pitch report HONEST browser limits (Web Speech is
 * Chrome/Edge-only; speechSynthesis output cannot be pitch-analyzed). The OCR
 * sidecar is a remote HTTP adapter — PaddleOCR engines are Python runtimes
 * that run OUTSIDE this app; unconfigured means honestly unavailable while
 * manual paste always works.
 */
import * as React from 'react';
import Link from 'next/link';
import { Volume2, Mic, ScanText, CircleCheck, TriangleAlert, Save, Trash2 } from 'lucide-react';
import { asrProviders, ttsProviders, pitchProviders, ocrProviders, getOcrSidecarUrl, setOcrSidecarUrl } from '@/lib/providers/registry';
import type { ProviderStatus } from '@/lib/providers/registry';
import { ProviderStatusBanner } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/controls';
import { SettingsCard, MonoNote, StatusChip, FeedbackLine } from '@/components/settings/SettingsCard';
import { cn } from '@/lib/utils';

const SIDECAR_CONTRACT = `POST { "imageBase64": "<data or raw base64>" }  →  <url>/ocr
←  { "engine": string,
     "words": [ { "text": string, "confidence": 0..1,
                  "box": { "x": px, "y": px, "w": px, "h": px },
                  "lowConfidence": boolean } ],
     "fullText": string }`;

export function SpeechOcrTab() {
  // ---- capability detection after mount (window-dependent) ----
  const [asr, setAsr] = React.useState<ProviderStatus | null>(null);
  const [tts, setTts] = React.useState<ProviderStatus | null>(null);
  const [pitch, setPitch] = React.useState<ProviderStatus | null>(null);
  const [zhVoices, setZhVoices] = React.useState<number | null>(null);
  const [micPerm, setMicPerm] = React.useState<string | null>(null);
  const [audioCtxOk, setAudioCtxOk] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    // client capability detection — deferred to a microtask so the effect body
    // itself never triggers a synchronous cascading setState
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setAsr(asrProviders()[0] ?? null);
      setTts(ttsProviders()[0] ?? null);
      setPitch(pitchProviders()[0] ?? null);
      setAudioCtxOk(typeof window !== 'undefined' && 'AudioContext' in window);
      try {
        setZhVoices(window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith('zh')).length);
      } catch {
        setZhVoices(0);
      }
    });
    // permission state (not supported everywhere — stays null then, honestly)
    navigator.permissions
      ?.query({ name: 'microphone' } as PermissionDescriptor)
      .then((s) => {
        if (cancelled) return;
        setMicPerm(s.state);
        s.onchange = () => setMicPerm(s.state);
      })
      .catch(() => {
        if (!cancelled) setMicPerm(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // voices load asynchronously in most browsers — re-count when they arrive
  React.useEffect(() => {
    const sync = () => {
      try {
        setZhVoices(window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith('zh')).length);
      } catch {
        /* voices unavailable — count stays as-is */
      }
    };
    window.speechSynthesis?.addEventListener?.('voiceschanged', sync);
    return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', sync);
  }, []);

  // ---- TTS test ----
  const [ttsNote, setTtsNote] = React.useState<string | null>(null);
  const testTts = () => {
    try {
      const u = new SpeechSynthesisUtterance('我们一起学习汉字。');
      u.lang = 'zh-CN';
      const zh = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith('zh'));
      if (zh) u.voice = zh;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      setTtsNote('Speaking “我们一起学习汉字。” with a Chinese system voice.');
    } catch (e) {
      setTtsNote(`TTS failed in this browser: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // ---- live mic request ----
  const [micNote, setMicNote] = React.useState<string | null>(null);
  const [micBusy, setMicBusy] = React.useState(false);
  const requestMic = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicNote('getUserMedia is unavailable in this context (requires secure context / https or localhost).');
      return;
    }
    setMicBusy(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicNote('Microphone granted — this was a permission test only, nothing was recorded or stored.');
    } catch (e) {
      const err = e instanceof DOMException ? e : null;
      setMicNote(
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          ? 'Microphone denied — pitch practice falls back to self-assessment; nothing is faked.'
          : `Microphone test failed: ${err?.name ?? (e instanceof Error ? e.message : String(e))}`,
      );
    } finally {
      setMicBusy(false);
    }
  };

  // ---- OCR sidecar ----
  const [sidecarDraft, setSidecarDraft] = React.useState<string>('');
  const [sidecarSaved, setSidecarSaved] = React.useState<string | null>(null);
  const [ocrNote, setOcrNote] = React.useState<string | null>(null);
  const [ocrManual, setOcrManual] = React.useState<ProviderStatus | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const current = getOcrSidecarUrl();
      setSidecarDraft(current ?? '');
      setSidecarSaved(current);
      const [, manual] = ocrProviders();
      setOcrManual(manual ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const saveSidecar = () => {
    const trimmed = sidecarDraft.trim();
    if (!trimmed) {
      setOcrNote('Enter a sidecar base URL (e.g. http://127.0.0.1:8000) or press Clear.');
      return;
    }
    setOcrSidecarUrl(trimmed);
    setSidecarSaved(trimmed);
    setOcrNote(`Saved — the OCR pipeline will POST to ${trimmed}/ocr.`);
  };

  const clearSidecar = () => {
    setOcrSidecarUrl(null);
    setSidecarDraft('');
    setSidecarSaved(null);
    setOcrNote('Cleared — the sidecar adapter is honestly unconfigured until you set one again.');
  };

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* ---------------- ASR ---------------- */}
      <SettingsCard
        title="Speech recognition (ASR)"
        label="Transcription"
        badge={
          <StatusChip tone={asr?.available ? 'jade' : 'ochre'}>{asr?.available ? 'Available' : 'Unavailable'}</StatusChip>
        }
      >
        <ProviderStatusBanner status={asr ?? loadingStatus('Web Speech API (ASR)')} compact />
        <p className="mt-2 text-xs leading-relaxed text-ink-3">
          Honest limits: the Web Speech API works in Chrome/Edge only — Firefox and Safari expose no recognizer, and the
          app reports it as unavailable rather than pretending. Remote recognition needs network.
        </p>
      </SettingsCard>

      {/* ---------------- TTS ---------------- */}
      <SettingsCard
        title="Speech synthesis (TTS)"
        label="Reference audio"
        badge={
          <StatusChip tone={tts?.available ? 'jade' : 'ochre'}>
            {zhVoices === null ? 'Detecting…' : `${zhVoices} zh voice${zhVoices === 1 ? '' : 's'}`}
          </StatusChip>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={testTts} disabled={!tts?.available}>
              <Volume2 size={13} /> Test TTS
            </Button>
            {ttsNote ? <FeedbackLine tone="info">{ttsNote}</FeedbackLine> : null}
          </div>
          <ProviderStatusBanner status={tts ?? loadingStatus('Speech Synthesis (TTS)')} compact />
          <div className="rounded-card border border-ochre/40 bg-ochre-soft p-2.5 text-xs leading-relaxed text-ochre">
            <TriangleAlert size={13} className="mr-1 inline align-[-2px]" aria-hidden />
            Browser TTS audio cannot be pitch-analyzed (browser restriction) — pitch comparison uses your recordings, not
            synthesized speech.
          </div>
        </div>
      </SettingsCard>

      {/* ---------------- Pitch / mic ---------------- */}
      <SettingsCard
        title="Pitch analysis"
        label="F0 · Chao scale"
        badge={
          <StatusChip tone={audioCtxOk ? 'jade' : 'ochre'}>{audioCtxOk ? 'AudioContext ready' : 'No AudioContext'}</StatusChip>
        }
      >
        <div className="space-y-3">
          <ProviderStatusBanner status={pitch ?? loadingStatus('Web Audio F0 analysis')} compact />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="subtle" size="sm" onClick={() => void requestMic()} disabled={micBusy}>
              <Mic size={13} /> {micBusy ? 'Requesting…' : 'Request microphone'}
            </Button>
            <MonoNote>
              mic permission: {micPerm === null ? 'unknown (Permissions API unavailable here)' : micPerm}
            </MonoNote>
          </div>
          {micNote ? <FeedbackLine tone={micNote.includes('granted') ? 'ok' : 'warn'}>{micNote}</FeedbackLine> : null}
        </div>
      </SettingsCard>

      {/* ---------------- OCR ---------------- */}
      <SettingsCard
        title="OCR sidecar"
        label="PaddleOCR adapter"
        badge={
          <StatusChip tone={sidecarSaved ? 'jade' : 'ochre'}>{sidecarSaved ? 'Configured' : 'Unconfigured'}</StatusChip>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="url"
              inputMode="url"
              placeholder="http://127.0.0.1:8000"
              className="sm:max-w-xs"
              value={sidecarDraft}
              onChange={(e) => setSidecarDraft(e.target.value)}
              aria-label="OCR sidecar base URL"
            />
            <div className="flex gap-2">
              <Button variant="primary" size="sm" onClick={saveSidecar}>
                <Save size={13} /> Save
              </Button>
              <Button variant="ghost" size="sm" onClick={clearSidecar} disabled={!sidecarSaved}>
                <Trash2 size={13} /> Clear
              </Button>
            </div>
          </div>
          <div
            className={cn(
              'flex items-start gap-2 rounded-card border px-3 py-2 text-xs leading-relaxed',
              sidecarSaved
                ? 'border-jade/40 bg-jade-soft text-jade'
                : 'border-ochre/30 bg-ochre-soft text-ink-2',
            )}
            role="status"
          >
            {sidecarSaved ? (
              <CircleCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
            ) : (
              <ScanText size={14} className="mt-0.5 shrink-0" aria-hidden />
            )}
            <span>
              {sidecarSaved ? (
                <>
                  Sidecar adapter configured at <span className="font-mono">{sidecarSaved}</span> — images are sent there
                  for recognition. The Python engines (PP-OCRv6 / PaddleOCR-VL) themselves run OUTSIDE this app, in your
                  Docker sidecar or cloud vision endpoint.
                </>
              ) : (
                <>
                  Not configured — honestly unavailable. PaddleOCR engines (PP-OCRv6 / PaddleOCR-VL) are Python/GPU
                  runtimes that cannot run inside this web app; point this field at a local sidecar to enable image OCR.
                </>
              )}{' '}
              <Link href="/handwriting/ocr" className="text-ink underline underline-offset-2 hover:text-cinnabar">
                Open the OCR pipeline
              </Link>
            </span>
          </div>
          {ocrManual ? <ProviderStatusBanner status={ocrManual} compact /> : null}
          {ocrNote ? <FeedbackLine tone="info">{ocrNote}</FeedbackLine> : null}
          <div>
            <MonoNote className="mb-1">Recommended sidecar contract</MonoNote>
            <pre className="max-w-full overflow-x-auto rounded-card border border-hairline bg-inspector p-3 font-mono text-[10.5px] leading-relaxed text-ink-2">
              {SIDECAR_CONTRACT}
            </pre>
          </div>
        </div>
      </SettingsCard>
    </div>
  );
}

/** Placeholder status while client detection has not run yet (SSR/hydration). */
function loadingStatus(name: string): ProviderStatus {
  return { kind: 'asr', id: 'pending', name, available: false, detail: 'Detecting…' };
}
