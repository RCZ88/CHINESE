'use client';

/**
 * HskAssignmentAdvisor — "AI: Recommend & Assign Next HSK Lesson" (WS4
 * surface 3). The 'hsk-assignment' task with buildHskAssignmentPacket (real
 * HSK readiness line, verified known vocab, weak items, mastered-grammar
 * exclusion list, prior lesson summaries). Mode A manual exchange + Mode B
 * 1-click through the shared ManualTaskPanel.
 *
 * On result the recommendation is PERSISTED to db.meta ('hsk-assignment:
 * current') so it survives reload — the stored view needs no AI call. "Accept
 * & Start Assigned Lesson": with a full lesson payload it is validated by
 * lessonSchema (validateLessonArtifact) and written to db.lessons, then
 * /learn/<id> opens; with a lessonPlan only, /learn opens with the prefill
 * contract ({task:'lesson', focus, structures, vocabulary}). Re-run replaces.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpenText, RotateCw, Sparkles, X } from 'lucide-react';
import { buildHskAssignmentPacket } from '@/lib/aibridge/packets';
import type { LearnerContextPacket } from '@/lib/aibridge/types';
import { HSK_TRACK_LABELS } from '@/lib/hsk/tracks';
import type { HskTrack } from '@/lib/domain/types';
import type { HskAssignmentArtifact, StoredHskAssignment } from '@/components/aibridge/stores';
import { acceptHskAssignmentLesson, getHskAssignment, saveHskAssignment } from '@/components/aibridge/stores';
import { ManualTaskPanel } from '@/components/aibridge/ManualTaskPanel';
import { learnPrefillHrefFrom } from '@/components/aibridge/prefill';
import { Button } from '@/components/ui/button';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { cn } from '@/lib/utils';

const INTENT =
  'Decide the learner\u2019s next exact HSK study step (level, unit topic, structures, vocabulary, material) and justify it from readiness evidence';

const TRACKS: HskTrack[] = ['2', '3', '26'];

export function HskAssignmentAdvisor({
  autoOpen,
  onClose,
}: {
  /** open the exchange immediately (dashboard deep-link / first entry with no stored recommendation) */
  autoOpen?: boolean;
  onClose?: () => void;
}) {
  const router = useRouter();
  const [track, setTrack] = React.useState<HskTrack>('2');
  const [exchangeOpen, setExchangeOpen] = React.useState(autoOpen === true);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [acceptIssues, setAcceptIssues] = React.useState<string[]>([]);

  // the persisted recommendation — live: survives reload without any AI call.
  // undefined = query in flight (skeleton), null-ish absence handled below.
  const stored = useLiveQuery<StoredHskAssignment | null | undefined>(
    async () => (await getHskAssignment()) ?? null,
    [],
  );

  // learner-context packet — built when the exchange opens
  const [packet, setPacket] = React.useState<LearnerContextPacket | null>(null);
  React.useEffect(() => {
    if (!exchangeOpen) return;
    let alive = true;
    buildHskAssignmentPacket({ hskTrack: track })
      .then((p) => {
        if (alive) setPacket(p);
      })
      .catch(() => {
        if (alive) setPacket({ version: 2, hskTrack: track });
      });
    return () => {
      alive = false;
    };
  }, [exchangeOpen, track]);

  /** Persist the validated artifact as the CURRENT recommendation (re-run replaces). */
  async function applyAssignment(artifact: HskAssignmentArtifact, transport: 'api' | 'manual-paste') {
    try {
      await saveHskAssignment(artifact, track, transport);
      setSaveError(null);
      setExchangeOpen(false);
    } catch (e) {
      setSaveError(
        `Persisting the recommendation failed — ${e instanceof Error ? e.message : String(e)}. The artifact was validated but NOT saved; retry below.`,
      );
    }
  }

  /** "Accept & Start": full lesson → db.lessons + /learn/<id>; lessonPlan only → /learn prefill. */
  async function acceptAndStart() {
    const artifact = stored?.artifact;
    if (!artifact) return;
    setAcceptIssues([]);
    if (artifact.lesson) {
      const res = await acceptHskAssignmentLesson(artifact, { transport: stored.transport });
      if (res.ok) {
        router.push(`/learn/${encodeURIComponent(res.lessonId)}`);
        return;
      }
      setAcceptIssues(res.issues);
      return;
    }
    if (artifact.lessonPlan) {
      router.push(
        learnPrefillHrefFrom({
          focus: `${artifact.unitTopic} — ${artifact.rationale.slice(0, 140)}`,
          structures: artifact.structures.map((s) => s.pattern),
          vocabulary: artifact.vocabulary.map((v) => v.word),
        }),
      );
    }
  }

  return (
    <section className="rounded-card border border-hairline bg-surface p-4 sheet-tactile" aria-label="HSK Curriculum Advisor">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="seal-label flex items-center gap-1.5 text-ink-3">
            <Sparkles size={13} className="text-cinnabar" /> AI Curriculum Advisor
          </div>
          <h3 className="text-[15px] font-semibold text-ink">AI: Recommend &amp; Assign Next HSK Lesson</h3>
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-ink-2">
            Grounded in your real HSK readiness, verified vocabulary, weak dimensions and the do-not-reteach grammar list —
            the recommendation persists locally and can be re-run at any time.
          </p>
        </div>
        {onClose ? (
          <button onClick={onClose} className="rounded-chip p-1 text-ink-3 hover:bg-subtle" aria-label="Close HSK advisor">
            <X size={14} />
          </button>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Segmented<HskTrack>
          size="sm"
          value={track}
          onChange={setTrack}
          options={TRACKS.map((t) => ({ value: t, label: HSK_TRACK_LABELS[t], title: `readiness + assignment for the ${HSK_TRACK_LABELS[t]} track` }))}
        />
        {!exchangeOpen ? (
          <Button variant={stored ? 'outline' : 'primary'} size="sm" onClick={() => setExchangeOpen(true)}>
            <RotateCw size={13} /> {stored ? 'Re-run recommendation' : 'Get my next lesson'}
          </Button>
        ) : null}
      </div>

      {saveError ? (
        <div role="alert" className="mt-3 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-[12px] text-cinnabar">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 leading-relaxed">{saveError}</span>
            <Button variant="outline" size="xs" onClick={() => setExchangeOpen(true)}>
              Re-run &amp; retry save
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setSaveError(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      {exchangeOpen && packet ? (
        <div className="mt-3">
          <ManualTaskPanel<HskAssignmentArtifact>
            task="hsk-assignment"
            intent={INTENT}
            context={packet}
            params={{ hskTrack: track }}
            title="HSK assignment exchange"
            blurb={`Packs your ${HSK_TRACK_LABELS[track]} readiness line, verified known vocabulary, weak items and prior lessons — decide the exact next step and its material.`}
            onResult={(a, meta) => void applyAssignment(a, meta.transport)}
            onClose={() => setExchangeOpen(false)}
          />
        </div>
      ) : null}

      {stored === undefined ? (
        // live query in flight — honest skeleton, never a false "no recommendation"
        <div className="skeleton mt-3 h-20 rounded-card" aria-label="Recommendation loading" />
      ) : stored && !exchangeOpen ? (
        <RecommendationView
          artifact={stored.artifact}
          createdAt={stored.createdAt}
          transport={stored.transport}
          acceptIssues={acceptIssues}
          onAccept={() => void acceptAndStart()}
        />
      ) : null}

      {stored === undefined ? null : !stored && !exchangeOpen ? (
        <p className="mt-3 rounded-card border border-hairline bg-subtle p-3 text-[12px] leading-relaxed text-ink-3">
          No stored recommendation yet — run the exchange above (zero-key manual Mode A always works; Mode B needs a server
          provider).
        </p>
      ) : null}
    </section>
  );
}

function RecommendationView({
  artifact,
  createdAt,
  transport,
  acceptIssues,
  onAccept,
}: {
  artifact: HskAssignmentArtifact;
  createdAt: number;
  transport: 'api' | 'manual-paste';
  acceptIssues: string[];
  onAccept: () => void;
}) {
  return (
    <div className="mt-3 rounded-card border border-strong bg-inspector p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <SealBadge tone="cinnabar" mono>
            HSK {artifact.hskLevel}
          </SealBadge>
          <span className="text-[14px] font-semibold text-ink">{artifact.unitTopic}</span>
          <SealBadge tone="outline" mono title={`transport: ${transport}`}>
            {transport === 'api' ? 'via API' : 'via manual exchange'}
          </SealBadge>
        </div>
        <span className="font-mono text-[10px] text-ink-3" title={new Date(createdAt).toLocaleString()}>
          recommended {new Date(createdAt).toLocaleDateString()}
        </span>
      </div>

      <div className="mt-2 rounded-card border border-hairline bg-surface p-2.5">
        <SectionLabel>Why this exact step now</SectionLabel>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{artifact.rationale}</p>
      </div>

      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div className="rounded-card border border-hairline bg-surface p-2.5">
          <SectionLabel>Core structures ({artifact.structures.length})</SectionLabel>
          <ul className="mt-1.5 space-y-1.5">
            {artifact.structures.map((s, i) => (
              <li key={`${s.pattern}-${i}`} className="flex flex-col gap-0.5">
                <span className="font-hanzi text-[15px] text-ink">{s.pattern}</span>
                {s.note ? <span className="text-[12px] leading-relaxed text-ink-2">{s.note}</span> : null}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-card border border-hairline bg-surface p-2.5">
          <SectionLabel>Vocabulary ({artifact.vocabulary.length})</SectionLabel>
          <ul className="mt-1.5 space-y-1.5">
            {artifact.vocabulary.map((v, i) => (
              <li key={`${v.word}-${i}`} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-hanzi text-[15px] text-ink">{v.word}</span>
                {v.pinyin ? <span className="font-mono text-[11px] text-ink-2">{v.pinyin}</span> : null}
                {v.meaning ? <span className="text-[12px] text-ink-3">{v.meaning}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {artifact.textbookRef ? (
        <p className="mt-2 font-mono text-[11px] text-ink-3">textbook ref · {artifact.textbookRef}</p>
      ) : null}

      {artifact.lesson ? (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-jade">
          <SealBadge tone="jade" mono>
            full lesson attached
          </SealBadge>
          validated by lessonSchema on accept, then stored to your library
        </p>
      ) : artifact.lessonPlan ? (
        <div className="mt-2 rounded-card border border-hairline bg-surface p-2.5">
          <SectionLabel>Lesson plan · {artifact.lessonPlan.title}</SectionLabel>
          <p className="mt-1 text-[12px] text-ink-2">{artifact.lessonPlan.focus}</p>
          <ol className="mt-1.5 list-decimal space-y-0.5 pl-4 text-[12px] text-ink-2">
            {artifact.lessonPlan.outline.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </ol>
        </div>
      ) : null}

      {acceptIssues.length > 0 ? (
        <div role="alert" className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar">
          <p className="font-semibold">The attached lesson failed lessonSchema validation — it was NOT stored:</p>
          <ul className="mt-1 space-y-1">
            {acceptIssues.slice(0, 8).map((i, idx) => (
              <li key={idx} className="font-mono text-[11px] leading-relaxed">
                {i}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={onAccept} title={artifact.lesson ? 'Validate, store to db.lessons and open the runner' : 'Open /learn with this unit prefilled'}>
          <BookOpenText size={13} /> Accept &amp; Start Assigned Lesson
        </Button>
        <span className="text-[11px] text-ink-3">
          {artifact.lesson
            ? 'writes the lesson to your library, then opens it'
            : 'opens /learn with the unit, structures and vocabulary prefilled'}
        </span>
      </div>
    </div>
  );
}
