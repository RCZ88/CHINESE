'use client';

/**
 * AI Lesson Studio — the Rich 3-Step Split Workspace (WS-3 revamp).
 *
 * STEP 1 — Copy Prompt: a clean human summary of the compiled Learner Context
 *   Packet (level, known/weak items, the DO-NOT-RETEACH exclusion list, focus,
 *   HSK readiness) + one-click "Copy Complete Prompt" + a collapsible
 *   raw-prompt inspector. Zero API keys — Mode A, always available.
 * STEP 2 — Paste AI Output: a smart textarea that auto-extracts the JSON even
 *   when wrapped in ChatGPT/Claude prose or ```json fences, validates it
 *   instantly against the lesson schema (validateLessonArtifact) or the task's
 *   Zod schema (TASK_SCHEMAS), and shows FRIENDLY fix hints per issue plus a
 *   "Copy Fix-JSON Prompt" repair button.
 * STEP 3 — Live Visual Lesson Preview BEFORE saving: the parsed lesson rendered
 *   with the REAL UI components (BlockRenderer registry), grammar structures
 *   with color-coded formulas, target words, example sentences, exercise
 *   summary — plus inline quick-edit controls (title/level, remove/reorder
 *   blocks, key text fields). Nothing is written to db.lessons until
 *   "Save & Open Lesson" / "Save to Library" (both via saveLessonArtifact).
 *
 * Mode B (server API) is still one click away: "Generate with server AI" —
 * with honest provider-unavailable / malformed / network states; Mode A never
 * depends on it.
 *
 * PREFILL CONTRACT (agent F): /learn?prefill=<encodeURIComponent(JSON)> with
 * shape { task?: 'lesson' | 'hsk-assignment', focus?: string, structures?:
 * string[], vocabulary?: string[] } pre-fills the generator below.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, ChevronDown, ChevronUp, ClipboardCopy, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import { useSettings } from '@/lib/settings/store';
import { serverProviders } from '@/lib/providers/registry';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { buildLessonPacket, buildHskAssignmentPacket } from '@/lib/aibridge/packets';
import { compileBridgePrompt, parseTaskArtifact } from '@/lib/aibridge/tasks';
import { stageValidated, applyChangeset } from '@/lib/aibridge/bridge';
import { saveLessonArtifact, validateLessonArtifactAny, extractJsonCandidate, friendlyIssues, buildFixJsonPrompt } from '@/lib/lessons/save';
import { validateLessonArtifact, validateLesson } from '@/lib/lessons/schema';
import type { AiTaskType, LearnerContextPacket } from '@/lib/aibridge/types';
import type { LessonRow } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Input, Textarea, SectionLabel, Segmented } from '@/components/ui/controls';
import { EmptyStateCard, ProviderStatusBanner } from '@/components/ui/StateCards';
import { SealBadge } from '@/components/ui/SealBadge';
import { StatChip, copyText, useToast } from '@/components/learn/toast';
import { LessonDraftEditor } from '@/components/learn/LessonDraftEditor';
import { BlockRenderer } from '@/components/learn/blocks/BlockRenderer';

// ---------------------------------------------------------------------------
// Prefill contract (see /learn page)
// ---------------------------------------------------------------------------

export type AiStudioPrefill = {
  task?: 'lesson' | 'lesson-v2' | 'hsk-assignment';
  focus?: string;
  structures?: string[];
  vocabulary?: string[];
};

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function splitList(text: string): string[] {
  return text
    .split(/[,;、\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clampText(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Exercise kind census for the preview summary. */
function exerciseSummary(blocks: { type: string; exercise?: { kind: string } }[]): { total: number; byKind: Map<string, number> } {
  const byKind = new Map<string, number>();
  let total = 0;
  for (const b of blocks) {
    if (b.type === 'exercise' && b.exercise) {
      total++;
      byKind.set(b.exercise.kind, (byKind.get(b.exercise.kind) ?? 0) + 1);
    }
  }
  return { total, byKind };
}

// ---------------------------------------------------------------------------
// LessonVisualPreview — the REAL-components preview (shared with BridgeDrawer)
// ---------------------------------------------------------------------------

const SLOT_CLASS: Record<string, string> = {
  frame: 'hl-frame',
  slotA: 'hl-slotA',
  slotB: 'hl-slotB',
  slotC: 'hl-slotC',
};

/** Editable plain-text fields per block type (quick-edit layer). */
const BLOCK_TEXT_FIELDS: Record<string, string[]> = {
  'core-intuition': ['title', 'body'],
  'word-order-formula': ['title', 'formula', 'explanation'],
  'contrast-table': ['title', 'note'],
  'vocab-cards': ['title'],
  examples: ['title'],
  'character-demo': ['note'],
  'word-order-transformer': ['title', 'explanation'],
  'character-anatomy': ['note'],
  dialogue: ['title'],
  exercise: [],
  recap: ['title', 'body'],
};

const EXERCISE_TEXT_FIELDS: Record<string, string[]> = {
  mcq: ['prompt', 'explanation'],
  cloze: ['sentence', 'translation', 'explanation'],
  'sentence-order': ['english', 'explanation'],
  translation: ['prompt', 'exampleAnswer', 'explanation'],
  'grammar-correction': ['wrong', 'correct', 'explanation'],
  'free-writing': ['prompt', 'sampleAnswer', 'explanation'],
  listening: ['audioText', 'question', 'explanation'],
  speaking: ['phrase', 'pinyin', 'translation'],
};

/**
 * The live visual lesson preview: REAL components, exactly what the runner will
 * render after saving. `editable` adds the inline quick-edit layer
 * (title/level inputs, block remove/reorder, key text fields) that mutates the
 * caller-owned draft BEFORE saving — nothing is persisted from here.
 */
export function LessonVisualPreview({
  lesson,
  setLesson,
  editable,
}: {
  lesson: LessonRow;
  setLesson?: (l: LessonRow) => void;
  editable?: boolean;
}) {
  const blocks = lesson.blocks as unknown as { type: string; id: string; exercise?: { kind: string } }[];
  const ex = exerciseSummary(blocks);
  const formulas = (lesson.blocks as unknown as { type: string; title?: string; formula?: string; explanation?: string; segments?: { text: string; role?: string; label?: string }[]; slots?: { role: string; label: string }[] }[]).filter(
    (b) => b.type === 'word-order-formula',
  );
  const examplesBlock = (lesson.blocks as unknown as { type: string; items?: { hanzi: string; pinyin: string; translation: string; note?: string }[] }[]).find(
    (b) => b.type === 'examples' && Array.isArray(b.items) && b.items.length,
  );
  const pedagogy = (lesson as unknown as { pedagogy?: { coreIntuition?: string; focusStructure?: string } }).pedagogy;

  const setField = (patch: Partial<LessonRow>) => setLesson?.({ ...lesson, ...patch });

  return (
    <div className="space-y-4">
      {/* header — title / level / census */}
      <div className="frame-double rounded-card bg-surface p-4">
        {editable && setLesson ? (
          <div className="grid gap-2.5 sm:grid-cols-[1fr_auto]">
            <label className="block">
              <SectionLabel className="mb-1">title</SectionLabel>
              <Input value={lesson.title} onChange={(e) => setField({ title: e.target.value })} aria-label="Lesson title" />
            </label>
            <label className="block sm:w-32">
              <SectionLabel className="mb-1">level</SectionLabel>
              <Input value={lesson.level} onChange={(e) => setField({ level: e.target.value })} aria-label="Lesson level" />
            </label>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-hanzi text-[17px] font-semibold text-ink">{lesson.title}</span>
            <SealBadge tone="indigo" mono>{lesson.level}</SealBadge>
          </div>
        )}
        {lesson.subtitle ? <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{lesson.subtitle}</p> : null}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StatChip label="blocks" value={lesson.blocks.length} />
          <StatChip label="exercises" value={ex.total} tone="jade" />
          <StatChip label="target words" value={lesson.targetVocab.length} tone="ochre" />
          {lesson.objectives[0] ? <span className="text-[11px] text-ink-3">objective — {clampText(lesson.objectives[0], 90)}</span> : null}
        </div>
        {pedagogy?.coreIntuition ? (
          <div className="mt-3">
            <span className="micro-label text-ink-3">core intuition</span>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{pedagogy.coreIntuition}</p>
          </div>
        ) : null}
      </div>

      {/* grammar structures — color-coded formulas */}
      {formulas.length ? (
        <div className="rounded-card border border-hairline bg-surface p-4">
          <SectionLabel>Grammar structure{formulas.length > 1 ? 's' : ''} — color-coded formula</SectionLabel>
          {formulas.map((f, i) => (
            <div key={i} className="mt-2 space-y-1.5">
              <p className="text-[13px] font-semibold text-ink">{f.title}</p>
              {f.segments?.length ? (
                <div className="flex flex-wrap items-center gap-1">
                  {f.segments.map((seg, j) => (
                    <span
                      key={j}
                      className={SLOT_CLASS[seg.role ?? 'frame'] ?? 'hl-frame'}
                      title={seg.label ?? seg.role}
                    >
                      {seg.text}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="rounded-card border border-hairline bg-rail px-3 py-2">
                  <span className="rounded-chip border border-strong bg-surface px-2 py-1 font-mono text-[13px] text-ink">{f.formula}</span>
                </div>
              )}
              {f.slots?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {f.slots.map((s, j) => (
                    <span key={j} className="font-mono text-[11px] text-ink-3">
                      <span className={SLOT_CLASS[s.role] ?? 'hl-frame'}>{s.role}</span> = {s.label}
                    </span>
                  ))}
                </div>
              ) : null}
              {f.explanation ? <p className="text-[12px] leading-relaxed text-ink-2">{f.explanation}</p> : null}
            </div>
          ))}
        </div>
      ) : lesson.grammarRefs?.length ? (
        <div className="rounded-card border border-hairline bg-surface p-4">
          <SectionLabel>Grammar refs</SectionLabel>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {lesson.grammarRefs.map((g, i) => (
              <span key={i} className="hl-frame">{g}</span>
            ))}
          </div>
        </div>
      ) : null}

      {/* target words */}
      <div className="rounded-card border border-hairline bg-surface p-4">
        <SectionLabel>Target words ({lesson.targetVocab.length})</SectionLabel>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {lesson.targetVocab.slice(0, 16).map((v, i) => (
            <span key={i} className="inline-flex items-baseline gap-1.5 rounded-card border border-hairline bg-subtle px-2 py-1">
              <span className="font-hanzi text-[15px] text-ink">{v.word}</span>
              <span className="font-mono text-[10px] text-ink-3">{v.pinyin}</span>
            </span>
          ))}
        </div>
      </div>

      {/* example sentences preview */}
      {examplesBlock?.items?.length ? (
        <div className="rounded-card border border-hairline bg-surface p-4">
          <SectionLabel>Example sentence{examplesBlock.items.length > 1 ? 's' : ''} (preview)</SectionLabel>
          <ul className="mt-2 space-y-2">
            {examplesBlock.items.slice(0, 3).map((it, i) => (
              <li key={i} className="rounded-card border border-hairline bg-subtle px-3 py-2">
                <p className="zh-example text-ink">{it.hanzi}</p>
                <p className="font-mono text-[11px] text-ink-3">{it.pinyin}</p>
                <p className="text-[13px] leading-relaxed text-ink-2">{it.translation}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* exercise summary */}
      <div className="rounded-card border border-hairline bg-surface p-4">
        <SectionLabel>Exercises — {ex.total} total</SectionLabel>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {ex.total === 0 ? <span className="text-[12px] text-ochre">no exercise blocks — the saved lesson would not assess production</span> : null}
          {[...ex.byKind.entries()].map(([kind, n]) => (
            <StatChip key={kind} label={kind} value={n} tone="jade" />
          ))}
        </div>
      </div>

      {/* the REAL block stream — exactly what the runner renders */}
      <div className="space-y-3">
        <SectionLabel>Full block stream — rendered with the real lesson components</SectionLabel>
        {(lesson.blocks as unknown as { id?: string; type: string }[]).map((block, i) => (
          <article key={block.id ?? i} className="rounded-card border border-hairline bg-surface p-4">
            <header className="mb-3 flex items-center gap-2">
              <span className="font-mono text-[11px] text-ink-3">{i + 1}/{lesson.blocks.length}</span>
              <span className="seal-label text-ink-3">{block.type}</span>
            </header>
            <BlockRenderer
              block={block as never}
              onExerciseResult={() => undefined}
              completed={false}
            />
          </article>
        ))}
      </div>

      {/* quick-edit layer: remove / reorder blocks + key text fields */}
      {editable && setLesson ? (
        <QuickBlockList lesson={lesson} setLesson={setLesson} />
      ) : null}
    </div>
  );
}

/** Inline quick-edit: per-block move up/down, remove, key text fields. */
function QuickBlockList({ lesson, setLesson }: { lesson: LessonRow; setLesson: (l: LessonRow) => void }) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const blocks = lesson.blocks as unknown as Record<string, unknown>[];

  function move(index: number, delta: -1 | 1) {
    const next = [...blocks];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setLesson({ ...lesson, blocks: next as unknown as LessonRow['blocks'] });
  }

  function remove(index: number) {
    const next = blocks.filter((_, i) => i !== index);
    setLesson({ ...lesson, blocks: next as unknown as LessonRow['blocks'] });
  }

  function patchBlock(index: number, mutator: (b: Record<string, unknown>) => Record<string, unknown>) {
    const next = [...blocks];
    next[index] = mutator({ ...next[index] });
    setLesson({ ...lesson, blocks: next as unknown as LessonRow['blocks'] });
  }

  return (
    <details className="rounded-card border border-hairline bg-surface p-4">
      <summary className="cursor-pointer text-[13px] font-semibold text-ink">
        Quick-edit blocks — remove · reorder · key text fields
      </summary>
      <ul className="mt-3 space-y-2">
        {blocks.map((b, i) => {
          const type = String(b.type);
          const id = String(b.id ?? i);
          const isExercise = type === 'exercise';
          const fields = isExercise
            ? EXERCISE_TEXT_FIELDS[String((b.exercise as Record<string, unknown> | undefined)?.kind)] ?? []
            : BLOCK_TEXT_FIELDS[type] ?? [];
          return (
            <li key={id} className="rounded-card border border-hairline bg-subtle p-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] text-ink-3">{i + 1}</span>
                <span className="seal-label text-ink-3">{type}</span>
                {isExercise ? <span className="seal-label text-ink-3">· {String((b.exercise as Record<string, unknown>).kind)}</span> : null}
                <div className="ml-auto flex items-center gap-1">
                  <Button variant="ghost" size="xs" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move block ${i + 1} up`}>
                    <ChevronUp size={12} />
                  </Button>
                  <Button variant="ghost" size="xs" disabled={i === blocks.length - 1} onClick={() => move(i, 1)} aria-label={`Move block ${i + 1} down`}>
                    <ChevronDown size={12} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={blocks.length <= 1}
                    onClick={() => remove(i)}
                    aria-label={`Remove block ${i + 1}`}
                    title="Remove this block from the lesson before saving"
                  >
                    <Trash2 size={12} />
                  </Button>
                  {fields.length ? (
                    <Button variant="ghost" size="xs" onClick={() => setOpenId(openId === id ? null : id)} aria-expanded={openId === id}>
                      Edit text
                    </Button>
                  ) : null}
                </div>
              </div>
              {fields.length && openId === id ? (
                <div className="mt-2 grid gap-2">
                  {fields.map((field) => {
                    const current = isExercise
                      ? String(((b.exercise as Record<string, unknown>)[field] as string | undefined) ?? '')
                      : String((b[field] as string | undefined) ?? '');
                    return (
                      <label key={field} className="block">
                        <SectionLabel className="mb-1">{field}</SectionLabel>
                        <Input
                          value={current}
                          onChange={(e) =>
                            patchBlock(i, (blk) => {
                              if (isExercise) {
                                blk.exercise = { ...(blk.exercise as Record<string, unknown>), [field]: e.target.value };
                              } else {
                                blk[field] = e.target.value;
                              }
                              return blk;
                            })
                          }
                          aria-label={`${type} ${field}`}
                        />
                      </label>
                    );
                  })}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        Removing the last block is blocked — a lesson needs at least one block to save. For deep structured edits (vocab lines, block JSON), use the full draft editor below.
      </p>
    </details>
  );
}

// ---------------------------------------------------------------------------
// TaskArtifactSummary — structured summary card for NON-lesson tasks
// ---------------------------------------------------------------------------

/** Per-task structured preview — never raw JSON as the only view. */
export function TaskArtifactSummary({ task, artifact }: { task: AiTaskType; artifact: unknown }) {
  const a = artifact as Record<string, unknown>;
  switch (task) {
    case 'lesson':
    case 'note-lesson': {
      const l = artifact as { title?: string; blocks?: { type: string; exercise?: { kind: string } }[]; targetVocab?: unknown[]; level?: string };
      const ex = exerciseSummary((l.blocks ?? []) as { type: string; exercise?: { kind: string } }[]);
      return (
        <SummaryShell title={l.title ?? 'draft lesson'}>
          <SummaryRow label="level" value={l.level ?? '—'} />
          <SummaryRow label="blocks" value={`${l.blocks?.length ?? 0} · exercises ${ex.total}`} />
          <SummaryRow label="target words" value={l.targetVocab?.length ?? 0} />
        </SummaryShell>
      );
    }
    case 'hsk-assignment': {
      const h = artifact as {
        hskLevel?: number;
        unitTopic?: string;
        rationale?: string;
        structures?: { pattern: string; note?: string }[];
        vocabulary?: { word: string; pinyin?: string; meaning?: string }[];
        textbookRef?: string;
        lessonPlan?: { title?: string; focus?: string; outline?: string[] };
        lesson?: { title?: string } | null;
      };
      return (
        <SummaryShell title={h.unitTopic ? `HSK ${h.hskLevel ?? '?'} · ${h.unitTopic}` : 'next study step'}>
          {h.rationale ? <p className="text-[13px] leading-relaxed text-ink-2">{h.rationale}</p> : null}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(h.structures ?? []).map((s, i) => (
              <span key={i} className="hl-frame" title={s.note}>{s.pattern}</span>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(h.vocabulary ?? []).slice(0, 12).map((v, i) => (
              <span key={i} className="inline-flex items-baseline gap-1 rounded-card border border-hairline bg-subtle px-2 py-1">
                <span className="font-hanzi text-[14px] text-ink">{v.word}</span>
                {v.pinyin ? <span className="font-mono text-[10px] text-ink-3">{v.pinyin}</span> : null}
              </span>
            ))}
          </div>
          {h.textbookRef ? <SummaryRow label="textbook" value={h.textbookRef} /> : null}
          {h.lessonPlan ? (
            <div className="mt-2 rounded-card border border-hairline bg-subtle px-3 py-2">
              <p className="text-[13px] font-semibold text-ink">{h.lessonPlan.title}</p>
              {h.lessonPlan.focus ? <p className="text-[12px] text-ink-2">{h.lessonPlan.focus}</p> : null}
              {h.lessonPlan.outline?.length ? (
                <ol className="mt-1 list-decimal pl-4 text-[12px] leading-relaxed text-ink-2">
                  {h.lessonPlan.outline.slice(0, 10).map((o, i) => <li key={i}>{o}</li>)}
                </ol>
              ) : null}
            </div>
          ) : null}
          {h.lesson ? <SummaryRow label="attached lesson" value={`"${h.lesson.title ?? 'untitled'}" — lands as a new draft lesson row on apply`} /> : null}
        </SummaryShell>
      );
    }
    case 'word-enrichment': {
      const w = artifact as { word?: string; usageGuide?: string; collocations?: string[]; commonMistakes?: { wrong: string; right: string; why: string }[] };
      return (
        <SummaryShell title={`Usage — ${w.word ?? '(word)'}`}>
          {w.usageGuide ? <p className="text-[13px] leading-relaxed text-ink-2">{clampText(w.usageGuide, 420)}</p> : null}
          {w.collocations?.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {w.collocations.slice(0, 10).map((c, i) => <span key={i} className="hl-slotA">{c}</span>)}
            </div>
          ) : null}
          {w.commonMistakes?.length ? (
            <ul className="mt-2 space-y-1">
              {w.commonMistakes.slice(0, 5).map((m, i) => (
                <li key={i} className="text-[12px] text-ink-2">
                  <span className="text-cinnabar">✗ {m.wrong}</span> → <span className="text-jade">✓ {m.right}</span>
                  <span className="text-ink-3"> — {m.why}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </SummaryShell>
      );
    }
    case 'passage-analysis': {
      const p = artifact as {
        passageId?: string;
        sentenceTranslations?: { zh: string; en: string }[];
        grammarStructures?: { pattern: string; explanation: string }[];
        vocabNotes?: { word: string; note: string }[];
      };
      return (
        <SummaryShell title={`Passage analysis${p.passageId ? ` · ${p.passageId}` : ''}`}>
          <SummaryRow label="sentences" value={p.sentenceTranslations?.length ?? 0} />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(p.grammarStructures ?? []).slice(0, 10).map((g, i) => (
              <span key={i} className="hl-frame" title={g.explanation}>{g.pattern}</span>
            ))}
          </div>
          {p.sentenceTranslations?.length ? (
            <ul className="mt-2 space-y-1">
              {p.sentenceTranslations.slice(0, 3).map((s, i) => (
                <li key={i}>
                  <p className="zh-example text-ink">{s.zh}</p>
                  <p className="text-[12px] text-ink-2">{s.en}</p>
                </li>
              ))}
            </ul>
          ) : null}
        </SummaryShell>
      );
    }
    case 'notes-organize': {
      const n = artifact as { groups?: { name: string; description?: string; itemKeys: string[] }[]; noteEnrichments?: { noteId: string }[] };
      return (
        <SummaryShell title="Notes organization">
          <ul className="space-y-1.5">
            {(n.groups ?? []).map((g, i) => (
              <li key={i} className="text-[13px] text-ink-2">
                <span className="font-semibold text-ink">{g.name}</span> — {g.itemKeys.length} item{g.itemKeys.length === 1 ? '' : 's'}
                {g.description ? <span className="text-ink-3"> · {clampText(g.description, 90)}</span> : null}
              </li>
            ))}
          </ul>
          {n.noteEnrichments?.length ? <SummaryRow label="additive enrichments" value={n.noteEnrichments.length} /> : null}
        </SummaryShell>
      );
    }
    case 'dynamic-exam': {
      const e = artifact as { title?: string; blueprint?: string; level?: number; items?: { section: string }[] };
      const sections = new Set((e.items ?? []).map((i) => i.section));
      return (
        <SummaryShell title={e.title ?? 'draft exam'}>
          <SummaryRow label="blueprint" value={`${e.blueprint ?? '—'} · L${e.level ?? '—'}`} />
          <SummaryRow label="items" value={`${e.items?.length ?? 0} across ${[...sections].join(', ') || '—'}`} />
        </SummaryShell>
      );
    }
    case 'curriculum-grouping': {
      const g = artifact as { modules?: { title: string; lessons: unknown[]; rationale: string }[] };
      return (
        <SummaryShell title="Proposed modules">
          <ul className="space-y-1.5">
            {(g.modules ?? []).map((m, i) => (
              <li key={i} className="text-[13px] text-ink-2">
                <span className="font-semibold text-ink">{m.title}</span> — {m.lessons.length} lessons · {clampText(m.rationale, 100)}
              </li>
            ))}
          </ul>
        </SummaryShell>
      );
    }
    case 'exercise-feedback': {
      const f = artifact as { overall?: string; checks?: { id: string; label: string; verdict: string; note: string }[]; naturalRewrite?: string };
      return (
        <SummaryShell title={`Feedback — ${f.overall ?? '—'}`}>
          <ul className="space-y-1">
            {(f.checks ?? []).map((c, i) => (
              <li key={i} className="text-[12px] text-ink-2">
                <span className={c.verdict === 'ok' ? 'text-jade' : 'text-cinnabar'}>{c.verdict === 'ok' ? '✓' : '✗'} {c.label}</span> — {clampText(c.note, 140)}
              </li>
            ))}
          </ul>
          {f.naturalRewrite ? <p className="mt-2 text-[13px] leading-relaxed text-ink-2">Natural rewrite: {f.naturalRewrite}</p> : null}
        </SummaryShell>
      );
    }
    case 'note-extractions': {
      const x = artifact as { extractions?: { value: string; kind: string; confidence: number }[] };
      return (
        <SummaryShell title={`${x.extractions?.length ?? 0} proposed extractions`}>
          <div className="flex flex-wrap gap-1.5">
            {(x.extractions ?? []).slice(0, 16).map((e, i) => (
              <span key={i} className="inline-flex items-baseline gap-1 rounded-card border border-hairline bg-subtle px-2 py-1">
                <span className="font-hanzi text-[14px] text-ink">{e.value}</span>
                <span className="font-mono text-[10px] text-ink-3">{e.kind} {Math.round(e.confidence * 100)}%</span>
              </span>
            ))}
          </div>
        </SummaryShell>
      );
    }
    case 'speaking-practice': {
      const s = artifact as { title?: string; chinese?: string; pinyin?: string; translation?: string; toneFocus?: string[] };
      return (
        <SummaryShell title={s.title ?? 'speaking drill'}>
          {s.chinese ? <p className="zh-example text-ink">{s.chinese}</p> : null}
          {s.pinyin ? <p className="font-mono text-[11px] text-ink-3">{s.pinyin}</p> : null}
          {s.translation ? <p className="text-[13px] text-ink-2">{s.translation}</p> : null}
          {s.toneFocus?.length ? <SummaryRow label="tone focus" value={s.toneFocus.join('、')} /> : null}
        </SummaryShell>
      );
    }
    default: {
      // honest fallback — never the ONLY view for known tasks, but a last resort
      return (
        <SummaryShell title={String(a?.title ?? task)}>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-card border border-hairline bg-rail p-2 font-mono text-[10px] leading-relaxed text-ink-2">
            {JSON.stringify(artifact, null, 2).slice(0, 2000)}
          </pre>
        </SummaryShell>
      );
    }
  }
}

function SummaryShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-card border border-hairline bg-surface p-4">
      <p className="text-[14px] font-semibold text-ink">{title}</p>
      <div className="mt-1.5 space-y-1">{children}</div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <p className="text-[12px] leading-relaxed text-ink-2">
      <span className="micro-label mr-1 text-ink-3">{label}</span> {value}
    </p>
  );
}

// ---------------------------------------------------------------------------
// The studio
// ---------------------------------------------------------------------------

type StudioTask = 'lesson' | 'lesson-v2' | 'hsk-assignment';

type ModeBError =
  | { kind: 'no-key' }
  | { kind: 'spend-cap' | 'provider' | 'network' | 'other'; message: string; issues?: string[] };

export function AiStudio({ onSwitchToManual, prefill }: { onSwitchToManual: () => void; prefill?: AiStudioPrefill | null }) {
  const toast = useToast();
  const settings = useSettings((s) => s.settings);
  const spendCap = settings?.aiSpendCapUsd ?? 10;

  // generator inputs (prefill-aware — the /learn?prefill= contract)
  const [studioTask, setStudioTask] = React.useState<StudioTask>(
    prefill?.task === 'hsk-assignment' ? 'hsk-assignment' : prefill?.task === 'lesson-v2' ? 'lesson-v2' : 'lesson',
  );
  const [level, setLevel] = React.useState('HSK 3');
  const [focus, setFocus] = React.useState(prefill?.focus ?? '');
  const [structuresText, setStructuresText] = React.useState((prefill?.structures ?? []).join(', '));
  const [vocabText, setVocabText] = React.useState((prefill?.vocabulary ?? []).join(', '));
  const [prefillApplied, setPrefillApplied] = React.useState(Boolean(prefill && (prefill.focus || prefill.structures?.length || prefill.vocabulary?.length || prefill.task)));

  // the compiled packet + prompt
  const [packet, setPacket] = React.useState<LearnerContextPacket | null>(null);
  const [packetLoading, setPacketLoading] = React.useState(true);
  const [copyingPrompt, setCopyingPrompt] = React.useState(false);

  // step 2 — paste, extraction, validation
  const [pasted, setPasted] = React.useState('');
  const [origin, setOrigin] = React.useState<'manual' | 'api'>('manual');
  const [copyingFix, setCopyingFix] = React.useState(false);
  const [applying, setApplying] = React.useState(false);

  // Mode B — direct server API
  const [providerStatus, setProviderStatus] = React.useState<'loading' | 'ok' | 'no-key'>('loading');
  const [busy, setBusy] = React.useState(false);
  const [usage, setUsage] = React.useState<string | null>(null);
  const [modeBError, setModeBError] = React.useState<ModeBError | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    serverProviders()
      .then((list) => {
        if (cancelled) return;
        const ai = list.find((p) => p.kind === 'ai');
        setProviderStatus(ai?.available ? 'ok' : 'no-key');
      })
      .catch(() => {
        if (!cancelled) setProviderStatus('no-key');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // build the packet from the live learner model (debounced on the inputs)
  React.useEffect(() => {
    const t = window.setTimeout(() => {
      (async () => {
        setPacketLoading(true);
        const opts = { level: level.trim() || undefined, focus: focus.trim() || undefined };
        const structures = splitList(structuresText);
        try {
          if (studioTask === 'lesson' || studioTask === 'lesson-v2') {
            setPacket(await buildLessonPacket(opts, { grammarTargets: structures.length ? structures : undefined }));
          } else {
            const p = await buildHskAssignmentPacket(opts);
            if (structures.length) p.grammarTargets = structures;
            setPacket(p);
          }
        } catch {
          setPacket({ version: 2, focus: opts.focus });
        } finally {
          setPacketLoading(false);
        }
      })();
    }, 300);
    return () => window.clearTimeout(t);
  }, [studioTask, level, focus, structuresText]);

  const params = React.useMemo(() => {
    const vocabulary = splitList(vocabText);
    return vocabulary.length ? { vocabulary } : undefined;
  }, [vocabText]);

  const compiled = React.useMemo(() => {
    if (!packet) return null;
    return compileBridgePrompt({
      task: studioTask,
      intent:
        studioTask === 'lesson'
          ? 'Generate the next structure-first lesson'
          : studioTask === 'lesson-v2'
            ? 'Generate a flexible-content lesson: sections + concept-chosen block kinds'
            : 'Decide the learner\u2019s next exact HSK study step and justify it from readiness evidence',
      context: packet,
      params,
    });
  }, [packet, studioTask, params]);

  // ---------------------------------------------------------------- extraction
  const extracted = React.useMemo(() => (pasted.trim() ? extractJsonCandidate(pasted) : null), [pasted]);

  const lessonVerdict = React.useMemo(
    () => (studioTask !== 'hsk-assignment' && extracted ? validateLessonArtifactAny(extracted.json) : null),
    [studioTask, extracted],
  );
  const taskVerdict = React.useMemo(
    () => (studioTask === 'hsk-assignment' && extracted ? parseTaskArtifact(studioTask, extracted.json) : null),
    [studioTask, extracted],
  );

  const issues = React.useMemo(() => {
    if (lessonVerdict && !lessonVerdict.ok) return friendlyIssues(lessonVerdict.issues);
    if (taskVerdict && !taskVerdict.ok) return friendlyIssues(taskVerdict.issues);
    return [] as string[];
  }, [lessonVerdict, taskVerdict]);
  const valid = lessonVerdict?.ok === true || taskVerdict?.ok === true;

  // non-lesson artifacts (hsk-assignment) render read-only — derived, not state
  const otherDraft = taskVerdict?.ok && taskVerdict.data !== undefined ? taskVerdict.data : null;

  /** Content identity for the keyed preview pane — a new artifact remounts it
   * (fresh editable draft, fresh warnings); the same artifact keeps edits. */
  const artifactKey = React.useMemo(() => (extracted ? textKey(extracted.raw) : 'none'), [extracted]);

  // ------------------------------------------------------------------ actions

  async function copyCompletePrompt() {
    if (!compiled) return;
    setCopyingPrompt(true);
    const ok = await copyText(compiled.prompt);
    toast(
      ok
        ? 'Complete prompt copied — paste it into any free AI chat (ChatGPT / Claude / Gemini), then paste its JSON reply back in Step 2.'
        : 'Clipboard blocked — open the raw prompt below and copy it manually.',
      ok ? 'jade' : 'cinnabar',
    );
    setCopyingPrompt(false);
  }

  const fixPrompt = React.useMemo(
    () => (issues.length ? buildFixJsonPrompt(studioTask, issues, pasted) : null),
    [issues, studioTask, pasted],
  );

  async function copyFixPrompt() {
    if (!fixPrompt) return;
    setCopyingFix(true);
    const ok = await copyText(fixPrompt);
    toast(
      ok
        ? 'Fix-JSON prompt copied — send it to the same AI chat, then paste the repaired JSON back into Step 2.'
        : 'Clipboard blocked — copy the repair prompt manually from the box above the button.',
      ok ? 'jade' : 'cinnabar',
    );
    setCopyingFix(false);
  }

  /** Mode B — generate with the server AI; the artifact flows into Step 2/3. */
  async function generateWithServer() {
    if (!packet) return;
    setBusy(true);
    setModeBError(null);
    setUsage(null);
    try {
      const res = await fetch('/api/ai/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: studioTask,
          contextPacket: packet,
          params,
          spendCapUsd: spendCap,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        artifact?: unknown;
        usage?: { tokens?: number; monthSpendUsd?: number };
        message?: string;
        issues?: string[];
      };
      if (res.status === 503) {
        setModeBError({ kind: 'no-key' });
        return;
      }
      if (res.status === 429) {
        setModeBError({ kind: 'spend-cap', message: String(json.message ?? 'Monthly spend cap reached.') });
        return;
      }
      if (!res.ok) {
        setModeBError({ kind: res.status === 502 ? 'provider' : 'other', message: String(json.message ?? `Server returned ${res.status}.`), issues: json.issues });
        return;
      }
      if (!json.artifact) {
        setModeBError({ kind: 'other', message: 'Server returned no artifact — nothing to preview.' });
        return;
      }
      if (json.usage) setUsage(`${json.usage.tokens ?? 0} tokens · $${(json.usage.monthSpendUsd ?? 0).toFixed(4)} this month`);
      setOrigin('api');
      setPasted(JSON.stringify(json.artifact, null, 2));
      toast('Server AI answered — validated and previewed below. Nothing is stored until you save.', 'jade');
    } catch (e) {
      setModeBError({ kind: 'network', message: e instanceof Error ? e.message : 'Request failed.' });
    } finally {
      setBusy(false);
    }
  }

  /** hsk-assignment apply — staged two-phase commit (undoable batch). */
  async function applyAssignment() {
    if (!otherDraft || !extracted) return;
    setApplying(true);
    try {
      const staged = await stageValidated(studioTask, extracted.json, 'manual');
      if (!staged.ok) {
        toast(`Could not stage the assignment — ${staged.issues[0] ?? 'validation rejected it.'}`, 'cinnabar');
        return;
      }
      const applied = await applyChangeset(staged.changeset!.id);
      if (!applied.ok) {
        toast(`Could not apply — ${applied.error}. Nothing was changed.`, 'cinnabar');
        return;
      }
      toast(
        'HSK assignment applied — the next-step guidance is stored (plus its full lesson as a new library row when one was attached). Undo anytime from the Bridge drawer history.',
        'jade',
      );
    } catch (e) {
      toast(`Could not apply — ${e instanceof Error ? e.message : 'staging failed.'} Nothing was changed.`, 'cinnabar');
    } finally {
      setApplying(false);
    }
  }

  // ------------------------------------------------------------------- render

  const providerUnavailable = providerStatus === 'no-key' || modeBError?.kind === 'no-key';

  return (
    <div className="space-y-6">
      {/* prefill notice — the /learn?prefill= contract, once */}
      {prefillApplied ? (
        <div className="rounded-card border border-indigo/40 bg-indigo-soft px-3 py-2 text-[12px] text-indigo" role="status">
          Generator pre-filled from the link — focus{prefill?.focus ? `: “${prefill.focus}”` : ' set'}
          {prefill?.structures?.length ? ` · ${prefill.structures.length} structure(s)` : ''}
          {prefill?.vocabulary?.length ? ` · ${prefill.vocabulary.length} word(s)` : ''}
          . Adjust anything below before copying the prompt.
          <button type="button" className="ml-2 underline underline-offset-2" onClick={() => setPrefillApplied(false)}>
            Dismiss
          </button>
        </div>
      ) : null}

      {/* task selector + provider chip */}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          value={studioTask}
          onChange={(v) => setStudioTask(v)}
          size="sm"
          options={[
            { value: 'lesson' as StudioTask, label: 'Lesson (V1)', title: 'The original fixed-structure lesson contract (copy → paste → preview → save)' },
            { value: 'lesson-v2' as StudioTask, label: 'Lesson V2', title: 'Flexible-content lesson: sections + concept-chosen block kinds (comparisons, trees, tone contours, galleries…)' },
            { value: 'hsk-assignment' as StudioTask, label: 'HSK next-step', title: 'What to study next, justified from readiness evidence' },
          ]}
        />
        <StatChip
          label="mode B"
          value={providerStatus === 'ok' ? 'server AI ready' : providerStatus === 'loading' ? 'checking…' : 'no server key'}
          tone={providerStatus === 'ok' ? 'jade' : 'ochre'}
        />
        <StatChip label="mode A" value="always available · zero keys" tone="jade" />
      </div>

      {/* generator inputs */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="gen-h">
        <h2 id="gen-h" className="text-[15px] font-semibold text-ink">Generator inputs</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <SectionLabel className="mb-1">level</SectionLabel>
            <Input value={level} onChange={(e) => setLevel(e.target.value)} placeholder="HSK 3" />
          </label>
          <label className="block">
            <SectionLabel className="mb-1">target focus</SectionLabel>
            <Input value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. travel, 把 sentences, giving reasons" />
          </label>
          <label className="block">
            <SectionLabel className="mb-1">grammar structures (comma separated)</SectionLabel>
            <Input
              value={structuresText}
              onChange={(e) => setStructuresText(e.target.value)}
              placeholder="对…来说, 越…越…"
            />
          </label>
          <label className="block">
            <SectionLabel className="mb-1">vocabulary (comma separated)</SectionLabel>
            <Input value={vocabText} onChange={(e) => setVocabText(e.target.value)} placeholder="来说, 难, 容易" />
          </label>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
          Structures become the packet&apos;s grammarTargets; vocabulary travels in the task parameters. Everything else (known words, weaknesses,
          mistakes, prior lessons, mastered grammar) is pulled live from your learner model.
        </p>
      </section>

      {/* STEP 1 — copy prompt */}
      <section className="rounded-card border border-hairline bg-inspector p-4 sm:p-5" aria-labelledby="step1-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="step1-h" className="text-[15px] font-semibold text-ink">Step 1 — Copy the prompt</h2>
          <StatChip label="est. tokens" value={compiled?.estimatedTokens.toLocaleString() ?? '…'} />
        </div>

        {/* human summary of the context pack — real data from the packet builder */}
        {packetLoading || !packet ? (
          <p className="mt-2 text-[12px] text-ink-3">Building the learner context packet from your local learner model…</p>
        ) : (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatChip label="learner level" value={packet.level ?? 'intermediate-low'} />
              <StatChip label="known words" value={packet.knownVocab?.length ?? 0} tone="jade" />
              <StatChip label="weak items" value={packet.weakItems?.length ?? 0} tone="ochre" />
              <StatChip label="recent mistakes" value={packet.recentMistakes?.length ?? 0} tone="cinnabar" />
              <StatChip label="prior lessons" value={packet.priorLessonSummaries?.length ?? 0} />
            </div>
            {packet.hskReadiness ? (
              <p className="text-[12px] leading-relaxed text-ink-2">
                <span className="micro-label mr-1 text-ink-3">HSK readiness</span> {packet.hskReadiness}
              </p>
            ) : null}
            <div>
              <span className="micro-label text-ink-3">DO-NOT-RETEACH — excluded known structures</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {packet.masteredGrammar?.length ? (
                  packet.masteredGrammar.slice(0, 24).map((g, i) => (
                    <span key={i} className="hl-frame">{g}</span>
                  ))
                ) : (
                  <span className="text-[11px] text-ink-3">no mastered structures recorded yet — the AI picks the most useful next structure</span>
                )}
              </div>
            </div>
            {packet.focus ? (
              <p className="text-[12px] leading-relaxed text-ink-2">
                <span className="micro-label mr-1 text-ink-3">target focus</span> {packet.focus}
              </p>
            ) : null}
            {packet.grammarTargets?.length ? (
              <p className="text-[12px] leading-relaxed text-ink-2">
                <span className="micro-label mr-1 text-ink-3">requested structures</span> {packet.grammarTargets.join('、')}
              </p>
            ) : null}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={copyingPrompt || !compiled} onClick={copyCompletePrompt}>
            <ClipboardCopy size={14} /> {copyingPrompt ? 'Copying…' : 'Copy Complete Prompt'}
          </Button>
          <span className="text-[11px] text-ink-3">Paste into any free AI chat — zero API keys, always works.</span>
        </div>

        {/* collapsible raw-prompt inspector */}
        <details className="mt-3">
          <summary className="cursor-pointer text-[11px] text-ink-3">Inspect the full compiled prompt</summary>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-card border border-hairline bg-surface p-3 font-mono text-[10px] leading-relaxed text-ink-2">
            {compiled?.prompt ?? 'building…'}
          </pre>
        </details>
      </section>

      {/* STEP 2 — paste AI output */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="step2-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="step2-h" className="text-[15px] font-semibold text-ink">Step 2 — Paste the AI output</h2>
          {pasted.trim() ? (
            <StatChip
              label={extracted ? 'JSON extracted' : 'no JSON found'}
              value={extracted ? `${extracted.raw.length} chars` : 'keep pasting'}
              tone={extracted ? 'jade' : 'ochre'}
            />
          ) : null}
        </div>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
          Paste the whole chat answer — prose, ```json fences and trailing remarks are fine; the JSON is extracted and validated as you type.
        </p>
        <Textarea
          value={pasted}
          onChange={(e) => {
            setPasted(e.target.value);
            setOrigin('manual');
          }}
          rows={10}
          placeholder='Paste the AI chat reply here — e.g. "Sure! Here is the lesson: { … } hope it helps". The JSON is found automatically.'
          className="mt-3 font-mono text-[12px]"
          aria-label="AI output paste area"
        />

        {/* live validation verdict */}
        {pasted.trim() && extracted && valid ? (
          <div className="mt-3 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Check size={13} /> Valid {studioTask} artifact — preview it in Step 3 below.
            </span>
          </div>
        ) : null}

        {pasted.trim() && !extracted ? (
          <div className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft p-3 text-[12px] leading-relaxed text-ochre" role="alert">
            No JSON object found in the text yet — paste the reply that contains the JSON (or the ```json fenced block). Nothing is validated or stored.
          </div>
        ) : null}

        {issues.length ? (
          <div className="mt-3 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
            <div className="flex items-center gap-2">
              <TriangleAlert size={14} className="shrink-0 text-cinnabar" />
              <p className="text-[13px] font-semibold text-cinnabar">
                The JSON failed {studioTask} validation — {issues.length} issue{issues.length === 1 ? '' : 's'}
              </p>
            </div>
            <ul className="mt-1.5 space-y-1">
              {issues.slice(0, 10).map((i, idx) => (
                <li key={idx} className="font-mono text-[11px] leading-relaxed text-cinnabar">
                  {i}
                </li>
              ))}
            </ul>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" disabled={copyingFix || !fixPrompt} onClick={copyFixPrompt}>
                <ClipboardCopy size={13} /> {copyingFix ? 'Copying…' : 'Copy Fix-JSON Prompt'}
              </Button>
              <span className="text-[11px] text-ink-3">Send it back to the same AI chat — it asks for the repaired JSON against the exact contract.</span>
            </div>
          </div>
        ) : null}

        {/* Mode B — generate with the server AI (optional; Mode A never needs it) */}
        <div className="mt-4 rounded-card border border-hairline bg-inspector p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={busy || !packet || providerStatus === 'loading'} onClick={generateWithServer}>
              <Sparkles size={13} /> {busy ? 'Generating…' : 'Generate with server AI (Mode B)'}
            </Button>
            <span className="text-[11px] text-ink-3">cap ${spendCap}/month · server-side enforced</span>
            {usage ? <StatChip label="last run" value={usage} tone="jade" /> : null}
          </div>
          {providerUnavailable ? (
            <div className="mt-2 space-y-2">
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
              <Button variant="outline" size="xs" onClick={onSwitchToManual}>
                Use the classic Manual Import instead <ArrowRight size={12} />
              </Button>
            </div>
          ) : null}
          {modeBError && modeBError.kind !== 'no-key' ? (
            <div className="mt-2 rounded-card border border-ochre/40 bg-ochre-soft p-2.5 text-[12px] leading-relaxed text-ochre" role="alert">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{modeBError.message}</span>
                <Button variant="outline" size="xs" disabled={busy} onClick={generateWithServer}>
                  Retry
                </Button>
              </div>
              {modeBError.issues?.length ? (
                <ul className="mt-1.5 space-y-0.5">
                  {modeBError.issues.slice(0, 6).map((i, idx) => (
                    <li key={idx} className="font-mono text-[10px]">{i}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* STEP 3 — live preview before saving */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="step3-h">
        <h2 id="step3-h" className="text-[15px] font-semibold text-ink">Step 3 — Preview before saving</h2>

        {!pasted.trim() ? (
          <div className="mt-3">
            <EmptyStateCard title="Nothing to preview yet — paste the AI output in Step 2">
              <p>
                This is exactly what the lesson will look like after saving: the real block components, color-coded structure formulas, target
                words, example sentences and the exercise census — plus inline quick-edit controls (title/level, block remove/reorder, key text
                fields) before anything is written to your library.
              </p>
            </EmptyStateCard>
          </div>
        ) : studioTask !== 'hsk-assignment' && lessonVerdict?.ok ? (
          <StudioLessonPreview
            key={artifactKey}
            base={lessonVerdict.lesson as unknown as LessonRow}
            origin={origin}
            onDiscard={() => setPasted('')}
          />
        ) : studioTask === 'hsk-assignment' && otherDraft ? (
          <div className="mt-4 space-y-3">
            <TaskArtifactSummary task="hsk-assignment" artifact={otherDraft} />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="md" disabled={applying} onClick={() => void applyAssignment()}>
                {applying ? 'Applying…' : 'Apply assignment'}
              </Button>
              <Button variant="ghost" size="md" disabled={applying} onClick={() => setPasted('')}>
                Discard
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-3">
              Applying goes through the staged two-phase commit: the guidance lands under <span className="font-mono">hskNextAssignment</span>{' '}
              (plus its full lesson as a new library row when one is attached), recorded as an undoable AI action batch.
            </p>
          </div>
        ) : (
          <div className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft p-3 text-[12px] leading-relaxed text-ochre">
            The pasted text has no valid {studioTask} artifact yet — fix the JSON in Step 2 (the Fix-JSON Prompt button rebuilds it), then the
            preview appears here. Nothing was stored.
          </div>
        )}
      </section>
    </div>
  );
}

/** Sampled rolling hash — a cheap content identity for remount keys. */
function textKey(s: string): string {
  let h = 0;
  const step = Math.max(1, Math.floor(s.length / 256));
  for (let i = 0; i < s.length; i += step) h = (h * 31 + s.charCodeAt(i)) % 0x7fffffff;
  return `${s.length}-${h}`;
}

// ---------------------------------------------------------------------------
// StudioLessonPreview — the keyed Step-3 pane (preview + quick-edit + save)
// ---------------------------------------------------------------------------

/**
 * The Step-3 lesson pane, keyed by the artifact's content identity: a NEW
 * artifact remounts it with a fresh editable draft; while the artifact stays
 * the same, user edits persist. Saving goes through the shared save path with
 * the dual "Save & Open Lesson" / "Save to Library" buttons.
 */
function StudioLessonPreview({
  base,
  origin,
  onDiscard,
}: {
  base: LessonRow;
  origin: 'manual' | 'api';
  onDiscard: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = React.useState<LessonRow>(() => ({
    ...base,
    kind: base.kind ?? 'standalone',
    createdAt: base.createdAt,
    updatedAt: base.updatedAt,
  } as LessonRow));
  const [semanticWarnings, setSemanticWarnings] = React.useState<string[]>([]);
  const [saveIssues, setSaveIssues] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [showFullEditor, setShowFullEditor] = React.useState(false);

  // semantic warnings (dictionary-backed, non-blocking) — async setState only
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await validateLesson(draft, {
          dictionaryHas: async (w) => Boolean(await lookupWord(w)),
        });
        if (alive) {
          setSemanticWarnings(res.semanticIssues.filter((i) => i.severity !== 'error').map((i) => i.message));
        }
      } catch {
        if (alive) setSemanticWarnings([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [draft]);

  /** Mode A/B lesson save — the ONE shared path. `open` navigates to the runner. */
  async function saveLesson(destination: 'open' | 'library') {
    setSaving(true);
    setSaveIssues([]);
    try {
      const out = await saveLessonArtifact(draft, origin);
      if (!out.ok) {
        setSaveIssues(friendlyIssues(out.issues));
        toast('Could not save — the edited lesson failed validation. Fix it in the preview below.', 'cinnabar');
        return;
      }
      if (destination === 'open') {
        toast('Lesson saved — opening the runner now.', 'jade');
        router.push(`/learn/${encodeURIComponent(out.id)}`);
      } else {
        toast(
          `Lesson "${out.lesson.title}" saved to your library — it is the newest row in the Lesson library (Offline Curriculum tab).`,
          'jade',
        );
      }
    } catch (e) {
      toast(
        `Could not save — ${e instanceof Error ? e.message : 'the local database write failed.'} The preview draft is preserved for a retry.`,
        'cinnabar',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 space-y-4">
      <LessonVisualPreview lesson={draft} setLesson={setDraft} editable />
      {semanticWarnings.length ? (
        <details className="rounded-card border border-ochre/40 bg-ochre-soft p-3">
          <summary className="cursor-pointer text-[12px] text-ochre">
            {semanticWarnings.length} semantic warning(s) — non-blocking, review before saving
          </summary>
          <ul className="mt-1 list-disc pl-4">
            {semanticWarnings.slice(0, 8).map((w, i) => (
              <li key={i} className="text-[11px] leading-relaxed text-ink-2">{w}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {saveIssues.length ? (
        <div className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
          <p className="text-[12px] font-semibold text-cinnabar">Save was rejected — fix these in the preview:</p>
          <ul className="mt-1 list-disc pl-4">
            {saveIssues.slice(0, 8).map((i, idx) => (
              <li key={idx} className="font-mono text-[10px] text-cinnabar">{i}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* dual save — never leave the user wondering where the lesson went */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="md" disabled={saving} onClick={() => void saveLesson('open')}>
          {saving ? 'Saving…' : 'Save & Open Lesson'}
        </Button>
        <Button variant="outline" size="md" disabled={saving} onClick={() => void saveLesson('library')}>
          Save to Library
        </Button>
        <Button
          variant="ghost"
          size="md"
          disabled={saving}
          onClick={() => setShowFullEditor((s) => !s)}
          aria-expanded={showFullEditor}
        >
          {showFullEditor ? 'Hide full editor' : 'Open full draft editor'}
        </Button>
        <Button variant="ghost" size="md" disabled={saving} onClick={onDiscard}>
          Discard
        </Button>
      </div>
      <p className="text-[11px] leading-relaxed text-ink-3">
        “Save &amp; Open” writes the lesson through the shared save path (fresh id, validated, blocks normalized) and opens the runner
        immediately. “Save to Library” stays here — the lesson appears as the newest row of the Lesson library (Offline Curriculum tab) with a
        “just saved” chip.
      </p>
      {showFullEditor ? (
        <LessonDraftEditor
          initial={draft}
          onApply={(edited) => {
            setDraft(edited);
            toast('Edits applied to the preview — save when it looks right.', 'info');
          }}
          busy={saving}
          applyLabel="Apply edits to the preview"
          headerExtra={<SealBadge tone="indigo" mono>{origin}-exchange</SealBadge>}
        />
      ) : null}
    </div>
  );
}
