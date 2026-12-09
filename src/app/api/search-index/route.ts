import { unstable_cache } from 'next/cache';
import { scrapeICCRankings, scrapeICCTeamRankings } from '@/ai/flows/scraper-flow';
import { getIplSquads } from '@/lib/ipl-squads';
import { IPL_TEAMS } from '@/lib/ipl-teams';
import { TEAM_IDS } from '@/lib/ipl-auction-feed';
import { AUCTION_SEASONS, CURRENT_AUCTION_SEASON } from '@/lib/ai/auction';

export const runtime = 'nodejs';

// Players and teams for the search palette. The upstream has no search API,
// so the index is built from what Inningz already knows: ICC rankings in all
// three formats plus the current IPL squads. Rebuilt twice a day.

export type SearchEntry = { k: 'p' | 't'; id: string; n: string; s: string; img?: number | null };

async function build(): Promise<SearchEntry[]> {
  const formats = ['test', 'odi', 't20'] as const;
  const cats = ['batting', 'bowling', 'all-rounder'] as const;
  const players = new Map<string, SearchEntry>();
  const teams = new Map<string, SearchEntry>();

  const rankingJobs = formats.flatMap((f) => cats.map((c) => scrapeICCRankings(f, c).catch(() => null)));
  const teamJobs = formats.map((f) => scrapeICCTeamRankings(f).catch(() => null));
  const season = AUCTION_SEASONS[CURRENT_AUCTION_SEASON];
  const iplJob = getIplSquads(season.series.id, season.series.slug).catch(() => ({}));

  const [rankings, teamRankings, ipl] = await Promise.all([Promise.all(rankingJobs), Promise.all(teamJobs), iplJob]);

  for (const r of rankings) {
    for (const e of r?.entries || []) {
      if (!e.profileId || players.has(e.profileId)) continue;
      players.set(e.profileId, { k: 'p', id: e.profileId, n: e.playerName, s: e.country });
    }
  }
  for (const r of teamRankings) {
    for (const e of r?.entries || []) {
      if (!e.teamId || teams.has(e.teamId)) continue;
      teams.set(e.teamId, { k: 't', id: e.teamId, n: e.teamName, s: 'International' });
    }
  }
  for (const t of IPL_TEAMS) {
    const id = TEAM_IDS[t.code as keyof typeof TEAM_IDS];
    if (id) teams.set(String(id), { k: 't', id: String(id), n: t.name, s: `IPL · ${t.code}` });
  }
  for (const [code, squad] of Object.entries(ipl as Record<string, { id: string; name: string; role: string; imageId: number | null }[]>)) {
    for (const p of squad) {
      const prev = players.get(p.id);
      players.set(p.id, {
        k: 'p',
        id: p.id,
        n: p.name,
        s: prev ? `${prev.s} · ${code}` : `${code}${p.role ? ` · ${p.role}` : ''}`,
        img: p.imageId,
      });
    }
  }
  return [...teams.values(), ...players.values()];
}

const cached = unstable_cache(build, ['search-index-v1'], { revalidate: 43200 });

export async function GET() {
  const entries = await cached();
  return Response.json(
    { entries },
    { headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=43200, stale-while-revalidate=86400' } }
  );
}
