'use client';

/**
 * DormancyPanel — explains the dormant state and runs the 90-day decay
 * (mastered/familiar dimensions untouched for 90d -> dormant, audited).
 */
import * as React from 'react';
import { Hourglass, Loader2 } from 'lucide-react';
import { decayStaleDimensions } from '@/lib/learner/model';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { toast } from '@/components/notes/toast';

export function DormancyPanel({ dormantCount }: { dormantCount: number }) {
  const [busy, setBusy] = React.useState(false);

  async function runDecay() {
    setBusy(true);
    try {
      const decayed = await decayStaleDimensions(90);
      toast(
        decayed > 0
          ? `Dormancy decay: ${decayed} dimension${decayed === 1 ? '' : 's'} went dormant (no evidence in 90 days).`
          : 'Dormancy decay: nothing was stale enough to decay.',
        decayed > 0 ? 'info' : 'success',
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Decay failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Dormancy" className="rounded-card border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <SectionLabel>Dormancy</SectionLabel>
          <h3 className="text-[14px] font-semibold text-ink">
            Dormant dimensions <span className="font-mono text-ink-2">{dormantCount}</span>
          </h3>
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={runDecay}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Hourglass size={13} />}
          Run dormancy decay (90d)
        </Button>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        A mastered or familiar dimension with no evidence for 90 days slips to <span className="font-mono">dormant</span> — knowledge
        presumed fading, not lost. Explicit review (a graded attempt) or a manual override revives it. Every decay is audited.
      </p>
    </section>
  );
}
