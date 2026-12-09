'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Sparkles, Send, Square, X, RotateCcw } from 'lucide-react';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { parseAnswer, AiVisual } from './ai-viz';

type Msg = { role: 'user' | 'model'; text: string; error?: boolean };

const LIVE_QUESTIONS = [
  'Who is winning right now, and why?',
  'What do they need from here?',
  'Show the worm and tell me where it turned',
  'Top scorer ka wagon wheel dikhao',
];
const DONE_QUESTIONS = [
  'Where was this match won and lost?',
  'Who was the real hero, beyond the scorecard?',
  'Show the wagon wheel of the top scorer',
  'Compare both teams in a chart: powerplay, middle, death',
];

// Light formatting for the model's answers: **bold**, "- " bullets, and
// "Over 14" / "Over 14.3" turned into chips that jump to the Report tab.
function renderInline(text: string, onOver?: () => void): ReactNode[] {
  // Bold may hold a lone * ("**83* (145)**"); unpaired ** are dropped below.
  return text.split(/(\*\*(?:[^*]|\*(?!\*))+?\*\*|\bOver \d+(?:\.\d)?\b)/g).map((part, i) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>;
    }
    if (/^Over \d+(?:\.\d)?$/.test(part)) {
      return (
        <button
          key={i}
          onClick={onOver}
          className="inline-flex items-center px-1.5 py-0 rounded-md bg-primary/15 text-primary text-[0.85em] font-semibold hover:bg-primary/25 transition-colors"
          title="See it in the Report"
        >
          {part}
        </button>
      );
    }
    return <Fragment key={i}>{part.replace(/\*\*/g, '')}</Fragment>;
  });
}

// The model ends with "[[next: a | b | c]]". While streaming, hide any
// partial tag so it never flashes on screen.
function splitFollowUps(text: string): { body: string; next: string[] } {
  const m = text.match(/\[\[next:([^\]]*)\]\]\s*$/);
  if (m) {
    const next = m[1].split('|').map((q) => q.trim()).filter((q) => q.length > 2).slice(0, 3);
    return { body: text.slice(0, m.index).trimEnd(), next };
  }
  const partial = text.lastIndexOf('[[next');
  const cut = partial >= 0 ? partial : text.endsWith('[[') ? text.length - 2 : text.endsWith('[') ? text.length - 1 : -1;
  return { body: cut >= 0 ? text.slice(0, cut).trimEnd() : text, next: [] };
}

function Answer({ text, onOver, matchId, live }: { text: string; onOver?: () => void; matchId: string; live?: boolean }) {
  return (
    <div className="space-y-1.5">
      {parseAnswer(text).map((seg, i) =>
        seg.type === 'text'
          ? <Prose key={i} text={seg.text} onOver={onOver} />
          : <AiVisual key={i} seg={seg} matchId={matchId} live={live} />
      )}
    </div>
  );
}

function Prose({ text, onOver }: { text: string; onOver?: () => void }) {
  const lines = text.split('\n').filter((l) => l.trim());
  if (!lines.length) return null;
  return (
    <div className="space-y-1.5">
      {lines.map((l, i) => {
        const bullet = /^\s*[-*•]\s+/.test(l);
        const body = l.replace(/^\s*[-*•]\s+/, '');
        return bullet ? (
          <div key={i} className="flex gap-2">
            <span className="text-primary mt-[1px]">•</span>
            <span>{renderInline(body, onOver)}</span>
          </div>
        ) : (
          <p key={i}>{renderInline(body, onOver)}</p>
        );
      })}
    </div>
  );
}

interface Props {
  matchId: string;
  matchTitle?: string;
  live?: boolean;
  /** Called when the user taps an "Over N" chip in an answer. */
  onOpenReport?: () => void;
}

export default function AskInningz({ matchId, matchTitle, live, onOpenReport }: Props) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // New match, new conversation.
  useEffect(() => {
    abortRef.current?.abort();
    setMsgs([]);
  }, [matchId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [msgs]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput('');
    const history = msgs.filter((m) => !m.error).map(({ role, text }) => ({ role, text }));
    setMsgs((m) => [...m, { role: 'user', text: question }, { role: 'model', text: '' }]);
    setBusy(true);

    const controller = new AbortController();
    abortRef.current = controller;
    const update = (text: string, error = false) =>
      setMsgs((m) => [...m.slice(0, -1), { role: 'model', text, error }]);

    try {
      const res = await fetch('/api/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId, question, history }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'AI is unavailable right now.');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        update(acc);
      }
      if (!acc.trim()) update('No answer came back. Try asking another way.', true);
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        setMsgs((m) => (m[m.length - 1]?.text ? m : m.slice(0, -2)));
      } else {
        update((e as Error).message, true);
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const suggestions = live ? LIVE_QUESTIONS : DONE_QUESTIONS;

  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          setTimeout(() => inputRef.current?.focus(), 150);
        }}
        className="fixed z-40 right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6 lg:right-6 h-12 pl-3.5 pr-4 rounded-full bg-foreground text-background shadow-lg shadow-black/20 ring-1 ring-border inline-flex items-center gap-2 font-semibold text-sm hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        aria-label="Ask Inningz AI about this match"
      >
        <Sparkles className="w-4 h-4" />
        Ask AI
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full sm:max-w-lg p-0 flex flex-col gap-0 [&>button]:hidden">
          <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-border/60">
            <div className="min-w-0">
              <SheetTitle className="font-display text-lg flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" /> Ask Inningz
                <span className="text-[10px] font-sans font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-primary/15 text-primary">AI</span>
              </SheetTitle>
              <SheetDescription className="text-xs truncate">
                {matchTitle ? `Answers from ${matchTitle} data` : 'Answers from this match’s data'}
              </SheetDescription>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {msgs.length > 0 && (
                <button
                  onClick={() => { abortRef.current?.abort(); setMsgs([]); }}
                  className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center text-muted-foreground"
                  aria-label="New chat"
                  title="New chat"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={() => setOpen(false)}
                className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center text-muted-foreground"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3 text-sm">
            {msgs.length === 0 && (
              <div className="pt-2">
                <p className="text-muted-foreground text-sm mb-3">
                  Ask anything about this match, or ask for a picture: wagon wheels, worms, win probability, any comparison as a chart. English, Hindi or Hinglish.
                </p>
                <div className="flex flex-col gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      onClick={() => ask(s)}
                      className="text-left px-3 py-2.5 rounded-xl border border-border/60 bg-card/40 hover:bg-card/80 hover:border-primary/50 transition-colors text-sm"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary text-primary-foreground px-3.5 py-2">{m.text}</div>
                </div>
              ) : (
                <div key={i} className="flex">
                  <div
                    className={`w-full rounded-2xl rounded-bl-md px-3.5 py-2.5 leading-relaxed ${
                      m.error ? 'bg-destructive/10 text-destructive border border-destructive/30' : 'bg-muted/60 text-foreground/90'
                    }`}
                  >
                    {m.text ? (
                      m.error ? m.text : (
                        <Answer
                          text={splitFollowUps(m.text).body}
                          matchId={matchId}
                          live={live}
                          onOver={onOpenReport ? () => { setOpen(false); onOpenReport(); } : undefined}
                        />
                      )
                    ) : (
                      <span className="inline-flex gap-1 py-1" aria-label="Thinking">
                        <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce [animation-delay:-0.3s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce [animation-delay:-0.15s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" />
                      </span>
                    )}
                  </div>
                </div>
              )
            )}
            {!busy && msgs.length > 0 && (() => {
              const last = msgs[msgs.length - 1];
              if (last.role !== 'model') return null;
              const asked = new Set(msgs.filter((m) => m.role === 'user').map((m) => m.text.toLowerCase()));
              const fromAi = last.error ? [] : splitFollowUps(last.text).next;
              const next = (fromAi.length ? fromAi : suggestions).filter((q) => !asked.has(q.toLowerCase())).slice(0, 3);
              if (!next.length) return null;
              return (
                <div className="pt-1">
                  <p className="text-[11px] text-muted-foreground mb-1.5">Ask next</p>
                  <div className="flex flex-col items-start gap-1.5">
                    {next.map((q) => (
                      <button
                        key={q}
                        onClick={() => ask(q)}
                        className="text-left px-3 py-2 rounded-xl border border-border/60 bg-card/40 hover:bg-card/80 hover:border-primary/50 transition-colors text-[13px]"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); ask(input); }}
            className="border-t border-border/60 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] flex gap-2"
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={400}
              placeholder="Ask about this match…"
              className="flex-1 h-11 rounded-xl border border-border/60 bg-card/60 px-3.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
            {busy ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="h-11 w-11 rounded-xl bg-muted inline-flex items-center justify-center"
                aria-label="Stop"
              >
                <Square className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="h-11 w-11 rounded-xl bg-primary text-primary-foreground inline-flex items-center justify-center disabled:opacity-50"
                aria-label="Send"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
