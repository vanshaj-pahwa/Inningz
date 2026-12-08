// Live IPL auction data from the upstream auction tracker: auction state,
// sold/retained/traded players, the unsold pool and each team's purse.
// Server-only. Every call is cached briefly and never throws.

import { upstreamUrl } from '@/lib/upstream';

const UA = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
};

export type AuctionState = 'upcoming' | 'live' | 'end';

export type FeedPlayer = {
  id: string;
  name: string;
  role: string;
  country: string;
  overseas: boolean;
  capped: boolean;
  imageId: number | null;
  team: string | null;
  basePrice: string | null;
  price: string | null;
  status: string;
  remark: string | null;
  label: string | null;
  updatedAt: number;
};

export type FeedTeam = {
  code: string;
  name: string;
  purseLeft: string;
  purseStart: string;
  spent: string;
  playersBought: number;
  maxPlayers: number;
  overseasMax: number;
  imageId: number | null;
};

export type FeedStatus = { state: AuctionState; status: string; title: string };

export const TEAM_IDS: Record<string, number> = {
  CSK: 58, RCB: 59, DC: 61, MI: 62, KKR: 63, RR: 64, PBKS: 65, SRH: 255, LSG: 966, GT: 971,
};

export const COUNTRY_IDS: Record<string, number> = {
  India: 2, Pakistan: 3, Australia: 4, 'Sri Lanka': 5, Bangladesh: 6, England: 9, 'West Indies': 10,
  'South Africa': 11, Zimbabwe: 12, 'New Zealand': 13, Afghanistan: 96, Ireland: 27,
};

export const SORTS = {
  recent: ['apl.status_updated_at', 'DESC'],
  priceDesc: ['apl.auction_price_native', 'DESC'],
  priceAsc: ['apl.auction_price_native', 'ASC'],
  baseDesc: ['apl.base_price_native', 'DESC'],
} as const;
export type SortKey = keyof typeof SORTS;

export type PlayerFilters = {
  team?: string;
  status?: string;
  role?: string;
  cap?: string;
  country?: string;
  sort?: SortKey;
};

const store = globalThis as unknown as { __iplAuctionFeed?: Map<string, { at: number; data: Promise<unknown> }> };
const cache = (store.__iplAuctionFeed ??= new Map());

async function getJson<T>(path: string, ttlMs: number): Promise<T | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as Promise<T | null>;
  const data = (async () => {
    try {
      const res = await fetch(upstreamUrl(path), { headers: UA, cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      if (res.status !== 200) return null;
      return (await res.json()) as T;
    } catch (e) {
      console.warn('[auction-feed]', path, (e as Error).message);
      return null;
    }
  })();
  cache.set(path, { at: Date.now(), data });
  if (cache.size > 400) cache.delete(cache.keys().next().value!);
  return data;
}

const ttl = (state?: AuctionState) => (state === 'live' ? 12_000 : state === 'end' ? 30 * 60_000 : 5 * 60_000);

type RawPlayer = {
  playerId: number; playerName: string; role?: string; country?: string; isPlayerOverseas?: boolean;
  cappedStatus?: string; playerImageId?: number; playsForTeam?: string; basePrice?: string; auctionPrice?: string;
  auctionStatus?: string; auctionRemarks?: string; editorPickLabel?: string; isEditorPick?: boolean; updatedTime?: string;
};

const price = (s?: string) => (s && s !== '--' ? s : null);

function toPlayer(p: RawPlayer): FeedPlayer {
  return {
    id: String(p.playerId),
    name: p.playerName,
    role: p.role ?? '',
    country: p.country ?? '',
    overseas: !!p.isPlayerOverseas || (!!p.country && p.country !== 'India'),
    capped: (p.cappedStatus ?? '').toUpperCase() === 'CAPPED',
    imageId: p.playerImageId ?? null,
    team: p.playsForTeam || null,
    basePrice: price(p.basePrice),
    price: price(p.auctionPrice),
    status: (p.auctionStatus ?? '').toLowerCase(),
    remark: p.auctionRemarks || null,
    label: p.editorPickLabel || (p.isEditorPick ? 'Top pick' : null),
    updatedAt: Number(p.updatedTime) || 0,
  };
}

function toState(s?: string): AuctionState {
  return s === 'upcoming' ? 'upcoming' : s === 'end' ? 'end' : 'live';
}

/** Whether the auction has started, plus the tracker's status line and featured buys. */
export async function getAuctionStatus(year: string): Promise<FeedStatus & { featured: FeedPlayer[] }> {
  const j = await getJson<{ state?: string; currentStatus?: string; auctionTitle?: string; editorsPickPlayersList?: RawPlayer[] }>(
    `/api/ipl-auction/live/INR/ipl/${year}`,
    12_000
  );
  return {
    state: j ? toState(j.state) : 'upcoming',
    status: j?.currentStatus || 'Auction not started yet',
    title: j?.auctionTitle || `IPL Auction ${year}`,
    featured: (j?.editorsPickPlayersList ?? []).map(toPlayer),
  };
}

/** Results (sold, retained, traded, unsold) or the pool still to go under the hammer, 20 a page. */
export async function getAuctionPlayers(
  year: string,
  view: 'results' | 'pool',
  page: number,
  f: PlayerFilters,
  state?: AuctionState
): Promise<{ players: FeedPlayer[]; hasMore: boolean }> {
  const [sortField, sortDir] = SORTS[f.sort ?? (view === 'pool' ? 'baseDesc' : 'recent')];
  const parts = [
    view === 'pool' ? 'upcomingNew' : 'completedNew',
    Math.max(1, page),
    'INR',
    (f.country && COUNTRY_IDS[f.country]) || 0,
    f.cap || 0,
    f.role || 0,
    f.status || 0,
    (f.team && TEAM_IDS[f.team]) || 0,
    sortField,
    sortDir,
    'ipl',
    year,
  ];
  const j = await getJson<{ auctionPlayersList?: RawPlayer[] }>(`/api/ipl-auction/${parts.join('/')}`, ttl(state));
  const list = (j?.auctionPlayersList ?? []).map(toPlayer);
  return { players: list, hasMore: list.length >= 20 };
}

/** Each franchise's purse and squad count, richest first. */
export async function getAuctionTeams(year: string, state?: AuctionState): Promise<FeedTeam[]> {
  const j = await getJson<{ auctionTeamsList?: Record<string, unknown>[] }>(
    `/api/ipl-auction/teams/INR/purse_remaining/DESC/ipl/${year}`,
    ttl(state)
  );
  return (j?.auctionTeamsList ?? []).map((t) => ({
    code: String(t.teamName ?? ''),
    name: String(t.teamFullName ?? t.teamName ?? ''),
    purseLeft: price(t.purseRemaining as string) ?? '—',
    purseStart: String(t.purseAtStart ?? '—'),
    spent: price(t.auctionSpend as string) ?? '—',
    playersBought: Number(t.playersBought) || 0,
    maxPlayers: Number(t.maxPlayers) || 25,
    overseasMax: Number(t.maxOverseasPlayers) || 8,
    imageId: (t.teamImageId as number) ?? null,
  }));
}

const ON_SQUAD = new Set(['sold', 'retained', 'traded', 'rtm', 'drafted', 'replacement', 'wild card']);

/** A team's squad as the tracker has it right now: retained + traded in + bought. */
export async function getTeamRoster(year: string, code: string, state?: AuctionState): Promise<FeedPlayer[]> {
  const out: FeedPlayer[] = [];
  for (let page = 1; page <= 3; page++) {
    const { players, hasMore } = await getAuctionPlayers(year, 'results', page, { team: code, sort: 'priceDesc' }, state);
    out.push(...players);
    if (!hasMore) break;
  }
  const seen = new Set<string>();
  return out.filter((p) => p.team === code && ON_SQUAD.has(p.status) && !seen.has(p.id) && seen.add(p.id));
}
