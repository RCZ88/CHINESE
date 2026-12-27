'use client';

/**
 * Settings → AI Providers — the Universal AI Bridge transport panel.
 * Provider statuses are fetched live (client capability + /api/providers
 * server status) and reported HONESTLY: unconfigured means unavailable.
 */
import * as React from 'react';
import { allProviders } from '@/lib/providers/registry';
import type { ProviderStatus } from '@/lib/providers/registry';
import { useSettings } from '@/lib/settings/store';
import { useBridgeDrawer, BridgeExchangeDrawer } from '@/components/aibridge/BridgeDrawer';
import { ProviderStatusBanner } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/controls';
import { SettingsCard, FieldRow, MonoNote, StatusChip } from '@/components/settings/SettingsCard';
import { MessagesSquare } from 'lucide-react';

type ServerInfo = { baseUrl: string; model: string };

export function AiProvidersTab() {
  const { settings, update } = useSettings();
  const [providers, setProviders] = React.useState<ProviderStatus[] | null>(null);
  const [serverInfo, setServerInfo] = React.useState<ServerInfo | null>(null);
  const { open, setOpen, request, openFor } = useBridgeDrawer();

  // provider detection needs window + network — run after mount
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const all = await allProviders();
      if (cancelled) return;
      setProviders(all);
      try {
        const res = await fetch('/api/providers');
        const json = (await res.json()) as { baseUrl?: string; model?: string };
        if (!cancelled && json.baseUrl && json.model) {
          setServerInfo({ baseUrl: json.baseUrl, model: json.model });
        }
      } catch {
        // server unreachable — the provider banner already reports that honestly
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const serverAi = providers?.find((p) => p.kind === 'ai');

  const [capDraft, setCapDraft] = React.useState<string | null>(null);
  const capValue = capDraft ?? String(settings?.aiSpendCapUsd ?? 10);
  const commitCap = () => {
    const parsed = Number.parseFloat(capValue);
    if (Number.isFinite(parsed) && parsed >= 0) {
      void update({ aiSpendCapUsd: Math.min(1000, Math.round(parsed * 100) / 100) });
    }
    setCapDraft(null);
  };

  return (
    <div className="space-y-4 lg:space-y-6">
      <SettingsCard title="Provider status" label="Honest availability" badge={<StatusChip tone="jade">Zero Telemetry · Local-First</StatusChip>}>
        <p className="mb-3 text-sm leading-relaxed text-ink-2">
          Nothing fakes capability. Each provider reports whether it is really usable right now — browser support,
          permission, server key, or sidecar configuration.
        </p>
        {providers === null ? (
          <div className="space-y-2">
            <div className="skeleton h-10 rounded-card" />
            <div className="skeleton h-10 rounded-card" />
            <div className="skeleton h-10 rounded-card" />
          </div>
        ) : (
          <div className="space-y-2">
            {providers.map((p) => (
              <ProviderStatusBanner key={`${p.kind}:${p.id}`} status={p} />
            ))}
          </div>
        )}
      </SettingsCard>

      <SettingsCard title="Universal AI Bridge — three seamless modes" label="AI transport">
        <ol className="space-y-3">
          <li className="rounded-card border border-hairline bg-subtle p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wide text-ink-3">Mode A</span>
              <span className="text-sm font-semibold text-ink">Manual web-chat exchange</span>
              <StatusChip tone="jade">Always available · zero keys</StatusChip>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
              Copy a compiled prompt (learner context + strict JSON contract) into any free web AI chat — ChatGPT, Claude,
              Gemini — then paste the JSON reply back. Validated, diffed, and staged for your approval. Works fully
              offline-first and costs nothing.
            </p>
          </li>
          <li className="rounded-card border border-hairline bg-subtle p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wide text-ink-3">Mode B</span>
              <span className="text-sm font-semibold text-ink">Direct API / local LLM</span>
              <StatusChip tone={serverAi?.available ? 'jade' : 'ochre'} title={serverAi?.detail}>
                Server {serverAi?.available ? 'configured' : 'not configured'}
              </StatusChip>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
              Server-side adapter (OpenAI-compatible). Set one of these environment variables on the machine running this
              app; a local endpoint works identically:
            </p>
            <div className="mt-2 space-y-1">
              <MonoNote>
                <span className="text-ink-2">OPENAI_API_KEY</span> / <span className="text-ink-2">HANZI_LAB_AI_KEY</span>
              </MonoNote>
              <MonoNote>
                optional: OPENAI_BASE_URL / HANZI_LAB_AI_BASE_URL · HANZI_LAB_AI_MODEL
              </MonoNote>
              {serverInfo ? (
                <MonoNote>
                  server status: {serverInfo.baseUrl} · model {serverInfo.model}
                </MonoNote>
              ) : null}
            </div>
          </li>
          <li className="rounded-card border border-hairline bg-subtle p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wide text-ink-3">Mode C</span>
              <span className="text-sm font-semibold text-ink">MCP localhost</span>
              <StatusChip tone="indigo">Localhost only</StatusChip>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
              Streamable HTTP MCP server at <span className="font-mono text-[11px]">/api/mcp</span> for your own agent
              tooling. Bearer token lives in <span className="font-mono text-[11px] text-ink-2">.mcp-store/token.txt</span>.
              Binds 127.0.0.1 only — Origin checked, requests rate-limited (60/min), everything goes through the same
              staged queue.
            </p>
          </li>
        </ol>
      </SettingsCard>

      <SettingsCard title="Spend cap" label="Cost guardrail">
        <FieldRow
          label="Monthly AI spend limit (USD)"
          hint="Hard ceiling for Mode B calls; Mode A manual exchange is always free."
          htmlFor="setting-spend-cap"
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm text-ink-3">$</span>
              <Input
                id="setting-spend-cap"
                type="number"
                min={0}
                step={0.5}
                className="w-28"
                value={capValue}
                onChange={(e) => setCapDraft(e.target.value)}
                onBlur={commitCap}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitCap();
                }}
                aria-label="Monthly AI spend cap in USD"
              />
            </div>
            <MonoNote>enforced server-side; Mode A manual exchange is always free</MonoNote>
          </div>
        </FieldRow>
      </SettingsCard>

      <SettingsCard title="Bridge Exchange" label="Mode A · zero keys">
        <p className="text-sm leading-relaxed text-ink-2">
          Open the manual exchange drawer with a compiled test request — copy the prompt, run it in any web chat, paste
          the JSON reply back, and inspect the staged diff before anything is applied.
        </p>
        <div className="mt-3">
          <Button
            variant="primary"
            size="sm"
            onClick={() =>
              openFor({
                task: 'lesson',
                intent: 'Test the manual bridge exchange',
                context: { version: 1 },
              })
            }
          >
            <MessagesSquare size={13} /> Open Bridge Exchange
          </Button>
        </div>
      </SettingsCard>

      <BridgeExchangeDrawer open={open} setOpen={setOpen} request={request} />
    </div>
  );
}
