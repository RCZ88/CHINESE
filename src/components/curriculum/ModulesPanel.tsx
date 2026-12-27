'use client';

/**
 * ModulesPanel — the curriculum MODULES panel for /learn (embeddable, self-
 * contained). Reads the staged-and-applied grouping from db.meta
 * 'curriculumModules' through useLiveQuery, so an Approve & Apply in the
 * Bridge drawer (or here) swaps the modules live without a reload.
 *
 * Word chips are colored by the LIVE learner state (db.learnerItems
 * [type+key] lookup): jade mastered/familiar, ochre learning/encountered,
 * indigo new/untracked. "Propose grouping with AI" runs the deterministic
 * preCluster pass, tries Mode B (server adapter); when the server key is
 * absent (503) it opens the shared Bridge drawer (Mode A) via
 * useAIBridgeAction() from the AppShell.
 */
import * as React from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sparkles, Check, X, ArrowRight } from 'lucide-react';
import { db, getMeta } from '@/lib/db/db';
import type { HskTrack, LearnerState } from '@/lib/domain/types';
import { useSettings } from '@/lib/settings/store';
import { useAIBridgeAction } from '@/components/shell/AppShell';
import { applyChangeset, rejectChangeset } from '@/lib/aibridge/bridge';
import { curriculumGroupingSchema } from '@/lib/aibridge/tasks';
import type { StagedChangeset } from '@/lib/aibridge/types';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { preCluster, requestGroupingFromAI } from '@/components/curriculum/precluster';
import { cn } from '@/lib/utils';

type CurriculumLesson = {
  order: number;
  title: string;
  words: string[];
  grammar: string[];
  prerequisites?: string[];
};

type CurriculumModule = {
  id: string;
  title: string;
  rationale: string;
  lessons: CurriculumLesson[];
  capstoneExamTrigger?: string;
};

type CurriculumGrouping = {
  modules: CurriculumModule[];
  ungroupedItems?: string[];
  rationale: string;
};

function stateToneClass(state: LearnerState | undefined): string {
  switch (state) {
    case 'mastered':
    case 'familiar':
    case 'dormant':
      return 'border-jade/40 bg-jade-soft text-jade';
    case 'learning':
    case 'encountered':
      return 'border-ochre/40 bg-ochre-soft text-ochre';
    default:
      return 'border-indigo/40 bg-indigo-soft text-indigo';
  }
}

export function ModulesPanel({ className }: { className?: string }) {
  const { settings } = useSettings();
  const { openBridge } = useAIBridgeAction();

  // live grouping from db.meta — an Approve & Apply anywhere updates this
  const groupingRow = useLiveQuery(() => db.meta.get('curriculumModules'), [], undefined);
  const grouping: CurriculumGrouping | null = React.useMemo(() => {
    if (!groupingRow?.value) return null;
    const parsed = curriculumGroupingSchema.safeParse(groupingRow.value);
    return parsed.success ? (parsed.data as CurriculumGrouping) : null;
  }, [groupingRow]);

  // live learner states for the word chips
  const learnerItems = useLiveQuery(() => db.learnerItems.toArray(), [], []);
  const stateByKey = React.useMemo(() => {
    const m = new Map<string, LearnerState>();
    for (const it of learnerItems) {
      m.set(`${it.type}:${it.key}`, it.dimensions.overall?.state ?? 'unseen');
    }
    return m;
  }, [learnerItems]);

  // pending curriculum changesets, applied inline right here
  const pending = useLiveQuery(
    () => db.stagedChangesets.where('task').equals('curriculum-grouping').and((c) => c.status === 'pending').toArray(),
    [],
    [],
  );

  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ tone: 'ok' | 'warn' | 'error' | 'info'; text: string } | null>(null);

  const propose = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const items = await db.learnerItems.toArray();
      const keys = items
        .filter((i) => i.type === 'word' || i.type === 'character')
        .map((i) => i.key);
      if (keys.length === 0) {
        setNote({
          tone: 'info',
          text: 'Nothing to cluster yet — track words first (a baseline import, the Reader, or the dictionary) and try again.',
        });
        return;
      }
      const track = (await getMeta<HskTrack>('hskTrack')) ?? '3';
      const trackRows = await db.hskTracks
        .where('word')
        .anyOf(keys)
        .and((r) => r.track === track)
        .toArray();
      const clusters = preCluster(items, trackRows);
      if (clusters.length === 0) {
        setNote({ tone: 'info', text: 'No clusterable items yet — cluster families come from words and characters you track.' });
        return;
      }
      const res = await requestGroupingFromAI(clusters, { spendCapUsd: settings?.aiSpendCapUsd });
      if (res.mode === 'api-staged') {
        setNote({
          tone: 'ok',
          text: `Server adapter staged a grouping proposal — inspect the diff and approve it below.`,
        });
      } else {
        // no server key (503) — Mode A manual exchange via the shared drawer
        openBridge(res.request.task, res.request.intent, res.request.params ?? {});
        setNote({
          tone: 'info',
          text: 'No server AI key — the Bridge drawer is open with the compiled prompt. Paste the JSON reply there; the staged diff lands here for approval.',
        });
      }
    } catch (e) {
      setNote({ tone: 'error', text: `Grouping request failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const apply = async (cs: StagedChangeset) => {
    const res = await applyChangeset(cs.id);
    setNote(
      res.ok
        ? { tone: 'ok', text: 'Grouping applied — modules updated live. The batch is reversible in Settings → Diagnostics.' }
        : { tone: 'error', text: `Apply failed: ${res.error ?? 'not pending'}` },
    );
  };

  const reject = async (id: string) => {
    await rejectChangeset(id);
    setNote({ tone: 'info', text: 'Rejected staged grouping.' });
  };

  const wordChip = (word: string) => {
    const state = stateByKey.get(`word:${word}`) ?? stateByKey.get(`character:${word}`);
    return (
      <span
        key={word}
        title={`learner state: ${state ?? 'untracked (new)'}`}
        className={cn(
          'inline-flex items-center rounded-chip border px-1.5 py-0.5 font-hanzi text-[13px] leading-[1.4] state-change',
          stateToneClass(state),
        )}
      >
        {word}
      </span>
    );
  };

  return (
    <div className={cn('min-w-0', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <SectionLabel>Curriculum modules · AI-proposed, locally staged</SectionLabel>
          <p className="mt-1 text-xs leading-relaxed text-ink-3">
            Groupings are proposed from your weak-item clusters, staged as changesets, and applied only on your approval
            (db.meta swap with 1-click undo). This panel tracks db.meta live.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => void propose()} disabled={busy}>
          <Sparkles size={13} /> {busy ? 'Proposing…' : 'Propose grouping with AI'}
        </Button>
      </div>

      {note ? (
        <p
          role="status"
          className={cn(
            'mt-3 text-xs leading-relaxed',
            note.tone === 'ok' && 'text-jade',
            note.tone === 'warn' && 'text-ochre',
            note.tone === 'error' && 'text-cinnabar',
            note.tone === 'info' && 'text-ink-2',
          )}
        >
          {note.text}
        </p>
      ) : null}

      {/* staged grouping proposals awaiting approval */}
      {pending.length > 0 ? (
        <div className="mt-4 space-y-2">
          <SectionLabel>Staged grouping proposals ({pending.length})</SectionLabel>
          {pending.map((cs) => (
            <div key={cs.id} className="rounded-card border border-ochre/50 bg-ochre-soft p-3">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                <span className="rounded-chip border border-hairline bg-surface px-1.5 py-px font-mono text-[10px] uppercase text-ink-3">
                  {cs.transport}
                </span>
                {cs.diff.summary}
              </div>
              <div className="mt-1.5 space-y-0.5 font-mono text-[11px] text-ink-2">
                {cs.diff.additions.slice(0, 6).map((a, i) => (
                  <div key={i} className="text-jade">{a}</div>
                ))}
                <div className="text-ink-3">0 deletions — non-destructive by contract</div>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={() => void apply(cs)}>
                  <Check size={12} /> Approve &amp; apply
                </Button>
                <Button variant="danger" size="sm" onClick={() => void reject(cs.id)}>
                  <X size={12} /> Reject
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* modules */}
      {grouping === null ? (
        <div className="mt-4">
          <EmptyStateCard title="No curriculum modules yet — let the AI bridge propose groupings from your weak items">
            <p>
              The deterministic pre-cluster pass groups your tracked words and characters by shared constituent hanzi,
              HSK band proximity, and learner state; the AI bridge then proposes modules of 3–5 lessons. Everything is
              staged and reviewed before it lands — nothing is applied on arrival.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => void propose()} disabled={busy}>
                <Sparkles size={14} /> {busy ? 'Proposing…' : 'Propose grouping with AI'}
              </Button>
              <Link
                href="/exams"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-card border border-strong bg-surface px-3.5 text-sm font-medium text-ink state-change hover:bg-subtle"
              >
                Capstone exams
              </Link>
            </div>
          </EmptyStateCard>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="rounded-card border border-hairline bg-inspector p-3">
            <SectionLabel>Grouping rationale</SectionLabel>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{grouping.rationale}</p>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {grouping.modules.map((mod, idx) => (
              <article key={mod.id} className="rounded-card border border-hairline bg-surface p-4">
                <header>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-[11px] text-ink-3">M{String(idx + 1).padStart(2, '0')}</span>
                    <h4 className="text-[15px] font-semibold text-ink">{mod.title}</h4>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-ink-2">{mod.rationale}</p>
                </header>

                <div className="mt-3 space-y-2.5">
                  {mod.lessons.map((lesson) => (
                    <div key={`${mod.id}:${lesson.order}`} className="rounded-chip border border-hairline bg-subtle p-2.5">
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-[10px] text-ink-3">L{lesson.order}</span>
                        <span className="text-[13px] font-medium text-ink">{lesson.title}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {lesson.words.map((w) => wordChip(w))}
                      </div>
                      {lesson.grammar.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {lesson.grammar.map((g) => (
                            <span
                              key={g}
                              className="inline-flex items-center rounded-chip border border-strong bg-transparent px-1.5 py-0.5 text-[11px] text-ink-3"
                            >
                              {g}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>

                {mod.capstoneExamTrigger ? (
                  <div className="mt-3 border-t border-hairline pt-3">
                    <Link
                      href="/exams"
                      className="inline-flex items-center gap-1.5 text-[13px] font-medium text-cinnabar underline-offset-2 hover:underline"
                      title={mod.capstoneExamTrigger}
                    >
                      Launch capstone exam <ArrowRight size={13} />
                    </Link>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">{mod.capstoneExamTrigger}</p>
                  </div>
                ) : null}
              </article>
            ))}
          </div>

          {grouping.ungroupedItems && grouping.ungroupedItems.length > 0 ? (
            <div className="rounded-card border border-hairline bg-inspector p-3">
              <SectionLabel>Ungrouped items ({grouping.ungroupedItems.length}) — left for direct review</SectionLabel>
              <div className="mt-1.5 flex flex-wrap gap-1">{grouping.ungroupedItems.map((w) => wordChip(w))}</div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
