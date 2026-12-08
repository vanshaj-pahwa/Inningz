import type { AuctionPhase } from './types';

// IPL auction calendar. Add a season here and its page, API and sitemap entry
// all exist automatically: /ipl/<slug>/auction (and /ipl-auction redirects to the current one).
export type AuctionSeason = {
  slug: string;
  /** Display name, e.g. "IPL 2027". */
  name: string;
  /** Auction day, YYYY-MM-DD in IST. */
  date: string;
  /** Number of bidding days (mega auctions run two). */
  days: number;
  venue: string;
  kind: 'mini' | 'mega';
  /** Upstream series for this season's squads. */
  series: { id: string; slug: string };
  /** Earlier seasons, newest first: faces for released and returning players. */
  pastSeries?: { id: string; slug: string }[];
};

export const AUCTION_SEASONS: Record<string, AuctionSeason> = {
  '2027': {
    slug: '2027', name: 'IPL 2027', date: '2026-12-16', days: 1, venue: 'Goa', kind: 'mini',
    series: { id: '9249', slug: 'indian-premier-league-2027' },
    pastSeries: [
      { id: '9241', slug: 'indian-premier-league-2026' },
      { id: '9237', slug: 'indian-premier-league-2025' },
      { id: '7607', slug: 'indian-premier-league-2024' },
      { id: '5945', slug: 'indian-premier-league-2023' },
    ],
  },
};

/** The season the home-page card points at. */
export const CURRENT_AUCTION_SEASON = '2027';

export function getAuctionSeason(slug: string): AuctionSeason | null {
  return Object.prototype.hasOwnProperty.call(AUCTION_SEASONS, slug) ? AUCTION_SEASONS[slug] : null;
}

export const auctionHref = (slug: string) => `/ipl/${slug}/auction`;

/** Today's date in IST as YYYY-MM-DD. */
export function todayIST(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00+05:30`);
  d.setDate(d.getDate() + n);
  return todayIST(d);
}

export function auctionPhase(season: AuctionSeason, now = new Date()): AuctionPhase {
  const today = todayIST(now);
  if (today < season.date) return 'pre';
  // Bidding often runs past midnight, so the day after the last session still counts as live.
  return today <= addDays(season.date, season.days) ? 'live' : 'post';
}

/** Whole days until the auction starts (0 on the day). */
export function daysUntilAuction(season: AuctionSeason, now = new Date()): number {
  const a = new Date(`${season.date}T00:00:00+05:30`).getTime();
  const b = new Date(`${todayIST(now)}T00:00:00+05:30`).getTime();
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

/** How long a generated report stays fresh, by phase. */
export function reportTtlMs(phase: AuctionPhase): number {
  // Before the auction the news barely moves, so one report a day is enough.
  return phase === 'live' ? 20 * 60 * 1000 : phase === 'pre' ? 12 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
}

/**
 * The UI labels the "biggest risk / could have done better" box itself, so
 * drop a label the model repeated: "Biggest risk going in: X" -> "X".
 */
export function stripBoxLabel(text: string): string {
  const out = text.replace(/^(?:biggest risk|could have done better)[^:.]{0,24}[:\-–]\s*/i, '');
  return out.charAt(0).toUpperCase() + out.slice(1);
}
