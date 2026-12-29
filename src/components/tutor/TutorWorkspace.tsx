'use client';

/**
 * 问师 TutorWorkspace — the orchestrator of the calm zero-key tutor.
 *
 * Flow: type (or pick a chip) → the transparent intent read updates live →
 * Ask opens the compiled-prompt panel → Copy Prompt into ANY free AI chat →
 * paste the reply back → Render answer → modular answer cards (or plain
 * paragraphs) → optionally Save to Notes (a real NoteRow) or restore any
 * exchange from this session's list. No API keys anywhere in the loop.
 *
 * State policy: prompt snapshots are keyed to their question (`promptFor`),
 * rendered answers are keyed to their own question/answer pair, and the
 * session list lives ONLY in component state (no new tables). One Dexie
 * liveQuery powers the learner-context summary in the intent read.
 */

import * as React from 'react';
import { ulid } from 'ulid';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { copyText } from '@/components/learn/toast';
import { Composer } from './Composer';
import { IntentRead, type LearnerStats } from './IntentRead';
import { PromptPanel, type CopyState } from './PromptPanel';
import { TutorAnswer, type SaveState } from './AnswerBlocks';
import { SessionList } from './SessionList';
import {
  compileTutorContext,
  compileTutorPrompt,
  parseTutorReply,
  readIntent,
  saveTutorNote,
  type ParsedAnswer,
  type TutorExchange,
} from './tutorModel';

const SESSION_LIMIT = 12;

export function TutorWorkspace() {
  // ---- the question + intent -------------------------------------------------
  const [question, setQuestion] = React.useState('');
  const intentRead = React.useMemo(() => readIntent(question), [question]);

  // learner context summary — ONE live query for known/learning/due counts
  const stats = useLiveQuery<LearnerStats | null>(async () => {
    try {
      const items = await db.learnerItems.toArray();
      let known = 0;
      let learning = 0;
      for (const item of items) {
        const s = item.dimensions.overall?.state;
        if (s === 'mastered' || s === 'familiar') known += 1;
        else if (s === 'learning' || s === 'dormant') learning += 1;
      }
      const now = new Date();
      const due = await db.reviewCards.filter((r) => !r.suspended && new Date(r.card.due) <= now).count();
      return { known, learning, due };
    } catch {
      return null;
    }
  }, []);

  // ---- the compiled prompt (debounced, keyed to its question) ----------------
  const [prompt, setPrompt] = React.useState<string | null>(null);
  const [promptFor, setPromptFor] = React.useState('');
  const [panelOpen, setPanelOpen] = React.useState(false);
  const [copyState, setCopyState] = React.useState<CopyState>('idle');
  const panelRef = React.useRef<HTMLElement | null>(null);
  const answerRef = React.useRef<HTMLElement | null>(null);

  // The prompt only belongs to its own question — a stale one (typed-over
  // question, empty composer) is derived away at render time, never shown.
  const trimmedQuestion = question.trim();
  const activePrompt = promptFor === trimmedQuestion && prompt ? prompt : null;
  const building = Boolean(trimmedQuestion) && promptFor !== trimmedQuestion;

  React.useEffect(() => {
    const q = question.trim();
    if (!q || promptFor === q) return; // empty, or already compiled / restored
    const t = window.setTimeout(() => {
      compileTutorContext()
        .then((ctx) => {
          setPrompt(compileTutorPrompt(q, ctx));
          setPromptFor(q);
        })
        .catch(() => {
          setPrompt(
            compileTutorPrompt(q, {
              knownCount: 0,
              learningCount: 0,
              dueCount: 0,
              weakDimensions: [],
              weakSample: [],
              exclusionLines: ['- DO-NOT-RETEACH: exclusion state unavailable — review is permitted.'],
            }),
          );
          setPromptFor(q);
        });
    }, 300);
    return () => window.clearTimeout(t);
  }, [question, promptFor]);

  // ---- paste-back + rendered answer -------------------------------------------
  const [reply, setReply] = React.useState('');
  const [parsed, setParsed] = React.useState<ParsedAnswer | null>(null);
  const [parsedQuestion, setParsedQuestion] = React.useState('');
  const [parsedRaw, setParsedRaw] = React.useState('');
  const [saveState, setSaveState] = React.useState<SaveState>('idle');

  // ---- this-session history (component state only) ---------------------------
  const [sessions, setSessions] = React.useState<TutorExchange[]>([]);

  // ------------------------------------------------------------------ actions

  function handleQuestionChange(v: string) {
    setQuestion(v);
    // a freshly typed question invalidates the rendered pairing — no silent mismatches
    if (parsed && v.trim() !== parsedQuestion) {
      setParsed(null);
      setParsedQuestion('');
      setParsedRaw('');
      setReply('');
      setSaveState('idle');
    }
  }

  function handleAsk() {
    if (!question.trim()) return;
    setPanelOpen(true);
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function handlePanelToggle() {
    setPanelOpen((open) => !open);
  }

  async function handleCopy() {
    if (!prompt) return;
    const ok = await copyText(prompt);
    setCopyState(ok ? 'ok' : 'blocked');
    if (ok) {
      window.setTimeout(() => setCopyState((s) => (s === 'ok' ? 'idle' : s)), 2600);
    }
  }

  function handleRender() {
    const raw = reply.trim();
    const q = question.trim();
    if (!raw || !q) return;
    const next = parseTutorReply(raw);
    if (!next) return;
    setParsed(next);
    setParsedQuestion(q);
    setParsedRaw(raw);
    setSaveState('idle');
    setSessions((prev) => {
      const entry: TutorExchange = { id: ulid(), question: q, prompt: activePrompt ?? '', answerRaw: raw, askedAt: Date.now() };
      return [entry, ...prev.filter((s) => s.question !== q)].slice(0, SESSION_LIMIT);
    });
    requestAnimationFrame(() => answerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function handleRestore(s: TutorExchange) {
    setQuestion(s.question);
    setReply(s.answerRaw);
    setParsed(parseTutorReply(s.answerRaw));
    setParsedQuestion(s.question);
    setParsedRaw(s.answerRaw);
    setSaveState('idle');
    if (s.prompt) {
      setPrompt(s.prompt);
      setPromptFor(s.question);
    } else {
      setPromptFor(''); // no snapshot — let the compile effect rebuild it
    }
    setPanelOpen(true);
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function handleClearSession() {
    setSessions([]);
  }

  async function handleSaveNote() {
    if (!parsed) return;
    setSaveState('saving');
    try {
      await saveTutorNote(parsedQuestion, parsedRaw);
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  }

  // -------------------------------------------------------------------- render

  return (
    <div className="flex flex-col gap-5">
      <Composer value={question} onChange={handleQuestionChange} onAsk={handleAsk} />
      <IntentRead read={intentRead} stats={stats ?? null} />
      <PromptPanel
        panelRef={panelRef}
        prompt={activePrompt}
        open={panelOpen}
        building={building}
        onToggle={handlePanelToggle}
        onCopy={handleCopy}
        copyState={copyState}
        reply={reply}
        onReplyChange={setReply}
        onRender={handleRender}
        canRender={Boolean(reply.trim() && question.trim())}
      />
      <TutorAnswer
        question={parsedQuestion}
        parsed={parsed}
        onSaveNote={handleSaveNote}
        saveState={saveState}
        answerRef={answerRef}
      />
      <SessionList sessions={sessions} activeQuestion={parsedQuestion} onRestore={handleRestore} onClear={handleClearSession} />
    </div>
  );
}
