'use client';

/**
 * HANZI LAB V4 — Stream F — PlanActions.
 *
 * The per-depth action panel of the Tutor workspace. routeForPlan decides
 * which panel renders:
 *   inline  → Mode A (Copy Complete Prompt + paste-back + issue display) and
 *             Mode B (Ask the AI, with AiStudio-mirrored 503/429/502/network
 *             states), then the TutorInlineRenderer + the save toolbar,
 *   practice → the planned practiceSpecs with Start-practice deep links,
 *   studio   → the lesson-studio prefill launch,
 *   chapter  → the planned chapterOutline + the honest Library queue note.
 *
 * This component is presentational: all state and async actions live in the
 * page (every handler there is try/catch + toast — zero fire-and-forget).
 */
import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, BookOpenText, Check, ClipboardCopy, Dumbbell, FolderPlus, ListTree, Sparkles, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SectionLabel, Textarea } from '@/components/ui/controls';
import { EmptyStateCard, ProviderStatusBanner } from '@/components/ui/StateCards';
import { StatChip } from '@/components/learn/toast';
import type { TutorPlan } from '@/lib/planner/types';
import type { SaveToNotesPayload } from '@/lib/notes/clips';
import { TutorInlineRenderer, type OpenEntityRef } from './TutorInlineRenderer';
import { practiceRouteForSpec } from './logic';
import type { ModeBError, PasteBackOutcome, TutorRoute } from './logic';
import type { TutorAnswer } from './answer';

// ---------------------------------------------------------------------------
// Shared prop groups (the page owns every piece of state)
// ---------------------------------------------------------------------------

export type ModeBPanelState = {
  providerStatus: 'loading' | 'ok' | 'no-key';
  busy: boolean;
  error: ModeBError | null;
  usage: string | null;
};

export type PlanActionsProps = {
  request: string;
  plan: TutorPlan;
  route: TutorRoute;
  spendCap: number;

  // — inline depth: Mode A / paste-back / Mode B / the rendered answer —
  modeA: {
    copyingPrompt: boolean;
    copyingPlanPrompt: boolean;
    promptPreview: string | null;
    packetState: 'building' | 'ready' | 'failed';
    packetLineCount?: number | null;
    onCopyAnswerPrompt: () => void;
    onCopyInterpretationPrompt: () => void;
  };
  paste: {
    text: string;
    onText: (t: string) => void;
    outcome: PasteBackOutcome;
  };
  modeB: ModeBPanelState;
  onAskAi: () => void;
  answer: TutorAnswer | null;
  answerNote: string | null; // e.g. "plan adopted" hint after a pasted TutorPlan
  onOpenEntity: (ref: OpenEntityRef) => void;
  onSaveClip: (clip: SaveToNotesPayload) => void;
  saves: {
    savingNote: boolean;
    savedNoteId: string | null;
    savingLesson: boolean;
    savingKnowledge: boolean;
    onSaveNote: () => void;
    onSaveLesson: () => void;
    onSaveKnowledge: () => void;
    onTurnIntoLesson: () => void;
    onDiscardAnswer: () => void;
  };

  // — activity depth —
  onPractice: (url: string) => void;

  // — lesson depths —
  onStudio: () => void;

  // — chapter depth —
  chapterQueued: boolean;
  onQueueChapter: () => void;
};

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

export function PlanActions(props: PlanActionsProps) {
  switch (props.route) {
    case 'inline':
      return <InlinePanel {...props} />;
    case 'practice':
      return <PracticePanel {...props} />;
    case 'studio':
      return <StudioPanel {...props} />;
    case 'chapter':
      return <ChapterPanel {...props} />;
  }
}

// ---------------------------------------------------------------------------
// inline — Mode A / paste-back / Mode B / the rendered TutorAnswer
// ---------------------------------------------------------------------------

function InlinePanel({
  modeA,
  paste,
  modeB,
  onAskAi,
  answer,
  answerNote,
  onOpenEntity,
  onSaveClip,
  saves,
  spendCap,
}: PlanActionsProps) {
  const providerUnavailable = modeB.providerStatus === 'no-key' || modeB.error?.kind === 'no-key';
  const estimatedTokens = modeA.promptPreview ? Math.ceil(modeA.promptPreview.length / 4) : null;
  return (
    <div className="space-y-4">
      {/* MODE A — always available, zero keys */}
      <section className="rounded-card border border-hairline bg-inspector p-4 sm:p-5" aria-labelledby="tutor-step1-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="tutor-step1-h" className="text-[14px] font-semibold text-ink">
            Get the answer — copy the prompt (Mode A)
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatChip
              label="context packet"
              value={
                modeA.packetState === 'ready'
                  ? modeA.packetLineCount != null
                    ? `ready · ${modeA.packetLineCount} lines`
                    : 'ready'
                  : modeA.packetState === 'building'
                    ? 'building…'
                    : 'unavailable'
              }
              tone={modeA.packetState === 'ready' ? 'jade' : modeA.packetState === 'building' ? 'neutral' : 'ochre'}
            />
            {estimatedTokens !== null ? <StatChip label="est. tokens" value={estimatedTokens.toLocaleString()} /> : null}
            <StatChip label="mode A" value="always available · zero keys" tone="jade" />
          </div>
        </div>
        <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
          Copy the complete prompt into any free AI chat (ChatGPT / Claude / Gemini). It embeds the plan and your
          learner context; the reply is a TutorAnswer JSON you paste back below.
        </p>
        {modeA.packetState === 'failed' ? (
          <p className="mt-2 rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2 text-[11px] leading-relaxed text-ochre" role="status">
            The learner context packet could not be built — the prompt compiles without it, so the tutor has no
            do-not-reteach list. You can still paste the answer back.
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={modeA.copyingPrompt} onClick={modeA.onCopyAnswerPrompt}>
            <ClipboardCopy size={14} /> {modeA.copyingPrompt ? 'Copying…' : 'Copy Complete Prompt'}
          </Button>
          <Button variant="outline" size="sm" disabled={modeA.copyingPlanPrompt} onClick={modeA.onCopyInterpretationPrompt} title="Asks an external AI to re-read your request as a TutorPlan JSON — paste it back below and it is adopted">
            <ClipboardCopy size={13} /> {modeA.copyingPlanPrompt ? 'Copying…' : 'Copy plan-refiner prompt'}
          </Button>
        </div>
        {modeA.promptPreview ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-[11px] text-ink-3">Inspect the full compiled prompt</summary>
            <pre className="mt-2 max-h-72 max-w-full overflow-auto whitespace-pre-wrap rounded-card border border-hairline bg-surface p-3 font-mono text-[10px] leading-relaxed text-ink-2">
              {modeA.promptPreview}
            </pre>
          </details>
        ) : null}
      </section>

      {/* paste-back — extract + validate as you type */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="tutor-step2-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="tutor-step2-h" className="text-[14px] font-semibold text-ink">
            Paste the tutor&apos;s answer
          </h3>
          {paste.text.trim() ? (
            <StatChip
              label={paste.outcome.kind === 'answer' || paste.outcome.kind === 'plan' ? 'JSON extracted' : paste.outcome.kind === 'invalid' ? 'JSON rejected' : 'no JSON found'}
              value={`${paste.text.trim().length} chars`}
              tone={paste.outcome.kind === 'answer' || paste.outcome.kind === 'plan' ? 'jade' : 'ochre'}
            />
          ) : null}
        </div>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
          Paste the whole chat reply — prose, ```json fences and trailing remarks are fine. A TutorAnswer JSON
          renders below; a pasted TutorPlan JSON is adopted as the new reading.
        </p>
        <Textarea
          value={paste.text}
          onChange={(e) => paste.onText(e.target.value)}
          rows={8}
          placeholder='Paste the tutor reply here — e.g. "Sure! Here you go: { … } hope it helps". The JSON is found and validated automatically.'
          className="mt-3 font-mono text-[12px]"
          aria-label="Tutor answer paste area"
        />
        {paste.outcome.kind === 'no-json' ? (
          <div className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft p-3 text-[12px] leading-relaxed text-ochre" role="alert">
            No JSON object found in the text yet — paste the reply that contains the TutorAnswer JSON (or the ```json fenced block). Nothing is validated or stored.
          </div>
        ) : null}
        {paste.outcome.kind === 'invalid' ? (
          <div className="mt-3 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
            <div className="flex items-center gap-2">
              <TriangleAlert size={14} className="shrink-0 text-cinnabar" />
              <p className="text-[13px] font-semibold text-cinnabar">
                The JSON failed validation — {paste.outcome.issues.length} issue{paste.outcome.issues.length === 1 ? '' : 's'}
              </p>
            </div>
            <ul className="mt-1.5 space-y-1">
              {paste.outcome.issues.slice(0, 10).map((issue, i) => (
                <li key={i} className="font-mono text-[11px] leading-relaxed text-cinnabar">
                  {issue}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-ink-3">
              Fix the JSON in the same AI chat (ask it to satisfy the TutorAnswer contract) and paste it again — nothing is stored.
            </p>
          </div>
        ) : null}
        {paste.outcome.kind === 'answer' ? (
          <div className="mt-3 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Check size={13} /> Valid TutorAnswer — rendered below. Nothing is stored until you save.
            </span>
          </div>
        ) : null}
        {paste.outcome.kind === 'plan' ? (
          <div className="mt-3 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Check size={13} /> Valid TutorPlan — adopted as the new reading above.
            </span>
          </div>
        ) : null}

        {/* MODE B — the server AI, optional */}
        <div className="mt-4 rounded-card border border-hairline bg-inspector p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={modeB.busy || modeB.providerStatus === 'loading' || modeB.providerStatus === 'no-key'}
              onClick={onAskAi}
            >
              <Sparkles size={13} /> {modeB.busy ? 'Asking…' : 'Ask the AI (Mode B)'}
            </Button>
            <StatChip
              label="mode B"
              value={modeB.providerStatus === 'ok' ? 'server AI ready' : modeB.providerStatus === 'loading' ? 'checking…' : 'no server key'}
              tone={modeB.providerStatus === 'ok' ? 'jade' : 'ochre'}
            />
            <span className="text-[11px] text-ink-3">cap ${spendCap}/month · server-side enforced</span>
            {modeB.usage ? <StatChip label="last run" value={modeB.usage} tone="jade" /> : null}
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
            Mode B interprets with the server AI, then — for inline depths — asks it to teach in the same run. The
            answer lands in the same validated preview.
          </p>
          {providerUnavailable ? (
            <div className="mt-2">
              <ProviderStatusBanner
                status={{
                  kind: 'ai',
                  id: 'ai-server',
                  name: 'Server AI (Mode B)',
                  available: false,
                  detail:
                    'No server AI key — Mode A above works with zero keys: copy the prompt into any free web chat and paste the answer back. Nothing was charged or stored.',
                }}
              />
            </div>
          ) : null}
          {modeB.error && modeB.error.kind !== 'no-key' ? (
            <div className="mt-2 rounded-card border border-ochre/40 bg-ochre-soft p-2.5 text-[12px] leading-relaxed text-ochre" role="alert">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{modeB.error.message}</span>
                <Button variant="outline" size="xs" disabled={modeB.busy} onClick={onAskAi}>
                  Retry
                </Button>
              </div>
              {modeB.error.issues?.length ? (
                <ul className="mt-1.5 space-y-0.5">
                  {modeB.error.issues.slice(0, 6).map((issue, i) => (
                    <li key={i} className="font-mono text-[10px]">
                      {issue}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* the rendered answer + save toolbar */}
      {answer ? (
        <section className="space-y-3" aria-labelledby="tutor-answer-h">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="tutor-answer-h" className="text-[14px] font-semibold text-ink">
              The answer
            </h3>
            {answerNote ? <span className="text-[11px] text-ink-3">{answerNote}</span> : null}
          </div>
          <TutorInlineRenderer answer={answer} onOpenEntity={onOpenEntity} onSaveClip={onSaveClip} />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" disabled={saves.savingNote} onClick={saves.onSaveNote}>
              {saves.savingNote ? 'Saving…' : 'Save as note'}
            </Button>
            <Button variant="outline" size="sm" disabled={saves.savingLesson} onClick={saves.onSaveLesson}>
              {saves.savingLesson ? 'Saving…' : 'Save as lesson'}
            </Button>
            <Button variant="outline" size="sm" disabled={saves.savingKnowledge} onClick={saves.onSaveKnowledge}>
              {saves.savingKnowledge ? 'Saving…' : 'Save as knowledge'}
            </Button>
            <Button variant="ghost" size="sm" onClick={saves.onTurnIntoLesson}>
              <BookOpenText size={13} /> Turn into full lesson
            </Button>
            <Button variant="ghost" size="sm" onClick={saves.onDiscardAnswer}>
              Discard answer
            </Button>
          </div>
          <p className="text-[11px] leading-relaxed text-ink-3">
            “Save as note” clips the answer into Notes (block Save chips land in the same note). “Save as lesson”
            wraps it in a V1-compatible lesson artifact and stores it in your library. “Save as knowledge” files the
            words into a new vocab group. Nothing is written until you choose.
          </p>
        </section>
      ) : (
        <EmptyStateCard title="No answer yet — copy the prompt or ask the server AI">
          <p>
            The validated TutorAnswer renders here with the real interactive components: word definitions,
            color-coded grammar rules, side-by-side synonym comparisons, mistake rows, examples, a self-check
            micro-exercise and knowledge chips. Nothing is stored until you save it.
          </p>
        </EmptyStateCard>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// practice — the planned practiceSpecs
// ---------------------------------------------------------------------------

const PRACTICE_KIND_LABELS: Record<string, string> = {
  'weak-vocab': 'Weak vocabulary',
  mistakes: 'Recent mistakes',
  tones: 'Tones',
  grammar: 'Grammar',
  'mixed-review': 'Mixed review',
  production: 'Production',
  listening: 'Listening',
  reading: 'Reading',
  handwriting: 'Handwriting',
};

function PracticePanel({ plan, onPractice }: PlanActionsProps) {
  const specs = plan.practiceSpecs ?? [];
  return (
    <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="tutor-practice-h">
      <h3 id="tutor-practice-h" className="text-[14px] font-semibold text-ink">
        Planned practice
      </h3>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
        This request is an activity, not a lesson — launch it in the practice runner. The session is separate and
        leaves no permanent lesson behind.
      </p>
      {specs.length === 0 ? (
        <div className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2 text-[12px] leading-relaxed text-ochre">
          The plan has no practice specs — adjust the depth or intent above to re-read the request as a practice
          activity with concrete specs.
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {specs.map((spec, i) => (
            <li key={i} className="flex flex-wrap items-center gap-3 rounded-card border border-hairline bg-subtle px-3 py-2.5">
              <Dumbbell size={15} className="shrink-0 text-cinnabar" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-ink">
                  {PRACTICE_KIND_LABELS[spec.kind] ?? spec.kind}
                  <span className="ml-1.5 font-mono text-[10px] font-normal text-ink-3">{spec.kind}</span>
                </p>
                <p className="text-[12px] text-ink-2">{spec.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <StatChip label="length" value={spec.length} />
                  {spec.focusKeys?.length ? (
                    <span className="flex flex-wrap gap-1">
                      {spec.focusKeys.slice(0, 8).map((key, j) => (
                        <span key={j} className="hl-frame">
                          {key}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </div>
              </div>
              <Button variant="primary" size="sm" onClick={() => onPractice(practiceRouteForSpec(spec))}>
                Start practice <ArrowRight size={13} />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// studio — the /learn prefill launch
// ---------------------------------------------------------------------------

function StudioPanel({ plan, onStudio }: PlanActionsProps) {
  return (
    <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="tutor-studio-h">
      <h3 id="tutor-studio-h" className="text-[14px] font-semibold text-ink">
        This request is a full lesson
      </h3>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
        The plan carries the topic into the Lesson Studio — the generator pre-fills from this reading (focus,
        structures, vocabulary), then you copy/generate/save the lesson exactly like any studio lesson.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div>
          <SectionLabel className="mb-1">objective</SectionLabel>
          <p className="text-[13px] leading-relaxed text-ink-2">{plan.objective}</p>
        </div>
        <div>
          <SectionLabel className="mb-1">target words</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {plan.targetVocab.slice(0, 12).map((v, i) => (
              <span key={i} className="inline-flex items-baseline gap-1 rounded-card border border-hairline bg-subtle px-2 py-1">
                <span className="font-hanzi text-[14px] text-ink">{v.word}</span>
                {v.pinyin ? <span className="font-mono text-[10px] text-ink-3">{v.pinyin}</span> : null}
              </span>
            ))}
            {plan.targetVocab.length === 0 ? <span className="text-[11px] text-ink-3">none planned — the studio picks them</span> : null}
          </div>
        </div>
      </div>
      {plan.grammarStructures.length ? (
        <div className="mt-2">
          <SectionLabel className="mb-1">structures</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {plan.grammarStructures.map((g, i) => (
              <span key={i} className="hl-frame">
                {g}
              </span>
            ))}
          </div>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={onStudio}>
          <BookOpenText size={14} /> Open lesson studio
        </Button>
        <span className="text-[11px] text-ink-3">/learn opens pre-filled from this plan — nothing is generated yet.</span>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// chapter — the outline + the honest Library queue note
// ---------------------------------------------------------------------------

function ChapterPanel({ plan, chapterQueued, onQueueChapter }: PlanActionsProps) {
  const outline = plan.chapterOutline ?? [];
  return (
    <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="tutor-chapter-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="tutor-chapter-h" className="text-[14px] font-semibold text-ink">
          Chapter plan
        </h3>
        <StatChip label="sections" value={outline.length} />
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
        A chapter is several separately-stored lessons generated in controlled batches from this outline — one
        lesson per section, organized under a chapter node in the Lesson Library.
      </p>
      {outline.length === 0 ? (
        <div className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2 text-[12px] leading-relaxed text-ochre">
          The plan has no section outline — adjust the depth or intent above so the reading includes a concrete
          chapter outline before generating.
        </div>
      ) : (
        <ol className="mt-3 space-y-2">
          {outline.map((section, i) => (
            <li key={i} className="rounded-card border border-hairline bg-subtle px-3 py-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-mono text-[11px] text-ink-3">{String(i + 1).padStart(2, '0')}</span>
                <p className="text-[13px] font-semibold text-ink">{section.title}</p>
              </div>
              {section.summary ? <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{section.summary}</p> : null}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {section.targetVocab.slice(0, 10).map((word, j) => (
                  <span key={`v${j}`} className="hl-slotA">
                    {word}
                  </span>
                ))}
                {section.grammarStructures.map((g, j) => (
                  <span key={`g${j}`} className="hl-frame">
                    {g}
                  </span>
                ))}
              </div>
              {section.objectives.length ? (
                <ul className="mt-1.5 space-y-0.5">
                  {section.objectives.map((o, j) => (
                    <li key={j} className="text-[11px] leading-relaxed text-ink-3">
                      · {o}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {chapterQueued ? (
        <div className="mt-3 rounded-card border border-jade/40 bg-jade-soft px-3 py-2.5" role="status">
          <p className="text-[13px] font-semibold text-jade">Chapter generation queued in the Library</p>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
            The outline is preserved with this request in your history — the Library&apos;s chapter generator (being
            wired up now) builds each section as its own stored lesson. Nothing has been generated yet.
          </p>
          <Link
            href="/learn"
            className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-ink underline underline-offset-2"
          >
            <ListTree size={13} /> Open the Lesson Library
          </Link>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" onClick={onQueueChapter}>
            <FolderPlus size={14} /> Generate chapter
          </Button>
          <span className="text-[11px] text-ink-3">queues the outline in the Library — no lessons are generated here.</span>
        </div>
      )}
    </section>
  );
}
