'use client';

/**
 * OcrPipeline — honest Photo OCR adapter screen.
 *
 * Sidecar mode (only when getOcrSidecarUrl() is configured): drop/pick an
 * image → POST {imageBase64} to <sidecar>/ocr → OcrResult {engine, words,
 * fullText}. Bounding boxes overlay the preview; clicking a row highlights its
 * box (pulse ×3), double-clicking a box scrolls back to the row.
 * MANUAL mode (always available): paste the photographed text, parse into word
 * rows via segmentSentence, confidence 1.0, provenance manual.
 *
 * ISOLATION GUARD: low-confidence words are quarantined — cinnabar "unconfirmed"
 * chip, per-row Confirm/Discard, and they cannot enter the learner model until
 * confirmed. "Send confirmed text" builds a db.passages row (source 'ocr') in
 * the exact Reader shape and records a sighting per confirmed word (caps at
 * Encountered). Unconfirmed leftovers force an explicit warning + "send anyway
 * (excludes unconfirmed)" secondary choice. Network failures are reported
 * honestly — never faked.
 */
import * as React from 'react';
import { ulid } from 'ulid';
import Link from 'next/link';
import { db } from '@/lib/db/db';
import { ocrProviders, getOcrSidecarUrl } from '@/lib/providers/registry';
import type { ProviderStatus } from '@/lib/providers/registry';
import type { OcrResult, OcrWord } from '@/lib/domain/types';
import { ensureSegmenter, segmentSentence, splitSentences } from '@/lib/segmentation/segment';
import { recordSighting } from '@/lib/learner/model';
import { ProviderStatusBanner, EmptyStateCard } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import { SectionLabel, Textarea } from '@/components/ui/controls';
import { ConfidenceBadge } from '@/components/ui/SealBadge';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { Toast } from '@/components/hwshared/bits';
import { Upload, X, Check, Trash2, Send, ArrowLeft, Camera, TriangleAlert } from 'lucide-react';

type Provenance = 'sidecar' | 'manual';

type WordRow = OcrWord & {
  id: string;
  confirmed: boolean;
  discarded: boolean;
  provenance: Provenance;
};

const PUNCT_RE = /^[，。！？、；：“”‘’（）《》…—·,.!?;:()"[\]{}\s]+$/;
const CJK_RE = /[\u4e00-\u9fff]/;

export function OcrPipeline() {
  const [providers, setProviders] = React.useState<ProviderStatus[] | null>(null);
  const [sidecarUrl, setSidecarUrl] = React.useState<string | null>(null);
  const [dataUrl, setDataUrl] = React.useState<string | null>(null);
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [natural, setNatural] = React.useState<{ w: number; h: number } | null>(null);
  const [running, setRunning] = React.useState(false);
  const [engine, setEngine] = React.useState<string | null>(null);
  const [fullText, setFullText] = React.useState<string | null>(null);
  const [sidecarError, setSidecarError] = React.useState<string | null>(null);
  const [rows, setRows] = React.useState<WordRow[]>([]);
  const [highlightId, setHighlightId] = React.useState<string | null>(null);
  const [warnOpen, setWarnOpen] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [sendError, setSendError] = React.useState<{ message: string; excludesUnconfirmed: boolean } | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [manualText, setManualText] = React.useState('');
  const [manualError, setManualError] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState(false);

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const previewRef = React.useRef<HTMLDivElement | null>(null);
  const boxRefs = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const rowRefs = React.useRef<Map<string, HTMLElement>>(new Map());
  const highlightTimer = React.useRef<number | null>(null);

  // provider + sidecar status (client-only)
  React.useEffect(() => {
    let alive = true;
    void Promise.resolve().then(() => {
      if (!alive) return;
      setProviders(ocrProviders());
      setSidecarUrl(getOcrSidecarUrl());
    });
    const onStorage = () => {
      setProviders(ocrProviders());
      setSidecarUrl(getOcrSidecarUrl());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      alive = false;
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const stopHighlight = () => {
    if (highlightTimer.current !== null) {
      window.clearTimeout(highlightTimer.current);
      highlightTimer.current = null;
    }
    setHighlightId(null);
  };

  // row → box: strong border + scrollIntoView + pulse (3 beats)
  const highlightBox = (id: string) => {
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
    setHighlightId(id);
    boxRefs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    highlightTimer.current = window.setTimeout(stopHighlight, 1300);
  };

  // box → row: scroll list to the row + highlight ring
  const highlightRow = (id: string) => {
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
    setHighlightId(id);
    rowRefs.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    highlightTimer.current = window.setTimeout(stopHighlight, 1300);
  };

  const loadImage = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setSidecarError('Not an image file — drop a photo of the text instead.');
      return;
    }
    stopHighlight();
    setSidecarError(null);
    setSendError(null);
    setRows([]);
    setEngine(null);
    setFullText(null);
    setWarnOpen(false);
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => setDataUrl(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => setSidecarError('Could not read the image file.');
    reader.readAsDataURL(file);
  };

  const runOcr = async () => {
    if (!dataUrl || !sidecarUrl) return;
    const imageBase64 = dataUrl.split(',')[1] ?? '';
    if (!imageBase64) {
      setSidecarError('Image failed to decode to base64 — try another file.');
      return;
    }
    setRunning(true);
    setSidecarError(null);
    setSendError(null);
    setRows([]);
    setEngine(null);
    try {
      const res = await fetch(`${sidecarUrl}/ocr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 }),
      });
      if (!res.ok) throw new Error(`Sidecar responded ${res.status} ${res.statusText}`);
      const json = (await res.json()) as OcrResult;
      if (!json || !Array.isArray(json.words)) throw new Error('Sidecar response is not an OcrResult');
      setEngine(json.engine ?? 'unknown');
      setFullText(json.fullText ?? null);
      setRows(
        json.words.map((w) => {
          // isolation guard: quarantine anything the sidecar flags OR anything
          // below the display threshold (0.75) — keeps chips consistent with
          // the dashed cinnabar box borders.
          const low = w.lowConfidence || w.confidence < 0.75;
          return {
            id: ulid(),
            text: w.text ?? '',
            confidence: typeof w.confidence === 'number' ? w.confidence : 0,
            lowConfidence: low,
            box: w.box,
            confirmed: !low,
            discarded: false,
            provenance: 'sidecar' as const,
          };
        }),
      );
    } catch (e) {
      // honest failure — fall back to manual entry, never fake results
      setSidecarError(e instanceof Error ? e.message : String(e));
      setRows([]);
    } finally {
      setRunning(false);
    }
  };

  const parseManual = async () => {
    const text = manualText.trim();
    if (!text) return;
    setManualError(null);
    try {
      await ensureSegmenter();
      stopHighlight();
      setWarnOpen(false);
      setSendError(null);
      setEngine(null);
      setFullText(text);
      setRows(
        segmentSentence(text).map((t) => ({
          id: ulid(),
          text: t.text,
          confidence: 1,
          lowConfidence: false,
          box: undefined,
          confirmed: true,
          discarded: false,
          provenance: 'manual' as const,
        })),
      );
    } catch (err) {
      // honest failure — no rows fabricated; retry stays one click away
      setRows([]);
      setFullText(null);
      setEngine(null);
      setManualError(err instanceof Error ? err.message : String(err));
    }
  };

  const confirmRow = (id: string) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, confirmed: true } : r)));
  };
  const discardRow = (id: string) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, discarded: true } : r)));
  };

  const unconfirmed = rows.filter((r) => r.lowConfidence && !r.confirmed && !r.discarded);
  const sendable = rows.filter((r) => r.confirmed && !r.discarded && r.text.trim());
  const textToSend = sendable.map((r) => r.text).join('');

  const doSend = async (excludesUnconfirmed: boolean) => {
    if (!textToSend.trim()) return;
    setSending(true);
    setSendError(null);
    try {
      await ensureSegmenter();
      const sentences = splitSentences(textToSend).map((s, i) => ({
        i,
        text: s,
        segments: segmentSentence(s).map((t, j) => ({ i: j, text: t.text, isPunct: t.isPunct })),
      }));
      const id = ulid();
      const date = new Date().toLocaleDateString();
      await db.passages.put({
        id,
        title: `OCR — ${date}`,
        text: textToSend,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sentences,
        source: 'ocr',
      });
      // sighted words enter the model capped at Encountered (never mastered).
      // Best-effort per word — same policy as the lesson runner's completion
      // path — so a failed sighting never aborts an already-stored passage.
      let sightingFailures = 0;
      for (const w of sendable) {
        if (!CJK_RE.test(w.text) || PUNCT_RE.test(w.text)) continue;
        try {
          await recordSighting(w.text.length === 1 ? 'character' : 'word', w.text, { kind: 'ocr', ref: id, at: Date.now() });
        } catch {
          sightingFailures += 1;
        }
      }
      setToast(
        (excludesUnconfirmed
          ? `Sent to Reader as passage (${sendable.length} words, unconfirmed excluded).`
          : `Sent to Reader as passage (${sendable.length} words).`) +
          (sightingFailures ? ` ${sightingFailures} sighting(s) could not be recorded — the passage itself is stored.` : ''),
      );
      setWarnOpen(false);
      setRows([]);
      setFullText(null);
      setEngine(null);
    } catch (e) {
      // honest failure — no passage was written, the rows stay for a retry
      setSendError({ message: e instanceof Error ? e.message : String(e), excludesUnconfirmed });
    } finally {
      setSending(false);
    }
  };

  const onSendClick = () => {
    if (!textToSend.trim()) return;
    if (unconfirmed.length > 0) {
      setWarnOpen(true);
      return;
    }
    void doSend(false);
  };

  const sidecardStatus = providers?.find((p) => p.id === 'ocr-sidecar');
  const manualStatus = providers?.find((p) => p.id === 'ocr-manual');

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      {toast ? <Toast message={toast} onDismiss={() => setToast(null)} link={{ href: '/reader', label: 'Open Reader' }} /> : null}

      {/* v5.5 bilingual page title lockup — 拓印 / Photo OCR (this component is
          the single consumer of the /handwriting/ocr workspace header) */}
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-hairline pb-5">
        <div>
          <div
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: 'var(--accent-gold)' }}
          >
            Rubbing Transfer · 拓印
          </div>
          <div className="mt-2">
            <HanziChrome hanzi="拓印" en="Photo OCR" size={26} />
          </div>
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-ink-2">
            OCR engines (PP-OCRv6 / PaddleOCR-VL) are Python runtimes that cannot execute inside this web app — this
            screen is an honest HTTP adapter to a sidecar, with manual paste as the always-available fallback.
          </p>
        </div>
        <Link
          href="/handwriting"
          className="inline-flex items-center gap-1.5 rounded-card border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-2 state-change hover:border-strong hover:text-ink"
        >
          <ArrowLeft size={13} /> Handwriting Lab
        </Link>
      </header>

      {/* provider banners + settings caption */}
      <div className="mb-4 flex flex-col gap-2">
        {sidecardStatus ? <ProviderStatusBanner status={sidecardStatus} /> : null}
        {manualStatus ? <ProviderStatusBanner status={manualStatus} compact /> : null}
        <div className="flex items-center gap-2 text-[11px] text-ink-3">
          <Camera size={12} aria-hidden />
          <span>
            configure sidecar in{' '}
            <Link href="/settings" className="font-medium text-indigo underline decoration-indigo/40 underline-offset-2">
              Settings → Speech &amp; OCR
            </Link>
          </span>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* LEFT: sidecar mode (image + overlay) */}
        <section aria-label="Sidecar OCR mode" className="min-w-0">
          {sidecarUrl ? (
            <div className="rounded-card border border-hairline bg-surface p-4">
              <SectionLabel className="mb-2">Sidecar mode · {sidecarUrl}</SectionLabel>
              <div
                className={`flex flex-col items-center justify-center gap-2 rounded-card border border-dashed p-6 text-center state-change ${
                  dragOver ? 'border-ink bg-rail' : 'border-strong bg-rail'
                }`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) loadImage(f);
                }}
                role="region"
                aria-label="Image drop zone"
              >
                <Upload size={18} className="text-ink-3" aria-hidden />
                <p className="text-xs text-ink-2">Drop a photo of the text here</p>
                <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
                  Choose image file
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  aria-label="Image file for OCR"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) loadImage(f);
                    e.target.value = '';
                  }}
                />
                {fileName ? <p className="font-mono text-[10px] text-ink-3">{fileName}</p> : null}
              </div>

              {dataUrl ? (
                <div className="mt-3 flex flex-col items-start gap-3">
                  <div ref={previewRef} className="relative w-full overflow-hidden rounded-card border border-hairline">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={dataUrl}
                      alt="Photographed text preview for OCR"
                      className="block w-full select-none"
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        setNatural({ w: img.naturalWidth, h: img.naturalHeight });
                      }}
                    />
                    {/* bounding-box overlay (percent-scaled → resize-safe) */}
                    <style>{`@keyframes ocrpulse3 { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.05); } }
.ocr-box-pulse { animation: ocrpulse3 0.43s ease-in-out 3; }`}</style>
                    {natural
                      ? rows
                          .filter((r) => r.box && !r.discarded)
                          .map((r) => {
                            const b = r.box!;
                            const style: React.CSSProperties = {
                              left: `${(b.x / natural.w) * 100}%`,
                              top: `${(b.y / natural.h) * 100}%`,
                              width: `${(b.w / natural.w) * 100}%`,
                              height: `${(b.h / natural.h) * 100}%`,
                            };
                            const isActive = highlightId === r.id;
                            return (
                              <div
                                key={r.id}
                                ref={(el) => {
                                  if (el) boxRefs.current.set(r.id, el);
                                  else boxRefs.current.delete(r.id);
                                }}
                                role="button"
                                tabIndex={0}
                                aria-label={`Word ${r.text}, confidence ${Math.round(r.confidence * 100)}%`}
                                className={`absolute cursor-pointer border state-change ${
                                  r.confidence >= 0.9
                                    ? 'border-jade'
                                    : r.confidence >= 0.75
                                      ? 'border-ochre'
                                      : 'border-dashed border-cinnabar'
                                } ${isActive ? 'border-ink border-[2px] ocr-box-pulse bg-cinnabar-soft/40' : ''}`}
                                style={style}
                                title={`${r.text} · ${Math.round(r.confidence * 100)}%${r.lowConfidence ? ' · unconfirmed' : ''}`}
                                onClick={() => highlightRow(r.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    highlightRow(r.id);
                                  }
                                }}
                              />
                            );
                          })
                      : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="primary" onClick={() => void runOcr()} disabled={running}>
                      {running ? 'Running OCR…' : 'Run OCR'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDataUrl(null);
                        setFileName(null);
                        setNatural(null);
                        setRows([]);
                        setEngine(null);
                        setFullText(null);
                        setSidecarError(null);
                        setSendError(null);
                      }}
                    >
                      <X size={13} /> Remove image
                    </Button>
                    {engine ? <span className="font-mono text-[10px] text-ink-3">engine: {engine}</span> : null}
                  </div>
                </div>
              ) : null}

              {sidecarError ? (
                <div role="alert" className="mt-3 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3 text-xs leading-relaxed text-cinnabar">
                  <p className="mb-1 flex items-center gap-1.5 font-semibold">
                    <TriangleAlert size={13} /> Sidecar unreachable — falling back to manual entry
                  </p>
                  <p className="font-mono text-[10px] opacity-80">{sidecarError}</p>
                  <p className="mt-1 opacity-90">
                    Nothing is faked here: the OCR engine did not answer. Type or paste the photographed text in the
                    manual panel instead.
                  </p>
                </div>
              ) : null}
            </div>
          ) : (
            <EmptyStateCard title="OCR sidecar not configured">
              <p>
                The remote PaddleOCR adapter has no URL configured. Nothing here pretends to run OCR without an engine —
                use the manual paste panel (always available), or point the adapter at your sidecar in{' '}
                <Link href="/settings" className="font-medium text-indigo underline decoration-indigo/40 underline-offset-2">
                  Settings → Speech &amp; OCR
                </Link>
                .
              </p>
            </EmptyStateCard>
          )}
        </section>

        {/* RIGHT: manual mode (always available) */}
        <section aria-label="Manual text entry" className="min-w-0 rounded-card border border-hairline bg-surface p-4">
          <SectionLabel className="mb-2">Manual mode — always available</SectionLabel>
          <Textarea
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            placeholder="Type or paste the photographed text"
            rows={5}
            aria-label="Type or paste the photographed text"
            className="w-full resize-y"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void parseManual()} disabled={!manualText.trim()}>
              Parse into word rows
            </Button>
            <span className="text-[11px] text-ink-3">segmented offline · confidence 100% · provenance manual</span>
          </div>
          {manualError ? (
            <p className="mt-2 text-xs leading-relaxed text-cinnabar" role="alert">
              Parse failed — the offline segmenter could not be loaded: {manualError}. Nothing was parsed — try again, or
              paste the text directly in the Reader.
            </p>
          ) : null}
        </section>
      </div>

      {/* detected word rows + send bar */}
      {rows.length ? (
        <section aria-label="Detected words" className="mt-6 rounded-card border border-hairline bg-surface p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <SectionLabel>
              Words · {rows.length} · {rows[0]?.provenance === 'manual' ? 'manual paste' : 'sidecar OCR'}
            </SectionLabel>
            {fullText ? (
              <p className="hidden max-w-md truncate font-mono text-[10px] text-ink-3 sm:block" title={fullText}>
                fullText: {fullText}
              </p>
            ) : null}
          </div>

          <ul className="max-h-96 list-none space-y-1 overflow-y-auto pr-1" role="list">
            {rows.map((r) => {
              const isActive = highlightId === r.id;
              return (
                <li key={r.id}>
                  <div
                    ref={(el) => {
                      if (el) rowRefs.current.set(r.id, el);
                      else rowRefs.current.delete(r.id);
                    }}
                    role="button"
                    tabIndex={0}
                    onClick={() => r.box && highlightBox(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (r.box) highlightBox(r.id);
                      }
                    }}
                    className={`flex w-full flex-wrap items-center gap-2 rounded-card border px-2.5 py-2 text-left state-change cursor-pointer ${
                      isActive ? 'border-ink bg-rail' : 'border-hairline bg-surface hover:border-strong'
                    } ${r.discarded ? 'opacity-40' : ''}`}
                    aria-label={`Word ${r.text}, confidence ${Math.round(r.confidence * 100)} percent${r.lowConfidence ? ', unconfirmed' : ''}`}
                  >
                    <span className="min-w-8 font-hanzi text-lg leading-none text-ink">{r.text || '—'}</span>
                    {r.provenance === 'manual' ? (
                      <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-ink-3">
                        manual · 100%
                      </span>
                    ) : (
                      <ConfidenceBadge confidence={r.confidence} />
                    )}
                    {r.lowConfidence && !r.confirmed && !r.discarded ? (
                      <span className="rounded-chip border border-cinnabar/40 bg-cinnabar-soft px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-cinnabar">
                        unconfirmed
                      </span>
                    ) : null}
                    {r.discarded ? (
                      <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-ink-3">
                        discarded
                      </span>
                    ) : null}
                    {r.lowConfidence && !r.confirmed && !r.discarded ? (
                      <span className="ml-auto flex items-center gap-1">
                        <Button size="xs" variant="subtle" onClick={() => confirmRow(r.id)}>
                          <Check size={11} /> Confirm
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => discardRow(r.id)}>
                          <Trash2 size={11} /> Discard
                        </Button>
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          {/* send bar */}
          <div className="mt-3 border-t border-hairline pt-3">
            {sendError ? (
              <div role="alert" className="mb-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3 text-xs leading-relaxed text-cinnabar">
                <p className="flex items-center gap-1.5 font-semibold">
                  <TriangleAlert size={13} /> Send failed — nothing was sent to the Reader
                </p>
                <p className="mt-0.5 font-mono text-[10px] opacity-80">{sendError.message}</p>
                <p className="mt-1 opacity-90">Your word rows are preserved — retry the send, or fix the rows first.</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={sending || sendable.length === 0}
                    onClick={() => void doSend(sendError.excludesUnconfirmed)}
                  >
                    Retry send
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSendError(null)}>
                    Dismiss
                  </Button>
                </div>
              </div>
            ) : null}
            {warnOpen && unconfirmed.length > 0 ? (
              <div role="alert" className="mb-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3 text-xs leading-relaxed text-cinnabar">
                <p className="font-semibold">
                  {unconfirmed.length} unconfirmed low-confidence word{unconfirmed.length === 1 ? '' : 's'} — confirm or
                  discard them before sending
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="danger" onClick={() => void doSend(true)} disabled={sending}>
                    <Send size={12} /> Send anyway (excludes unconfirmed)
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setWarnOpen(false)}>
                    Keep confirming
                  </Button>
                </div>
              </div>
            ) : null}
            {!warnOpen ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" onClick={onSendClick} disabled={sending || !textToSend.trim()}>
                  <Send size={12} /> Send confirmed text
                </Button>
                <span className="text-[11px] text-ink-3">
                  {sendable.length} confirmed word{sendable.length === 1 ? '' : 's'}
                  {unconfirmed.length ? ` · ${unconfirmed.length} quarantined` : ''} → Reader passage (source: OCR)
                </span>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
        Click a row to locate its bounding box on the image (pulses three beats); click a box to jump back to its row.
        Low-confidence words stay quarantined until you confirm them — nothing unconfirmed ever reaches the learner
        model.
      </p>
    </div>
  );
}
