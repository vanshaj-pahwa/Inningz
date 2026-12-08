'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { FeedPlayer, FeedStatus, FeedTeam } from '@/lib/ipl-auction-feed';
import { IPL_TEAMS, iplTeamColor } from '@/lib/ipl-teams';
import { usePlayerProfile } from '@/contexts/player-profile-context';
import { Overseas, PlayerFace } from './auction-visuals';

type View = 'results' | 'pool' | 'teams';
type Filters = { team: string; status: string; role: string; cap: string; country: string; sort: string };

const EMPTY: Filters = { team: '', status: '', role: '', cap: '', country: '', sort: '' };
const ROLES = [['Batter', 'Batters'], ['WK-Batter', 'Keepers'], ['Allrounder', 'All-rounders'], ['Bowler', 'Bowlers']];
const STATUSES = ['Sold', 'Unsold', 'Retained', 'RTM', 'Traded'];
const COUNTRIES = ['India', 'Australia', 'England', 'South Africa', 'New Zealand', 'West Indies', 'Afghanistan', 'Sri Lanka', 'Bangladesh', 'Pakistan', 'Zimbabwe', 'Ireland'];
const SORTS: Record<View, [string, string][]> = {
  results: [['', 'Latest first'], ['priceDesc', 'Highest price'], ['priceAsc', 'Lowest price'], ['baseDesc', 'Highest base']],
  pool: [['', 'Highest base'], ['recent', 'Recently added']],
  teams: [],
};

const STATUS_STYLE: Record<string, string> = {
  sold: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  unsold: 'bg-red-500/15 text-red-600 dark:text-red-400',
  retained: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  rtm: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  traded: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  upcoming: 'bg-muted text-muted-foreground',
};

function StatusBadge({ status }: { status: string }) {
  if (!status) return null;
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_STYLE[status] ?? 'bg-muted text-muted-foreground'}`}>
      {status === 'rtm' ? 'RTM' : status === 'upcoming' ? 'In pool' : status}
    </span>
  );
}

function TeamTag({ code }: { code: string | null }) {
  if (!code) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <span className="inline-flex h-5 min-w-9 items-center justify-center rounded px-1 text-[10px] font-bold tracking-wide text-white" style={{ background: iplTeamColor(code) }}>
      {code}
    </span>
  );
}

// ─── Player rows ─────────────────────────────────────────────────────────────

function PlayerRow({ p, fresh }: { p: FeedPlayer; fresh?: boolean }) {
  const { openPlayer } = usePlayerProfile();
  return (
    <li className={`transition-colors ${fresh ? 'bg-emerald-500/[0.07]' : ''}`}>
      <button
        type="button"
        onClick={() => openPlayer(p.id, p.name)}
        className="w-full grid grid-cols-[1fr_auto] md:grid-cols-[minmax(0,1fr)_6rem_7rem_4.5rem_6rem] items-center gap-x-3 px-3 md:px-4 py-2.5 text-left hover:bg-muted/40 transition-colors"
      >
        <span className="flex items-center gap-3 min-w-0">
          <PlayerFace name={p.name} imageId={p.imageId} size="sm" />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <span className="truncate">{p.name}</span>
              {p.overseas && <Overseas />}
            </span>
            <span className="block text-[11px] text-muted-foreground truncate">
              {[p.role, p.country, p.capped ? null : 'Uncapped'].filter(Boolean).join(' · ')}
              {p.remark && <span className="text-foreground/60"> · {p.remark}</span>}
            </span>
          </span>
        </span>

        {/* Mobile: price, team and status stacked on the right */}
        <span className="md:hidden flex flex-col items-end gap-1">
          <span className="flex items-center gap-1.5">
            <span className="text-sm font-semibold tabular-nums text-foreground">{p.price ?? p.basePrice ?? '—'}</span>
            {p.team && <TeamTag code={p.team} />}
          </span>
          <StatusBadge status={p.status} />
        </span>

        <span className="hidden md:block text-[13px] tabular-nums text-muted-foreground">{p.basePrice ?? '—'}</span>
        <span className="hidden md:block text-sm font-semibold tabular-nums text-foreground">{p.price ?? '—'}</span>
        <span className="hidden md:block"><TeamTag code={p.team} /></span>
        <span className="hidden md:block"><StatusBadge status={p.status} /></span>
      </button>
    </li>
  );
}

function TableHead() {
  return (
    <div className="hidden md:grid grid-cols-[minmax(0,1fr)_6rem_7rem_4.5rem_6rem] gap-x-3 px-4 py-2 border-b border-border/60 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
      <span>Player</span><span>Base</span><span>Final price</span><span>Team</span><span>Status</span>
    </div>
  );
}

// ─── Filters ─────────────────────────────────────────────────────────────────

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className={`relative shrink-0 inline-flex items-center h-8 rounded-full border text-xs font-medium transition-colors ${value ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground hover:border-foreground/40'}`}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="appearance-none bg-transparent h-full pl-3 pr-7 rounded-full cursor-pointer focus-visible:outline-none [&>option]:text-foreground [&>option]:bg-background"
      >
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <span aria-hidden className="pointer-events-none absolute right-2.5 text-[9px] opacity-70">▼</span>
    </label>
  );
}

function FilterBar({ view, f, set }: { view: View; f: Filters; set: (patch: Partial<Filters>) => void }) {
  const active = Object.entries(f).filter(([k, v]) => v && k !== 'sort').length;
  return (
    <div className="space-y-2.5 mb-3">
      {/* Teams: the filter people use most, so it gets its own row of colour chips */}
      <div className="-mx-4 md:mx-0 px-4 md:px-0 flex gap-1.5 overflow-x-auto no-scrollbar">
        <button
          onClick={() => set({ team: '' })}
          className={`shrink-0 h-8 px-3 rounded-full text-xs font-semibold border transition-colors ${!f.team ? 'bg-foreground text-background border-foreground' : 'border-border text-muted-foreground hover:text-foreground'}`}
        >
          All teams
        </button>
        {IPL_TEAMS.map((t) => {
          const on = f.team === t.code;
          return (
            <button
              key={t.code}
              onClick={() => set({ team: on ? '' : t.code })}
              aria-pressed={on}
              className={`shrink-0 h-8 px-3 rounded-full text-xs font-bold tracking-wide border transition-all ${on ? 'text-white border-transparent' : 'border-border text-foreground/80 hover:border-foreground/40'}`}
              style={on ? { background: t.color } : { boxShadow: `inset 3px 0 0 ${t.color}` }}
            >
              {t.code}
            </button>
          );
        })}
      </div>

      <div className="-mx-4 md:mx-0 px-4 md:px-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {view === 'results' && (
          <Select label="Status" value={f.status} onChange={(status) => set({ status })} options={[['', 'Any status'], ...STATUSES.map((s): [string, string] => [s, s])]} />
        )}
        <Select label="Role" value={f.role} onChange={(role) => set({ role })} options={[['', 'Any role'], ...(ROLES as [string, string][])]} />
        <Select label="Capped" value={f.cap} onChange={(cap) => set({ cap })} options={[['', 'Capped & uncapped'], ['Capped', 'Capped'], ['Uncapped', 'Uncapped']]} />
        <Select label="Country" value={f.country} onChange={(country) => set({ country })} options={[['', 'Any country'], ...COUNTRIES.map((c): [string, string] => [c, c])]} />
        <span className="shrink-0 w-px h-5 bg-border mx-1" />
        <Select label="Sort" value={f.sort} onChange={(sort) => set({ sort })} options={SORTS[view]} />
        {active > 0 && (
          <button onClick={() => set({ ...EMPTY, sort: f.sort })} className="shrink-0 h-8 px-2.5 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
            <X className="w-3.5 h-3.5" /> Clear {active}
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Purse table ─────────────────────────────────────────────────────────────

function Purses({ teams }: { teams: FeedTeam[] }) {
  const cr = (s: string) => parseFloat(s.replace(/[^\d.]/g, '')) * (/L/.test(s) ? 0.01 : 1) || 0;
  const max = Math.max(...teams.map((t) => cr(t.purseLeft)), 1);
  return (
    <div className="surface-card overflow-hidden">
      <div className="grid grid-cols-[3rem_1fr_5rem] md:grid-cols-[3.5rem_1fr_6rem_6rem_5rem] gap-x-3 px-4 py-2 border-b border-border/60 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        <span>Team</span><span>Purse left</span><span className="text-right">Left</span><span className="hidden md:block text-right">Spent</span><span className="hidden md:block text-right">Squad</span>
      </div>
      <ol>
        {teams.map((t) => (
          <li key={t.code} className="grid grid-cols-[3rem_1fr_5rem] md:grid-cols-[3.5rem_1fr_6rem_6rem_5rem] items-center gap-x-3 px-4 py-2.5 border-b border-border/40 last:border-b-0">
            <TeamTag code={t.code} />
            <span className="h-2.5 rounded-sm bg-muted overflow-hidden">
              <span className="block h-full rounded-sm transition-[width] duration-700" style={{ width: `${(cr(t.purseLeft) / max) * 100}%`, background: iplTeamColor(t.code) }} />
            </span>
            <span className="text-sm font-semibold tabular-nums text-right text-foreground">{t.purseLeft}</span>
            <span className="hidden md:block text-xs tabular-nums text-right text-muted-foreground">{t.spent}</span>
            <span className="hidden md:block text-xs tabular-nums text-right text-muted-foreground">{t.playersBought}/{t.maxPlayers}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ─── Tracker ─────────────────────────────────────────────────────────────────

type StatusRes = FeedStatus & { featured: FeedPlayer[] };

export default function AuctionTracker({ slug, dateLabel, venue }: { slug: string; dateLabel: string; venue: string }) {
  const [status, setStatus] = useState<StatusRes | null>(null);
  const [view, setView] = useState<View>('results');
  const [f, setF] = useState<Filters>(EMPTY);
  const [players, setPlayers] = useState<FeedPlayer[]>([]);
  const [teams, setTeams] = useState<FeedTeam[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [updated, setUpdated] = useState(0);
  const seenRef = useRef<Set<string>>(new Set());
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  const live = status?.state === 'live';

  const query = useCallback((v: View, p: number, filters: Filters) => {
    const q = new URLSearchParams({ view: v, page: String(p) });
    for (const [k, val] of Object.entries(filters)) if (val && !(v === 'pool' && k === 'status')) q.set(k, val);
    return fetch(`/api/ipl/${slug}/auction/tracker?${q}`).then((r) => r.json());
  }, [slug]);

  // First page for the current tab + filters (and on every live tick).
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      if (view === 'teams') {
        const j = await query('teams', 1, EMPTY);
        setStatus(j); setTeams(j.teams ?? []);
      } else {
        const j = await query(view, 1, f);
        setStatus(j);
        const list: FeedPlayer[] = j.players ?? [];
        // Highlight players that just came off the block.
        if (quiet && seenRef.current.size) setFresh(new Set(list.filter((p) => !seenRef.current.has(p.id + p.status)).map((p) => p.id)));
        list.forEach((p) => seenRef.current.add(p.id + p.status));
        setPlayers(list); setPage(1); setHasMore(!!j.hasMore);
      }
      setUpdated(Date.now());
    } catch { /* keep what we have */ } finally {
      setLoading(false);
    }
  }, [view, f, query]);

  useEffect(() => { load(); }, [load]);

  // While bidding is on, refresh every 15s, only when the tab is visible.
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 15_000);
    return () => clearInterval(id);
  }, [live, load]);

  const more = async () => {
    if (view === 'teams') return;
    const j = await query(view, page + 1, f);
    setPlayers((cur) => [...cur, ...(j.players ?? [])]);
    setPage(page + 1); setHasMore(!!j.hasMore);
  };

  const set = (patch: Partial<Filters>) => setF((cur) => ({ ...cur, ...patch }));
  const tabs = useMemo(() => ([
    ['results', status?.state === 'upcoming' ? 'Retained & traded' : 'Results'],
    ['pool', 'Auction pool'],
    ['teams', 'Purse'],
  ] as [View, string][]), [status?.state]);

  const ago = updated ? Math.max(0, Math.round((Date.now() - updated) / 1000)) : 0;

  return (
    <div>
      {/* Status line: not started / live / done */}
      <div className={`surface-card flex items-center gap-3 px-4 py-3 mb-4 ${live ? 'border-red-500/40' : ''}`}>
        <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${live ? 'bg-red-500 animate-pulse' : status?.state === 'end' ? 'bg-emerald-500' : 'bg-muted-foreground/50'}`} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">
            {!status ? 'Checking the auction…' : live ? 'Bidding is live' : status.state === 'end' ? 'Auction complete' : 'Not started yet'}
          </p>
          <p className="text-xs text-muted-foreground">
            {status?.state === 'upcoming' ? `Bidding starts ${dateLabel} in ${venue}. This table goes live the moment it does.` : status?.status}
          </p>
        </div>
        {live && <span className="text-[11px] tabular-nums text-muted-foreground shrink-0">Updated {ago}s ago</span>}
      </div>

      {/* Featured trades/buys before the hammer */}
      {status?.state === 'upcoming' && status.featured.length > 0 && view === 'results' && !Object.values(f).some(Boolean) && (
        <div className="mb-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-2">Biggest moves so far</p>
          <div className="-mx-4 md:mx-0 px-4 md:px-0 flex gap-2.5 overflow-x-auto no-scrollbar">
            {status.featured.map((p) => (
              <div key={p.id} className="surface-card shrink-0 w-44 p-3">
                <div className="flex items-center gap-2.5">
                  <PlayerFace name={p.name} imageId={p.imageId} profileId={p.id} size="md" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold leading-tight text-foreground flex items-center gap-1">{p.name}{p.overseas && <Overseas />}</p>
                    <p className="text-[11px] text-muted-foreground">{p.role}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between mt-2.5">
                  <span className="font-display text-lg tabular-nums text-foreground">{p.price ?? '—'}</span>
                  <TeamTag code={p.team} />
                </div>
                {p.remark && <p className="text-[11px] text-muted-foreground mt-1 truncate">{p.remark}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 border-b border-border/60 mb-3" role="tablist">
        {tabs.map(([v, label]) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => { setView(v); setF((cur) => ({ ...cur, status: '', sort: '' })); }}
            className={`px-3 py-2 -mb-px border-b-2 text-[13px] font-semibold transition-colors ${view === v ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {view !== 'teams' && <FilterBar view={view} f={f} set={set} />}

      {view === 'teams' ? (
        loading && !teams.length ? <div className="surface-card h-72 animate-pulse" /> : teams.length ? <Purses teams={teams} /> : <Empty text="Purse data shows up here once the tracker opens." />
      ) : (
        <div className={`surface-card overflow-hidden transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <TableHead />
          {players.length ? (
            <ol className="divide-y divide-border/40">
              {players.map((p) => <PlayerRow key={p.id + p.status} p={p} fresh={fresh.has(p.id)} />)}
            </ol>
          ) : loading ? (
            <div className="h-60" />
          ) : (
            <Empty text={view === 'pool' ? 'No players in the pool match these filters.' : status?.state === 'upcoming' && f.status && f.status !== 'Retained' && f.status !== 'Traded' ? 'Nothing yet: bidding has not started.' : 'No players match these filters.'} inline />
          )}
          {hasMore && (
            <button onClick={more} className="w-full py-3 border-t border-border/60 text-[13px] font-semibold text-primary hover:bg-muted/30 transition-colors">
              Show more players
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Empty({ text, inline }: { text: string; inline?: boolean }) {
  return <p className={`text-sm text-muted-foreground text-center py-10 ${inline ? '' : 'surface-card'}`}>{text}</p>;
}
