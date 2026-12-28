'use client';

/**
 * ContextChat — the tutor that ALREADY knows your learner context.
 *
 * Fixes the "where's the AI chat that already has the context so I don't have
 * to give instructions at all" complaint: this panel auto-builds the Learner
 * Context Packet (level, known words, weak items, mastered grammar, prior
 * lessons, HSK readiness) on mount and sends it with EVERY message — the user
 * just asks. Conversation history persists in IndexedDB (local-only, capped),
 * and the panel always SHOWS what context is attached (transparency chips).
 *
 * Honest degradation: no server key → the panel explains the situation and
 * offers the two working paths (server key setup, or the copy-prompt studio).
 */
import * as React from 'react';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { buildLessonPacket } from '@/lib/aibridge/packets';
import type { LearnerContextPacket } from '@/lib/aibridge/types';
import { serverProviders } from '@/lib/providers/registry';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { StatChip } from '@/components/learn/toast';
import { Send, RotateCw, Trash2, Sparkles, Loader2, ShieldCheck } from 'lucide-react';

type ChatMsg = { id: string; role: 'user' | 'assistant'; content: string; ts: number; model?: string };

const STORE_KEY = 'contextChat:history';
const SUGGESTIONS = [
  'What should I study next, and why?',
  'Explain the difference between 想 and 要 with examples.',
  'Give me a 5-question mini quiz on my weak words.',
  'How do I use 把 with objects? Show 3 examples with pinyin.',
];

const HISTORY_CAP = 24;

function loadHistory(): ChatMsg[] {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMsg[];
    return Array.isArray(parsed) ? parsed.slice(-HISTORY_CAP) : [];
  } catch {
    return [];
  }
}

function saveHistory(msgs: ChatMsg[]) {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(msgs.slice(-HISTORY_CAP)));
  } catch {
    /* storage full/unavailable — chat still works, just not persisted */
  }
}

export function ContextChat() {
  const [packet, setPacket] = React.useState<LearnerContextPacket | null>(null);
  const [provider, setProvider] = React.useState<'checking' | 'ok' | 'no-key'>('checking');
  const [messages, setMessages] = React.useState<ChatMsg[]>([]);
  const [draft, setDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  // load history + build the context packet + probe the provider
  React.useEffect(() => {
    setMessages(loadHistory());
    let alive = true;
    void buildLessonPacket({})
      .then((p) => {
        if (alive) setPacket(p);
      })
      .catch(() => {
        if (alive) setPacket({ version: 2 });
      });
    void serverProviders()
      .then((list) => {
        if (!alive) return;
        const ai = list.find((p) => p.kind === 'ai');
        setProvider(ai?.available ? 'ok' : 'no-key');
      })
      .catch(() => {
        if (alive) setProvider('no-key');
      });
    return () => {
      alive = false;
    };
  }, []);

  // autoscroll on new messages
  React.useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    setDraft('');
    setError(null);
    const userMsg: ChatMsg = { id: ulid(), role: 'user', content, ts: Date.now() };
    const next = [...messages, userMsg];
    setMessages(next);
    saveHistory(next);
    setBusy(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: next.map((m) => ({ role: m.role, content: m.content })),
          contextPacket: packet ?? undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { reply?: string; message?: string; model?: string };
      if (res.status === 503) {
        setProvider('no-key');
        setError(json.message ?? 'No server AI key configured.');
        return;
      }
      if (!res.ok || !json.reply) {
        setError(json.message ?? `The tutor request failed (${res.status}).`);
        return;
      }
      const reply: ChatMsg = { id: ulid(), role: 'assistant', content: json.reply, ts: Date.now(), model: json.model };
      const withReply = [...next, reply];
      setMessages(withReply);
      saveHistory(withReply);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Network error.');
    } finally {
      setBusy(false);
    }
  }

  function clearChat() {
    setMessages([]);
    saveHistory([]);
    setError(null);
  }

  function refreshContext() {
    void buildLessonPacket({})
      .then((p) => setPacket(p))
      .catch(() => setPacket({ version: 2 }));
  }

  return (
    <div className="flex flex-col gap-4">
      {/* context transparency bar — what the tutor already knows */}
      <section className="rounded-card border border-hairline bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles size={15} className="text-indigo" />
            <SectionLabel>Context attached automatically</SectionLabel>
          </div>
          <Button size="xs" variant="outline" onClick={refreshContext} title="Rebuild the learner context packet from your live learner model">
            <RotateCw size={11} /> Refresh context
          </Button>
        </div>
        {packet ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatChip label="level" value={packet.level ?? 'HSK 2-3'} />
            <StatChip label="known words" value={packet.knownVocab?.length ?? 0} tone="jade" />
            <StatChip label="weak items" value={packet.weakItems?.length ?? 0} tone="ochre" />
            <StatChip label="mastered grammar" value={packet.masteredGrammar?.length ?? 0} tone="jade" />
            <StatChip label="prior lessons" value={packet.priorLessonSummaries?.length ?? 0} />
          </div>
        ) : (
          <p className="mt-2 text-[11px] text-ink-3">Building the context packet from your local learner model…</p>
        )}
        <p className="mt-2 flex items-center gap-1.5 text-[11px] leading-relaxed text-ink-3">
          <ShieldCheck size={12} /> Ask anything — no setup, no instructions needed. Your level, known words, weaknesses and past lessons are
          attached to every message automatically. History stays in this browser only.
        </p>
      </section>

      {provider === 'no-key' ? (
        <EmptyStateCard title="Context Chat needs a server AI key">
          <p>
            Set OPENAI_API_KEY (or HANZI_LAB_AI_KEY) on the server to enable the built-in tutor. Without it, the AI Lesson
            Studio still works fully offline: copy the Step 1 prompt into any free AI chat (it carries this same learner
            context) and paste the answer back.
          </p>
        </EmptyStateCard>
      ) : (
        <>
          {/* message list */}
          <div
            ref={listRef}
            className="flex h-[52vh] min-h-72 flex-col gap-3 overflow-y-auto rounded-card border border-hairline bg-surface p-3"
            aria-live="polite"
          >
            {messages.length === 0 ? (
              <div className="m-auto max-w-md text-center">
                <p className="text-sm font-medium text-ink">Your tutor already knows your context.</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-2">Try one of these:</p>
                <div className="mt-3 grid gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void send(s)}
                      className="rounded-card border border-hairline bg-inspector px-3 py-2 text-left text-xs leading-relaxed text-ink-2 state-change hover:border-strong hover:text-ink"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-card border px-3 py-2 text-[13px] leading-relaxed ${
                      m.role === 'user' ? 'border-indigo/40 bg-indigo-soft text-ink' : 'border-hairline bg-inspector text-ink'
                    }`}
                  >
                    {m.content}
                  </div>
                  {m.role === 'assistant' && m.model ? (
                    <span className="mt-0.5 font-mono text-[10px] text-ink-3">{m.model}</span>
                  ) : null}
                </div>
              ))
            )}
            {busy ? (
              <div className="flex items-center gap-2 self-start rounded-card border border-hairline bg-inspector px-3 py-2 text-[13px] text-ink-2">
                <Loader2 size={13} className="animate-spin" /> thinking with your context…
              </div>
            ) : null}
          </div>

          {error ? (
            <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-xs leading-relaxed text-cinnabar">
              {error} — your message was not lost; press Send again after fixing, or copy it to the paste studio.
            </div>
          ) : null}

          {/* composer */}
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
          >
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Ask your tutor anything — it already knows your level, words, weaknesses…"
              aria-label="Message the context-aware tutor"
              className="min-w-0 flex-1"
            />
            <Button type="submit" variant="primary" size="sm" disabled={busy || !draft.trim()}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
            </Button>
            {messages.length ? (
              <Button type="button" variant="ghost" size="sm" onClick={clearChat} title="Clear the conversation (local only)">
                <Trash2 size={13} />
              </Button>
            ) : null}
          </form>
        </>
      )}
    </div>
  );
}
