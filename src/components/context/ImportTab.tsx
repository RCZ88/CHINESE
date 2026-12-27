'use client';

/**
 * IMPORT tab — the four-step wizard. (1) input via file picker or paste,
 * (2) parse + validation with the detected format, (3) PREVIEW of the
 * ImportPlan — counts, per-conflict resolution selectors, keep/discard
 * checkboxes for unresolved items — and (4) an explicit confirm that calls
 * applyContextImport and shows the final counts. The plan is always computed
 * first and NEVER writes; importing creates no attempt evidence.
 */
import * as React from 'react';
import { FileJson, Loader2, RotateCcw, Upload } from 'lucide-react';
import type { ConflictPolicy } from '@/lib/context/schema';
import { IMPORT_FORMAT_LABELS, applyContextImport, planContextImport, type AppliedCounts, type PlannedImport } from '@/lib/context/import';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel, Segmented, Textarea, Toggle } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { StatChip } from '@/components/learn/toast';
import { OfflineBanner } from '@/components/ui/StateCards';
import { fmtBytes } from '@/lib/utils';
import { OutcomeChip, TokenSelect, TypeChip } from './bits';

const POLICY_HINTS: Record<ConflictPolicy, string> = {
  'keep-local': 'weaker imported claims never overwrite evidence-backed states (recommended default)',
  'prefer-import': 'apply every imported state, even downgrades — your explicit choice',
  'max-merge': 'per dimension, the higher state rank wins',
  ask: 'the plan marks conflicts; you resolve each item in the preview',
};

export function ImportTab({ onImported }: { onImported?: () => void }) {
  const [step, setStep] = React.useState<1 | 2 | 3 | 4>(1);
  const [text, setText] = React.useState('');
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [fileBytes, setFileBytes] = React.useState<number | null>(null);
  const [label, setLabel] = React.useState('');
  const [policy, setPolicy] = React.useState<ConflictPolicy>('keep-local');
  const [capAtEncountered, setCapAtEncountered] = React.useState(false);

  const [plan, setPlan] = React.useState<PlannedImport | null>(null);
  const [choices, setChoices] = React.useState<Record<string, ConflictPolicy>>({});
  const [kept, setKept] = React.useState<Record<string, boolean>>({});
  const [analyzing, setAnalyzing] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [result, setResult] = React.useState<AppliedCounts | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const fileRef = React.useRef<HTMLInputElement | null>(null);

  const effectiveLabel = label.trim() || (fileName ? fileName.replace(/\.(json|txt|md)$/i, '') : 'pasted');

  function onFileChosen(file: File | undefined) {
    setError(null);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setText(String(reader.result ?? ''));
      setFileName(file.name);
      setFileBytes(file.size);
    };
    reader.onerror = () => setError('Could not read the selected file.');
    reader.readAsText(file);
  }

  async function analyze() {
    if (!text.trim() || analyzing) return;
    setAnalyzing(true);
    setError(null);
    setResult(null);
    try {
      const p = await planContextImport(text, {
        label: effectiveLabel,
        conflictPolicy: policy,
        capAtEncountered,
        dryRun: true,
      });
      setPlan(p);
      setChoices({});
      setKept({});
      setStep(2);
    } catch (e) {
      setError(`Parsing failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setAnalyzing(false);
    }
  }

  async function apply() {
    if (!plan || applying) return;
    setApplying(true);
    setError(null);
    try {
      const counts = await applyContextImport(
        plan,
        { label: effectiveLabel, conflictPolicy: policy, capAtEncountered, dryRun: false },
        {
          unresolvedKeys: Object.entries(kept)
            .filter(([, v]) => v)
            .map(([k]) => k),
          conflictChoices: choices,
        },
      );
      setResult(counts);
      setStep(4);
      onImported?.();
    } catch (e) {
      setError(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setApplying(false);
    }
  }

  function reset() {
    setStep(1);
    setText('');
    setFileName(null);
    setFileBytes(null);
    setPlan(null);
    setChoices({});
    setKept({});
    setResult(null);
    setError(null);
  }

  const conflicts = plan?.details.filter((d) => d.resolution.outcome === 'conflict') ?? [];
  const unresolved = plan?.details.filter((d) => d.resolution.outcome === 'unresolved') ?? [];
  const others = plan?.details.filter((d) => d.resolution.outcome !== 'conflict' && d.resolution.outcome !== 'unresolved') ?? [];
  const keptCount = Object.values(kept).filter(Boolean).length;
  const writesPlanned = plan ? plan.counts.added + plan.counts.updated + keptCount : 0;

  return (
    <div className="space-y-4">
      {/* step 1 — input */}
      {step === 1 ? (
        <section className="rounded-card border border-hairline bg-surface p-4 sm:p-6">
          <SectionLabel>Step 1 of 4 · input</SectionLabel>
          <h3 className="mt-1 text-[15px] font-semibold text-ink">Bring context in — pack, backup, or tutoring report</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            Accepts three kinds, detected automatically: a <span className="font-medium">Learner context pack</span>{' '}
            (HANZI_LAB_CONTEXT JSON), <span className="font-medium">App backup data</span> (Settings → Data &amp; Backup
            JSON — read non-destructively, other tables ignored), or a pasted{' '}
            <span className="font-medium">AI tutoring report</span> (structured text lines like{' '}
            <code className="font-mono text-[11px]">- 学 (xué) = to study — mastered</code>).
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept=".json,.txt,.md,application/json,text/plain,text/markdown"
              className="hidden"
              onChange={(e) => onFileChosen(e.target.files?.[0])}
            />
            <Button variant="subtle" size="sm" onClick={() => fileRef.current?.click()}>
              <Upload size={13} /> Choose .json / .txt / .md file
            </Button>
            {fileName ? (
              <span className="font-mono text-[11px] text-ink-3">
                <FileJson size={11} className="mr-1 inline" aria-hidden />
                {fileName} · {fmtBytes(fileBytes ?? 0)}
              </span>
            ) : null}
          </div>

          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            aria-label="Paste import text"
            placeholder="…or paste the pack JSON / backup JSON / tutoring report text here"
            className="mt-3 w-full font-mono text-[12px]"
          />

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2 text-sm text-ink-2">
              <span className="text-xs text-ink-3">label</span>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={fileName ? fileName.replace(/\.(json|txt|md)$/i, '') : 'pasted'}
                aria-label="Import provenance label"
                className="w-44"
              />
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs text-ink-3">conflict policy</span>
              <TokenSelect
                ariaLabel="Conflict policy"
                value={policy}
                onChange={(v) => setPolicy(v as ConflictPolicy)}
                options={[
                  { value: 'keep-local', label: 'keep-local' },
                  { value: 'prefer-import', label: 'prefer-import' },
                  { value: 'max-merge', label: 'max-merge' },
                  { value: 'ask', label: 'ask' },
                ]}
              />
            </div>
            <Toggle
              id="cap-encountered"
              checked={capAtEncountered}
              onChange={setCapAtEncountered}
              label={<span className="text-xs text-ink-2">cap at encountered (baseline semantics)</span>}
            />
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">{POLICY_HINTS[policy]}</p>

          {error ? <div className="mt-3"><OfflineBanner message={error} /></div> : null}

          <div className="mt-4 flex items-center gap-3">
            <Button variant="primary" size="sm" onClick={() => void analyze()} disabled={!text.trim() || analyzing}>
              {analyzing ? <Loader2 size={13} className="animate-spin" /> : null}
              {analyzing ? 'Analyzing…' : 'Analyze input (dry run — no writes)'}
            </Button>
            <span className="text-xs text-ink-3">the plan is always computed before anything is written</span>
          </div>
        </section>
      ) : null}

      {/* step 2 — validation + parse result */}
      {step === 2 && plan ? (
        <section className="rounded-card border border-hairline bg-surface p-4 sm:p-6">
          <SectionLabel>Step 2 of 4 · parse &amp; validation</SectionLabel>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h3 className="text-[15px] font-semibold text-ink">{IMPORT_FORMAT_LABELS[plan.detected]}</h3>
            {plan.ok ? (
              <SealBadge tone="jade" mono>parsed</SealBadge>
            ) : (
              <SealBadge tone="cinnabar" mono>unrecognized</SealBadge>
            )}
            {plan.formatVersion !== null ? <SealBadge tone="neutral" mono>schema v{plan.formatVersion}</SealBadge> : null}
            {plan.duplicate ? <SealBadge tone="ochre" mono>already imported</SealBadge> : null}
          </div>

          {plan.ok ? (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                <StatChip label="items" value={plan.totalItems} />
                <StatChip label="add" value={plan.counts.added} tone="indigo" />
                <StatChip label="update" value={plan.counts.updated} tone="ochre" />
                <StatChip label="unchanged" value={plan.counts.unchanged} />
                <StatChip label="conflicts" value={plan.counts.conflicts} tone="cinnabar" />
                <StatChip label="unresolved" value={plan.counts.unresolved} tone="ochre" />
              </div>
              {plan.duplicate ? (
                <div className="mt-3">
                  <OfflineBanner message="Identical pack already imported (hash match) — applying again writes nothing and every item resolves unchanged." />
                </div>
              ) : null}
              {plan.issues.length ? (
                <details className="mt-3" open={plan.issues.length <= 8}>
                  <summary className="cursor-pointer font-mono text-[11px] text-ink-3 hover:text-ink-2">
                    {plan.issues.length} note{plan.issues.length === 1 ? '' : 's'} from the parser
                  </summary>
                  <ul className="mt-1.5 max-h-48 space-y-1 overflow-y-auto">
                    {plan.issues.map((i, n) => (
                      <li key={n} className="font-mono text-[11px] leading-relaxed text-ink-2">· {i}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <div className="mt-4 flex items-center gap-2">
                <Button variant="primary" size="sm" onClick={() => setStep(3)}>
                  Continue to preview →
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setStep(1)}>← change input</Button>
              </div>
            </>
          ) : (
            <>
              <ul className="mt-3 space-y-1">
                {plan.issues.map((i, n) => (
                  <li key={n} className="font-mono text-[11px] leading-relaxed text-ink-2">· {i}</li>
                ))}
              </ul>
              <div className="mt-4">
                <Button variant="ghost" size="sm" onClick={() => setStep(1)}>← back to input</Button>
              </div>
            </>
          )}
        </section>
      ) : null}

      {/* step 3 — preview */}
      {step === 3 && plan && plan.ok ? (
        <section className="rounded-card border border-hairline bg-surface p-4 sm:p-6">
          <SectionLabel>Step 3 of 4 · preview · dry run — nothing is written yet</SectionLabel>
          <h3 className="mt-1 text-[15px] font-semibold text-ink">Plan for “{effectiveLabel}”</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            <StatChip label="add" value={plan.counts.added} tone="indigo" />
            <StatChip label="update" value={plan.counts.updated} tone="ochre" />
            <StatChip label="unchanged" value={plan.counts.unchanged} />
            <StatChip label="conflicts" value={plan.counts.conflicts} tone="cinnabar" />
            <StatChip label="unresolved" value={plan.counts.unresolved} tone="ochre" />
          </div>

          {conflicts.length ? (
            <div className="mt-4">
              <h4 className="seal-label text-cinnabar">Conflicts — import claims weaker states than local evidence</h4>
              <ul className="mt-2 divide-y divide-hairline rounded-card border border-hairline">
                {conflicts.map((d) => (
                  <li key={d.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
                    <span className="flex items-center gap-1.5">
                      <TypeChip type={d.type} />
                      <span className="font-hanzi text-[14px] text-ink">{d.key.split(':').slice(1).join(':')}</span>
                    </span>
                    <span className="font-mono text-[11px] text-ink-2">
                      local {d.localState ?? '—'} vs imported {d.importedState ?? '—'}
                    </span>
                    <span className="ml-auto">
                      <Segmented
                        size="sm"
                        value={choices[d.key] ?? (policy === 'ask' ? 'keep-local' : policy)}
                        onChange={(v) => setChoices((c) => ({ ...c, [d.key]: v as ConflictPolicy }))}
                        options={[
                          { value: 'keep-local', label: 'keep local', title: 'skip the weaker imported dimension' },
                          { value: 'prefer-import', label: 'prefer import', title: 'apply the imported state' },
                          { value: 'max-merge', label: 'max-merge', title: 'higher state rank wins' },
                        ]}
                      />
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs text-ink-3">
                Evidence-backed states are never silently downgraded — resolve each conflict explicitly.
              </p>
            </div>
          ) : null}

          {unresolved.length ? (
            <div className="mt-4">
              <h4 className="seal-label text-ochre">Unresolved — not in the local dictionary, no meaning</h4>
              <ul className="mt-2 divide-y divide-hairline rounded-card border border-hairline">
                {unresolved.map((d) => (
                  <li key={d.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <span className="flex items-center gap-1.5">
                      <TypeChip type={d.type} />
                      <span className="font-hanzi text-[14px] text-ink">{d.key.split(':').slice(1).join(':')}</span>
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-ink-3">
                      {d.resolution.outcome === 'unresolved' ? d.resolution.reason : ''}
                    </span>
                    <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-ink-2">
                      <input
                        type="checkbox"
                        checked={kept[d.key] ?? false}
                        onChange={(e) => setKept((k) => ({ ...k, [d.key]: e.target.checked }))}
                        className="h-3.5 w-3.5 accent-jade"
                      />
                      keep
                    </label>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs text-ink-3">
                Unchecked items are discarded on apply — confirm them only when you know what they mean.
              </p>
            </div>
          ) : null}

          {others.length ? (
            <div className="mt-4">
              <h4 className="seal-label text-ink-3">Other resolutions{plan.counts.added > 200 ? ' (first 200 adds shown)' : ''}</h4>
              <ul className="mt-2 max-h-72 divide-y divide-hairline overflow-y-auto rounded-card border border-hairline">
                {others.slice(0, 260).map((d) => (
                  <li key={d.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
                    <OutcomeChip outcome={d.resolution.outcome} />
                    <TypeChip type={d.type} />
                    <span className="font-hanzi text-[13px] text-ink">{d.key.split(':').slice(1).join(':')}</span>
                    <span className="font-mono text-[11px] text-ink-3">
                      {d.resolution.outcome === 'update'
                        ? `${d.localState ?? '—'} → ${d.importedState ?? '—'}`
                        : `${d.localState ?? '—'} / ${d.importedState ?? '—'}`}
                    </span>
                    <span className="ml-auto font-mono text-[10px] text-ink-3">{d.key}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {error ? <div className="mt-3"><OfflineBanner message={error} /></div> : null}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void apply()} disabled={applying || plan.duplicate}>
              {applying ? <Loader2 size={13} className="animate-spin" /> : null}
              {applying ? 'Applying…' : plan.duplicate ? 'Nothing to apply' : `Confirm & apply — ${writesPlanned} item write${writesPlanned === 1 ? '' : 's'}`}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setStep(1)}>← back to input</Button>
            <span className="text-xs text-ink-3">
              writes go through the learner model only — no attempt evidence is ever created
            </span>
          </div>
        </section>
      ) : null}

      {/* step 4 — result */}
      {step === 4 && result ? (
        <section className="rounded-card border border-hairline bg-surface p-4 sm:p-6">
          <SectionLabel>Step 4 of 4 · applied</SectionLabel>
          <h3 className="mt-1 text-[15px] font-semibold text-ink">Import “{effectiveLabel}” complete</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            <StatChip label="added" value={result.added} tone="indigo" />
            <StatChip label="updated" value={result.updated} tone="ochre" />
            <StatChip label="unchanged" value={result.unchanged} />
            <StatChip label="conflicts" value={result.conflicts} tone="cinnabar" />
            <StatChip label="unresolved" value={result.unresolved} tone="ochre" />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-ink-3">
            One ContextImported event and one audit row (category “import”) were recorded. Imported states carry
            updatedBy “import” — inspect them under the Knowledge tab or the Progress override drawer.
          </p>
          <div className="mt-4 flex items-center gap-2">
            <Button variant="subtle" size="sm" onClick={reset}>
              <RotateCcw size={13} /> Import another
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
