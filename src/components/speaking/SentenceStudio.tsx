'use client';

/**
 * SentenceStudio — Studio B of the Speaking & Tone Studio.
 *
 * Phrase sources: Tatoeba examples (lookup by word) or free text; default is
 * the FIRST REAL Tatoeba example of 学习 (no hardcoded fake sentences). The
 * phrase renders with per-syllable pinyin chips (tone-colored underline); long
 * phrases paginate by clause with prev/next. Recording runs MediaRecorder →
 * AudioBuffer → the f0.ts pipeline (extractF0 → toChaoScale → smoothLevels)
 * and overlays YOUR Chao levels against referenceContour(tone) per syllable
 * (even time split — honest caption). coachingCue() gives the one-line English
 * coach tip. ASR (Web Speech, Chrome/Edge only) transcribes and diffs
 * char-level against the phrase. Mic denied → honest self-assessment fallback.
 */
import * as React from 'react';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { lookupWord, getExamples } from '@/lib/dictionary/dictionary';
import { pinyinForText, TONE_DESCRIPTIONS } from '@/lib/pinyin/pinyin';
import { splitSentences } from '@/lib/segmentation/segment';
import { extractF0, toChaoScale, smoothLevels, referenceContour, coachingCue } from '@/lib/audio/f0';
import { asrProviders, pitchProviders } from '@/lib/providers/registry';
import type { ProviderStatus } from '@/lib/providers/registry';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { Input } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { KeycapHint, Toast } from '@/components/hwshared/bits';
import { micDeniedRecoveryHint } from './useSpeakingRecorder';
import { Mic, Square, AudioLines, ChevronLeft, ChevronRight, Search, RotateCw } from 'lucide-react';

const CJK_RE = /[\u4e00-\u9fff]/;
const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];
type Level = { t: number; level: number };
type Syl = { hanzi: string; pinyin: string; tone: number };

/** pinyin-pro neutral tone arrives as digit 0 — map to Chao 5 (neutral). */
function toneOf(syl: string): number {
  const d = syl.match(/(\d)$/)?.[1];
  if (!d) return 5;
  const n = Number(d);
  return n === 0 ? 5 : n;
}

/** Paginate by clause: sentences first (splitSentences), commas inside long sentences. */
function pagesOf(phrase: string): string[] {
  const pages: string[] = [];
  for (const s of splitSentences(phrase)) {
    const cjkCount = [...s].filter((ch) => CJK_RE.test(ch)).length;
    if (cjkCount > 8) {
      const clauses = s
        .split(/(?<=[，、；,;])\s*/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (clauses.length > 1) {
        pages.push(...clauses);
        continue;
      }
    }
    pages.push(s);
  }
  return pages.length ? pages : [phrase];
}

const TONE_UNDERLINE: Record<number, string> = {
  1: 'border-indigo',
  2: 'border-jade',
  3: 'border-ochre',
  4: 'border-cinnabar',
  5: 'border-ink-3/50',
};

// ---------------------------------------------------------------------------
// F0 overlay chart — reference contour (jade) vs learner Chao levels (ink)
// ---------------------------------------------------------------------------
function F0OverlayChart({ levels, duration, syls }: { levels: Level[]; duration: number; syls: Syl[] }) {
  const W = 640;
  const H = 190;
  const PX = 34;
  const PY = 18;
  const tones = syls.map((s) => s.tone);
  const n = Math.max(1, tones.length);
  const tMax = Math.max(duration, levels[levels.length - 1]?.t ?? 0, 0.4);
  const x = (t: number) => PX + (t / tMax) * (W - 2 * PX);
  const y = (level: number) => H - PY - ((level - 1) / 4) * (H - 2 * PY);
  const ref = referenceContour(tones);

  let refPath = '';
  ref.forEach((r, i) => {
    const x0 = x((i / n) * tMax);
    const x1 = x(((i + 1) / n) * tMax);
    refPath += `M ${x0.toFixed(1)} ${y(r.startLevel).toFixed(1)} L ${x1.toFixed(1)} ${y(r.endLevel).toFixed(1)} `;
  });
  const learnerPts = levels.map((l) => `${x(l.t).toFixed(1)},${y(l.level).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Pitch contour comparison chart">
      {/* Chao level gridlines + labels */}
      {[1, 2, 3, 4, 5].map((lv) => (
        <g key={lv}>
          <line x1={PX} y1={y(lv)} x2={W - PX} y2={y(lv)} stroke="var(--hairline)" strokeWidth={1} />
          <text x={PX - 8} y={y(lv) + 3} textAnchor="end" className="fill-[var(--ink-3)] font-mono" fontSize={9}>
            {lv}
          </text>
        </g>
      ))}
      {/* syllable boundaries (even time split) + hanzi labels */}
      {Array.from({ length: n }, (_, i) => {
        const bx = x((i / n) * tMax);
        const mid = x(((i + 0.5) / n) * tMax);
        return (
          <g key={i}>
            <line x1={bx} y1={PY} x2={bx} y2={H - PY} stroke="var(--hairline)" strokeWidth={1} strokeDasharray="3 4" />
            <text x={mid} y={H - 5} textAnchor="middle" className="fill-[var(--ink-2)] font-hanzi" fontSize={11}>
              {syls[i]?.hanzi ?? ''}
            </text>
          </g>
        );
      })}
      {/* reference contour — jade */}
      <path d={refPath} stroke="var(--jade)" strokeWidth={2.5} fill="none" strokeLinecap="round" />
      {/* learner levels — ink points + line */}
      {learnerPts ? <polyline points={learnerPts} stroke="var(--ink)" strokeWidth={1.5} fill="none" opacity={0.7} /> : null}
      {levels.map((l, i) => (
        <circle key={i} cx={x(l.t)} cy={y(l.level)} r={2.2} fill="var(--ink)" />
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// ASR transcript diff (positional char comparison — honest, no fuzzy matching)
// ---------------------------------------------------------------------------
function TranscriptDiff({ target, said }: { target: string; said: string }) {
  const tgt = [...target].filter((ch) => CJK_RE.test(ch));
  const sed = [...said].filter((ch) => CJK_RE.test(ch));
  const cells = tgt.map((ch, i) => ({ ch, said: sed[i] ?? null, ok: sed[i] === ch }));
  const extra = sed.slice(tgt.length);
  const matched = cells.filter((c) => c.ok).length;
  return (
    <div>
      <p className="mb-1.5 font-mono text-[11px] text-ink-3">
        {matched}/{tgt.length} chars matched · positional comparison, no fuzzy matching
      </p>
      <p className="font-hanzi text-xl leading-relaxed">
        {cells.map((c, i) => (
          <span
            key={i}
            className={c.ok ? 'text-jade' : 'text-cinnabar underline decoration-cinnabar decoration-2 underline-offset-4'}
            title={c.ok ? undefined : `said ${c.said ?? '—'}`}
          >
            {c.ch}
          </span>
        ))}
        {extra.map((ch, i) => (
          <span key={`x${i}`} className="text-ochre" title="extra character in transcript">
            {ch}
          </span>
        ))}
      </p>
      <p className="mt-1.5 text-[11px] text-ink-3">transcript: {said}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------

type SRResultItem = { transcript: string };
type SRResult = { results: ArrayLike<ArrayLike<SRResultItem>> };
type SRLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: SRResult) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
};
type SRCtor = new () => SRLike;

export function SentenceStudio({ initialText }: { initialText?: string | null } = {}) {
  // phrase sources
  const [phrase, setPhrase] = React.useState<string | null>(null);
  const [defaultLoaded, setDefaultLoaded] = React.useState(false);
  const [lookup, setLookup] = React.useState('');
  const [lookupMsg, setLookupMsg] = React.useState<string | null>(null);
  const [lookupExamples, setLookupExamples] = React.useState<{ word: string; pairs: [string, string][] } | null>(null);
  const [freeText, setFreeText] = React.useState('');
  const [pageIdx, setPageIdx] = React.useState(0);

  // providers (client-only)
  const [pitchStatus, setPitchStatus] = React.useState<ProviderStatus | null>(null);
  const [asrStatus, setAsrStatus] = React.useState<ProviderStatus | null>(null);

  // recording
  const [recState, setRecState] = React.useState<'idle' | 'requesting' | 'recording' | 'processing'>('idle');
  const [levels, setLevels] = React.useState<Level[] | null>(null);
  const [duration, setDuration] = React.useState<number | null>(null);
  // mic gate: 'denied' carries browser-specific recovery (shared helper below);
  // 'unavailable' means no getUserMedia at all — self-assessment stays honest either way
  const [micGate, setMicGate] = React.useState<'denied' | 'unavailable' | null>(null);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const chunks = React.useRef<Blob[]>([]);

  // ASR
  const [transcript, setTranscript] = React.useState<string | null>(null);
  const [asrRunning, setAsrRunning] = React.useState(false);
  const [asrError, setAsrError] = React.useState<string | null>(null);
  const asrRef = React.useRef<SRLike | null>(null);

  // self-assessment
  const [selfRating, setSelfRating] = React.useState<number | null>(null);
  // failed self-assessment write: the rating the user chose + the real error
  const [selfSaveError, setSelfSaveError] = React.useState<{ rating: number; message: string } | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  // default phrase: the deep-linked lesson sentence (?q=…) if provided, else
  // the FIRST REAL Tatoeba example of 学习 (loaded after mount).
  // Day-1: the examples pack ingests asynchronously — retry while empty (bounded)
  // so the studio self-heals instead of showing a false "no examples" state.
  React.useEffect(() => {
    let alive = true;
    let tries = 0;
    const attempt = async () => {
      if (initialText) {
        if (alive) {
          setFreeText(initialText);
          applyPhrase(initialText);
          setDefaultLoaded(true);
        }
        return;
      }
      const pairs = await getExamples('学习');
      if (!alive) return;
      if (pairs.length) {
        setPhrase(pairs[0][0]);
        setDefaultLoaded(true);
        return;
      }
      tries += 1;
      setDefaultLoaded(true);
      if (tries < 30) window.setTimeout(() => void attempt(), 4000);
    };
    void attempt();
    void Promise.resolve().then(() => {
      if (!alive) return;
      setPitchStatus(pitchProviders()[0] ?? null);
      setAsrStatus(asrProviders()[0] ?? null);
    });
    return () => {
      alive = false;
    };
  }, [initialText]);

  const pages = React.useMemo(() => (phrase ? pagesOf(phrase) : []), [phrase]);
  // clamp during derivation (no effect needed)
  const safeIdx = Math.min(pageIdx, Math.max(0, pages.length - 1));
  const page = pages[safeIdx] ?? '';

  // per-syllable pinyin (CJK-only extraction guarantees 1:1 alignment)
  const syls = React.useMemo<(Syl | null)[]>(() => {
    if (!page) return [];
    const chars = [...page];
    const cjk = chars.filter((ch) => CJK_RE.test(ch)).join('');
    if (!cjk) return [];
    const marked = pinyinForText(cjk, 'tone');
    const numbered = pinyinForText(cjk, 'num');
    let k = 0;
    return chars.map((ch) => {
      if (!CJK_RE.test(ch)) return null;
      const idx = k++;
      return { hanzi: ch, pinyin: marked[idx] ?? '', tone: toneOf(numbered[idx] ?? '') };
    });
  }, [page]);

  const resetRecording = () => {
    setLevels(null);
    setDuration(null);
    setTranscript(null);
    setAsrError(null);
    setSelfRating(null);
    setSelfSaveError(null);
  };

  const applyPhrase = (p: string) => {
    setPhrase(p);
    setPageIdx(0);
    resetRecording();
  };

  // ---------------------------------------------------------------- recording
  const processBlob = async (blob: Blob) => {
    setRecState('processing');
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        setLevels([]);
        setDuration(null);
        return;
      }
      const ctx = new Ctor();
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const samples = buf.getChannelData(0);
      const points = extractF0(samples, buf.sampleRate);
      const smoothed = smoothLevels(toChaoScale(points));
      setLevels(smoothed);
      setDuration(buf.duration);
      await ctx.close();
    } catch {
      setLevels([]);
      setDuration(null);
    } finally {
      setRecState('idle');
    }
  };

  const startRecording = React.useCallback(async () => {
    if (mediaRecorderRef.current) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicGate('unavailable');
      return;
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
        mediaRecorderRef.current = null;
        const blob = new Blob(chunks.current, { type: mr.mimeType || 'audio/webm' });
        void processBlob(blob);
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setMicGate(null);
      setRecState('recording');
      setTranscript(null);
    } catch (err) {
      // same classification as useMicPermission(): permission denial vs anything else
      const name = err instanceof Error ? err.name : String(err);
      setMicGate(name === 'NotAllowedError' || name === 'PermissionDeniedError' ? 'denied' : 'unavailable');
      setRecState('idle');
    }
  }, []);

  const stopRecording = React.useCallback(() => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') mr.stop();
    else {
      mediaRecorderRef.current = null;
      setRecState('idle');
    }
  }, []);

  // desktop: hold Space to record (keydown/keyup). Buttons keep native Space activation.
  React.useEffect(() => {
    const isTyping = (t: HTMLElement | null) =>
      Boolean(t && (TYPING_TAGS.includes(t.tagName) || t.tagName === 'BUTTON' || t.isContentEditable));
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (isTyping(t)) return;
      e.preventDefault();
      void startRecording();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const t = e.target as HTMLElement | null;
      if (isTyping(t)) return;
      e.preventDefault();
      stopRecording();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [startRecording, stopRecording]);

  // mobile: hold mic (pointerdown/up). click toggles on desktop.
  const touchSession = React.useRef(false);
  const onMicPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      touchSession.current = true;
      void startRecording();
    }
  };
  const onMicPointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      stopRecording();
      window.setTimeout(() => {
        touchSession.current = false;
      }, 350);
    }
  };
  const onMicClick = () => {
    if (touchSession.current) return;
    if (mediaRecorderRef.current?.state === 'recording') stopRecording();
    else void startRecording();
  };

  // --------------------------------------------------------------------- ASR
  const transcribe = () => {
    if (asrRunning) return;
    const ctor = (window as unknown as Record<string, SRCtor | undefined>).SpeechRecognition ?? (window as unknown as Record<string, SRCtor | undefined>).webkitSpeechRecognition;
    if (!ctor) return;
    const r = new ctor();
    r.lang = 'zh-CN';
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (ev) => {
      const item = ev.results?.[0]?.[0];
      setTranscript(item?.transcript ?? '');
    };
    r.onerror = (ev) => {
      setAsrError(ev?.error ? `Recognition error: ${ev.error}` : 'Recognition error');
    };
    r.onend = () => setAsrRunning(false);
    asrRef.current = r;
    setAsrError(null);
    setAsrRunning(true);
    r.start();
  };

  // ------------------------------------------------------- self-assessment
  const rateSelf = React.useCallback(
    async (rating: number) => {
      // honest ledger: a graded attempt row on the pronunciation dimension.
      // Persist FIRST — the recorded UI state only appears after a real write.
      try {
        await db.attempts.put({
          id: ulid(),
          ts: Date.now(),
          dimension: 'pronunciation',
          kind: 'lesson-exercise',
          correct: rating >= 3,
          response: `self-assessment ${rating}/4`,
          expected: page,
        });
      } catch (err) {
        // no recorded state, no success toast — just the real error + Retry
        setSelfRating(null);
        setSelfSaveError({ rating, message: err instanceof Error ? err.message : String(err) });
        return;
      }
      setSelfSaveError(null);
      setSelfRating(rating);
      setToast(`Self-assessment ${rating}/4 recorded on the pronunciation dimension.`);
      window.setTimeout(() => setToast(null), 4000);
    },
    [page],
  );

  // ------------------------------------------------------------------ lookup
  const doLookup = async () => {
    const q = lookup.trim();
    if (!q) return;
    setLookupMsg(null);
    setLookupExamples(null);
    const w = await lookupWord(q);
    if (!w) {
      setLookupMsg(`No dictionary entry for “${q}” — nothing faked.`);
      return;
    }
    const pairs = await getExamples(q);
    if (!pairs.length) {
      setLookupMsg(`Entry found for “${q}”, but no Tatoeba examples are indexed for it.`);
      return;
    }
    setLookupExamples({ word: q, pairs: pairs.slice(0, 6) });
  };

  const cue = levels && levels.length ? coachingCue(levels, syls.map((s) => (s?.tone ?? 5))) : null;

  return (
    <div className="flex flex-col gap-4">
      {toast ? <Toast message={toast} onDismiss={() => setToast(null)} /> : null}

      {/* phrase sources */}
      <div className="grid gap-3 sm:grid-cols-2">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void doLookup();
          }}
        >
          <Input
            value={lookup}
            onChange={(e) => setLookup(e.target.value)}
            placeholder="Lookup sentence by word (e.g. 学习)"
            aria-label="Lookup Tatoeba sentences by word"
            className="min-w-0 flex-1"
          />
          <Button size="sm" variant="outline" type="submit">
            <Search size={13} />
          </Button>
        </form>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const t = freeText.trim();
            if (t) applyPhrase(t);
          }}
        >
          <Input
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            placeholder="Or type any sentence to practice"
            aria-label="Free text sentence"
            className="min-w-0 flex-1"
          />
          <Button size="sm" variant="outline" type="submit" disabled={!freeText.trim()}>
            Use
          </Button>
        </form>
      </div>

      {lookupMsg ? <p className="text-[11px] text-ink-3">{lookupMsg}</p> : null}
      {lookupExamples ? (
        <div className="flex flex-wrap gap-2">
          {lookupExamples.pairs.map(([zh, en], i) => (
            <button
              key={i}
              type="button"
              onClick={() => applyPhrase(zh)}
              className="max-w-full truncate rounded-card border border-hairline bg-surface px-2.5 py-1.5 text-left font-hanzi text-sm text-ink state-change hover:border-strong"
              title={en}
            >
              {zh}
            </button>
          ))}
        </div>
      ) : null}

      {/* current phrase */}
      {!phrase ? (
        defaultLoaded ? (
          <EmptyStateCard title="No phrase loaded">
            <p>
              The Tatoeba example pack has no examples for the default word yet (still indexing?). Type a word above to
              look up real example sentences, or paste your own sentence — nothing is faked.
            </p>
          </EmptyStateCard>
        ) : (
          <p className="text-xs text-ink-3">Loading default example sentence…</p>
        )
      ) : (
        <>
          {/* per-syllable chips with tone-colored underline (MANDATORY) */}
          <section aria-label="Current phrase with per-syllable pinyin" className="rounded-card border border-hairline bg-surface p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <SectionLabel>Phrase · clause {Math.min(pageIdx + 1, pages.length)} of {pages.length}</SectionLabel>
              {pages.length > 1 ? (
                <div className="flex items-center gap-1.5">
                  <Button size="xs" variant="ghost" onClick={() => { setPageIdx((i) => Math.max(0, i - 1)); resetRecording(); }} disabled={pageIdx === 0}>
                    <ChevronLeft size={13} />
                  </Button>
                  <span className="font-mono text-[11px] text-ink-3">{pageIdx + 1} / {pages.length}</span>
                  <Button size="xs" variant="ghost" onClick={() => { setPageIdx((i) => Math.min(pages.length - 1, i + 1)); resetRecording(); }} disabled={pageIdx >= pages.length - 1}>
                    <ChevronRight size={13} />
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-end gap-x-1.5 gap-y-3">
              {[...page].map((ch, i) => {
                const s = syls[i];
                if (!s) return (
                  <span key={i} className="font-hanzi text-2xl leading-none text-ink">
                    {ch}
                  </span>
                );
                return (
                  <span key={i} className="inline-flex flex-col items-center gap-1">
                    <span className="font-hanzi text-[26px] leading-none text-ink">{s.hanzi}</span>
                    <span className={`border-b-2 pb-0.5 font-mono text-[11px] leading-none text-ink-2 ${TONE_UNDERLINE[s.tone]}`} title={`Tone ${s.tone} — ${TONE_DESCRIPTIONS[s.tone]}`}>
                      {s.pinyin}
                    </span>
                  </span>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-ink-3">
              {pages.length > 1 ? 'Long phrase — paginated by clause (prev/next). ' : ''}
              Tone underline: 1 indigo · 2 jade · 3 ochre · 4 cinnabar · 5 muted.
            </p>
          </section>

          {/* reference playback + honest note */}
          <section aria-label="Reference playback" className="rounded-card border border-hairline bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionLabel>Reference playback</SectionLabel>
              <div className="flex items-center gap-2">
                <SpeakerButton text={page} label={`Play ${page}`} />
                <span className="text-[11px] text-ink-3">speechSynthesis · zh-CN · rate 0.85</span>
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-2">
              Browser TTS audio cannot be pitch-analyzed (browser restriction) — pitch comparison uses YOUR recording vs
              the tone reference contour.
            </p>
          </section>

          {/* record + chart */}
          <section aria-label="Recording and pitch analysis" className="rounded-card border border-hairline bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionLabel>Record &amp; compare pitch</SectionLabel>
              <div className="flex items-center gap-3">
                {recState !== 'idle' ? (
                  <span className="font-mono text-[11px] text-cinnabar">
                    {recState === 'requesting' ? 'requesting mic…' : recState === 'recording' ? '● recording' : 'analyzing…'}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={onMicClick}
                  onPointerDown={onMicPointerDown}
                  onPointerUp={onMicPointerUp}
                  onPointerCancel={onMicPointerUp}
                  disabled={recState === 'requesting' || recState === 'processing'}
                  aria-label={recState === 'recording' ? 'Stop recording' : 'Start recording'}
                  className={`flex h-12 w-12 items-center justify-center rounded-full border state-change disabled:opacity-40 ${
                    recState === 'recording' ? 'border-cinnabar bg-cinnabar-soft text-cinnabar' : 'border-strong bg-surface text-ink-2 hover:border-ink hover:text-ink'
                  }`}
                  title={pitchStatus?.available ? 'Click or hold Space (desktop) · hold on touch' : 'Microphone access'}
                >
                  {recState === 'recording' ? <Square size={16} /> : <Mic size={18} />}
                </button>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-ink-3">
              Desktop: click the mic or hold <span className="keycap">Space</span> · touch: hold the mic button.
            </p>

            {micGate ? (
              <div
                className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft p-3 text-xs leading-relaxed text-ochre"
                role="status"
              >
                {micGate === 'denied' ? (
                  <>
                    <p className="font-medium">Microphone access was denied for this site.</p>
                    {/* same browser-specific recovery text AiSpeakingPractice shows (shared helper) */}
                    <p className="mt-1">{micDeniedRecoveryHint()}</p>
                    <div className="mt-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void startRecording()}
                        disabled={recState === 'requesting'}
                      >
                        <Mic size={12} /> Try again
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="font-medium">Recording is unavailable in this browser/context — no getUserMedia.</p>
                )}
                <p className="mt-1.5">
                  Pitch comparison needs your real recording, so nothing is simulated — honest self-assessment below.
                </p>
              </div>
            ) : null}

            {levels !== null ? (
              <div className="mt-3">
                {levels.length ? (
                  <>
                    <F0OverlayChart levels={levels} duration={duration ?? 0} syls={syls.filter((s): s is Syl => s !== null)} />
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-block h-0.5 w-5 bg-jade" aria-hidden /> reference contour (Chao)
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-block h-0.5 w-5 bg-ink" aria-hidden /> your F0 (autocorrelation → Chao)
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-ink-3">
                        even time split — no forced alignment · {duration?.toFixed(2) ?? '?'}s
                      </span>
                    </div>
                    {cue ? (
                      <div className="mt-2 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-xs leading-relaxed text-jade" role="status">
                        <span className="font-semibold">Coach tip:</span> {cue}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs text-ink-3">
                    No pitch detected in that recording — try again closer to the microphone, a bit louder.
                  </p>
                )}
              </div>
            ) : null}
          </section>

          {/* ASR panel (honest availability) */}
          <section aria-label="Speech recognition" className="rounded-card border border-hairline bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionLabel>Transcription (ASR)</SectionLabel>
              {asrStatus?.available ? (
                <Button size="sm" variant="outline" onClick={transcribe} disabled={asrRunning}>
                  <AudioLines size={13} /> {asrRunning ? 'Listening…' : 'Transcribe what I said'}
                </Button>
              ) : (
                <span className="text-[11px] text-ink-3">
                  Web Speech recognition unavailable in this browser (Chrome/Edge only) — honestly disabled.
                </span>
              )}
            </div>
            {asrError ? <p className="mt-2 text-xs text-cinnabar">{asrError}</p> : null}
            {transcript ? (
              <div className="mt-3 rounded-card border border-hairline bg-inspector p-3">
                <SectionLabel className="mb-1.5">Transcript vs phrase</SectionLabel>
                <TranscriptDiff target={page} said={transcript} />
              </div>
            ) : null}
          </section>

          {/* self-assessment fallback (mic denied) */}
          {micGate ? (
            <section aria-label="Self assessment fallback" className="rounded-card border border-hairline bg-surface p-4">
              <SectionLabel className="mb-2">Self-assessment (pinyin shown above)</SectionLabel>
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3, 4].map((r) => (
                  <Button key={r} size="sm" variant={selfRating === r ? 'subtle' : 'outline'} onClick={() => void rateSelf(r)}>
                    {r}
                  </Button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-ink-3">
                1 = tones lost · 2 = shaky · 3 = close · 4 = clean. Records an attempt on the pronunciation dimension.
              </p>
              {selfSaveError ? (
                <div
                  className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-xs leading-relaxed text-cinnabar"
                  role="alert"
                >
                  <p>Could not record your self-assessment ({selfSaveError.rating}/4) — the write failed and nothing was saved.</p>
                  <p className="mt-1 font-mono text-[10px]">{selfSaveError.message}</p>
                  <div className="mt-1.5">
                    <Button size="xs" variant="outline" onClick={() => void rateSelf(selfSaveError.rating)}>
                      <RotateCw size={12} /> Retry save
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          <KeycapHint items={[{ key: 'Space', label: 'hold to record / release to stop' }]} />
        </>
      )}
    </div>
  );
}
