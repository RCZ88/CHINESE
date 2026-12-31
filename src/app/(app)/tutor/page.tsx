'use client';

/**
 * HANZI LAB V4 — Stream F — the Tutor workspace (/tutor): the front door.
 *
 * The learner asks anything. The request is interpreted (Stream A's
 * `planForRequest` — heuristic read + learner context + the compiled Mode A
 * interpretation prompt), the reading is shown honestly with adjustment
 * controls (intent / depth / destination → `applyPlanAdjustment` locally,
 * re-validated via parseTutorPlan), and the plan's depth decides the surface:
 *   quick-answer / explanation → inline TutorAnswer (Mode A copy-paste
 *                                exchange + optional Mode B server AI)
 *   activity                   → /practice deep links from practiceSpecs
 *   lesson / multi-lesson      → /learn?prefill=… studio hand-off
 *   chapter                    → outline view + Library queue note
 *
 * Every exchange is persisted to db.tutorPlans (status transitions
 * interpreted → answered / saved-lesson / saved-note / saved-practice /
 * discarded) and listed in the left rail for restore. Every async action is
 * try/catch + toast — zero fire-and-forget. The page works with no provider
 * key: Mode A is always available; Mode B degrades honestly (503 no-key
 * banner, 429 spend cap, 502 provider, 422 validation, network) exactly like
 * AiStudio.
 *
 * Learner context: Stream D's buildTutorContextPacket builds the bounded
 * TutorContextPacket (displayed via packetLines); toLearnerPacket adapts it
 * into the aibridge LearnerContextPacket the /api/ai/interpret route and the
 * Stream A prompt compilers consume.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { History, Plus, Sparkles } from 'lucide-react';
// Stream A — the request interpreter & planner.
import {
  compileInterpretationPrompt,
  compileTutorLessonPrompt,
  parseTutorAnswer,
  planForRequest,
} from '@/lib/planner';
// Stream D — the bounded tutor context packet.
import { buildTutorContextPacket, packetLines } from '@/lib/context/packet-v2';
import type { TutorContextPacket } from '@/lib/context/packet-v2';
import { db } from '@/lib/db/db';
import type { TutorPlanRow, TutorPlanStatus } from '@/lib/domain/types';
import { TEACHING_MODES, parseTutorPlan } from '@/lib/planner/types';
import type { InterpretationResult, TeachingMode, TutorIntent, TutorPlan } from '@/lib/planner/types';
import { useSettings } from '@/lib/settings/store';
import { serverProviders } from '@/lib/providers/registry';
import { ToastProvider, copyText, useToast } from '@/components/learn/toast';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { addGroupItem, createGroup, createNote, payloadToMarkdown, saveToNotes } from '@/lib/notes/clips';
import type { SaveToNotesPayload } from '@/lib/notes/clips';
import { friendlyIssues, saveLessonArtifact } from '@/lib/lessons/save';
import { InterpretationCard } from '@/components/tutor/InterpretationCard';
import type { InterpretationAdjustment } from '@/components/tutor/InterpretationCard';
import { PlanActions } from '@/components/tutor/PlanActions';
import {
  INTENT_LABELS,
  MODE_LABELS,
  STATUS_LABELS,
  answerKnowledgeWords,
  answerToNoteBody,
  applyPlanAdjustment,
  knowledgeGroupName,
  parseTutorPasteBack,
  restoredResult,
  routeForPlan,
  saveTutorPlan,
  studioRouteForPlan,
  toLearnerPacket,
  tutorAnswerToLesson,
  updateTutorPlanRow,
  updateTutorStatus,
} from '@/components/tutor/logic';
import type { ModeBError } from '@/components/tutor/logic';
import { hasChinese } from '@/components/tutor/answer';
import { PageMotif } from '@/components/art/PageMotif';
import { HanziChrome } from '@/components/ui/HanziChrome';

// ---------------------------------------------------------------------------
// Local types + constants
// ---------------------------------------------------------------------------

type ActiveExchange = {
  rowId: string;
  requestText: string;
  teachingMode: TeachingMode;
  result: InterpretationResult;
  restored: boolean;
  /** the compiled Mode A interpretation prompt (planForRequest) — request-based */
  interpretationPrompt: string | null;
};

const EXAMPLES = [
  'Explain 另',
  '当前 vs 目前?',
  'masterclass on 想到 word family',
  'continue my last lesson',
  'I made a mistake saying 我弄错他了',
  'quiz me on my weak words',
];

type InterpretApiResponse = {
  plan?: unknown;
  artifact?: unknown;
  semanticIssues?: string[];
  usage?: { tokens?: number; monthSpendUsd?: number; repairRetries?: number };
  transport?: string;
  message?: string;
  issues?: string[];
};

function isTeachingMode(v: unknown): v is TeachingMode {
  return typeof v === 'string' && (TEACHING_MODES as readonly string[]).includes(v);
}

function usageChip(usage: { tokens?: number; monthSpendUsd?: number } | undefined): string | null {
  if (!usage) return null;
  return `${usage.tokens ?? 0} tokens · $${(usage.monthSpendUsd ?? 0).toFixed(4)} this month`;
}

// ---------------------------------------------------------------------------
// The workspace
// ---------------------------------------------------------------------------

function TutorWorkspace() {
  const router = useRouter();
  const toast = useToast();
  const settings = useSettings((s) => s.settings);
  const spendCap = settings?.aiSpendCapUsd ?? 10;
  const tutorPrefs = settings?.tutor;

  // — the ask form —
  const [requestText, setRequestText] = React.useState('');
  const [teachingMode, setTeachingMode] = React.useState<TeachingMode>('auto');

  // — the active exchange (request + reading + row) —
  const [exchange, setExchange] = React.useState<ActiveExchange | null>(null);
  const [rowStatus, setRowStatus] = React.useState<TutorPlanStatus>('interpreted');
  const [interpreting, setInterpreting] = React.useState(false);
  const [adjusting, setAdjusting] = React.useState(false);

  // — learner context packet (Stream D) + its aibridge adaptation —
  const [tutorPacket, setTutorPacket] = React.useState<TutorContextPacket | null>(null);
  const [packetState, setPacketState] = React.useState<'building' | 'ready' | 'failed'>('building');

  // — Mode A —
  const [copyingPrompt, setCopyingPrompt] = React.useState(false);
  const [copyingPlanPrompt, setCopyingPlanPrompt] = React.useState(false);

  // — paste-back + the derived answer —
  const [pasteText, setPasteText] = React.useState('');
  const [answerOrigin, setAnswerOrigin] = React.useState<'manual' | 'api'>('manual');

  // — Mode B —
  const [providerStatus, setProviderStatus] = React.useState<'loading' | 'ok' | 'no-key'>('loading');
  const [asking, setAsking] = React.useState(false);
  const [modeBError, setModeBError] = React.useState<ModeBError | null>(null);
  const [usage, setUsage] = React.useState<string | null>(null);

  // — saves —
  const [savingNote, setSavingNote] = React.useState(false);
  const [savedNoteId, setSavedNoteId] = React.useState<string | null>(null);
  const [savingLesson, setSavingLesson] = React.useState(false);
  const [savingKnowledge, setSavingKnowledge] = React.useState(false);

  // — chapter queue state (honest only after the TutorPlanRow exists) —
  const [chapterQueued, setChapterQueued] = React.useState(false);

  // — the left rail: recent requests —
  const recent = useLiveQuery(() => db.tutorPlans.orderBy('createdAt').reverse().limit(20).toArray(), []);

  // provider availability — same plumbing as AiStudio
  React.useEffect(() => {
    let cancelled = false;
    serverProviders()
      .then((list) => {
        if (cancelled) return;
        const ai = list.find((p) => p.kind === 'ai');
        setProviderStatus(ai?.available ? 'ok' : 'no-key');
      })
      .catch(() => {
        if (!cancelled) setProviderStatus('no-key');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // build the context packet for the active exchange (rebuilt when the plan changes)
  React.useEffect(() => {
    if (!exchange) return;
    let alive = true;
    setPacketState('building');
    setTutorPacket(null);
    buildTutorContextPacket(exchange.requestText, exchange.result.plan)
      .then((p) => {
        if (!alive) return;
        setTutorPacket(p);
        setPacketState('ready');
      })
      .catch(() => {
        if (!alive) return;
        setTutorPacket(null);
        setPacketState('failed');
      });
    return () => {
      alive = false;
    };
  }, [exchange]);

  /** The aibridge-shaped packet the interpret route + prompt compilers consume. */
  const learnerPacket = React.useMemo(
    () => (tutorPacket ? toLearnerPacket(tutorPacket) : undefined),
    [tutorPacket],
  );

  const packetLineCount = React.useMemo(() => {
    if (!tutorPacket) return null;
    try {
      const lines = packetLines(tutorPacket);
      return Array.isArray(lines) ? lines.length : null;
    } catch {
      return null;
    }
  }, [tutorPacket]);

  // the paste-back parse: extract JSON (fences/prose-wrapped), then Stream A's
  // parseTutorAnswer, falling back to parseTutorPlan for pasted refined plans
  const pasteOutcome = React.useMemo(() => parseTutorPasteBack(pasteText), [pasteText]);
  const answer = pasteOutcome.kind === 'answer' ? pasteOutcome.answer : null;

  // the compiled Mode A teaching prompt (honors the plan + learner context)
  const compiledAnswerPrompt = React.useMemo(() => {
    const plan = exchange?.result.plan;
    if (!plan) return null;
    try {
      return compileTutorLessonPrompt(plan, {
        ...(learnerPacket ? { packet: learnerPacket } : {}),
        ...(tutorPrefs ? { prefs: tutorPrefs } : {}),
        requestText: exchange.requestText,
      });
    } catch {
      return null;
    }
  }, [exchange, learnerPacket, tutorPrefs]);

  // ------------------------------------------------------------------ submit

  async function submitRequest() {
    const text = requestText.trim();
    if (!text) {
      toast('Type a question first — a word, a pattern, a mistake, anything about Mandarin.', 'info');
      return;
    }
    if (interpreting) return;
    setInterpreting(true);
    try {
      // Stream A's full offline read: heuristic interpretation + learner
      // context + the compiled Mode A interpretation prompt
      const planned = await planForRequest(text, { teachingMode });
      const result = planned.interpretation;
      const row = await saveTutorPlan({
        requestText: text,
        intent: result.plan.intent,
        teachingMode,
        plan: result.plan,
      });
      setExchange({
        rowId: row.id,
        requestText: text,
        teachingMode,
        result,
        restored: false,
        interpretationPrompt: planned.prompt,
      });
      setRowStatus('interpreted');
      setPasteText('');
      setAnswerOrigin('manual');
      setModeBError(null);
      setUsage(null);
      setSavedNoteId(null);
      setChapterQueued(false);
    } catch (e) {
      toast(
        `Could not read the request — ${e instanceof Error ? e.message : 'the interpreter failed.'} Nothing was saved.`,
        'cinnabar',
      );
    } finally {
      setInterpreting(false);
    }
  }

  // ------------------------------------------------- adjust / re-read the plan

  /** Adjust the reading (intent / depth / destination) — applied locally on
   *  the plan and re-validated (the planner has no override input). */
  async function applyAdjustment(patch: InterpretationAdjustment) {
    if (!exchange || adjusting) return;
    if (Object.keys(patch).length === 0) return;
    setAdjusting(true);
    try {
      const verdict = applyPlanAdjustment(exchange.result.plan, patch);
      if (!verdict.ok) {
        toast(`That adjustment produced an invalid plan — ${verdict.issues[0] ?? 'validation failed.'} The reading is unchanged.`, 'cinnabar');
        return;
      }
      const out = await updateTutorPlanRow(exchange.rowId, {
        plan: verdict.plan,
        intent: verdict.plan.intent,
        teachingMode: exchange.teachingMode,
      });
      if (!out.ok) {
        toast(`Plan applied here, but persisting failed — ${out.error}`, 'cinnabar');
      }
      setExchange({
        ...exchange,
        result: {
          ...exchange.result,
          plan: verdict.plan,
          interpreter: 'manual',
          signals: [
            ...new Set([...exchange.result.signals, 'reading adjusted manually by the learner']),
          ].slice(0, 8),
        },
        restored: false,
      });
      // the reading changed → a previously pasted answer is stale
      setPasteText('');
      setAnswerOrigin('manual');
      setSavedNoteId(null);
      setChapterQueued(false);
    } catch (e) {
      toast(
        `Could not adjust the reading — ${e instanceof Error ? e.message : 'unexpected error.'} The previous reading is kept.`,
        'cinnabar',
      );
    } finally {
      setAdjusting(false);
    }
  }

  /** Re-read the request from scratch (Stream A's planForRequest, context-aware). */
  async function reinterpret() {
    if (!exchange || adjusting) return;
    setAdjusting(true);
    try {
      const planned = await planForRequest(exchange.requestText, { teachingMode: exchange.teachingMode });
      const out = await updateTutorPlanRow(exchange.rowId, {
        plan: planned.interpretation.plan,
        intent: planned.interpretation.plan.intent,
        teachingMode: exchange.teachingMode,
      });
      if (!out.ok) {
        toast(`Plan applied here, but persisting failed — ${out.error}`, 'cinnabar');
      }
      setExchange({
        ...exchange,
        result: planned.interpretation,
        interpretationPrompt: planned.prompt,
        restored: false,
      });
      setPasteText('');
      setAnswerOrigin('manual');
      setSavedNoteId(null);
      setChapterQueued(false);
    } catch (e) {
      toast(
        `Could not re-read the request — ${e instanceof Error ? e.message : 'the planner failed.'} The previous reading is kept.`,
        'cinnabar',
      );
    } finally {
      setAdjusting(false);
    }
  }

  // ------------------------------------------------------------- Mode A copy

  async function copyPrompt(kind: 'answer' | 'interpretation') {
    if (!exchange) return;
    const setter = kind === 'answer' ? setCopyingPrompt : setCopyingPlanPrompt;
    setter(true);
    try {
      let prompt: string | null = null;
      if (kind === 'answer') {
        prompt = compileTutorLessonPrompt(exchange.result.plan, {
          ...(learnerPacket ? { packet: learnerPacket } : {}),
          ...(tutorPrefs ? { prefs: tutorPrefs } : {}),
          requestText: exchange.requestText,
        });
      } else {
        // the request-based interpretation prompt from planForRequest;
        // restored exchanges compile it fresh from the (possibly reduced) packet
        prompt =
          exchange.interpretationPrompt ??
          compileInterpretationPrompt(exchange.requestText, learnerPacket ?? { version: 2 });
      }
      const ok = await copyText(prompt);
      toast(
        ok
          ? kind === 'answer'
            ? 'Complete prompt copied — paste it into any free AI chat, then paste its TutorAnswer JSON back below.'
            : 'Plan-refiner prompt copied — its reply is a TutorPlan JSON; paste it back below and it becomes the new reading.'
          : 'Clipboard blocked — open the prompt inspector and copy it manually.',
        ok ? 'jade' : 'cinnabar',
      );
    } catch (e) {
      toast(`Could not compile the prompt — ${e instanceof Error ? e.message : 'unexpected error.'}`, 'cinnabar');
    } finally {
      setter(false);
    }
  }

  // ------------------------------------------- paste-back side effects (safe)

  // a valid TutorAnswer from the paste-back → the row is 'answered'
  const answeredRowRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!exchange || !answer || rowStatus !== 'interpreted') return;
    if (answeredRowRef.current === exchange.rowId) return;
    answeredRowRef.current = exchange.rowId;
    let alive = true;
    (async () => {
      try {
        const out = await updateTutorStatus(exchange.rowId, 'answered');
        if (!alive) return;
        if (out.ok) setRowStatus('answered');
        else toast(`Could not record the answer — ${out.error}`, 'cinnabar');
      } catch (e) {
        if (alive) {
          toast(`Could not record the answer — ${e instanceof Error ? e.message : 'the write failed.'}`, 'cinnabar');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [exchange, answer, rowStatus, toast]);

  // a pasted TutorPlan JSON (the plan-refiner exchange) → adopted as the reading
  const adoptedPlanRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (pasteOutcome.kind !== 'plan' || !exchange) return;
    const key = JSON.stringify(pasteOutcome.plan);
    if (adoptedPlanRef.current === key) return;
    adoptedPlanRef.current = key;
    const plan: TutorPlan = pasteOutcome.plan;
    const current = exchange;
    let alive = true;
    (async () => {
      try {
        const out = await updateTutorPlanRow(current.rowId, {
          plan,
          intent: plan.intent,
          teachingMode: current.teachingMode,
        });
        if (!alive) return;
        if (!out.ok) toast(`Plan adopted here, but persisting failed — ${out.error}`, 'cinnabar');
        else toast('Refined plan adopted — the reading above is now the external AI’s interpretation.', 'jade');
        setExchange({
          ...current,
          result: {
            ...current.result,
            plan,
            interpreter: 'provider',
            signals: [
              ...new Set([...current.result.signals, 'refined plan adopted from a pasted TutorPlan']),
            ].slice(0, 8),
          },
          restored: false,
        });
      } catch (e) {
        if (alive) {
          toast(`Could not adopt the plan — ${e instanceof Error ? e.message : 'unexpected error.'}`, 'cinnabar');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [pasteOutcome, exchange, toast]);

  // ----------------------------------------------------------------- Mode B

  /** Interpret one /api/ai/interpret POST with AiStudio-mirrored error states. */
  async function interpretCall(
    body: Record<string, unknown>,
  ): Promise<{ ok: true; json: InterpretApiResponse } | { ok: false; error: ModeBError }> {
    let res: Response;
    try {
      res = await fetch('/api/ai/interpret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, spendCapUsd: spendCap }),
      });
    } catch (e) {
      return { ok: false, error: { kind: 'network', message: e instanceof Error ? e.message : 'Request failed.' } };
    }
    const json = (await res.json().catch(() => ({}))) as InterpretApiResponse;
    if (res.status === 503)
      return { ok: false, error: { kind: 'no-key', message: 'No server AI key configured — use Mode A (copy the prompt into any chat) instead.' } };
    if (res.status === 429) {
      return { ok: false, error: { kind: 'spend-cap', message: String(json.message ?? 'Monthly spend cap reached.') } };
    }
    if (!res.ok) {
      return {
        ok: false,
        error: {
          kind: res.status === 502 ? 'provider' : 'other',
          message: String(json.message ?? `Server returned ${res.status}.`),
          issues: json.issues,
        },
      };
    }
    return { ok: true, json };
  }

  async function askAi() {
    if (!exchange || asking) return;
    setAsking(true);
    setModeBError(null);
    setUsage(null);
    try {
      // 1 — server interpretation of the request
      const interpreted = await interpretCall({
        request: exchange.requestText,
        teachingMode: exchange.teachingMode,
        contextPacket: learnerPacket,
      });
      if (!interpreted.ok) {
        setModeBError(interpreted.error);
        return;
      }
      if (interpreted.json.usage) setUsage(usageChip(interpreted.json.usage));
      const planVerdict = parseTutorPlan(interpreted.json.plan);
      if (!planVerdict.ok) {
        setModeBError({
          kind: 'other',
          message: 'The server returned a plan that failed validation — nothing was applied.',
          issues: planVerdict.issues,
        });
        return;
      }
      const plan = planVerdict.plan;
      // adopt the server reading (honestly labeled)
      {
        const out = await updateTutorPlanRow(exchange.rowId, {
          plan,
          intent: plan.intent,
          teachingMode: exchange.teachingMode,
        });
        if (!out.ok) toast(`Plan updated here, but persisting failed — ${out.error}`, 'cinnabar');
        setExchange({
          ...exchange,
          result: {
            plan,
            confidence: 'medium',
            signals: ['interpreted by the server AI (Mode B)'],
            language: hasChinese(exchange.requestText) ? 'mixed' : 'en',
            interpreter: 'provider',
            openQuestions: [],
          },
          restored: false,
        });
        setPasteText('');
        setAnswerOrigin('manual');
      }
      // 2 — inline depths: the teaching artifact from the same route
      if (routeForPlan(plan) === 'inline') {
        const taught = await interpretCall({
          request: exchange.requestText,
          plan,
          contextPacket: learnerPacket,
        });
        if (!taught.ok) {
          setModeBError(taught.error);
          return;
        }
        if (taught.json.usage) setUsage(usageChip(taught.json.usage));
        const artifact = taught.json.artifact;
        if (artifact === undefined || artifact === null) {
          setModeBError({ kind: 'other', message: 'Server returned no answer — nothing to preview.' });
          return;
        }
        const verdict = parseTutorAnswer(artifact);
        setPasteText(JSON.stringify(artifact, null, 2));
        setAnswerOrigin('api');
        if (!verdict.ok) {
          toast(
            'The server answer failed validation — the issues are shown in the paste area. Nothing was stored.',
            'cinnabar',
          );
          return;
        }
        toast('Server AI answered — validated and rendered below. Nothing is stored until you save.', 'jade');
      } else {
        toast('Server AI refined the reading — continue with the action panel below.', 'jade');
      }
    } catch (e) {
      setModeBError({ kind: 'network', message: e instanceof Error ? e.message : 'Request failed.' });
    } finally {
      setAsking(false);
    }
  }

  // ------------------------------------------------------------------- saves

  function noteTitleFor(): string {
    if (!exchange) return 'Tutor answer';
    const key = exchange.result.plan.topicKeys[0] ?? exchange.requestText.trim();
    return `Tutor — ${key.slice(0, 48)}`;
  }

  async function saveAsNote() {
    if (!exchange || !answer) return;
    setSavingNote(true);
    try {
      const row = await createNote({ title: noteTitleFor(), body: answerToNoteBody(answer), tags: ['tutor'] });
      setSavedNoteId(row.id);
      const out = await updateTutorStatus(exchange.rowId, 'saved-note', { kind: 'note', id: row.id });
      if (out.ok) setRowStatus('saved-note');
      else toast(`Note saved, but the request status could not be updated — ${out.error}`, 'cinnabar');
      toast(`Note "${row.title}" saved — find it in Notes.`, 'jade');
    } catch (e) {
      toast(
        `Could not save the note — ${e instanceof Error ? e.message : 'the local database write failed.'} Nothing was changed.`,
        'cinnabar',
      );
    } finally {
      setSavingNote(false);
    }
  }

  async function saveClip(clip: SaveToNotesPayload) {
    if (!exchange) return;
    try {
      if (savedNoteId) {
        const res = await saveToNotes({ type: 'note', noteId: savedNoteId }, clip);
        toast(res.ok ? `Saved to your tutor note. ${res.message}` : res.error, res.ok ? 'jade' : 'cinnabar');
      } else {
        const row = await createNote({ title: noteTitleFor(), body: payloadToMarkdown(clip), tags: ['tutor'] });
        setSavedNoteId(row.id);
        if (rowStatus === 'interpreted' || rowStatus === 'answered') {
          const out = await updateTutorStatus(exchange.rowId, 'saved-note', { kind: 'note', id: row.id });
          if (out.ok) setRowStatus('saved-note');
        }
        toast(`Note "${row.title}" saved — block Save chips land in the same note.`, 'jade');
      }
    } catch (e) {
      toast(
        `Could not save the clip — ${e instanceof Error ? e.message : 'the write failed.'} Nothing was changed.`,
        'cinnabar',
      );
    }
  }

  async function saveAsLesson() {
    if (!exchange || !answer) return;
    setSavingLesson(true);
    try {
      const mapping = tutorAnswerToLesson(exchange.requestText, exchange.result.plan, answer);
      if (!mapping.ok) {
        toast(`Could not wrap this answer as a lesson — ${mapping.issues[0]}`, 'cinnabar');
        return;
      }
      const out = await saveLessonArtifact(mapping.artifact, answerOrigin === 'api' ? 'api' : 'manual');
      if (!out.ok) {
        toast(
          `Could not save the lesson — ${friendlyIssues(out.issues)[0] ?? 'validation rejected it.'} The answer stays here for a retry.`,
          'cinnabar',
        );
        return;
      }
      const statusOut = await updateTutorStatus(exchange.rowId, 'saved-lesson', { kind: 'lesson', id: out.id });
      if (statusOut.ok) setRowStatus('saved-lesson');
      else toast(`Lesson saved, but the request status could not be updated — ${statusOut.error}`, 'cinnabar');
      toast(`Lesson "${out.lesson.title}" saved to your library — it is the newest row in the Lesson library.`, 'jade');
    } catch (e) {
      toast(
        `Could not save the lesson — ${e instanceof Error ? e.message : 'the local database write failed.'} The answer stays here for a retry.`,
        'cinnabar',
      );
    } finally {
      setSavingLesson(false);
    }
  }

  async function saveAsKnowledge() {
    if (!exchange || !answer) return;
    setSavingKnowledge(true);
    try {
      const words = answerKnowledgeWords(answer, exchange.result.plan);
      if (!words.length) {
        toast('No words in this answer to file as knowledge — the plan and answer carry no vocabulary.', 'cinnabar');
        return;
      }
      const group = await createGroup({ name: knowledgeGroupName(exchange.result.plan) });
      for (const w of words) {
        const note = [w.pinyin, w.meaning].filter(Boolean).join(' — ');
        const res = await addGroupItem(group.id, 'word', w.key, note || undefined);
        if (!res.ok) toast(`"${w.key}" was not added — ${res.error}`, 'cinnabar');
      }
      const out = await updateTutorStatus(exchange.rowId, rowStatus === 'interpreted' ? 'answered' : rowStatus, {
        kind: 'knowledge',
        id: group.id,
      });
      if (!out.ok) toast(`Group saved, but the request status could not be updated — ${out.error}`, 'cinnabar');
      toast(
        `Vocab group "${group.name}" created with ${words.length} word${words.length === 1 ? '' : 's'} — find it in Notes › Groups.`,
        'jade',
      );
    } catch (e) {
      toast(
        `Could not save the knowledge group — ${e instanceof Error ? e.message : 'the local database write failed.'} Nothing was changed.`,
        'cinnabar',
      );
    } finally {
      setSavingKnowledge(false);
    }
  }

  // -------------------------------------------------------------- navigation

  function openStudio() {
    if (!exchange) return;
    router.push(studioRouteForPlan(exchange.requestText, exchange.result.plan));
  }

  async function startPractice(url: string) {
    if (!exchange) return;
    try {
      const out = await updateTutorStatus(exchange.rowId, 'saved-practice');
      if (out.ok) setRowStatus('saved-practice');
      else toast(`Practice is opening, but the request status could not be updated — ${out.error}`, 'cinnabar');
    } catch (e) {
      toast(
        `Practice is opening, but recording the launch failed — ${e instanceof Error ? e.message : 'the write failed.'}`,
        'cinnabar',
      );
    }
    router.push(url);
  }

  async function queueChapter() {
    if (!exchange) return;
    try {
      const row = await db.tutorPlans.get(exchange.rowId);
      if (!row) {
        toast('The request row is missing from history — the outline could not be queued. Nothing was changed.', 'cinnabar');
        return;
      }
      setChapterQueued(true);
      toast('Chapter plan queued — generation runs from the Lesson Library. Your outline is preserved in this request.', 'jade');
    } catch (e) {
      toast(`Could not queue the chapter — ${e instanceof Error ? e.message : 'the read failed.'}`, 'cinnabar');
    }
  }

  async function discardAnswer() {
    if (!exchange) return;
    try {
      const out = await updateTutorStatus(exchange.rowId, 'discarded');
      if (out.ok) setRowStatus('discarded');
      else toast(`Could not mark the request discarded — ${out.error}`, 'cinnabar');
    } catch (e) {
      toast(`Could not mark the request discarded — ${e instanceof Error ? e.message : 'the write failed.'}`, 'cinnabar');
    }
    setPasteText('');
    setAnswerOrigin('manual');
    setModeBError(null);
    setUsage(null);
  }

  function openEntity(ref: { kind?: string; key: string }) {
    try {
      const url =
        ref.kind === 'grammar'
          ? `/dictionary?grammar=${encodeURIComponent(ref.key)}`
          : ref.kind === 'lesson' || ref.kind === 'chapter'
            ? '/learn'
            : `/dictionary?q=${encodeURIComponent(ref.key)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      toast('Could not open the dictionary — check your popup blocker.', 'cinnabar');
    }
  }

  // ------------------------------------------------------- history / restore

  async function restoreRow(row: TutorPlanRow) {
    const verdict = restoredResult(row);
    if (!verdict.ok) {
      toast(`This saved request has an unreadable plan — ${verdict.issues[0] ?? 'validation failed.'}`, 'cinnabar');
      return;
    }
    const mode = isTeachingMode(row.teachingMode) ? row.teachingMode : 'auto';
    setRequestText(row.requestText);
    setTeachingMode(mode);
    setExchange({
      rowId: row.id,
      requestText: row.requestText,
      teachingMode: mode,
      result: verdict.result,
      restored: true,
      interpretationPrompt: null,
    });
    setRowStatus(row.status);
    setPasteText('');
    setAnswerOrigin('manual');
    setModeBError(null);
    setUsage(null);
    setSavedNoteId(null);
    setChapterQueued(false);
  }

  function resetAll() {
    setRequestText('');
    setTeachingMode('auto');
    setExchange(null);
    setRowStatus('interpreted');
    setPasteText('');
    setAnswerOrigin('manual');
    setTutorPacket(null);
    setPacketState('building');
    setModeBError(null);
    setUsage(null);
    setSavedNoteId(null);
    setChapterQueued(false);
  }

  // ------------------------------------------------------------------- render

  const activePlan = exchange?.result.plan ?? null;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8" data-hanzi-selectable>
      <header className="mb-6 border-b border-hairline pb-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div
              className="font-mono text-[10px] tracking-[0.16em]"
              style={{ color: 'var(--accent-plum)', marginBottom: 8 }}
            >
              AI TUTOR · 问师
            </div>
            <HanziChrome hanzi="问师" en="Consult the Teacher" size={26} />
          </div>
          <PageMotif page="tutor" size={48} showLabel={false} />
        </div>
        <p className="mt-2.5 max-w-xl text-[12.5px] leading-relaxed text-ink-2">
          Ask anything about Mandarin — nuance, grammar, usage, pronunciation. The tutor reads your intent first —
          and shows you the reading — then produces the right surface: an inline answer, a practice session, a
          lesson, or a chapter outline. No keys required: the copy-paste exchange works offline.
        </p>
      </header>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,29fr)_minmax(0,71fr)] lg:gap-8">
        {/* LEFT RAIL — recent requests (restore an exchange) */}
        <aside className="order-2 flex min-w-0 flex-col gap-3 lg:order-1" aria-label="Recent tutor requests">
          <div className="glass-card p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                <History size={13} aria-hidden /> Recent requests
              </h2>
              <Button variant="ghost" size="xs" onClick={resetAll} disabled={!exchange && !requestText.trim()}>
                <Plus size={12} aria-hidden /> New question
              </Button>
            </div>
            {recent === undefined ? (
              <div className="mt-3 space-y-2" aria-busy="true" aria-label="Loading recent requests">
                <div className="skeleton h-11 rounded-card" />
                <div className="skeleton h-11 rounded-card" />
                <div className="skeleton h-11 rounded-card" />
              </div>
            ) : recent.length === 0 ? (
              <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
                Nothing yet — every request you ask is kept here with its reading and status, so you can pick a
                question back up later.
              </p>
            ) : (
              <ul className="mt-3 max-h-96 space-y-1.5 overflow-y-auto pr-1">
                {recent.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => void restoreRow(row)}
                      aria-label={`Restore request: ${row.requestText}`}
                      className={`state-change w-full rounded-card border px-2.5 py-2 text-left ${
                        exchange?.rowId === row.id
                          ? 'border-cinnabar/50 bg-cinnabar-soft'
                          : 'border-hairline bg-subtle hover:bg-rail'
                      }`}
                    >
                      <p className="truncate text-[12px] font-medium text-ink">{row.requestText || '(empty request)'}</p>
                      <p className="mt-1 truncate text-[10px] text-ink-3">
                        {INTENT_LABELS[row.intent as TutorIntent] ?? row.intent} · {STATUS_LABELS[row.status]}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {recent && recent.length > 0 ? (
              <p className="mt-2 text-[10px] leading-relaxed text-ink-3">
                Click to restore the request and its reading (the rendered answer itself is not stored — re-ask or
                re-paste to bring it back).
              </p>
            ) : null}
          </div>
        </aside>

        {/* MAIN COLUMN — the ask form + the active exchange */}
        <div className="order-1 flex min-w-0 flex-col gap-4 lg:order-2">
          <section className="glass-card p-4 sm:p-5" aria-labelledby="tutor-ask-h">
            <h2 id="tutor-ask-h" className="text-[15px] font-semibold text-ink">
              Ask the tutor
            </h2>
            <label htmlFor="tutor-request" className="sr-only">
              Your request to the tutor
            </label>
            <textarea
              id="tutor-request"
              value={requestText}
              onChange={(e) => setRequestText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submitRequest();
                }
              }}
              rows={4}
              placeholder="Ask anything — a word, a grammar pattern, “how do I say…”, quiz me, or paste something to study. Chinese, English or mixed."
              className="mt-3 w-full rounded-card border border-hairline bg-canvas px-3 py-2.5 text-[15px] text-ink placeholder:text-ink-3 focus:border-strong resize-y"
            />
            <p className="mt-1.5 text-[11px] text-ink-3">
              ⌘/Ctrl + Enter submits. The tutor interprets your request first and shows the reading before anything
              is produced.
            </p>

            <div className="mt-3">
              <SectionLabel className="mb-1.5">teaching mode</SectionLabel>
              <div className="flex flex-wrap gap-1.5">
                {TEACHING_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setTeachingMode(mode)}
                    aria-pressed={teachingMode === mode}
                    title={
                      mode === 'auto'
                        ? 'The tutor picks the best teaching style'
                        : `Teach in a ${MODE_LABELS[mode].toLowerCase()} style`
                    }
                    className={`state-change h-7 rounded-chip border px-2.5 text-[12px] font-medium ${
                      teachingMode === mode
                        ? 'border-cinnabar bg-cinnabar-soft text-cinnabar'
                        : 'border-hairline bg-subtle text-ink-2 hover:text-ink'
                    }`}
                  >
                    {MODE_LABELS[mode]}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3">
              <SectionLabel className="mb-1.5">try an example</SectionLabel>
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setRequestText(example)}
                    className="state-change hl-frame rounded-chip border border-hairline bg-surface px-2 py-1 text-[12px]"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                onClick={() => void submitRequest()}
                disabled={interpreting || !requestText.trim()}
              >
                <Sparkles size={14} aria-hidden /> {interpreting ? 'Reading…' : 'Ask the tutor'}
              </Button>
              {exchange ? (
                <Button variant="ghost" onClick={resetAll}>
                  <Plus size={13} aria-hidden /> New question
                </Button>
              ) : null}
              {exchange ? <span className="text-[11px] text-ink-3">status — {STATUS_LABELS[rowStatus]}</span> : null}
            </div>
          </section>

          {!exchange ? (
            <EmptyStateCard title="Ask anything — get the right surface, not always a lesson">
              <p>
                A question gets an interactive inline answer you can save as a note, a lesson or knowledge. “Quiz
                me” becomes a practice session. A broad request becomes a full lesson in the studio, or a chapter
                outline. The tutor always shows how it read your request first — adjust it if the reading is wrong.
                Works fully offline with any free AI chat (Mode A); a server key is optional (Mode B).
              </p>
            </EmptyStateCard>
          ) : (
            <div className="space-y-4" aria-live="polite">
              <InterpretationCard
                result={exchange.result}
                restored={exchange.restored}
                busy={adjusting}
                onChange={(patch) => void applyAdjustment(patch)}
                onReinterpret={() => void reinterpret()}
              />
              {activePlan ? (
                <PlanActions
                  request={exchange.requestText}
                  plan={activePlan}
                  route={routeForPlan(activePlan)}
                  spendCap={spendCap}
                  modeA={{
                    copyingPrompt,
                    copyingPlanPrompt,
                    promptPreview: compiledAnswerPrompt,
                    packetState,
                    packetLineCount,
                    onCopyAnswerPrompt: () => void copyPrompt('answer'),
                    onCopyInterpretationPrompt: () => void copyPrompt('interpretation'),
                  }}
                  paste={{
                    text: pasteText,
                    onText: (t) => {
                      setPasteText(t);
                      setAnswerOrigin('manual');
                    },
                    outcome: pasteOutcome,
                  }}
                  modeB={{ providerStatus, busy: asking, error: modeBError, usage }}
                  onAskAi={() => void askAi()}
                  answer={answer}
                  answerNote={answer && answerOrigin === 'api' ? 'answered by the server AI (Mode B)' : null}
                  onOpenEntity={openEntity}
                  onSaveClip={(clip) => void saveClip(clip)}
                  saves={{
                    savingNote,
                    savedNoteId,
                    savingLesson,
                    savingKnowledge,
                    onSaveNote: () => void saveAsNote(),
                    onSaveLesson: () => void saveAsLesson(),
                    onSaveKnowledge: () => void saveAsKnowledge(),
                    onTurnIntoLesson: openStudio,
                    onDiscardAnswer: () => void discardAnswer(),
                  }}
                  onPractice={(url) => void startPractice(url)}
                  onStudio={openStudio}
                  chapterQueued={chapterQueued}
                  onQueueChapter={() => void queueChapter()}
                />
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function TutorPage() {
  return (
    <ToastProvider>
      <TutorWorkspace />
    </ToastProvider>
  );
}
