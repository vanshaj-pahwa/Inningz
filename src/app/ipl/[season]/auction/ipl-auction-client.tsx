'use client';

import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, ArrowUpRight, ChevronDown } from 'lucide-react';
import type { AuctionReport, AuctionTeam } from '@/lib/ai/types';
import { daysUntilAuction, stripBoxLabel, type AuctionSeason } from '@/lib/ai/auction';
import AuctionChat from './auction-chat';
import AuctionTracker from './auction-tracker';
import { MostWanted, PlayerFace, SquadGrid, SquadStack, mostWanted } from './auction-visuals';
import { IPL_TEAMS, iplTeamColor } from '@/lib/ipl-teams';
import { Skeleton } from '@/components/ui/skeleton';
import { ThemeToggle } from '@/components/theme-toggle';

const LIVE_REFRESH_MS = 3 * 60 * 1000;

type ReportResponse = AuctionReport & { refreshing?: boolean; error?: string };

function timeAgo(ts: number): string {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} hr ago` : `${Math.round(h / 24)} d ago`;
}

// ─── Building blocks ─────────────────────────────────────────────────────────

/** Section header in the same voice as the match Report tab. */
function Section({ id, kicker, title, dek, children }: { id: string; kicker?: string; title: string; dek?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 py-8 md:py-12 border-t border-border/50 first:border-t-0">
      <header className="mb-5 md:mb-7">
        {kicker && <p className="text-[10px] md:text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground mb-1.5">{kicker}</p>}
        <h2 id={`${id}-title`} className="font-display text-2xl md:text-3xl tracking-tight text-foreground">{title}</h2>
        {dek && <p className="text-xs md:text-sm text-muted-foreground mt-1 max-w-2xl">{dek}</p>}
      </header>
      {children}
    </section>
  );
}

function TeamMark({ code, size = 'md' }: { code: string; size?: 'sm' | 'md' }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-md font-bold text-white shrink-0 ring-1 ring-inset ring-white/10 tracking-wide ${
        size === 'sm' ? 'h-6 min-w-9 px-1.5 text-[10px]' : 'h-9 min-w-12 px-2 text-xs'
      }`}
      style={{ background: iplTeamColor(code) }}
    >
      {code}
    </span>
  );
}

function Grade({ grade, size = 'md' }: { grade: string; size?: 'sm' | 'md' }) {
  const l = grade[0]?.toUpperCase();
  const tone = l === 'A' ? 'text-emerald-500' : l === 'B' ? 'text-sky-500' : l === 'C' ? 'text-amber-500' : 'text-red-500';
  return (
    <span className={`font-display tabular-nums ${tone} ${size === 'sm' ? 'text-lg' : 'text-3xl'} leading-none`} title="Auction grade">
      {grade}
    </span>
  );
}

function Ribbon() {
  return (
    <div aria-hidden className="flex h-[3px] rounded-full overflow-hidden">
      {IPL_TEAMS.map((t) => <span key={t.code} className="flex-1" style={{ background: t.color }} />)}
    </div>
  );
}

// ─── Team report card ────────────────────────────────────────────────────────

function TeamCard({ team, phase }: { team: AuctionTeam; phase: AuctionReport['phase'] }) {
  const [open, setOpen] = useState(false);
  const playersLabel = phase === 'pre' ? 'Likely targets' : 'Key buys';
  const betterLabel = phase === 'pre' ? 'Biggest risk' : 'Could have done better';

  return (
    <article className="surface-card overflow-hidden flex flex-col">
      <div className="h-[3px]" style={{ background: iplTeamColor(team.code) }} />
      <div className="p-4 md:p-5 flex flex-col gap-4 flex-1">
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <TeamMark code={team.code} />
            <div className="min-w-0">
              <h3 className="font-semibold leading-tight text-foreground">{team.name || team.code}</h3>
              {team.squad && team.squad.length > 0 && <div className="mt-1.5"><SquadStack squad={team.squad} onOpen={() => setOpen(true)} /></div>}
            </div>
          </div>
          {team.grade && <Grade grade={team.grade} />}
        </header>

        {/* Ledger row */}
        <dl className="grid grid-cols-4 border-y border-border/60 divide-x divide-border/60 -mx-4 md:-mx-5">
          {[
            ['Purse', team.purseLeft || '—'],
            ['Slots', team.slotsLeft ?? '—'],
            ['Overseas', team.overseasSlotsLeft ?? '—'],
            ['Strength', team.strength ?? '—'],
          ].map(([k, v]) => (
            <div key={k as string} className="px-2 py-2.5 text-center">
              <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">{k}</dt>
              <dd className="text-sm font-semibold tabular-nums text-foreground mt-0.5">{v}</dd>
            </div>
          ))}
        </dl>

        {team.take && <p className={`text-sm text-foreground/80 leading-relaxed ${open ? '' : 'line-clamp-3'}`}>{team.take}</p>}

        {/* Targets / buys up front, as faces: the quickest read on a team's plan */}
        {!open && team.players.length > 0 && (
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-2">{playersLabel}</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-2">
              {team.players.slice(0, 4).map((p) => (
                <li key={p.name} className="flex items-center gap-2 min-w-0">
                  <PlayerFace name={p.name} imageId={p.imageId} profileId={p.profileId} size="sm" />
                  <span className="text-[13px] font-medium text-foreground leading-tight">{p.name}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 text-[13px]">
          {team.strengths.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">Strengths</p>
              <ul className="space-y-1.5">
                {team.strengths.map((s) => (
                  <li key={s} className="flex gap-2 text-foreground/80 leading-snug">
                    <span className="mt-[7px] h-1 w-1 rounded-full bg-emerald-500 shrink-0" />{s}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {team.needs.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">Gaps</p>
              <ul className="space-y-1.5">
                {team.needs.map((s) => (
                  <li key={s} className="flex gap-2 text-foreground/80 leading-snug">
                    <span className="mt-[7px] h-1 w-1 rounded-full bg-amber-500 shrink-0" />{s}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {open && (
          <div className="flex flex-col gap-4 border-t border-border/60 pt-4">
            {team.players.length > 0 && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-2">Why these {phase === 'pre' ? 'targets' : 'buys'}</p>
                <ul className="divide-y divide-border/50">
                  {team.players.map((p) => (
                    <li key={p.name} className="py-2.5 flex gap-3 text-[13px] leading-snug">
                      <PlayerFace name={p.name} imageId={p.imageId} profileId={p.profileId} size="sm" />
                      <span className="min-w-0">
                        <span className="font-semibold text-foreground">{p.name}</span>
                        {p.detail && <span className="block text-muted-foreground mt-0.5">{p.detail}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {team.couldDoBetter && (
              <div className="border-l-2 border-amber-500/70 pl-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-600 dark:text-amber-500 mb-1">{betterLabel}</p>
                <p className="text-[13px] text-foreground/80 leading-relaxed">{stripBoxLabel(team.couldDoBetter)}</p>
              </div>
            )}
            {team.squad && team.squad.length > 0 && (
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-2">
                  Current squad · {team.squad.length}
                </p>
                <SquadGrid squad={team.squad} />
              </div>
            )}
          </div>
        )}

        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="mt-auto -mx-4 md:-mx-5 -mb-4 md:-mb-5 px-4 md:px-5 py-3 border-t border-border/60 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors inline-flex items-center justify-between"
        >
          {open ? 'Show less' : `Full verdict${team.squad?.length ? ' and squad' : ''}`}
          <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
    </article>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

function Masthead() {
  return (
    <header className="sticky top-0 z-50 w-full glass-nav">
      <div className="max-w-7xl mx-auto px-4 md:px-6 flex items-center justify-between h-14 md:h-16">
        <div className="flex items-center gap-2">
          <Link href="/" aria-label="Back to home" className="inline-flex items-center justify-center h-9 w-9 rounded-xl hover:bg-muted transition-colors">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <Link href="/" aria-label="Inningz home">
            <Image src="/logo-full-transparent.png" alt="Inningz" width={400} height={120} priority className="hidden dark:block h-9 md:h-11 w-auto" />
            <Image src="/logo-full-dark.png" alt="Inningz" width={400} height={120} priority className="block dark:hidden h-9 md:h-11 w-auto" />
          </Link>
        </div>
        <ThemeToggle />
      </div>
    </header>
  );
}

function LoadingState() {
  return (
    <div className="space-y-8" aria-busy="true">
      <p className="text-sm text-muted-foreground">
        Inningz AI is reading the latest auction news and sizing up all ten squads. Use the live tracker above meanwhile; this fills in on its own.
      </p>
      <div className="flex gap-3 overflow-hidden">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-44 w-56 shrink-0 rounded-2xl" />)}
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-64 rounded-2xl" />)}
      </div>
    </div>
  );
}

export default function IplAuctionClient({ season }: { season: AuctionSeason }) {
  return (
    <div className="min-h-screen">
      <Masthead />
      <main className="max-w-6xl mx-auto px-4 md:px-6 pt-8 md:pt-12">
        <IplAuction season={season} />
      </main>
    </div>
  );
}

function IplAuction({ season }: { season: AuctionSeason }) {
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [error, setError] = useState('');
  const [teamFilter, setTeamFilter] = useState<string | null>(null);

  // Once the full report (faces, live squads) is in, a late lite answer must not replace it.
  const fullRef = useRef(false);

  const load = useCallback(async (full = true) => {
    try {
      const res = await fetch(`/api/ai/ipl/${season.slug}/auction${full ? '' : '?faces=0'}`);
      const json: ReportResponse = await res.json();
      if (!res.ok || json.error) throw new Error(json.error || 'AI is unavailable right now.');
      if (!full && fullRef.current) return;
      if (full) fullRef.current = true;
      setReport(json);
      setError('');
    } catch (e) {
      // A failed lite request is fine as long as the full one lands.
      if (full || !fullRef.current) setError((e as Error).message);
    }
  }, [season.slug]);

  // Paint in layers: the page shell and live tracker render at once; the AI
  // text (lite) lands next, then faces and live squads (full). Both start
  // together, and the slow first AI build of a season never blocks the page.
  useEffect(() => { load(false); load(true); }, [load]);

  // While bidding is live (or a fresh report is building), poll, but only
  // while the browser tab is actually visible.
  useEffect(() => {
    if (!report) return;
    if (!(report.phase === 'live' || report.liveBidding || report.refreshing)) return;
    // Squads and purses are live data, so poll fast while bidding is on.
    const every = report.liveBidding ? 20_000 : report.refreshing ? 30_000 : LIVE_REFRESH_MS;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, every);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [report, load]);

  const auctionDate = new Date(`${season.date}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const days = daysUntilAuction(season);

  const kicker = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] md:text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
      <span>{season.name} · Player auction</span>
      <span aria-hidden className="hidden sm:inline text-border">|</span>
      <span>{auctionDate} · {season.venue}</span>
      {report && (
        <>
          <span aria-hidden className="hidden sm:inline text-border">|</span>
          {report.phase === 'live' ? (
            <span className="inline-flex items-center gap-1.5 text-red-500"><span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />Live</span>
          ) : report.phase === 'pre' ? (
            <span className="text-foreground">{days === 0 ? 'Today' : `${days} day${days === 1 ? '' : 's'} to go`}</span>
          ) : (
            <span className="text-foreground">Completed</span>
          )}
        </>
      )}
    </div>
  );

  // Live tracker: real bids from the auction feed, no AI, so it never waits for the report.
  const tracker = (
    <Section id="tracker" kicker="Auction tracker" title={report?.phase === 'post' ? 'Every sale' : 'Live bids and sold players'} dek="Filter by team, role, status or country. Tap a player for their profile.">
      <AuctionTracker
        slug={season.slug}
        venue={season.venue}
        dateLabel={new Date(`${season.date}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}
      />
    </Section>
  );

  if (!report) {
    return (
      <article>
        <header className="pb-8 md:pb-12">
          {kicker}
          <h1 className="font-display text-3xl md:text-[52px] md:leading-[1.05] tracking-tight mt-4 max-w-4xl text-foreground">{season.name} Auction</h1>
          {!error && (
            <div className="mt-5 space-y-2.5 max-w-3xl" aria-busy="true">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          )}
          <div className="mt-6"><Ribbon /></div>
        </header>
        {tracker}
        <Section id="analysis" kicker="Inningz AI" title="Team analysis">
          {error ? (
            <div className="surface-card p-6">
              <p className="text-sm text-muted-foreground">{error}</p>
              <button onClick={() => { setError(''); load(false); load(true); }} className="mt-4 px-4 py-2 rounded-xl border border-border text-sm font-medium hover:bg-muted">Try again</button>
            </div>
          ) : <LoadingState />}
        </Section>
      </article>
    );
  }

  const ranked = report.powerRankings
    .map((r) => ({ ...r, team: report.teams.find((t) => t.code === r.code) }))
    .filter((r): r is typeof r & { team: AuctionTeam } => !!r.team);
  const teams = teamFilter ? report.teams.filter((t) => t.code === teamFilter) : report.teams;
  const wanted = mostWanted(report.teams);

  return (
    <article>
      {/* Lede */}
      <header className="pb-8 md:pb-12">
        {kicker}
        <h1 className="font-display text-3xl md:text-[52px] md:leading-[1.05] tracking-tight mt-4 max-w-4xl text-foreground">
          {report.headline}
        </h1>
        <p className="text-base md:text-lg text-muted-foreground mt-4 max-w-3xl leading-relaxed">{report.summary}</p>
        <p className="mt-5 text-xs text-muted-foreground">
          Analysis by Inningz AI · Updated {timeAgo(report.generatedAt)}{report.refreshing ? ' · refreshing' : ''}
        </p>
        <div className="mt-6"><Ribbon /></div>
      </header>

      {tracker}

      {/* Players first: faces are the quickest way into the story */}
      {report.topBuys.length > 0 ? (
        <Section id="top-buys" kicker="The money" title={report.phase === 'post' ? 'Costliest buys' : 'Costliest so far'}>
          <ol className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {report.topBuys.map((b, i) => (
              <li key={b.player} className="surface-card flex items-center gap-3 p-3">
                <span className="w-5 font-display text-lg text-muted-foreground tabular-nums">{i + 1}</span>
                <PlayerFace name={b.player} imageId={b.imageId} profileId={b.profileId} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold truncate text-foreground">{b.player}</span>
                  <span className="mt-1 flex items-center gap-1.5"><TeamMark code={b.team} size="sm" /></span>
                </span>
                <span className="font-display text-xl tabular-nums text-foreground">{b.price}</span>
              </li>
            ))}
          </ol>
        </Section>
      ) : wanted.length > 0 ? (
        <Section id="most-wanted" kicker="Most wanted" title="The names everyone is chasing" dek="Players several franchises need, and who is likely to bid. Tap a face for the full profile.">
          <MostWanted players={wanted} />
        </Section>
      ) : null}


      {/* Power rankings */}
      {ranked.length > 0 && (
        <Section
          id="power-rankings"
          kicker="Power rankings"
          title={report.phase === 'post' ? 'Strongest squads after the auction' : report.phase === 'live' ? 'Strongest squads as it stands' : 'Strongest squads going in'}
          dek="Strength is an overall 0–100 read of each squad's playing XI, balance and depth."
        >
          <div className="surface-card overflow-hidden">
            <ol className="divide-y divide-border/60">
              {ranked.map((r, i) => (
                <li key={r.code}>
                  <button
                    onClick={() => {
                      setTeamFilter(r.code);
                      document.getElementById('teams')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="w-full grid grid-cols-[2rem_auto_1fr_auto] items-center gap-3 md:gap-4 px-3 md:px-5 py-3.5 text-left hover:bg-muted/30 transition-colors"
                  >
                    <span className={`font-display text-xl tabular-nums ${i < 3 ? 'text-foreground' : 'text-muted-foreground'}`}>{i + 1}</span>
                    <TeamMark code={r.code} size="sm" />
                    <span className="text-[13px] md:text-sm text-foreground/80 leading-snug">{r.reason}</span>
                    <span className="flex items-center gap-3 pl-2">
                      {r.team.strength !== null && (
                        <span className="hidden md:flex items-center gap-2 w-28">
                          <span className="h-1 flex-1 rounded-full bg-muted overflow-hidden">
                            <span className="block h-full rounded-full bg-foreground/70" style={{ width: `${r.team.strength}%` }} />
                          </span>
                          <span className="text-xs tabular-nums text-muted-foreground w-6 text-right">{r.team.strength}</span>
                        </span>
                      )}
                      {r.team.grade && <Grade grade={r.team.grade} size="sm" />}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </Section>
      )}

      {/* Awards */}
      {report.awards.length > 0 && (
        <Section id="awards" kicker="The verdict" title="Auction awards" dek="The best and worst calls of the auction.">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-px bg-border/60 surface-card overflow-hidden">
            {report.awards.map((a) => (
              <div key={a.title} className="bg-card p-4 md:p-5">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{a.title}</p>
                <div className="flex items-center gap-2 mt-2.5">
                  {a.player && <PlayerFace name={a.player} imageId={a.imageId} profileId={a.profileId} size="md" />}
                  <span className="min-w-0">
                    <span className="block font-display text-lg leading-tight text-foreground">{a.player || a.team}</span>
                    {a.team && <span className="mt-1 inline-flex"><TeamMark code={a.team} size="sm" /></span>}
                  </span>
                </div>
                <p className="text-[13px] text-muted-foreground mt-2 leading-relaxed">{a.why}</p>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Team report cards */}
      <Section
        id="teams"
        kicker="Team by team"
        title={report.phase === 'post' ? 'Report cards' : 'All ten squads'}
        dek={report.phase === 'pre' ? 'Purse, gaps, likely targets and the biggest risk for each side.' : 'Buys, grade, and what each side could have done better.'}
      >
        <div className="flex gap-1 overflow-x-auto no-scrollbar mb-5 border-b border-border/60" role="tablist" aria-label="Filter by team">
          {[{ code: null as string | null, label: 'All' }, ...report.teams.map((t) => ({ code: t.code as string | null, label: t.code }))].map((t) => {
            const active = teamFilter === t.code;
            return (
              <button
                key={t.label}
                role="tab"
                aria-selected={active}
                onClick={() => setTeamFilter(t.code)}
                className={`shrink-0 px-3 py-2 -mb-px border-b-2 text-xs font-semibold tracking-wide transition-colors ${
                  active ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {teams.map((t) => <TeamCard key={t.code} team={t} phase={report.phase} />)}
        </div>
      </Section>

      {/* Talking points */}
      {report.storylines.length > 0 && (
        <Section id="storylines" kicker="Talking points" title="What to watch for">
          <ol className="grid md:grid-cols-2 gap-x-12 gap-y-4">
            {report.storylines.map((st, i) => (
              <li key={i} className="grid grid-cols-[2rem_1fr] gap-2">
                <span className="font-display text-xl text-muted-foreground tabular-nums leading-snug">{String(i + 1).padStart(2, '0')}</span>
                <span className="text-[14px] text-foreground/85 leading-relaxed">{st}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {/* Explainers */}
      {report.learn.length > 0 && (
        <Section id="explained" kicker="Auction 101" title="The auction, explained" dek="The terms you will hear on auction day, with examples from this one.">
          <dl className="grid md:grid-cols-2 gap-x-12 border-t border-border/60">
            {report.learn.map((l) => (
              <div key={l.term} className="py-4 border-b border-border/60">
                <dt className="font-semibold text-sm text-foreground">{l.term}</dt>
                <dd className="text-[13px] text-muted-foreground mt-1 leading-relaxed">{l.explain}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      <AuctionChat slug={season.slug} seasonName={season.name} report={report} />

      <footer className="-mt-3 md:-mt-5 pb-2 text-[11px] text-muted-foreground space-y-2">
        <p>
          This analysis is generated by AI from the latest published reports. Figures can lag or differ between outlets; the official IPL announcement is final.
        </p>
        {report.sources.length > 0 && (
          <p>
            Sources:{' '}
            {report.sources.map((s, i) => (
              <Fragment key={s.url}>
                {i > 0 && ', '}
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground">
                  {s.title}<ArrowUpRight className="w-3 h-3" />
                </a>
              </Fragment>
            ))}
          </p>
        )}
      </footer>
    </article>
  );
}
