'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RotateCcw, Send, Sparkles, Square, X } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import type { AuctionReport } from '@/lib/ai/types';
import { IPL_TEAMS, iplTeamColor } from '@/lib/ipl-teams';
import { usePlayerProfile } from '@/contexts/player-profile-context';
import { PlayerFace } from './auction-visuals';

const SOURCES_MARKER = '\n\n[[SOURCES]]';

type Source = { title: string; url: string };
type Msg = { role: 'user' | 'model'; text: string; error?: boolean; sources?: Source[] };

type Entity =
  | { kind: 'player'; name: string; imageId?: number | null; profileId?: string; team?: string }
  | { kind: 'team'; name: string; code: string };

const SUGGESTIONS = [
  'Which team has the best squad right now?',
  'Who are the most wanted players?',
  'RTM card kya hota hai?',
  'Should CSK spend big on one pacer?',
];

// ─── Entities: every player and team the report knows, keyed by how the AI may write them ──

function useEntities(report: AuctionReport) {
  return useMemo(() => {
    const byKey = new Map<string, Entity>();
    const addPlayer = (name: string, e: Omit<Extract<Entity, { kind: 'player' }>, 'kind' | 'name'>) => {
      if (!name || name.length < 4) return;
      const key = name.toLowerCase();
      const cur = byKey.get(key);
      if (cur?.kind === 'player' && cur.imageId) return;
      byKey.set(key, { kind: 'player', name, ...e });
    };
    for (const t of report.teams) {
      for (const p of t.squad ?? []) addPlayer(p.name, { imageId: p.imageId, profileId: p.id, team: t.code });
      for (const p of t.players) addPlayer(p.name, { imageId: p.imageId, profileId: p.profileId });
    }
    for (const b of report.topBuys) addPlayer(b.player, { imageId: b.imageId, profileId: b.profileId, team: b.team });
    for (const a of report.awards) if (a.player) addPlayer(a.player, { imageId: a.imageId, profileId: a.profileId, team: a.team ?? undefined });
    for (const t of IPL_TEAMS) {
      byKey.set(t.name.toLowerCase(), { kind: 'team', name: t.name, code: t.code });
      byKey.set(t.code.toLowerCase(), { kind: 'team', name: t.name, code: t.code });
    }
    const keys = [...byKey.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    // Codes only as whole uppercase words ("MI", not "mi" inside "Mitchell").
    const pattern = new RegExp(`(?<![\\p{L}])(${keys.join('|')})(?![\\p{L}])`, 'giu');
    return { byKey, pattern };
  }, [report]);
}

function TeamPill({ code }: { code: string }) {
  return (
    <span
      className="inline-flex items-center rounded px-1 mx-0.5 align-[1px] text-[0.72em] font-bold tracking-wide text-white"
      style={{ background: iplTeamColor(code) }}
    >
      {code}
    </span>
  );
}

function PlayerPill({ e, bold }: { e: Extract<Entity, { kind: 'player' }>; bold?: boolean }) {
  const { openPlayer } = usePlayerProfile();
  const inner = (
    <>
      {e.imageId ? <PlayerFace name={e.name} imageId={e.imageId} size="xs" /> : null}
      <span className={bold ? 'font-semibold text-foreground' : 'font-medium text-foreground'}>{e.name}</span>
    </>
  );
  const cls = 'inline-flex items-center gap-1 align-middle [&>span:first-child]:!h-5 [&>span:first-child]:!w-5 [&>span:first-child]:ring-1';
  return e.profileId ? (
    <button type="button" onClick={() => openPlayer(e.profileId!, e.name)} className={`${cls} hover:underline underline-offset-2`}>{inner}</button>
  ) : (
    <span className={cls}>{inner}</span>
  );
}

function linkify(text: string, ents: ReturnType<typeof useEntities>, seen: Map<string, Entity>, bold: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(ents.pattern)) {
    const raw = m[0];
    const e = ents.byKey.get(raw.toLowerCase());
    if (!e) continue;
    // Team codes must be written in capitals to count.
    if (e.kind === 'team' && raw.length <= 4 && raw !== raw.toUpperCase()) continue;
    out.push(<Fragment key={`t${last}`}>{text.slice(last, m.index)}</Fragment>);
    seen.set(e.kind === 'team' ? e.code : e.name, e);
    out.push(
      e.kind === 'team'
        ? <Fragment key={`e${m.index}`}>{bold ? <strong className="font-semibold text-foreground">{raw}</strong> : raw}<TeamPill code={e.code} /></Fragment>
        : <PlayerPill key={`e${m.index}`} e={e} bold={bold} />
    );
    last = m.index! + raw.length;
  }
  out.push(<Fragment key="end">{text.slice(last)}</Fragment>);
  // A team written in full gets its pill only once per line, after the name.
  return out;
}

function Answer({ text, ents }: { text: string; ents: ReturnType<typeof useEntities> }) {
  const seen = new Map<string, Entity>();
  const lines = text.split('\n').filter((l) => l.trim());
  const body = lines.map((l, i) => {
    const bullet = /^\s*[-*•]\s+/.test(l);
    const content = l.replace(/^\s*[-*•]\s+/, '').split(/(\*\*[^*]+\*\*)/g).map((part, j) =>
      part.startsWith('**') && part.endsWith('**')
        ? <Fragment key={j}>{linkify(part.slice(2, -2), ents, seen, true)}</Fragment>
        : <Fragment key={j}>{linkify(part, ents, seen, false)}</Fragment>
    );
    return bullet ? (
      <div key={i} className="flex gap-2"><span className="text-primary mt-[1px]">•</span><span>{content}</span></div>
    ) : (
      <p key={i}>{content}</p>
    );
  });
  const players = [...seen.values()].filter((e): e is Extract<Entity, { kind: 'player' }> => e.kind === 'player' && !!e.imageId);
  return (
    <div className="space-y-1.5">
      {body}
      {players.length > 1 && <MentionStrip players={players} />}
    </div>
  );
}

/** Faces of everyone the answer talked about, big enough to recognise. */
function MentionStrip({ players }: { players: Extract<Entity, { kind: 'player' }>[] }) {
  return (
    <div className="-mx-1 pt-2.5 mt-1 border-t border-border/50 flex gap-3 overflow-x-auto no-scrollbar">
      {players.slice(0, 8).map((p) => (
        <div key={p.name} className="shrink-0 w-14 flex flex-col items-center text-center">
          <PlayerFace name={p.name} imageId={p.imageId} profileId={p.profileId} size="md" ring="hsl(var(--border))" />
          <span className="mt-1 text-[10px] leading-tight text-muted-foreground line-clamp-2">{p.name.split(' ').slice(-1)[0]}</span>
          {p.team && <span className="mt-0.5 h-0.5 w-5 rounded-full" style={{ background: iplTeamColor(p.team) }} />}
        </div>
      ))}
    </div>
  );
}

// ─── Chip + sheet ────────────────────────────────────────────────────────────

export default function AuctionChat({ slug, seasonName, report }: { slug: string; seasonName: string; report: AuctionReport }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const ents = useEntities(report);

  // Faces shown on the empty state: the most wanted / costliest names.
  const featured = useMemo(() => {
    const list = report.topBuys.length ? report.topBuys.map((b) => ({ name: b.player, imageId: b.imageId })) : report.teams.flatMap((t) => t.players);
    const seen = new Set<string>();
    return list.filter((p) => p.imageId && !seen.has(p.name) && seen.add(p.name)).slice(0, 5);
  }, [report]);

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }); }, [msgs]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput('');
    const history = msgs.filter((m) => !m.error && m.text).map(({ role, text }) => ({ role, text }));
    setMsgs((m) => [...m, { role: 'user', text: question }, { role: 'model', text: '' }]);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const update = (patch: Partial<Msg>) => setMsgs((m) => [...m.slice(0, -1), { ...m[m.length - 1], ...patch }]);
    try {
      const res = await fetch(`/api/ai/ipl/${slug}/auction/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, history }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || 'AI is unavailable right now.');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        const i = acc.indexOf(SOURCES_MARKER);
        update({ text: i === -1 ? acc : acc.slice(0, i) });
      }
      const i = acc.indexOf(SOURCES_MARKER);
      if (i !== -1) {
        try { update({ sources: JSON.parse(acc.slice(i + SOURCES_MARKER.length)) }); } catch { /* ignore */ }
      }
      if (!acc.trim()) update({ text: 'No answer came back. Try asking another way.', error: true });
    } catch (e) {
      if ((e as Error).name === 'AbortError') setMsgs((m) => (m[m.length - 1]?.text ? m : m.slice(0, -2)));
      else update({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  return (
    <>
      <button
        onClick={() => { setOpen(true); setTimeout(() => inputRef.current?.focus(), 150); }}
        className="fixed z-40 right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6 lg:right-6 h-12 pl-1.5 pr-4 rounded-full bg-foreground text-background shadow-lg shadow-black/20 ring-1 ring-border inline-flex items-center gap-2 font-semibold text-sm hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        aria-label="Ask Inningz AI about the auction"
      >
        <span className="h-9 w-9 rounded-full bg-background/10 inline-flex items-center justify-center"><Sparkles className="w-4 h-4" /></span>
        Ask AI
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md p-0 flex flex-col gap-0 [&>button]:hidden">
          <div aria-hidden className="flex h-1 shrink-0">
            {IPL_TEAMS.map((t) => <span key={t.code} className="flex-1" style={{ background: t.color }} />)}
          </div>
          <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-border/60">
            <div className="min-w-0">
              <SheetTitle className="font-display text-lg flex items-center gap-2">
                Auction desk
                <span className="text-[10px] font-sans font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-primary/15 text-primary">AI</span>
              </SheetTitle>
              <SheetDescription className="text-xs truncate">{seasonName} · purses, squads, targets and rules</SheetDescription>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {msgs.length > 0 && (
                <button onClick={() => { abortRef.current?.abort(); setMsgs([]); }} className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center text-muted-foreground" aria-label="New chat" title="New chat">
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <button onClick={() => setOpen(false)} className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center text-muted-foreground" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3 text-sm">
            {msgs.length === 0 && (
              <div className="pt-1">
                {featured.length > 0 && (
                  <div className="flex -space-x-2.5 mb-4">
                    {featured.map((p) => <PlayerFace key={p.name} name={p.name} imageId={p.imageId} size="md" />)}
                  </div>
                )}
                <p className="font-display text-xl leading-snug text-foreground">Ask about any team, player or rule.</p>
                <p className="text-muted-foreground text-[13px] mt-1 mb-4">English, Hindi or Hinglish. Tap a face in an answer to open the player.</p>
                <div className="flex flex-col gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => ask(s)} className="text-left px-3 py-2.5 rounded-xl border border-border/60 bg-card/40 hover:bg-card/80 hover:border-foreground/30 transition-colors text-sm">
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
                  <div className={`max-w-[94%] rounded-2xl rounded-bl-md px-3.5 py-2.5 leading-relaxed ${m.error ? 'bg-destructive/10 text-destructive border border-destructive/30' : 'bg-muted/60 text-foreground/90'}`}>
                    {m.text ? (
                      m.error ? m.text : <Answer text={m.text} ents={ents} />
                    ) : (
                      <span className="inline-flex gap-1 py-1" aria-label="Thinking">
                        <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce [animation-delay:-0.3s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce [animation-delay:-0.15s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" />
                      </span>
                    )}
                    {m.sources && m.sources.length > 0 && (
                      <p className="text-[11px] text-muted-foreground pt-2">
                        Sources:{' '}
                        {m.sources.slice(0, 4).map((s, j) => (
                          <Fragment key={s.url}>{j > 0 && ', '}<a href={s.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">{s.title}</a></Fragment>
                        ))}
                      </p>
                    )}
                  </div>
                </div>
              )
            )}
          </div>

          <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="border-t border-border/60 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] flex gap-2">
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={400}
              placeholder="Who should RCB target?"
              className="flex-1 h-11 rounded-xl border border-border/60 bg-card/60 px-3.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
            {busy ? (
              <button type="button" onClick={() => abortRef.current?.abort()} className="h-11 w-11 rounded-xl bg-muted inline-flex items-center justify-center" aria-label="Stop">
                <Square className="w-4 h-4" />
              </button>
            ) : (
              <button type="submit" disabled={!input.trim()} className="h-11 w-11 rounded-xl bg-primary text-primary-foreground inline-flex items-center justify-center disabled:opacity-50" aria-label="Send">
                <Send className="w-4 h-4" />
              </button>
            )}
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
