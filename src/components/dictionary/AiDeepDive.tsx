'use client';

/**
 * AiDeepDive — the ONE quiet deep-dive affordance (深究) for a dictionary
 * entry, at the bottom of the right inspector (v5.5 Quiet AI purge: no
 * per-row AI buttons anywhere — this link is the only entry). Works for BOTH
 * words (targetType 'word') and single characters ('character'):
 *
 *  - Collapsed → a single text-weight link 「深究 · Deep Dive」 in plum.
 *  - The link opens the self-contained ManualTaskPanel ('word-enrichment' task
 *    with buildWordEnrichmentPacket learner context) — Mode B 1-click when a
 *    server provider is configured, Mode A manual exchange otherwise.
 *  - On apply the artifact is PERSISTED to db.aiEnrichments keyed
 *    [targetType+targetKey] (re-run REPLACES the row, updatedAt fresh) and the
 *    entry renders: usage guide, near-synonym comparison table, collocation
 *    chips, ❌/✅ common-mistake pairs and personalized example sentences with
 *    SpeakerButton. On reload it shows from db — no AI call needed.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { buildWordEnrichmentPacket } from '@/lib/aibridge/packets';
import type { LearnerContextPacket } from '@/lib/aibridge/types';
import type { WordEnrichmentArtifact } from '@/components/aibridge/stores';
import { getAiEnrichment, saveAiEnrichment } from '@/components/aibridge/stores';
import { ManualTaskPanel } from '@/components/aibridge/ManualTaskPanel';
import type { AiEnrichmentPayload, AiEnrichmentRow } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { cn } from '@/lib/utils';

const INTENT =
  'Produce deep usage guidance for one Chinese word (usage guide, synonyms, collocations, mistakes, personalized examples)';

export function AiDeepDive({
  targetType,
  targetKey,
}: {
  targetType: 'word' | 'character';
  targetKey: string;
}) {
  const row = useLiveQuery<AiEnrichmentRow | null | undefined>(
    async () => (await getAiEnrichment(targetType, targetKey)) ?? null,
    [targetType, targetKey],
  );
  const [panelOpen, setPanelOpen] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  // reset when the entry changes (render-phase adjust, WordDetail pattern)
  const [prevKey, setPrevKey] = React.useState(targetKey);
  if (prevKey !== targetKey) {
    setPrevKey(targetKey);
    setPanelOpen(false);
    setSaveError(null);
  }

  // learner-context packet — built when the exchange panel opens
  const [packet, setPacket] = React.useState<LearnerContextPacket | null>(null);
  React.useEffect(() => {
    if (!panelOpen) return;
    let alive = true;
    buildWordEnrichmentPacket(targetKey)
      .then((p) => {
        if (alive) setPacket(p);
      })
      .catch(() => {
        if (alive) setPacket({ version: 2, focus: `Deep usage guidance for "${targetKey}".` });
      });
    return () => {
      alive = false;
    };
  }, [panelOpen, targetKey]);

  /** Persist the validated artifact — replaces any existing row for this target. */
  async function applyEnrichment(artifact: WordEnrichmentArtifact) {
    const payload: AiEnrichmentPayload = {
      usageGuide: artifact.usageGuide,
      synonymComparison: artifact.synonymComparison,
      collocations: artifact.collocations,
      commonMistakes: artifact.commonMistakes,
      personalizedExamples: artifact.personalizedExamples,
      generatedAt: Date.now(),
    };
    try {
      await saveAiEnrichment(targetType, targetKey, payload);
      setPanelOpen(false);
      setSaveError(null);
    } catch (e) {
      setSaveError(
        `Persisting the deep dive failed — ${e instanceof Error ? e.message : String(e)}. The artifact was validated but NOT saved; retry below.`,
      );
    }
  }

  return (
    <div className="border-t border-hairline pt-3">
      {saveError ? (
        <div role="alert" className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-[12px] text-cinnabar">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 leading-relaxed">{saveError}</span>
            <Button variant="outline" size="xs" onClick={() => setPanelOpen(true)}>
              Re-run &amp; retry save
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setSaveError(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      {panelOpen && packet ? (
        <ManualTaskPanel<WordEnrichmentArtifact>
          task="word-enrichment"
          intent={INTENT}
          context={packet}
          params={{ word: targetKey, kind: targetType }}
          title={`AI Deep Dive — ${targetKey}`}
          blurb={
            targetType === 'character'
              ? 'Nuanced character-level usage: registers, typical compounds, separability, near-synonym contrasts, real collocations, ❌/✅ mistake pairs and personalized examples.'
              : 'Nuanced usage guide, near-synonym comparison, high-frequency collocations, ❌/✅ common mistakes and personalized example sentences.'
          }
          compact
          onResult={(a) => void applyEnrichment(a)}
          onClose={() => setPanelOpen(false)}
        />
      ) : row === undefined ? (
        // live query in flight — an honest skeleton, never a false "no enrichment"
        <div className="skeleton h-6 w-36 rounded-card" aria-label="Deep dive loading" />
      ) : row ? (
        <EnrichmentView payload={row.payload} onRerun={() => setPanelOpen(true)} />
      ) : (
        <DeepDiveLink onClick={() => setPanelOpen(true)} />
      )}
    </div>
  );
}

/**
 * The ONE quiet deep-dive affordance (深究) — a text-weight plum link, never a
 * filled button, never an icon. Exported so inspector panels share one voice.
 */
export function DeepDiveLink({ onClick, label = 'Deep Dive' }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="state-change inline-flex items-baseline gap-1.5 text-[12.5px] font-medium underline-offset-4 hover:underline"
      style={{ color: 'var(--accent-plum)' }}
      title="深究 — open the deep-dive exchange: usage guide, near-synonyms, collocations, mistakes, personalized examples (persisted locally for this entry)"
    >
      <span className="font-hanzi text-[13.5px] font-semibold">深究</span>
      <span aria-hidden="true" className="opacity-60">·</span>
      <span>{label}</span>
    </button>
  );
}

function EnrichmentView({ payload, onRerun }: { payload: AiEnrichmentPayload; onRerun: () => void }) {
  return (
    <div className="space-y-4">
      <span className="font-mono text-[10px] text-ink-3" title={new Date(payload.generatedAt).toLocaleString()}>
        generated {new Date(payload.generatedAt).toLocaleDateString()} · persisted — survives reload
      </span>

      {payload.usageGuide ? (
        <div className="rounded-card border border-hairline bg-surface p-3">
          <SectionLabel>Usage guide</SectionLabel>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{payload.usageGuide}</p>
        </div>
      ) : null}

      {payload.synonymComparison ? (
        <div className="rounded-card border border-hairline bg-surface p-3">
          <SectionLabel>Near-synonym comparison · {payload.synonymComparison.focus}</SectionLabel>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[320px] border-collapse text-left">
              <thead>
                <tr className="border-b border-hairline">
                  <th scope="col" className="seal-label py-1 pr-2 font-semibold text-ink-3">a</th>
                  <th scope="col" className="seal-label py-1 pr-2 font-semibold text-ink-3">b</th>
                  <th scope="col" className="seal-label py-1 font-semibold text-ink-3">when to use</th>
                </tr>
              </thead>
              <tbody>
                {payload.synonymComparison.pairs.map((p, i) => (
                  <tr key={i} className="border-b border-hairline last:border-b-0">
                    <td className="py-1 pr-2 font-hanzi text-[15px] whitespace-nowrap text-ink">{p.a}</td>
                    <td className="py-1 pr-2 font-hanzi text-[15px] whitespace-nowrap text-ink">{p.b}</td>
                    <td className="py-1 text-[12px] leading-snug text-ink-2">{p.whenToUse}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {payload.collocations?.length ? (
        <div className="rounded-card border border-hairline bg-surface p-3">
          <SectionLabel>High-frequency collocations</SectionLabel>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {payload.collocations.map((c, i) => (
              <span key={`${c}-${i}`} className={cn('rounded-chip border border-hairline bg-inspector px-2 py-0.5 font-hanzi text-[13px] text-ink-2')}>
                {c}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {payload.commonMistakes?.length ? (
        <div className="rounded-card border border-hairline bg-surface p-3">
          <SectionLabel>Common mistakes</SectionLabel>
          <ul className="mt-2 space-y-2">
            {payload.commonMistakes.map((m, i) => (
              <li key={i} className="rounded-card border border-hairline bg-inspector p-2.5">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-hanzi text-[14px] text-cinnabar" title="wrong">❌ {m.wrong}</span>
                  <span className="text-ink-3">→</span>
                  <span className="font-hanzi text-[14px] text-jade" title="right">✅ {m.right}</span>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{m.why}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {payload.personalizedExamples?.length ? (
        <div className="rounded-card border border-hairline bg-surface p-3">
          <SectionLabel>Personalized examples</SectionLabel>
          <div className="mt-2 space-y-2.5">
            {payload.personalizedExamples.map((ex, i) => (
              <div key={i} className="rounded-card border border-hairline bg-inspector p-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-hanzi text-[15px] leading-loose text-ink">{ex.zh}</div>
                    {ex.pinyin ? <div className="mt-0.5 font-mono text-[11px] text-ink-2">{ex.pinyin}</div> : null}
                    {ex.en ? <div className="mt-0.5 text-[12px] text-ink-2">{ex.en}</div> : null}
                  </div>
                  <SpeakerButton text={ex.zh} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* the quiet re-run affordance — same 深究 link, not a filled button */}
      <div>
        <DeepDiveLink onClick={onRerun} label="Deep Dive again" />
      </div>
      <p className="flex items-center gap-1.5 text-[10px] text-ink-3">
        <SealBadge tone="outline" mono>
          {payload.edited ? 'edited locally' : 'as generated'}
        </SealBadge>
        content is cached in the local DB — re-run replaces it
      </p>
    </div>
  );
}
