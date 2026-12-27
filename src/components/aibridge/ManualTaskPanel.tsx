'use client';

/**
 * ManualTaskPanel — the SELF-CONTAINED AI task exchange panel for the WS4
 * surfaces (Reader AI Passage Mode, Dictionary AI Deep Dive, HSK assignment
 * advisor). It deliberately does NOT touch the staged-changeset queue or the
 * BridgeDrawer (agent E revamps those in parallel): it compiles the task
 * prompt with the frozen aibridge packet builders, offers Mode B (direct API
 * via /api/ai/task) as a 1-click when the server provider is configured, and
 * always carries the zero-key Mode A manual exchange (copy prompt → paste JSON
 * → Zod-validate with friendly issue hints → hand the parsed artifact to the
 * surface through onResult).
 *
 * Five distinct actionable states on the API path (the manual path is ALWAYS
 * functional in every one of them): empty / loading (api-running) /
 * provider-unavailable / malformed (validation issues) / network (fetch threw)
 * — plus an api-error bucket for honest non-503 failures (429 spend cap, 4xx/5xx).
 */
import * as React from 'react';
import { Check, ClipboardPaste, Copy, Loader2, Sparkles, TriangleAlert, X } from 'lucide-react';
import { compileBridgePrompt, parseTaskArtifact } from '@/lib/aibridge/tasks';
import { extractJsonFromText } from '@/lib/lessons/schema';
import { serverProviders, type ProviderStatus } from '@/lib/providers/registry';
import { getSetting } from '@/lib/db/db';
import type { AiTaskType, LearnerContextPacket } from '@/lib/aibridge/types';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { ProviderStatusBanner } from '@/components/ui/StateCards';
import { cn } from '@/lib/utils';

const FALLBACK_AI_STATUS: ProviderStatus = {
  kind: 'ai',
  id: 'ai-server',
  name: 'AI task adapter (server)',
  available: false,
  detail: 'No AI provider key configured on the server.',
  requires: 'server-key',
};

type ApiState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'provider-unavailable'; status: ProviderStatus }
  | { kind: 'malformed'; issues: string[] }
  | { kind: 'network'; message: string }
  | { kind: 'api-error'; message: string }
  | { kind: 'validated' };

export function ManualTaskPanel<T>({
  task,
  intent,
  context,
  params,
  title,
  blurb,
  onResult,
  onClose,
  compact,
  className,
}: {
  task: AiTaskType;
  intent: string;
  context: LearnerContextPacket;
  params?: Record<string, unknown>;
  title?: string;
  blurb?: string;
  /** receives the Zod-validated artifact (parseTaskArtifact already ran) + the transport it arrived on. */
  onResult: (artifact: T, meta: { transport: 'api' | 'manual-paste' }) => void;
  onClose?: () => void;
  /** compact: smaller prompt preview — for detail docks / inspector panes. */
  compact?: boolean;
  className?: string;
}) {
  const compiled = React.useMemo(() => compileBridgePrompt({ task, intent, context, params }), [task, intent, context, params]);

  // server provider availability (honest — checked once per mount)
  const [provider, setProvider] = React.useState<ProviderStatus | null>(null);
  const [spendCap, setSpendCap] = React.useState<number>(10);
  React.useEffect(() => {
    let alive = true;
    serverProviders()
      .then((list) => {
        if (alive) setProvider(list.find((p) => p.kind === 'ai') ?? null);
      })
      .catch(() => {
        if (alive) setProvider(null);
      });
    getSetting()
      .then((s) => {
        if (alive) setSpendCap(s.aiSpendCapUsd);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const apiConfigured = provider?.available === true;

  // API state machine (the manual flow below never blocks on it)
  const [api, setApi] = React.useState<ApiState>({ kind: 'idle' });
  // manual flow
  const [step, setStep] = React.useState<1 | 2>(1);
  const [pasted, setPasted] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [pasteIssues, setPasteIssues] = React.useState<string[]>([]);

  const providerChip = React.useMemo(() => {
    if (provider === null) return null; // status still loading — no premature claim
    return apiConfigured ? (
      <span className="inline-flex items-center gap-1 rounded-chip border border-jade/40 bg-jade-soft px-1.5 py-0.5 font-mono text-[10px] text-jade">
        <Check size={10} /> server AI provider configured
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded-chip border border-ochre/40 bg-ochre-soft px-1.5 py-0.5 font-mono text-[10px] text-ochre">
        <TriangleAlert size={10} /> no server AI key — manual Mode A below always works
      </span>
    );
  }, [provider, apiConfigured]);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(compiled.prompt);
    } catch {
      // clipboard blocked — legacy execCommand fallback (BridgeDrawer pattern)
      const ta = document.createElement('textarea');
      ta.value = compiled.prompt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setStep(2);
    window.setTimeout(() => setCopied(false), 1600);
  }

  /** Mode B — one-click through the server adapter; client-side Zod validation after. */
  async function runViaServer() {
    if (api.kind === 'running') return;
    setApi({ kind: 'running' });
    try {
      const res = await fetch('/api/ai/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task, intent, contextPacket: context, params, spendCapUsd: spendCap }),
      });
      if (res.status === 503) {
        const providers = await serverProviders().catch(() => [] as ProviderStatus[]);
        setApi({ kind: 'provider-unavailable', status: providers.find((p) => p.kind === 'ai') ?? FALLBACK_AI_STATUS });
        return;
      }
      const json = (await res.json().catch(() => ({}))) as { artifact?: unknown; message?: string; error?: string };
      if (res.status === 429) {
        setApi({ kind: 'api-error', message: json.message ?? 'Monthly spend cap reached — use the manual exchange instead.' });
        return;
      }
      if (!res.ok) {
        setApi({ kind: 'api-error', message: json.message ?? json.error ?? `Server returned ${res.status}.` });
        return;
      }
      if (!json.artifact) {
        setApi({ kind: 'malformed', issues: ['Server response carried no artifact object.'] });
        return;
      }
      const parsed = parseTaskArtifact(task, json.artifact);
      if (!parsed.ok) {
        setApi({ kind: 'malformed', issues: parsed.issues.slice(0, 10) });
        return;
      }
      setApi({ kind: 'validated' });
      onResult(parsed.data as T, { transport: 'api' });
    } catch (e) {
      setApi({ kind: 'network', message: e instanceof Error ? e.message : 'Request failed — provider unreachable.' });
    }
  }

  /** Mode A step 2 — paste the AI chat's reply, extract JSON, Zod-validate. */
  function validatePasted() {
    if (!pasted.trim()) return;
    const json = extractJsonFromText(pasted);
    if (!json) {
      setPasteIssues(['No JSON object found in the pasted text — copy the raw JSON reply (fenced ```json blocks are handled) and paste it again.']);
      return;
    }
    const parsed = parseTaskArtifact(task, json);
    if (!parsed.ok) {
      setPasteIssues(parsed.issues.slice(0, 10));
      return;
    }
    setPasteIssues([]);
    setApi({ kind: 'validated' });
    onResult(parsed.data as T, { transport: 'manual-paste' });
  }

  return (
    <section
      aria-label={`AI task panel — ${task}`}
      className={cn('rounded-card border border-hairline bg-surface p-4 sheet-tactile', className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles size={14} className="text-cinnabar" />
            <span className="text-[14px] font-semibold text-ink">{title ?? 'AI task exchange'}</span>
            <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-ink-3">{task}</span>
          </div>
          {blurb ? <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{blurb}</p> : null}
        </div>
        {onClose ? (
          <button onClick={onClose} className="rounded-chip p-1 text-ink-3 hover:bg-subtle" aria-label="Close AI task panel">
            <X size={14} />
          </button>
        ) : null}
      </div>

      {/* honest provider availability line */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {providerChip}
        <span className="font-mono text-[10px] text-ink-3">prompt ≈ {compiled.estimatedTokens.toLocaleString()} tokens</span>
      </div>

      {/* ---- Mode B — direct API 1-click (only when a provider is configured) ---- */}
      <div className="mt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={apiConfigured ? 'primary' : 'outline'} size="sm" disabled={api.kind === 'running'} onClick={() => void runViaServer()}>
            {api.kind === 'running' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {api.kind === 'running' ? 'Running via server AI…' : 'Run via API (1-click)'}
          </Button>
          {apiConfigured ? (
            <span className="text-[11px] text-ink-3">Mode B — server provider, spend cap ${spendCap.toFixed(0)}/mo</span>
          ) : (
            <span className="text-[11px] text-ink-3">Mode B needs a server key — the manual exchange below is the zero-key path</span>
          )}
        </div>

        {/* API-path states */}
        {api.kind === 'running' ? (
          <p className="mt-2 text-[11px] text-ink-3" role="status">
            Loading — the server adapter compiles the same prompt and streams back one JSON artifact…
          </p>
        ) : null}
        {api.kind === 'provider-unavailable' ? (
          <div className="mt-2 space-y-1.5">
            <ProviderStatusBanner status={api.status ?? FALLBACK_AI_STATUS} compact />
            <p className="text-[11px] leading-relaxed text-ink-3">Provider unavailable — the manual exchange below completes this task with any free AI chat.</p>
          </div>
        ) : null}
        {api.kind === 'malformed' ? (
          <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar" role="alert">
            <p className="font-semibold">The AI reply failed schema validation — nothing was applied.</p>
            <ul className="mt-1.5 space-y-1">
              {api.issues.slice(0, 8).map((i, idx) => (
                <li key={idx} className="font-mono text-[11px] leading-relaxed">
                  {i}
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="xs" variant="outline" onClick={() => void runViaServer()}>
                Retry (ask the model again)
              </Button>
              <span className="self-center text-[10px] text-cinnabar/80">or paste a corrected reply below</span>
            </div>
          </div>
        ) : null}
        {api.kind === 'network' ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-card border border-ochre/40 bg-ochre-soft p-2.5 text-[12px] text-ochre" role="alert">
            <span className="min-w-0 flex-1 leading-relaxed">Network — {api.message}. The manual exchange below is unaffected.</span>
            <Button size="xs" variant="outline" onClick={() => void runViaServer()}>
              Retry
            </Button>
          </div>
        ) : null}
        {api.kind === 'api-error' ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-card border border-ochre/40 bg-ochre-soft p-2.5 text-[12px] text-ochre" role="alert">
            <span className="min-w-0 flex-1 leading-relaxed">{api.message}</span>
            <Button size="xs" variant="outline" onClick={() => void runViaServer()}>
              Retry
            </Button>
          </div>
        ) : null}
        {api.kind === 'validated' ? (
          <p className="mt-2 rounded-card border border-jade/40 bg-jade-soft px-2 py-1.5 text-[11px] text-jade" role="status">
            Artifact validated and handed to the surface ✓
          </p>
        ) : null}
      </div>

      <hr className="my-3 border-hairline" />

      {/* ---- Mode A — manual web-chat exchange (zero keys, always functional) ---- */}
      <div className="flex items-center gap-2">
        {(['Copy compiled prompt', 'Paste AI JSON output'] as const).map((label, i) => (
          <div key={label} className={cn('flex items-center gap-1.5 text-[11px]', step > i + 1 ? 'text-jade' : step === i + 1 ? 'text-ink' : 'text-ink-3')}>
            <span className={cn('flex h-5 w-5 items-center justify-center rounded-chip border font-mono', step > i + 1 ? 'border-jade bg-jade-soft' : step === i + 1 ? 'border-strong' : 'border-hairline')}>
              {step > i + 1 ? <Check size={11} /> : i + 1}
            </span>
            {label}
            {i === 0 && <span className="mx-1 h-px w-4 bg-hairline" />}
          </div>
        ))}
      </div>

      {step === 1 ? (
        <div className="mt-2.5">
          <SectionLabel>Prompt · learner context + strict JSON contract · task: {task}</SectionLabel>
          <pre
            className={cn(
              'mt-2 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink-2',
              compact ? 'max-h-40' : 'max-h-72',
            )}
          >
            {compiled.prompt.slice(0, compact ? 1400 : 2400)}
            {compiled.prompt.length > (compact ? 1400 : 2400) ? '\n…' : ''}
          </pre>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void copyPrompt()}>
              <Copy size={13} /> {copied ? 'Copied ✓' : 'Copy prompt'}
            </Button>
            <span className="text-[11px] text-ink-3">Paste into any ChatGPT / Claude / Gemini web chat, then return here.</span>
          </div>
        </div>
      ) : (
        <div className="mt-2.5">
          <SectionLabel>Paste the AI chat&apos;s JSON reply</SectionLabel>
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder='{"…"} — the raw JSON object the model answered with (markdown fences are stripped)'
            className={cn(
              'mt-2 w-full resize-none rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-strong',
              compact ? 'h-36' : 'h-56',
            )}
            aria-label="AI JSON output"
          />
          {pasteIssues.length > 0 ? (
            <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar" role="alert">
              <p className="font-semibold">Validation failed — the pasted JSON did not satisfy the {task} schema:</p>
              <ul className="mt-1.5 space-y-1">
                {pasteIssues.slice(0, 8).map((i, idx) => (
                  <li key={idx} className="font-mono text-[11px] leading-relaxed">
                    {i}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] text-cinnabar/80">Fix the flagged fields and validate again — nothing was applied.</p>
            </div>
          ) : null}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" disabled={!pasted.trim()} onClick={validatePasted}>
              <ClipboardPaste size={13} /> Validate &amp; use
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
              ← Back to prompt
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
