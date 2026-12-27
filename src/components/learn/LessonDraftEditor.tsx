'use client';

/**
 * LessonDraftEditor — shared STRUCTURED editor for AI-generated lesson content
 * (refinement §3). Used in TWO places:
 *   - AiStudio: preview-and-edit BEFORE the lesson is ever stored
 *   - LessonLibrary: in-place editing of a stored lesson (via editLessonDraft)
 *
 * Friendly fields for the metadata (title / subtitle / objectives / prerequisites
 * / grammarRefs / targetVocab as `word | pinyin | meaning` lines) + a clearly
 * labeled JSON text area for blocks & exercises, with live validation
 * (lessonSchema + semantic checks) rendered as issue lists under the offending
 * field. The Apply button stays disabled while blocking issues exist — invalid
 * content can never be committed.
 */
import * as React from 'react';
import type { LessonRow } from '@/lib/domain/types';
import { validateLesson } from '@/lib/lessons/schema';
import { Button } from '@/components/ui/button';
import { Input, Textarea, SectionLabel } from '@/components/ui/controls';
import { Pencil, Check, X, Copy } from 'lucide-react';

export type LessonDraftEditorProps = {
  initial: LessonRow;
  /** Apply the (validated) draft — caller stores/patches. */
  onApply: (draft: LessonRow) => void | Promise<void>;
  /** Cancel editing — never discards silently (the parent decides wording). */
  onCancel?: () => void;
  busy?: boolean;
  applyLabel?: string;
  /** extra info node rendered in the header row (e.g. provenance chips) */
  headerExtra?: React.ReactNode;
  /** hide metadata fields when the parent only allows block edits */
  compact?: boolean;
};

type Verdict = {
  zodIssues: string[];
  semanticErrors: string[];
  semanticWarnings: string[];
};

function parseVocabLines(text: string): { word: string; pinyin: string; meaning: string }[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const parts = l.split('|').map((p) => p.trim());
      return { word: parts[0] ?? '', pinyin: parts[1] ?? '', meaning: parts[2] ?? '' };
    })
    .filter((v) => v.word);
}

export function LessonDraftEditor({ initial, onApply, onCancel, busy, applyLabel = 'Apply edits', headerExtra, compact }: LessonDraftEditorProps) {
  const [draft, setDraft] = React.useState<LessonRow>(() => structuredClone(initial));
  const [blocksText, setBlocksText] = React.useState(() => JSON.stringify(initial.blocks, null, 2));
  const [jsonError, setJsonError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [showOriginal, setShowOriginal] = React.useState(false);

  const objectivesText = draft.objectives.join('\n');
  const prereqText = (draft.prerequisites ?? []).join('\n');
  const grammarText = (draft.grammarRefs ?? []).join('\n');
  const vocabText = (draft.targetVocab ?? []).map((v) => `${v.word} | ${v.pinyin} | ${v.meaning}`).join('\n');

  // validation with async semantic checks — runs on every draft change
  const [issues, setIssues] = React.useState<Verdict>({ zodIssues: [], semanticErrors: [], semanticWarnings: [] });
  React.useEffect(() => {
    let alive = true;
    (async () => {
      let parsedBlocks: unknown;
      try {
        parsedBlocks = JSON.parse(blocksText);
      } catch (e) {
        if (alive) setIssues({ zodIssues: [`blocks: JSON parse error — ${e instanceof Error ? e.message : String(e)}`], semanticErrors: [], semanticWarnings: [] });
        return;
      }
      const candidate = { ...draft, blocks: parsedBlocks };
      const res = await validateLesson(candidate, {});
      if (!alive) return;
      setIssues({
        zodIssues: res.zodIssues,
        semanticErrors: res.semanticIssues.filter((i) => i.severity === 'error').map((i) => `${i.message}`),
        semanticWarnings: res.semanticIssues.filter((i) => i.severity !== 'error').map((i) => `${i.message}`),
      });
    })();
    return () => {
      alive = false;
    };
  }, [draft, blocksText]);

  const blocking = issues.zodIssues.length + issues.semanticErrors.length > 0;

  const issueFor = (field: string) => issues.zodIssues.filter((i) => i.startsWith(`${field}:`) || i.startsWith(`blocks.${field}`));

  const setField = (patch: Partial<LessonRow>) => setDraft((d) => ({ ...d, ...patch }));

  const apply = () => {
    if (blocking || jsonError) return;
    let parsedBlocks: unknown;
    try {
      parsedBlocks = JSON.parse(blocksText);
    } catch {
      return;
    }
    void onApply({ ...draft, blocks: parsedBlocks } as LessonRow);
  };

  const copyJson = () => {
    void navigator.clipboard?.writeText(JSON.stringify({ ...draft, blocks: JSON.parse(blocksText) }, null, 2));
  };

  return (
    <section className="rounded-card border border-hairline bg-surface p-4" aria-label="Lesson draft editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SectionLabel>Lesson draft {editing ? '· editing' : ''}</SectionLabel>
          {headerExtra}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {!editing ? (
            <Button size="xs" variant="outline" onClick={() => setEditing(true)} title="Edit the generated content in a structured editor">
              <Pencil size={12} /> Edit
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onClick={copyJson} title="Copy the full lesson JSON">
            <Copy size={12} /> Copy JSON
          </Button>
          {onCancel ? (
            <Button size="xs" variant="ghost" onClick={onCancel}>
              <X size={12} /> Discard changes
            </Button>
          ) : null}
        </div>
      </div>

      {editing ? (
        <div className="mt-3 grid gap-2.5">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              title
              <Input value={draft.title} onChange={(e) => setField({ title: e.target.value })} />
              {issueFor('title').map((i) => (
                <span key={i} className="text-[10px] text-cinnabar">
                  {i}
                </span>
              ))}
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              subtitle
              <Input value={draft.subtitle ?? ''} onChange={(e) => setField({ subtitle: e.target.value })} />
              {issueFor('subtitle').map((i) => (
                <span key={i} className="text-[10px] text-cinnabar">
                  {i}
                </span>
              ))}
            </label>
          </div>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            objectives (one per line)
            <Textarea
              value={objectivesText}
              onChange={(e) => setField({ objectives: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
              rows={2}
            />
            {issueFor('objectives').map((i) => (
              <span key={i} className="text-[10px] text-cinnabar">
                {i}
              </span>
            ))}
          </label>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              prerequisites (one per line)
              <Textarea
                value={prereqText}
                onChange={(e) => setField({ prerequisites: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
                rows={2}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              grammar refs (one per line)
              <Textarea
                value={grammarText}
                onChange={(e) => setField({ grammarRefs: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
                rows={2}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            target vocabulary — one per line, format <code>word | pinyin | meaning</code>
            <Textarea value={vocabText} onChange={(e) => setField({ targetVocab: parseVocabLines(e.target.value) })} rows={4} />
            {issueFor('targetVocab').map((i) => (
              <span key={i} className="text-[10px] text-cinnabar">
                {i}
              </span>
            ))}
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            blocks &amp; exercises (JSON — the lesson runner schema)
            <Textarea
              value={blocksText}
              onChange={(e) => {
                setBlocksText(e.target.value);
                try {
                  JSON.parse(e.target.value);
                  setJsonError(null);
                } catch (err) {
                  setJsonError(err instanceof Error ? err.message : String(err));
                }
              }}
              rows={10}
              className="font-mono text-[11px]"
              aria-label="Blocks and exercises JSON"
            />
            {jsonError ? <span className="text-[10px] text-cinnabar">JSON error: {jsonError}</span> : null}
            {issues.zodIssues.some((i) => i.startsWith('blocks')) || issues.semanticErrors.length ? (
              <ul className="list-disc pl-4">
                {issues.zodIssues.filter((i) => i.startsWith('blocks')).slice(0, 6).map((i) => (
                  <li key={i} className="text-[10px] text-cinnabar">
                    {i}
                  </li>
                ))}
                {issues.semanticErrors.slice(0, 4).map((i) => (
                  <li key={i} className="text-[10px] text-cinnabar">
                    {i}
                  </li>
                ))}
              </ul>
            ) : null}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="subtle" onClick={apply} disabled={blocking || busy || Boolean(jsonError)} title={blocking ? 'Fix the blocking issues first' : applyLabel}>
              <Check size={13} /> {applyLabel}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Collapse fields
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 grid gap-1.5">
          <p className="font-hanzi text-[15px] text-ink">
            {draft.title} <span className="ml-1 font-sans font-mono text-[10px] text-ink-3">{draft.level}</span>
          </p>
          {draft.subtitle ? <p className="text-xs text-ink-2">{draft.subtitle}</p> : null}
          <p className="font-mono text-[10px] text-ink-3">
            {draft.blocks.length} blocks · {draft.targetVocab.length} target words · {draft.objectives.length} objectives
          </p>
        </div>
      )}

      {/* validation panel — blocking first, then warnings */}
      {blocking ? (
        <div className="mt-2 rounded-card border border-dashed border-cinnabar/70 bg-surface px-3 py-2" role="alert">
          <p className="text-[11px] font-medium text-cinnabar">Blocking issues — fix these before applying:</p>
          <ul className="mt-1 list-disc pl-4">
            {[...issues.zodIssues, ...issues.semanticErrors].slice(0, 10).map((i) => (
              <li key={i} className="font-mono text-[10px] leading-relaxed text-cinnabar">
                {i}
              </li>
            ))}
          </ul>
        </div>
      ) : issues.semanticWarnings.length ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] text-ochre">{issues.semanticWarnings.length} semantic warning(s) — non-blocking</summary>
          <ul className="mt-1 list-disc pl-4">
            {issues.semanticWarnings.slice(0, 8).map((i) => (
              <li key={i} className="font-mono text-[10px] leading-relaxed text-ink-3">
                {i}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {/* the pristine AI output, preserved separately from user edits */}
      {initial !== draft || showOriginal ? (
        <details className="mt-2" open={showOriginal}>
          <summary className="cursor-pointer text-[11px] text-ink-3" onClick={(e) => e.preventDefault()}>
            <button
              type="button"
              className="text-[11px] text-ink-3 underline-offset-2 hover:underline"
              onClick={() => setShowOriginal((s) => !s)}
            >
              {showOriginal ? 'Hide' : 'Show'} original generated JSON (preserved)
            </button>
          </summary>
          <pre className="mt-1 max-h-56 overflow-auto rounded-card border border-hairline bg-rail p-2 font-mono text-[10px] leading-relaxed text-ink-2">
            {JSON.stringify(initial, null, 2)}
          </pre>
        </details>
      ) : null}
    </section>
  );
}
