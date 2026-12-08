// Shared between the AI API routes and the client components that render them.

export type TurningPoint = {
  innings: number;
  over: number;
  /** Team the moment favoured. */
  team: string;
  /** That team's win % before and after the moment, when win-probability data exists. */
  before: number | null;
  after: number | null;
  headline: string;
  story: string;
  keyPlayer: string;
};

export type AuctionPhase = 'pre' | 'live' | 'post';

/** Player identity resolved from real squads, so the UI can show a face and open the profile. */
export type PlayerRef = { profileId?: string; imageId?: number | null; role?: string };

export type SquadMember = {
  id: string;
  name: string;
  role: string;
  imageId: number | null;
  overseas?: boolean;
  /** Price paid, e.g. "₹14.2 Cr", when known. */
  price?: string | null;
  /** True for a player bought at this auction (sold / RTM), not retained or traded in. */
  isNew?: boolean;
};

export type AuctionTeam = {
  /** Short code, e.g. CSK. */
  code: string;
  name: string;
  /** Purse left, as text, e.g. "₹47.45 Cr". */
  purseLeft: string;
  slotsLeft: number | null;
  overseasSlotsLeft: number | null;
  /** Overall squad strength 0-100, for the power-ranking bars. */
  strength: number | null;
  /** What the squad does well. */
  strengths: string[];
  /** Roles or gaps the squad still needs to fill. */
  needs: string[];
  /** Pre-auction: likely targets. Live/post: notable buys with prices. */
  players: ({ name: string; detail: string } & PlayerRef)[];
  /** The franchise's current squad from official squad lists (not AI). */
  squad?: SquadMember[];
  /** Post-auction letter grade, e.g. "A-". Null before the auction ends. */
  grade: string | null;
  take: string;
  /** Pre: the biggest risk going in. Live/post: what they could have done better. */
  couldDoBetter: string;
};

export type AuctionReport = {
  phase: AuctionPhase;
  /** Set per request from the live tracker: true while bidding is on. */
  liveBidding?: boolean;
  season: string;
  auctionDate: string;
  venue: string;
  headline: string;
  summary: string;
  storylines: string[];
  topBuys: ({ player: string; team: string; price: string } & PlayerRef)[];
  teams: AuctionTeam[];
  /** Strongest squad first. */
  powerRankings: { code: string; reason: string }[];
  /** Post (and late live) only: best value buy, biggest overpay, etc. */
  awards: ({ title: string; player: string; team: string; why: string } & PlayerRef)[];
  /** Plain-language explainers of auction / cricket terms, tied to this auction. */
  learn: { term: string; explain: string }[];
  sources: { title: string; url: string }[];
  generatedAt: number;
};
