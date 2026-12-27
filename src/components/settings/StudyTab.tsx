'use client';

/**
 * Settings → Study — session cadence, FSRS desired retention, theme pointer,
 * onboarding reset. All writes go through the Dexie-backed settings store.
 */
import * as React from 'react';
import { RotateCcw, Palette } from 'lucide-react';
import { useSettings } from '@/lib/settings/store';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/controls';
import { SettingsCard, FieldRow, MonoNote, FeedbackLine } from '@/components/settings/SettingsCard';

const SESSION_MIN = 6;
const SESSION_MAX = 40;
const RETENTION_MIN = 0.7;
const RETENTION_MAX = 0.95;

export function StudyTab() {
  const { settings, update } = useSettings();

  // ---- session length: draft + commit (clamped 6..40) ----
  const [sessionDraft, setSessionDraft] = React.useState<string | null>(null);
  const sessionValue = sessionDraft ?? String(settings?.sessionLength ?? 18);

  const commitSession = () => {
    const parsed = Number.parseInt(sessionValue, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(SESSION_MAX, Math.max(SESSION_MIN, parsed));
      void update({ sessionLength: clamped });
    }
    setSessionDraft(null);
  };

  // ---- FSRS desired retention: slider + number, both clamped ----
  const [retentionDraft, setRetentionDraft] = React.useState<string | null>(null);
  const retentionValue = settings?.fspDesiredRetention ?? 0.9;
  // toFixed(2) keeps binary-float artifacts (0.8999999…) out of the inputs
  const retentionDisplay = retentionDraft ?? retentionValue.toFixed(2);

  const commitRetention = () => {
    const parsed = Number.parseFloat(retentionDisplay);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(RETENTION_MAX, Math.max(RETENTION_MIN, parsed));
      void update({ fspDesiredRetention: clamped });
    }
    setRetentionDraft(null);
  };

  // ---- onboarding reset ----
  const [onboardingNote, setOnboardingNote] = React.useState<string | null>(null);
  const [onboardingError, setOnboardingError] = React.useState<string | null>(null);
  const resetOnboarding = async () => {
    setOnboardingError(null);
    // clear BOTH storage spots the marker could live in: db.meta key + the
    // persisted settings row (AppSettings.onboardingDismissed).
    try {
      await db.meta.delete('onboardingDismissed');
      await update({ onboardingDismissed: false });
      setOnboardingNote('Day-1 dismiss marker cleared — the onboarding card reappears on the Dashboard whenever your tracked library is empty.');
    } catch (err) {
      setOnboardingError(err instanceof Error ? err.message : 'Failed to reset the onboarding marker.');
    }
  };

  if (!settings) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-40 rounded-card" />
        <div className="skeleton h-32 rounded-card" />
      </div>
    );
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      <SettingsCard title="Study session" label="Cadence">
        <div className="space-y-4">
          <FieldRow
            label="Session length"
            hint="Minutes per study session before the runner suggests a break (6–40)."
            htmlFor="setting-session-length"
          >
            <div className="flex items-center gap-2">
              <Input
                id="setting-session-length"
                type="number"
                min={SESSION_MIN}
                max={SESSION_MAX}
                step={1}
                inputMode="numeric"
                className="w-24"
                value={sessionValue}
                onChange={(e) => setSessionDraft(e.target.value)}
                onBlur={commitSession}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitSession();
                }}
                aria-label="Session length in minutes"
              />
              <MonoNote>minutes · currently {settings.sessionLength} min</MonoNote>
            </div>
          </FieldRow>
        </div>
      </SettingsCard>

      <SettingsCard title="FSRS scheduler" label="Memory model">
        <div className="space-y-4">
          <FieldRow
            label="Desired retention"
            hint="Target probability of recalling a card when it comes due (0.70–0.95)."
            htmlFor="setting-retention"
          >
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={RETENTION_MIN}
                  max={RETENTION_MAX}
                  step={0.01}
                  value={retentionValue}
                  onChange={(e) => void update({ fspDesiredRetention: Number.parseFloat(e.target.value) })}
                  className="h-1.5 w-full max-w-xs cursor-pointer appearance-none rounded-chip bg-subtle accent-jade"
                  aria-label="FSRS desired retention slider"
                />
                <Input
                  id="setting-retention"
                  type="number"
                  min={RETENTION_MIN}
                  max={RETENTION_MAX}
                  step={0.01}
                  className="w-24"
                  value={retentionDisplay}
                  onChange={(e) => setRetentionDraft(e.target.value)}
                  onBlur={commitRetention}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRetention();
                  }}
                  aria-label="FSRS desired retention value"
                />
              </div>
              <MonoNote>
                Higher retention costs exponentially more reviews — 0.85–0.92 is the efficient band. Stored as{' '}
                <span className="text-ink-2">fspDesiredRetention</span>.
              </MonoNote>
            </div>
          </FieldRow>
        </div>
      </SettingsCard>

      <SettingsCard title="Appearance" label="Theme">
        <div className="flex items-start gap-3">
          <Palette size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <p className="text-sm leading-relaxed text-ink-2">
            Light “Xuan Paper” / Dark “Inkstone” / System — the theme toggle lives in the{' '}
            <span className="text-ink">top utility bar</span>, next to the sync status. It is intentionally not duplicated
            on this page.
          </p>
        </div>
      </SettingsCard>

      <SettingsCard title="Onboarding" label="Day-1 card">
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-ink-2">
            Reset the Day-1 dismiss marker. The onboarding card (HSK baseline import + first passage) shows again on the
            Dashboard whenever your tracked library is empty. This never deletes learning data.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="subtle" size="sm" onClick={() => void resetOnboarding()}>
              <RotateCcw size={13} /> Reset onboarding marker
            </Button>
            {onboardingNote ? <FeedbackLine tone="ok">{onboardingNote}</FeedbackLine> : null}
            {onboardingError ? (
              <FeedbackLine tone="error">Reset failed — {onboardingError}. Nothing was changed — try again.</FeedbackLine>
            ) : null}
          </div>
        </div>
      </SettingsCard>
    </div>
  );
}
