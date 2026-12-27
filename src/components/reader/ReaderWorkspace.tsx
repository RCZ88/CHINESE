'use client';

/**
 * ReaderWorkspace — Intelligent Reader (62/38 split).
 *
 * Left (62%): two-row toolbar (passage library header + reader controls) and
 * the .hanzi-reader passage canvas — every token a ruby button colored by
 * learner state, with pinyin modes, dotted-underline unknowns, editable word
 * boundaries (merge/split, persisted + event-logged) and tier-honest sentence
 * translations.
 * Right (38%): DockedInspector hosting the shared WordInspector for the
 * selected token (bottom sheet <1024px).
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookMarked, ChevronDown, Plus, Sparkles, TriangleAlert } from 'lucide-react';
import { db, getSetting } from '@/lib/db/db';
import { analyzePassage, mergeTokens, splitToken } from '@/lib/analysis/analyze';
import { ensureIndex } from '@/lib/dictionary/dictionary';
import { serverProviders, type ProviderStatus } from '@/lib/providers/registry';
import { logEvents } from '@/lib/events/events';
import { buildPassageAnalysisPacket } from '@/lib/aibridge/packets';
import type { LearnerContextPacket } from '@/lib/aibridge/types';
import type { PassageAnalysisArtifact } from '@/components/aibridge/stores';
import { getPassageAnalysis, savePassageAnalysis } from '@/components/aibridge/stores';
import { ManualTaskPanel } from '@/components/aibridge/ManualTaskPanel';
import { learnPrefillHrefFrom } from '@/components/aibridge/prefill';
import {
  computeStructureSpans,
  matchTranslations,
  notableVocabulary,
  sanitizePassageAnalysis,
  type StructureSpanIndex,
} from '@/components/reader/passageAnalysis';
import type { SegToken } from '@/lib/segmentation/segment';
import type { LessonRow, PassageAnalysisPayload, PassageRow, PassageSegment } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Segmented, Toggle } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { DockedInspector } from '@/components/ui/DockedInspector';
import { EmptyStateCard, OfflineBanner, ProviderStatusBanner } from '@/components/ui/StateCards';
import { WordInspector } from '@/components/inspector/WordInspector';
import { PassageComposer } from '@/components/reader/PassageComposer';
import { PassageSwitcher } from '@/components/reader/PassageSwitcher';
import { PassageBody, type Selection } from '@/components/reader/PassageBody';
import { enrichPassage, type PinyinMode, type ReaderAnalysis, type ReaderToken } from '@/components/reader/readerModel';
import { recordWordSightingSafe } from '@/components/reader/learnerCompat';
import { cn } from '@/lib/utils';

type GenState = { status: 'idle' | 'loading' | 'unavailable' | 'error'; message?: string; aiStatus?: ProviderStatus };

/** Destructive-op failure (delete passage / boundary edit) — args only, so Retry re-runs against live state. */
type OpError =
  | { kind: 'delete'; id: string; message: string }
  | { kind: 'boundary'; si: number; ti: number; op: 'merge' | 'split'; message: string };

const FALLBACK_AI_STATUS: ProviderStatus = {
  kind: 'ai',
  id: 'ai-server',
  name: 'AI generation (server adapter)',
  available: false,
  detail: 'No AI provider key configured on the server.',
  requires: 'server-key',
};

export function ReaderWorkspace() {
  const router = useRouter();

  // passage library (live): explicit selection, falling back to the most recent passage
  const passages = useLiveQuery(() => db.passages.orderBy('createdAt').reverse().toArray(), []);
  const [explicitPassageId, setExplicitPassageId] = React.useState<string | null>(null);
  const passageId = explicitPassageId ?? (passages && passages.length > 0 ? passages[0].id : null);
  const passage = useLiveQuery(
    async () => (passageId ? await db.passages.get(passageId) : undefined),
    [passageId],
  );

  // live analysis: stored segments joined with dictionary + learner state + due set
  const analysis = useLiveQuery(async (): Promise<ReaderAnalysis | null> => (passage ? enrichPassage(passage) : null), [passage]);

  // reader controls
  const [pinyinMode, setPinyinMode] = React.useState<PinyinMode>('learning');
  const [underlineUnknown, setUnderlineUnknown] = React.useState(true);
  const [editBoundaries, setEditBoundaries] = React.useState(false);
  const [translationOn, setTranslationOn] = React.useState(false);
  const [selection, setSelection] = React.useState<Selection>(null);

  // dictionary index readiness (honest build state — a rejected build must not
  // leave the "building…" banner up forever; the reader works from raw lookups)
  const [dictIndexReady, setDictIndexReady] = React.useState(false);
  const [dictIndexError, setDictIndexError] = React.useState<string | null>(null);
  const [dictIndexAttempt, setDictIndexAttempt] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    setDictIndexError(null);
    ensureIndex()
      .then(() => {
        if (alive) setDictIndexReady(true);
      })
      .catch((err: unknown) => {
        if (alive) setDictIndexError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [dictIndexAttempt]);

  // composer / toast
  const [composerOpen, setComposerOpen] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [composerError, setComposerError] = React.useState<string | null>(null);
  const [toastMsg, setToastMsg] = React.useState<string | null>(null);
  const toastTimer = React.useRef<number | null>(null);
  const toast = React.useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 2600);
  }, []);

  // AI lesson generation state
  const [gen, setGen] = React.useState<GenState>({ status: 'idle' });

  // ---- WS4: AI Passage Mode --------------------------------------------------
  // (a) the exchange panel + its learner-context packet (built when opened)
  const [aiPanelOpen, setAiPanelOpen] = React.useState(false);
  const [aiPacket, setAiPacket] = React.useState<LearnerContextPacket | null>(null);
  React.useEffect(() => {
    if (!aiPanelOpen || !passageId) return;
    let alive = true;
    buildPassageAnalysisPacket(passageId)
      .then((p) => {
        if (alive) setAiPacket(p);
      })
      .catch(() => {
        if (alive) setAiPacket({ version: 2 });
      });
    return () => {
      alive = false;
    };
  }, [aiPanelOpen, passageId]);

  // (b) the persisted analysis row for the CURRENT passage (live)
  const analysisRow = useLiveQuery(
    () => (passageId ? getPassageAnalysis(passageId) : undefined),
    [passageId],
  );
  const aiAnalysis: PassageAnalysisPayload | null = analysisRow?.payload ?? null;
  const [aiShow, setAiShow] = React.useState(true);

  // (c) resolve the artifact onto the canvas: token structure coverage + per-sentence translations
  const structureIndex: StructureSpanIndex | null = React.useMemo(() => {
    if (!aiAnalysis || !passage || !analysis) return null;
    return computeStructureSpans(passage.text, analysis.sentences, aiAnalysis);
  }, [aiAnalysis, passage, analysis]);
  const aiTranslations = React.useMemo(() => {
    if (!aiAnalysis || !analysis) return null;
    return matchTranslations(analysis.sentences, aiAnalysis.sentenceTranslations);
  }, [aiAnalysis, analysis]);

  /** Persist the validated artifact (sanitized against THIS passage) — replaces the row. */
  async function applyAiAnalysis(artifact: PassageAnalysisArtifact) {
    if (!passage || !analysis) return;
    try {
      const { payload, warnings } = sanitizePassageAnalysis(artifact, passage.text, analysis.sentences);
      await savePassageAnalysis(passage.id, payload);
      setAiPanelOpen(false);
      toast(
        warnings.length
          ? `AI analysis saved — ${warnings.length} item(s) dropped as off-passage`
          : 'AI passage analysis saved — translations, structure highlights and vocab notes are live',
      );
    } catch (e) {
      toast(`Saving the AI analysis failed — ${e instanceof Error ? e.message : String(e)}. The artifact was not persisted.`);
    }
  }

  /** 1-click "Turn This Passage Into a Structure Lesson" → /learn?prefill=… (agent E consumes it). */
  function turnPassageIntoLesson() {
    if (!passage || !analysis || !aiAnalysis) return;
    const structures = aiAnalysis.grammarStructures.map((g) => g.pattern);
    const vocabulary = notableVocabulary(analysis.sentences, aiAnalysis.vocabNotes);
    router.push(
      learnPrefillHrefFrom({
        focus: passage.title,
        structures,
        vocabulary,
      }),
    );
  }

  // destructive-op failure surface (delete passage / boundary edits) — retry or dismiss, never a silent fail
  const [opError, setOpError] = React.useState<OpError | null>(null);

  // reset selection when the open passage changes (render-phase adjust pattern)
  const [prevPassageId, setPrevPassageId] = React.useState(passageId);
  if (prevPassageId !== passageId) {
    setPrevPassageId(passageId);
    setSelection(null);
  }

  // flat word-token list for ←/→ navigation
  const flat = React.useMemo(() => {
    const out: { si: number; ti: number }[] = [];
    for (const s of analysis?.sentences ?? []) {
      for (const t of s.tokens) {
        if (!t.isPunct && t.text.trim()) out.push({ si: s.i, ti: t.i });
      }
    }
    return out;
  }, [analysis]);

  const moveSelection = React.useCallback(
    (dir: 1 | -1) => {
      setSelection((sel) => {
        if (flat.length === 0) return null;
        const idx = sel ? flat.findIndex((f) => f.si === sel.si && f.ti === sel.ti) : -1;
        const nextIdx = Math.min(Math.max((idx < 0 ? 0 : idx) + dir, 0), flat.length - 1);
        return flat[nextIdx];
      });
    },
    [flat],
  );

  // scroll the selected token into view
  React.useEffect(() => {
    if (!selection) return;
    document.querySelector(`[data-token="${selection.si}-${selection.ti}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selection]);

  const selToken: ReaderToken | undefined = selection && analysis ? analysis.sentences[selection.si]?.tokens[selection.ti] : undefined;
  const selSentence: string | undefined = selection && analysis ? analysis.sentences[selection.si]?.text : undefined;

  /** S key — save a note for the selected word straight to db.notes (+ toast). */
  const saveSelectedNote = React.useCallback(() => {
    if (!selection || !analysis) return;
    const sentence = analysis.sentences[selection.si];
    const token = sentence?.tokens[selection.ti];
    if (!token) return;
    const body = `${sentence?.text ?? ''}\n\nPinyin: ${token.pinyinMarked ?? token.pinyinNumbered ?? '—'}\n`;
    const now = Date.now();
    db.notes
      .put({
        id: crypto.randomUUID(),
        title: token.text,
        body,
        tags: ['reader'],
        createdAt: now,
        updatedAt: now,
      })
      .then(() => toast(`Note saved — ${token.text}`))
      .catch(() => toast(`Note save failed — ${token.text}`));
  }, [selection, analysis, toast]);

  // keyboard: ←/→ move selection · T translation · S save note
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (composerOpen) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (!passage) return;
        e.preventDefault();
        moveSelection(e.key === 'ArrowRight' ? 1 : -1);
      } else if (e.key === 't' || e.key === 'T') {
        setTranslationOn((v) => !v);
      } else if ((e.key === 's' || e.key === 'S') && selection) {
        e.preventDefault();
        saveSelectedNote();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moveSelection, passage, selection, composerOpen, saveSelectedNote]);

  async function createPassage(text: string, title: string) {
    setCreating(true);
    setComposerError(null);
    try {
      const id = crypto.randomUUID();
      const now = Date.now();
      // Lib gap (src/lib/learner/model.ts ensureItem — read-only): its lookup
      // by composite primary key never matches, so recordSightings for a word
      // already tracked re-inserts and throws a unique-`key` ConstraintError.
      // analyze with recordSightings:false + record sightings through the
      // duplicate-safe shim below (same overall→encountered transition, same
      // SightingRecorded event).
      const result = await analyzePassage(text, { recordSightings: false });
      const seen = new Set<string>();
      for (const s of result.sentences) {
        for (const t of s.tokens) {
          if (!t.isPunct && t.text.trim() && !seen.has(t.text)) {
            seen.add(t.text);
            await recordWordSightingSafe(t.text, { kind: 'reader', ref: id, at: now });
          }
        }
      }
      const row: PassageRow = {
        id,
        title: title.trim() || 'Untitled passage',
        text,
        createdAt: now,
        updatedAt: now,
        sentences: result.sentences.map((s) => ({
          i: s.i,
          text: s.text,
          segments: s.tokens.map((t, ti) => ({ i: ti, text: t.text, isPunct: t.isPunct })),
        })),
        boundariesEdited: false,
        source: 'paste',
      };
      await db.passages.put(row);
      setExplicitPassageId(id);
      setComposerOpen(false);
      toast(`Passage created — ${seen.size} words sighted`);
    } catch (e) {
      setComposerError(e instanceof Error ? e.message : 'Failed to analyze the passage.');
    } finally {
      setCreating(false);
    }
  }

  async function deletePassage(id: string) {
    try {
      await db.passages.delete(id);
      if (explicitPassageId === id) setExplicitPassageId(null);
      setOpError(null);
      toast('Passage deleted');
    } catch (e) {
      setOpError({ kind: 'delete', id, message: `Passage delete failed — ${e instanceof Error ? e.message : String(e)}. Nothing was deleted.` });
    }
  }

  /** Boundary edit op on a sentence's stored segments (persist + event log). */
  async function boundaryOp(si: number, ti: number, op: 'merge' | 'split') {
    if (!passage) return;
    const sentence = passage.sentences[si];
    if (!sentence) return;
    let cursor = 0;
    const segTokens: SegToken[] = sentence.segments.map((seg) => {
      const tok: SegToken = { text: seg.text, isPunct: seg.isPunct, start: cursor, end: cursor + seg.text.length };
      cursor += seg.text.length;
      return tok;
    });
    const next = op === 'merge' ? mergeTokens(segTokens, ti) : splitToken(segTokens, ti, 1);
    if (next === segTokens) {
      toast(op === 'merge' ? 'No next token in this sentence to merge.' : 'Single character — nothing to split.');
      return;
    }
    const segments: PassageSegment[] = next.map((t, i) => ({ i, text: t.text, isPunct: t.isPunct, locked: true }));
    const sentences = passage.sentences.map((s, i) => (i === si ? { ...s, segments } : s));
    try {
      await db.passages.update(passage.id, { sentences, boundariesEdited: true, updatedAt: Date.now() });
      await logEvents({ type: 'WordBoundaryEdited', passageId: passage.id, op });
      setSelection(null);
      const changed = next[Math.min(ti, next.length - 1)];
      setOpError(null);
      toast(op === 'merge' ? `Merged — ${changed?.text ?? ''}` : `Split — ${changed?.text ?? ''}`);
    } catch (e) {
      setOpError({
        kind: 'boundary',
        si,
        ti,
        op,
        message: `${op === 'merge' ? 'Merge' : 'Split'} failed — ${e instanceof Error ? e.message : String(e)}. The passage boundaries are unchanged.`,
      });
    }
  }

  /** Re-run the failed destructive op — reads live passage state, never a stale closure. */
  function retryOpError() {
    if (!opError) return;
    if (opError.kind === 'delete') void deletePassage(opError.id);
    else void boundaryOp(opError.si, opError.ti, opError.op);
  }

  /** Generate a lesson from the current passage via the server AI adapter. */
  async function generateLesson() {
    if (!passage || !analysis) return;
    setGen({ status: 'loading' });
    const hskVals: number[] = [];
    const knownVocab: string[] = [];
    const seen = new Set<string>();
    for (const s of analysis.sentences) {
      for (const t of s.tokens) {
        if (t.isPunct || !t.text.trim() || seen.has(t.text)) continue;
        seen.add(t.text);
        const h = t.dictionary?.h ?? t.dictionary?.r.find((r) => r.h)?.h;
        if (h) hskVals.push(h);
        if (t.learnerState === 'mastered' || t.learnerState === 'familiar' || t.learnerState === 'dormant') knownVocab.push(t.text);
      }
    }
    hskVals.sort((a, b) => a - b);
    const level = hskVals.length ? `HSK ${hskVals[Math.floor(hskVals.length / 2)]}` : 'HSK 2-3 (intermediate-low)';
    const { aiSpendCapUsd } = await getSetting();
    try {
      const res = await fetch('/api/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contextPacket: {
            passage: passage.text.slice(0, 600),
            level,
            knownVocab: knownVocab.slice(0, 120),
          },
          request: {
            topic: `a reading lesson from the passage "${passage.title}"`,
            titleHint: passage.title,
            level,
            instructions: 'Build the lesson around the passage new and learning words; reuse known vocabulary.',
          },
          spendCapUsd: aiSpendCapUsd,
        }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { message?: string };
        if (res.status === 503) {
          const providers = await serverProviders();
          const ai = providers.find((p) => p.kind === 'ai');
          setGen({ status: 'unavailable', aiStatus: ai ?? FALLBACK_AI_STATUS });
        } else {
          setGen({ status: 'error', message: json.message ?? `Generation failed (${res.status}).` });
        }
        return;
      }
      const json = (await res.json()) as { lesson: LessonRow };
      // defensive: the route assigns ids, but honor the contract and add one if missing
      const lesson = json.lesson;
      if (!lesson?.id) lesson.id = `lesson_${crypto.randomUUID()}`;
      await db.lessons.put(lesson);
      setGen({ status: 'idle' });
      router.push(`/learn/${lesson.id}`);
    } catch (e) {
      setGen({ status: 'error', message: e instanceof Error ? e.message : 'Network error — provider unreachable.' });
    }
  }

  const emptyLibrary = passages !== undefined && passages.length === 0;
  const total = analysis ? analysis.known + analysis.learning + analysis.new : 0;
  const knownPct = analysis && total > 0 ? Math.round((analysis.known / total) * 100) : 0;

  if (emptyLibrary) {
    // Day-1: no passages — the composer is the hero.
    return (
      <div className="h-full overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          <EmptyStateCard title="No passages yet">
            Paste Chinese text to build your reading library. Sentences are segmented automatically, words join the local
            CC-CEDICT index, and every token is colored by your live learner state — jade (mastered), ochre (learning),
            indigo (new). Word boundaries stay editable, and FSRS-due words get a cinnabar dot.
          </EmptyStateCard>
          <PassageComposer variant="hero" busy={creating} error={composerError} onCreate={createPassage} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* toolbar row 1 — passage library header */}
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline bg-surface px-4 py-2.5">
        <PassageSwitcher passages={passages ?? []} currentId={passageId} onOpen={setExplicitPassageId} onDelete={deletePassage} />
        <Button variant="outline" size="sm" onClick={() => setComposerOpen(true)}>
          <Plus size={14} /> New paste
        </Button>
        <Button variant="primary" size="sm" onClick={() => setAiPanelOpen(true)} disabled={!analysis || gen.status === 'loading' || aiPanelOpen} title="AI analysis of the current passage: sentence translations, structure highlights, vocab notes">
          <Sparkles size={14} /> AI Passage Mode
        </Button>
        <Button variant="outline" size="sm" onClick={generateLesson} disabled={!analysis || gen.status === 'loading'}>
          <Sparkles size={14} /> {gen.status === 'loading' ? 'Generating…' : 'Generate lesson'}
        </Button>
        <span className="ml-auto">
          {analysis ? (
            <SealBadge tone="outline" mono title={`${analysis.known} known · ${analysis.learning} learning · ${analysis.new} new tokens`}>
              {analysis.uniqueWords} words · {knownPct}% known
            </SealBadge>
          ) : passage ? (
            <span className="text-xs text-ink-3">analyzing…</span>
          ) : null}
        </span>
      </header>

      {/* toolbar row 2 — reader controls */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-hairline bg-surface px-4 py-2">
        <span className="flex items-center gap-2">
          <span className="seal-label text-ink-3">Pinyin</span>
          <Segmented
            value={pinyinMode}
            onChange={setPinyinMode}
            size="sm"
            options={[
              { value: 'learning', label: 'Learning only', title: 'Ruby pinyin on learning / encountered / new words' },
              { value: 'all', label: 'All', title: 'Ruby pinyin on every word' },
              { value: 'numbered', label: 'Numbered', title: 'Ruby shows numbered pinyin (zhu4 yi4)' },
              { value: 'off', label: 'Off', title: 'No ruby pinyin' },
            ]}
          />
        </span>
        <Toggle id="toggle-underline" checked={underlineUnknown} onChange={setUnderlineUnknown} label={<span className="text-xs">Underline unknown</span>} />
        <Toggle id="toggle-boundaries" checked={editBoundaries} onChange={setEditBoundaries} label={<span className="text-xs">Edit boundaries</span>} />
        <Toggle id="toggle-translation" checked={translationOn} onChange={setTranslationOn} label={<span className="text-xs">Translation (T)</span>} />
        {aiAnalysis ? (
          <Toggle id="toggle-ai-analysis" checked={aiShow} onChange={setAiShow} label={<span className="text-xs" title="Toggle the persisted AI analysis: sentence translations + grammar structure highlights + vocab notes">AI analysis</span>} />
        ) : null}
        <span className="ml-auto hidden items-center gap-1.5 text-[11px] text-ink-3 md:flex">
          <span className="keycap">←</span>
          <span className="keycap">→</span> step
          <span className="keycap ml-1">T</span> translate
          <span className="keycap ml-1">S</span> note
        </span>
      </div>

      {/* 62/38 split: passage canvas + inspector dock */}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-4 py-2 sm:px-8 lg:px-10">
          <div className="mx-auto max-w-3xl">
            {opError && (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center gap-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-xs text-cinnabar"
              >
                <TriangleAlert size={14} className="shrink-0" />
                <span className="min-w-0 flex-1">{opError.message}</span>
                <Button variant="outline" size="sm" onClick={() => retryOpError()}>
                  Retry
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setOpError(null)}>
                  Dismiss
                </Button>
              </div>
            )}
            {!dictIndexReady && !dictIndexError && (
              <div className="mb-4 rounded-card border border-hairline bg-subtle px-3 py-2 text-[11px] text-ink-3">
                building dictionary index… (first-launch load of the 121k CC-CEDICT entries — the reader still works from raw table lookups)
              </div>
            )}
            {dictIndexError ? (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center gap-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-[11px] text-cinnabar"
              >
                <TriangleAlert size={12} className="shrink-0" />
                <span className="min-w-0 flex-1">
                  dictionary index failed to load — {dictIndexError}. The reader still works from raw table lookups.
                </span>
                <Button variant="outline" size="sm" onClick={() => setDictIndexAttempt((n) => n + 1)}>
                  Retry
                </Button>
              </div>
            ) : null}
            {editBoundaries && (
              <div className="mb-4 rounded-card border border-ochre/30 bg-ochre-soft px-3 py-2 text-[11px] leading-relaxed text-ochre" role="note">
                Boundary edit — click a token to merge it with the next one · shift-click to split after its first
                character. Changes persist per passage and append a WordBoundaryEdited event.
              </div>
            )}
            {gen.status === 'unavailable' && (
              <div className="mb-4 rounded-card border border-hairline bg-surface p-3">
                <ProviderStatusBanner status={gen.aiStatus ?? FALLBACK_AI_STATUS} />
                <p className="mt-2 text-xs leading-relaxed text-ink-2">
                  No AI key configured — use Manual ChatGPT import in{' '}
                  <Link href="/learn" className="font-semibold text-cinnabar underline">
                    Learn
                  </Link>
                  . Offline curriculum and handoff export remain fully functional.
                </p>
              </div>
            )}
            {gen.status === 'error' && gen.message && (
              <div className="mb-4">
                <OfflineBanner message={`Lesson generation failed — ${gen.message}`} />
              </div>
            )}
            {aiPanelOpen && passage && aiPacket ? (
              <div className="mb-4">
                <ManualTaskPanel<PassageAnalysisArtifact>
                  task="passage-analysis"
                  intent="Analyze a reading passage: sentence translations, spanned grammar structures and vocab notes"
                  context={aiPacket}
                  params={{ passageId: passage.id, title: passage.title, text: passage.text }}
                  title="AI Passage Mode"
                  blurb={`Sentence-by-sentence natural translation, reusable grammar structures highlighted inside the passage, and vocabulary/cultural notes for “${passage.title}” — persisted for this passage.`}
                  onResult={(a) => void applyAiAnalysis(a)}
                  onClose={() => setAiPanelOpen(false)}
                />
              </div>
            ) : null}
            {analysis && passage ? (
              <PassageBody
                analysis={analysis}
                pinyinMode={pinyinMode}
                underlineUnknown={underlineUnknown}
                editBoundaries={editBoundaries}
                translationOn={translationOn}
                selection={selection}
                onSelect={(si, ti) => setSelection({ si, ti })}
                onBoundaryOp={boundaryOp}
                aiAnalysis={aiAnalysis}
                aiShow={aiShow}
                structureIndex={structureIndex}
                aiTranslations={aiTranslations}
              />
            ) : (
              <div className="px-1 py-8 text-xs text-ink-3">
                {passage ? 'Analyzing passage — segmenting and joining learner state…' : 'Open a passage from the library dropdown.'}
              </div>
            )}
            {aiAnalysis && aiShow ? (
              <AiAnalysisNotes
                payload={aiAnalysis}
                onTurnIntoLesson={turnPassageIntoLesson}
                hasStructures={structureIndex ? structureIndex.tokenHits.size > 0 : false}
              />
            ) : null}
          </div>
        </div>

        {/* desktop right dock (38%) — mobile handled by DockedInspector sheet */}
        <div className={cn('hidden h-full shrink-0 overflow-hidden state-change lg:block', selection ? 'w-[38%] min-w-[300px]' : 'w-0')}>
          <DockedInspector
            open={selection !== null}
            onClose={() => setSelection(null)}
            title="Word inspector"
            className="h-full w-full"
            footer={
              <span className="flex items-center gap-1.5 text-[10px] text-ink-3">
                <span className="keycap">←</span>
                <span className="keycap">→</span> step · <span className="keycap">T</span> translate · <span className="keycap">S</span> note
              </span>
            }
          >
            {selToken ? <WordInspector word={selToken.text} contextSentence={selSentence} /> : null}
          </DockedInspector>
        </div>
      </div>

      {composerOpen && (
        <PassageComposer
          variant="sheet"
          busy={creating}
          error={composerError}
          onCreate={createPassage}
          onClose={() => setComposerOpen(false)}
        />
      )}
      {toastMsg && (
        <div
          role="status"
          className="drawer-enter fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-card border border-strong bg-surface px-3 py-2 text-xs text-ink lg:bottom-6"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}

/**
 * AiAnalysisNotes — the collapsible strip under the passage: key vocabulary
 * nuances + cultural/technical notes from the persisted AI analysis, plus the
 * 1-click "Turn This Passage Into a Structure Lesson" navigation.
 */
function AiAnalysisNotes({
  payload,
  onTurnIntoLesson,
  hasStructures,
}: {
  payload: PassageAnalysisPayload;
  onTurnIntoLesson: () => void;
  hasStructures: boolean;
}) {
  const [open, setOpen] = React.useState(true);
  return (
    <section className="mt-4 rounded-card border border-hairline bg-surface p-4 sheet-tactile" aria-label="AI passage analysis notes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex items-center gap-1.5 text-left"
        >
          <ChevronDown size={14} className={cn('text-ink-3 state-change', open ? '' : '-rotate-90')} />
          <span className="seal-label text-ink-3">AI notes · vocabulary nuances &amp; culture</span>
        </button>
        <span className="font-mono text-[10px] text-ink-3" title={new Date(payload.generatedAt).toLocaleString()}>
          generated {new Date(payload.generatedAt).toLocaleDateString()}
        </span>
      </div>
      {open ? (
        <>
          {payload.vocabNotes.length === 0 ? (
            <p className="mt-2 text-xs text-ink-3">No vocabulary notes in this analysis.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {payload.vocabNotes.map((n, i) => (
                <li key={`${n.word}-${i}`} className="rounded-card border border-hairline bg-inspector p-2.5">
                  <span className="font-hanzi text-[15px] font-medium text-ink">{n.word}</span>
                  <span className="ml-2 text-[12px] leading-relaxed text-ink-2">{n.note}</span>
                </li>
              ))}
            </ul>
          )}
          {hasStructures ? (
            <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
              Detected structures are highlighted inside the passage — click a highlighted token or a structure chip for the explanation.
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={onTurnIntoLesson} title="Opens /learn with this passage's focus, detected structures and notable vocabulary prefilled">
              <BookMarked size={13} /> Turn This Passage Into a Structure Lesson
            </Button>
            <span className="text-[11px] text-ink-3">prefills the /learn lesson composer</span>
          </div>
        </>
      ) : null}
    </section>
  );
}
