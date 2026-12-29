'use client';

/**
 * MicRecoveryCard — the shared microphone-denied recovery surface (v5.5 §5.3).
 *
 * Extracted from the inline hint paragraphs SentenceStudio and
 * AiSpeakingPractice each carried: the card renders
 *  - a browser-specific CAUSE (Chrome/Edge, Safari, Firefox — same UA logic
 *    as micDeniedRecoveryHint in useSpeakingRecorder.ts),
 *  - NUMBERED fix steps for that browser,
 *  - a Retry button that re-requests permission (some browsers re-prompt from
 *    the address-bar icon), and
 *  - the honest offline fallback: a jump-off to the self-assessment flow —
 *    pitch comparison needs a real recording, so nothing is ever simulated.
 *
 * `state: 'unavailable'` covers the no-getUserMedia case (insecure context /
 * old browser): recovery steps make no sense there, so the card explains the
 * requirement and goes straight to the fallback.
 */
import * as React from 'react';
import { Mic, MicOff, ClipboardCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Browser-specific recovery plan — numbered steps, never a bare "denied". */
export type MicRecoveryPlan = {
  /** the browser family the UA says we are on (label shown on the card) */
  browser: string;
  /** one-line cause, browser-specific */
  cause: string;
  /** ordered fix steps */
  steps: string[];
};

/**
 * The browser-specific recovery plan. Mirrors the UA detection of
 * micDeniedRecoveryHint() in useSpeakingRecorder.ts (Chromium check runs
 * after the Firefox/Safari checks — Chrome's UA contains "Safari").
 */
export function micRecoveryPlan(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): MicRecoveryPlan {
  const isFirefox = /Firefox/.test(ua);
  const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua);
  const isChromium = /Chrome|Edg|Chromium|Brave/.test(ua) && !/Firefox/.test(ua);
  if (isFirefox) {
    return {
      browser: 'Firefox',
      cause: 'Firefox blocked the microphone for this site.',
      steps: [
        'Click the crossed-out mic icon left of the address bar.',
        'Remove the block for this site, then reload the page.',
        'Still blocked? Settings → Privacy & Security → Permissions → Microphone → reset this site.',
      ],
    };
  }
  if (isSafari) {
    return {
      browser: 'Safari',
      cause: 'Safari blocked the microphone for this site (it remembers per-site blocks).',
      steps: [
        'Open Settings (⌘,) → Websites → Microphone.',
        'Set this site to Allow.',
        'Reload the page — clearing the per-site block re-enables the prompt.',
      ],
    };
  }
  if (isChromium) {
    return {
      browser: 'Chrome/Edge',
      cause: 'Chrome/Edge blocked the microphone for this site.',
      steps: [
        'Click the mic or lock icon in the address bar.',
        'Set Microphone to Allow (or Site settings → Microphone → Allow).',
        'Reload the page — browsers do not expose a direct settings link, recovery goes through the address-bar site controls.',
      ],
    };
  }
  return {
    browser: 'This browser',
    cause: 'The browser blocked microphone access for this site.',
    steps: [
      'Open the site permissions from the address-bar controls.',
      'Allow the microphone for this site.',
      'Reload the page.',
    ],
  };
}

export function MicRecoveryCard({
  state,
  onRetry,
  retrying = false,
  onSelfAssess,
  selfAssessLabel = 'Self-assess instead',
  className,
}: {
  /** 'denied' — permission refused; 'unavailable' — no getUserMedia at all */
  state: 'denied' | 'unavailable';
  /** re-request permission (getUserMedia re-attempt) */
  onRetry?: () => void;
  /** true while the re-request is in flight (disables the retry button) */
  retrying?: boolean;
  /** jump to / expand the offline self-assessment flow */
  onSelfAssess?: () => void;
  /** override for the fallback button label (callers keep their wording) */
  selfAssessLabel?: string;
  className?: string;
}) {
  const plan = state === 'denied' ? micRecoveryPlan() : null;
  return (
    <div
      role="status"
      className={cn('rounded-card border border-ochre/40 bg-ochre-soft p-3 text-xs leading-relaxed text-ochre', className)}
    >
      <div className="flex flex-wrap items-center gap-2">
        {state === 'denied' ? <MicOff size={14} aria-hidden /> : <Mic size={14} aria-hidden />}
        <p className="font-medium">
          {state === 'denied' ? 'Microphone access was denied' : 'Recording is unavailable in this browser/context'}
          <span className="ml-1.5 font-hanzi">麦克风被拒</span>
        </p>
        {plan ? (
          <span className="rounded-chip border border-ochre/40 px-1.5 py-0.5 font-mono text-[10px]">{plan.browser}</span>
        ) : null}
      </div>

      {plan ? (
        <>
          <p className="mt-1">{plan.cause}</p>
          <ol className="mt-1.5 list-decimal space-y-0.5 pl-5">
            {plan.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </>
      ) : (
        <p className="mt-1">
          This context does not expose getUserMedia — for recording, use a modern browser over HTTPS (or localhost). You
          can still replay the model, read aloud, and self-assess below.
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {state === 'denied' && onRetry ? (
          <Button size="xs" variant="outline" onClick={onRetry} disabled={retrying}>
            <Mic size={12} /> {retrying ? 'Requesting…' : 'Retry microphone'}
          </Button>
        ) : null}
        {onSelfAssess ? (
          <Button size="xs" variant="ghost" onClick={onSelfAssess} title="Skip the mic — grade yourself offline">
            <ClipboardCheck size={12} /> {selfAssessLabel}
            <span className="font-hanzi">自评</span>
          </Button>
        ) : null}
      </div>
      <p className="mt-1.5">
        Pitch comparison needs your real recording, so nothing is simulated — the offline self-assessment writes a real
        attempts row.
      </p>
    </div>
  );
}
