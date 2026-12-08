import { getAuctionSeason } from '@/lib/ai/auction';
import {
  getAuctionPlayers, getAuctionStatus, getAuctionTeams, SORTS, TEAM_IDS, COUNTRY_IDS, type SortKey,
} from '@/lib/ipl-auction-feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROLES = ['Batter', 'Bowler', 'Allrounder', 'WK-Batter'];
const STATUSES = ['Sold', 'Unsold', 'Retained', 'RTM', 'Traded'];
const CAPS = ['Capped', 'Uncapped'];

const pick = (v: string | null, allowed: string[]) => (v && allowed.includes(v) ? v : undefined);

/**
 * Live auction tracker data. No AI involved: straight from the upstream feed.
 * ?view=status|results|pool|teams&page=1&team=CSK&status=Sold&role=Bowler&cap=Capped&country=England&sort=priceDesc
 */
export async function GET(request: Request, { params }: { params: Promise<{ season: string }> }) {
  const { season: slug } = await params;
  const season = getAuctionSeason(slug);
  if (!season) return Response.json({ error: 'Unknown auction season.' }, { status: 404 });

  const q = new URL(request.url).searchParams;
  const view = q.get('view') ?? 'status';
  const status = await getAuctionStatus(season.slug);
  // Live bidding changes every few seconds; finished auctions never change.
  const maxAge = status.state === 'live' ? 10 : status.state === 'end' ? 1800 : 300;
  const headers = { 'Cache-Control': `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 6}` };

  if (view === 'teams') {
    return Response.json({ ...status, teams: await getAuctionTeams(season.slug, status.state) }, { headers });
  }
  if (view === 'results' || view === 'pool') {
    const page = Math.min(50, Math.max(1, Number(q.get('page')) || 1));
    const sort = q.get('sort');
    const data = await getAuctionPlayers(season.slug, view, page, {
      team: pick(q.get('team'), Object.keys(TEAM_IDS)),
      status: view === 'results' ? pick(q.get('status'), STATUSES) : undefined,
      role: pick(q.get('role'), ROLES),
      cap: pick(q.get('cap'), CAPS),
      country: pick(q.get('country'), Object.keys(COUNTRY_IDS)),
      sort: sort && sort in SORTS ? (sort as SortKey) : undefined,
    }, status.state);
    return Response.json({ ...status, ...data }, { headers });
  }
  return Response.json(status, { headers });
}
