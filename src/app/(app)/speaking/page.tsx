'use client';

/**
 * Speaking & Tone Studio — three studios behind a Segmented tab bar.
 * Provider banners (TTS / pitch / ASR) render honest availability for the
 * current browser. Studio A: Tone-Pair Matrix Trainer (20 pairs + sandhi +
 * confusion heatmap). Studio B: Sentence Speaking Studio (per-syllable pinyin,
 * recording → Chao F0 overlay chart, ASR diff, self-assessment fallback).
 * Studio C: AI Speaking Practice (refinement §4) — generates a structured
 * drill from learner context, editable + savable, with mic-permission
 * recovery states; anchors to a lesson via ?lesson=<id>.
 *
 * Deep links: ?q=<sentence> → Studio B seeded with that sentence (e.g. from a
 * lesson "practice aloud" link); ?chars=回,家,到 (comma list) → Studio B seeded
 * with a multi-character tone-sequence session — the chars are joined with
 * spaces and fed through the same ?q= flow SentenceStudio consumes (each
 * character becomes one per-syllable pinyin chip on one practice page);
 * ?lesson=<id> → Studio C anchored to that lesson's targets.
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { allProviders } from '@/lib/providers/registry';
import type { ProviderStatus } from '@/lib/providers/registry';
import { ProviderStatusBanner } from '@/components/ui/StateCards';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { TonePairTrainer } from '@/components/speaking/TonePairTrainer';
import { SentenceStudio } from '@/components/speaking/SentenceStudio';
import { AiSpeakingPractice } from '@/components/speaking/AiSpeakingPractice';
import { db } from '@/lib/db/db';

type Studio = 'trainer' | 'sentence' | 'ai';
const STUDIO_KINDS: ProviderStatus['kind'][] = ['tts', 'pitch', 'asr'];

const CJK_RE = /[\u4e00-\u9fff]/;

/**
 * ?chars=回,家,到 → "回 家 到": split on separators, keep the CJK characters,
 * join with spaces (SentenceStudio's per-syllable pinyin extraction filters
 * to CJK, so the spaces are visual grouping in the free-text field). An empty
 * / non-CJK list returns null — no fabricated session.
 */
function charsParamToText(raw: string | null): string | null {
  if (!raw) return null;
  const chars = raw
    .split(/[,，\s]+/)
    .map((c) => c.trim())
    .filter((c) => CJK_RE.test(c));
  if (chars.length === 0) return null;
  return chars.join(' ');
}

function SpeakingWorkspace() {
  const sp = useSearchParams();
  const q = sp.get('q');
  const charsText = charsParamToText(sp.get('chars'));
  const lessonParam = sp.get('lesson');
  // ?q= and ?chars= both seed the Sentence Studio (?q= wins — it is the more
  // explicit sentence-level deep link)
  const initialText = q ?? charsText;

  const [studio, setStudio] = React.useState<Studio>(() => (lessonParam ? 'ai' : initialText ? 'sentence' : 'trainer'));
  const [providers, setProviders] = React.useState<ProviderStatus[] | null>(null);
  const [lessonLink, setLessonLink] = React.useState<Parameters<typeof AiSpeakingPractice>[0]['lessonLink']>(null);

  // resolve ?lesson=<id> into the lesson's targets for the AI studio anchor
  React.useEffect(() => {
    if (!lessonParam) return;
    let alive = true;
    db.lessons
      .get(lessonParam)
      .then((lesson) => {
        if (!alive || !lesson) return;
        setLessonLink({
          lessonId: lesson.id,
          title: lesson.title,
          words: lesson.targetVocab?.map((v) => v.word) ?? [],
          grammar: lesson.grammarRefs ?? [],
        });
      })
      .catch(() => {
        /* lesson gone — studio still works without the anchor */
      });
    return () => {
      alive = false;
    };
  }, [lessonParam]);

  React.useEffect(() => {
    let alive = true;
    void allProviders()
      .then((all) => {
        if (!alive) return;
        setProviders(all.filter((p) => STUDIO_KINDS.includes(p.kind)));
      })
      .catch(() => {
        if (alive) setProviders([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Speaking</SectionLabel>
          <h1 className="text-[18px] font-semibold leading-tight text-ink">Speaking &amp; Tone Studio</h1>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-ink-2">
            Tone-pair matrix training with a live confusion heatmap, sentence practice with speaker-relative Chao pitch
            contours, and AI-generated speaking drills you can edit and save. Pitch analysis is advisory, not an
            authoritative score.
          </p>
        </div>
        <Segmented
          value={studio}
          onChange={(s) => setStudio(s)}
          options={[
            { value: 'trainer', label: 'Tone-Pair Trainer', title: '20 pairs, sandhi drills, confusion heatmap' },
            { value: 'sentence', label: 'Sentence Studio', title: 'Record and compare pitch contours' },
            { value: 'ai', label: 'AI Practice', title: 'Generate, edit and practise structured speaking drills' },
          ]}
        />
      </header>

      <div className="mb-4 flex flex-col gap-2">
        {providers === null ? (
          <p className="text-xs text-ink-3">Checking speech providers…</p>
        ) : (
          providers.map((p) => <ProviderStatusBanner key={p.id} status={p} compact />)
        )}
      </div>

      {studio === 'trainer' ? <TonePairTrainer /> : null}
      {studio === 'sentence' ? <SentenceStudio initialText={initialText} /> : null}
      {studio === 'ai' ? <AiSpeakingPractice lessonLink={lessonLink} /> : null}
    </div>
  );
}

export default function SpeakingPage() {
  return (
    <React.Suspense fallback={<div className="h-full" aria-busy="true" />}>
      <SpeakingWorkspace />
    </React.Suspense>
  );
}
