import { unstable_cache } from 'next/cache';
import { generateJson, researchWithSources, GeminiError } from './gemini';
import { auctionPhase, reportTtlMs, stripBoxLabel, todayIST, type AuctionSeason } from './auction';
import type { AuctionReport, AuctionTeam, PlayerRef } from './types';
import { buildPlayerIndex, getIplSquads, type PlayerIndex } from '@/lib/ipl-squads';
import { getAuctionStatus, getAuctionTeams, getTeamRoster, type FeedPlayer, type FeedTeam } from '@/lib/ipl-auction-feed';
import type { SquadMember } from './types';

// Builds and caches the AI auction report. One shared report per season for
// all visitors, regenerated on a phase-dependent TTL, so AI cost doesn't grow
// with traffic. Stale-while-revalidate: once a report exists, callers get it
// instantly while a fresh one builds in the background.
//
// Two steps: (1) a short, search-grounded research call that gathers only
// facts and their sources, then (2) an analysis call that writes the report
// from those notes. One big prompt made the model skip Search and answer from
// memory, which is why facts and analysis are split.

const RESEARCH_SYSTEM = `You are a cricket researcher. Use Google Search and report ONLY verified facts with numbers, as compact bullet notes grouped by team. Prefer the official IPL site, then ESPNcricinfo and Cricbuzz, then other major outlets; when sources disagree, use the most recent official figure and note the conflict. No opinions.`;

const SYSTEM = `You are the IPL auction analyst for Inningz, a cricket app whose fans range from experts to first-timers. You get RESEARCH NOTES gathered from the web today. Explain the auction so any fan understands who did well, who didn't, and why.

FACT RULES
- Purses, slots, retained/released/sold players and prices must come from the RESEARCH NOTES. If the notes don't have a number, use "" or null. Never guess a price or a signing.
- Prices in Indian format: "₹12.5 Cr", "₹75 L".

ANALYSIS RULES
- Think like a T20 strategist: balance of the playing XI, overseas combinations (max 4 in the XI), death bowling, spin for home conditions, Indian core, depth, Impact Player usage, value for money.
- Be specific and opinionated; name players. No filler, no hype words.
- Write so a casual fan learns something: briefly say WHY a gap matters (e.g. "no left-arm pacer means no angle at the death").
- All 10 franchises: CSK, MI, RCB, KKR, SRH, RR, DC, PBKS, LSG, GT.

PHASE
- pre: squads as retained. players = 2-4 realistic targets from the auction pool with the reason in "detail". grade = null. couldDoBetter = their biggest risk going in. topBuys = [], awards = []. powerRankings = strongest retained squads.
- live: players = buys so far with price in "detail". needs = what's still missing. couldDoBetter = what they've got wrong so far ("" if nothing). topBuys = costliest so far (max 6). awards = [] unless clear.
- post: players = key buys with price. grade = A+ to D. take = why that grade. couldDoBetter = what they should have done differently, concretely (who they should have bought or avoided, and why). powerRankings = strongest squads AFTER the auction. awards = 5 items with titles exactly: "Best value buy", "Biggest overpay", "Steal of the auction", "Smartest auction", "Most puzzling auction".

OUTPUT: ONLY one JSON object:
{"headline": string (max 10 words),
 "summary": string (2-3 sentences),
 "storylines": string[] (3-5 one-liners),
 "topBuys": [{"player": string, "team": code, "price": string}],
 "powerRankings": [{"code": code, "reason": string (one sentence)}] (all 10, strongest first),
 "awards": [{"title": string, "player": string, "team": code, "why": string}],
 "learn": [{"term": string, "explain": string}] (5-6 auction or cricket terms a new fan needs today, e.g. Purse, Right to Match, Overseas limit, Base price, Uncapped player, Impact Player; each in 1-2 plain sentences WITH an example from this auction),
 "teams": [{"code": code, "name": string, "purseLeft": string, "slotsLeft": number|null, "overseasSlotsLeft": number|null, "strength": number 0-100 (overall squad strength now), "strengths": string[] (2-3 short), "needs": string[] (2-4 short), "players": [{"name": string, "detail": string}], "grade": string|null, "take": string (1-2 sentences), "couldDoBetter": string (1-2 sentences)}]}`;

const TEAM_ORDER = ['CSK', 'MI', 'RCB', 'KKR', 'SRH', 'RR', 'DC', 'PBKS', 'LSG', 'GT'];

type Obj = Record<string, unknown>;
const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const strs = (v: unknown, n: number, max = 120) =>
  (Array.isArray(v) ? v : []).map((x) => str(x, max)).filter(Boolean).slice(0, n);
const code = (v: unknown) => str(v, 6).toUpperCase();

type Body = Omit<AuctionReport, 'phase' | 'season' | 'auctionDate' | 'venue' | 'sources' | 'generatedAt'>;

function clean(raw: Obj): Body {
  const teams: AuctionTeam[] = arr(raw.teams)
    .map((t) => {
      const s = num(t.strength);
      return {
        code: code(t.code),
        name: str(t.name, 60),
        purseLeft: str(t.purseLeft, 30),
        slotsLeft: num(t.slotsLeft),
        overseasSlotsLeft: num(t.overseasSlotsLeft),
        strength: s === null ? null : Math.max(0, Math.min(100, Math.round(s))),
        strengths: strs(t.strengths, 3, 80),
        needs: strs(t.needs, 4, 80),
        players: arr(t.players)
          .map((p) => ({ name: str(p.name, 60), detail: str(p.detail, 160) }))
          .filter((p) => p.name)
          .slice(0, 8),
        grade: str(t.grade, 3) || null,
        take: str(t.take, 400),
        couldDoBetter: stripBoxLabel(str(t.couldDoBetter, 400)),
      };
    })
    .filter((t, i, all) => TEAM_ORDER.includes(t.code) && all.findIndex((x) => x.code === t.code) === i)
    .sort((a, b) => TEAM_ORDER.indexOf(a.code) - TEAM_ORDER.indexOf(b.code));

  return {
    headline: str(raw.headline, 120),
    summary: str(raw.summary, 700),
    storylines: strs(raw.storylines, 5, 220),
    topBuys: arr(raw.topBuys)
      .map((b) => ({ player: str(b.player, 60), team: code(b.team), price: str(b.price, 20) }))
      .filter((b) => b.player)
      .slice(0, 6),
    powerRankings: arr(raw.powerRankings)
      .map((r) => ({ code: code(r.code), reason: str(r.reason, 240) }))
      .filter((r, i, all) => TEAM_ORDER.includes(r.code) && all.findIndex((x) => x.code === r.code) === i),
    awards: arr(raw.awards)
      .map((a) => ({ title: str(a.title, 40), player: str(a.player, 60), team: code(a.team), why: str(a.why, 300) }))
      .filter((a) => a.title && (a.player || a.team))
      .slice(0, 6),
    learn: arr(raw.learn)
      .map((l) => ({ term: str(l.term, 40), explain: str(l.explain, 400) }))
      .filter((l) => l.term && l.explain)
      .slice(0, 6),
    teams,
  };
}

async function build(season: AuctionSeason): Promise<AuctionReport> {
  const phase = auctionPhase(season);
  const prompt = `Today is ${todayIST()} (IST). The ${season.name} ${season.kind} auction is on ${season.date} in ${season.venue}. Current phase: ${phase}.
Produce the ${phase} report for all 10 teams.`;

  const research = await researchWithSources(
    RESEARCH_SYSTEM,
    `Today is ${todayIST()} (IST). Research the ${season.name} IPL ${season.kind} auction (${season.date}, ${season.venue}). For each of the 10 franchises (CSK, MI, RCB, KKR, SRH, RR, DC, PBKS, LSG, GT) find: purse remaining, total slots and overseas slots remaining, key retained players, key released players and trades${phase === 'pre' ? '' : ', every player bought at the auction with price'}. Also: auction pool size, marquee/notable players in the pool with base prices${phase === 'pre' ? '' : ', the costliest buys and notable unsold players'}, and any rule changes for this auction.`
  );
  if (!research.searched) console.warn('[ipl-auction] research step did not use Search; facts may be stale');
  if (research.text.length < 400) throw new GeminiError('AI could not find enough auction news. Try again shortly.');

  const data = await generateJson<Obj>(SYSTEM, `${prompt}

RESEARCH NOTES (from today's web search):
${research.text}`);
  const sources = research.sources;
  const body = clean(data);
  if (body.teams.length < 8) throw new GeminiError('AI could not put together the auction report. Try again shortly.');
  return { phase, season: season.name, auctionDate: season.date, venue: season.venue, sources, generatedAt: Date.now(), ...body };
}

// On globalThis so every route in this server process (report, chat) shares
// one copy, and a dev hot-reload does not throw away a 2-minute report.
const store = globalThis as unknown as { __iplAuction?: { cache: Map<string, AuctionReport>; inflight: Map<string, Promise<AuctionReport>> } };
store.__iplAuction ??= { cache: new Map(), inflight: new Map() };
const { cache, inflight } = store.__iplAuction;

function refresh(season: AuctionSeason): Promise<AuctionReport> {
  let p = inflight.get(season.slug);
  if (!p) {
    p = build(season)
      .then((r) => {
        cache.set(season.slug, r);
        return r;
      })
      .finally(() => inflight.delete(season.slug));
    inflight.set(season.slug, p);
  }
  return p;
}

/**
 * Returns the season's report. With a cached copy it answers instantly (and
 * revalidates in the background if stale); otherwise it waits for the first build.
 */
/**
 * The report shared by every server instance (Next.js data cache; on Vercel
 * it outlives a cold start). One AI build per period, for everyone: a stale
 * entry is served at once while Next.js rebuilds it in the background.
 */
function sharedReport(season: AuctionSeason): Promise<AuctionReport> {
  const phase = auctionPhase(season);
  return unstable_cache(() => refresh(season), ['ipl-auction-report-v1', season.slug, phase], {
    revalidate: Math.floor(reportTtlMs(phase) / 1000),
    tags: [`ipl-auction-${season.slug}`],
  })();
}

const isFresh = (r: AuctionReport, season: AuctionSeason) => {
  const phase = auctionPhase(season);
  return r.phase === phase && Date.now() - r.generatedAt < reportTtlMs(phase);
};

/** The AI report alone, without faces or live squads: the fastest thing to paint. */
export async function getAuctionReportCore(season: AuctionSeason): Promise<AuctionReport & { refreshing: boolean }> {
  let r = cache.get(season.slug);
  if (!r || !isFresh(r, season)) {
    try {
      r = await sharedReport(season);
      cache.set(season.slug, r);
    } catch (e) {
      // Shared cache unavailable or the build failed: fall back to what this instance has.
      if (!r) throw e;
      console.error('[ipl-auction] shared report failed', e);
    }
  }
  return { ...r, refreshing: !isFresh(r, season) };
}

/** The full report: AI analysis plus faces, live purses and squads. */
export async function getAuctionReport(season: AuctionSeason): Promise<AuctionReport & { refreshing: boolean }> {
  const { refreshing, ...core } = await getAuctionReportCore(season);
  return { ...(await withFaces(core, season)), refreshing };
}

/** The cached report if one exists; never starts a (slow) build. */
export function peekAuctionReport(season: AuctionSeason): AuctionReport | null {
  return cache.get(season.slug) ?? null;
}

// ─── Faces ───────────────────────────────────────────────────────────────────
// Attach real profile/face ids and each team's current squad. Done per request
// on top of the cached report (squads are cached separately), so newly
// announced signings show up without regenerating the AI report.

function ref(index: PlayerIndex, name: string): PlayerRef {
  const p = index(name);
  return p ? { profileId: p.id, imageId: p.imageId, role: p.role } : {};
}

async function withFaces(report: AuctionReport, season: AuctionSeason): Promise<AuctionReport> {
  const [current, ...past] = await Promise.all([
    getIplSquads(season.series.id, season.series.slug),
    ...(season.pastSeries ?? []).map((s) => getIplSquads(s.id, s.slug)),
  ]);
  if (![current, ...past].some((s) => Object.keys(s).length)) return report;
  // Newest season first, so a player's latest photo wins.
  const index = buildPlayerIndex(current, ...past);
  const live = await liveTeams(season, report.teams.map((t) => t.code));
  return {
    ...report,
    liveBidding: live.state === 'live',
    topBuys: report.topBuys.map((b) => ({ ...b, ...ref(index, b.player) })),
    awards: report.awards.map((a) => ({ ...a, ...ref(index, a.player) })),
    teams: report.teams.map((t) => {
      const feed = live.teams.get(t.code);
      const roster = live.rosters.get(t.code);
      const squad: SquadMember[] = roster?.length
        ? roster.map((p) => ({ id: p.id, name: p.name, role: feedRole(p.role), imageId: p.imageId, overseas: p.overseas, price: p.price, isNew: p.status === 'sold' || p.status === 'rtm' }))
        : current[t.code] ?? [];
      return {
        ...t,
        // Money and slots come from the live tracker, so they move with every
        // sale; the AI's read (take, grade, strengths) stays as generated.
        ...(feed && {
          purseLeft: feed.purseLeft,
          slotsLeft: Math.max(0, feed.maxPlayers - feed.playersBought),
          ...(roster?.length && { overseasSlotsLeft: Math.max(0, feed.overseasMax - roster.filter((p) => p.overseas).length) }),
        }),
        squad,
        players: t.players.map((p) => ({ ...p, ...ref(index, p.name) })),
      };
    }),
  };
}

/** Tracker roles ("Batter", "Allrounder") in the squad API's words, so squad grouping keeps working. */
function feedRole(role: string): string {
  return role === 'Batter' ? 'Batsman' : role === 'WK-Batter' ? 'WK-Batsman' : role === 'Allrounder' ? 'Batting Allrounder' : role;
}

async function liveTeams(season: AuctionSeason, codes: string[]) {
  const status = await getAuctionStatus(season.slug);
  const [teams, ...rosters] = await Promise.all([
    getAuctionTeams(season.slug, status.state),
    ...codes.map((c) => getTeamRoster(season.slug, c, status.state)),
  ]);
  return {
    state: status.state,
    teams: new Map<string, FeedTeam>(teams.map((t) => [t.code, t])),
    rosters: new Map<string, FeedPlayer[]>(codes.map((c, i) => [c, rosters[i]])),
  };
}
