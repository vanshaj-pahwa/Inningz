import { unstable_cache } from 'next/cache';
import { UPSTREAM_BASE_URL } from '@/lib/upstream';
import { IPL_TEAMS } from '@/lib/ipl-teams';

// Real IPL squads from the upstream series pages: who each franchise has, with
// profile and face-image ids. Used to put faces on the AI auction report and
// to show each team's retained core. No AI involved; cached for hours.

import type { SquadMember } from '@/lib/ai/types';
export type { SquadMember };

export type TeamSquads = Record<string, SquadMember[]>; // keyed by team code

const UA = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};
const TTL_MS = 12 * 60 * 60 * 1000;
const store = globalThis as unknown as { __iplSquads?: Map<string, { at: number; squads: Promise<TeamSquads> }> };
const cache = (store.__iplSquads ??= new Map());

// Upstream sometimes uses older franchise names.
const ALIASES: Record<string, string> = {
  'royal challengers bangalore': 'RCB',
  'kings xi punjab': 'PBKS',
  'delhi daredevils': 'DC',
};

function teamCode(name: string): string | null {
  const n = name.trim().toLowerCase();
  return IPL_TEAMS.find((t) => t.name.toLowerCase() === n)?.code ?? ALIASES[n] ?? null;
}

/** Strips captain/keeper markers so "Ruturaj Gaikwad (c)" matches "Ruturaj Gaikwad". */
export function cleanPlayerName(name: string): string {
  return name.replace(/\s*\((?:c|wk|c\s*&\s*wk|captain)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
}

async function loadSeries(seriesId: string, seriesSlug: string): Promise<TeamSquads> {
  const res = await fetch(`${UPSTREAM_BASE_URL}/cricket-series/${seriesId}/${seriesSlug}/squads`, { headers: UA });
  if (!res.ok) throw new Error(`squads page ${res.status}`);
  // The squad list is embedded in the page's flight payload with escaped quotes.
  const html = (await res.text()).replace(/\\"/g, '"');
  const squads = [...html.matchAll(/"squadId":(\d+),"squadType":"([^"]+)"/g)]
    .map((m) => ({ squadId: m[1], code: teamCode(m[2]) }))
    .filter((s): s is { squadId: string; code: string } => !!s.code);

  const out: TeamSquads = {};
  await Promise.all(
    squads.map(async ({ squadId, code }) => {
      try {
        const r = await fetch(`${UPSTREAM_BASE_URL}/api/cricket-series/series-squads/${seriesId}/${squadId}`, { headers: UA });
        if (!r.ok) return;
        const data = (await r.json()) as { player?: { id?: string; name?: string; role?: string; imageId?: number; isHeader?: boolean }[] };
        out[code] = (data.player || [])
          .filter((p) => !p.isHeader && p.id && p.name)
          .map((p) => ({ id: String(p.id), name: cleanPlayerName(p.name!), role: p.role || '', imageId: p.imageId ?? null }));
      } catch {
        // One missing squad shouldn't sink the rest.
      }
    })
  );
  return out;
}

/** All ten squads for an IPL season, keyed by team code. Cached; never throws. */
// Shared across server instances, so a cold start does not refetch ~11 pages per season.
// Past seasons never change; the current one is refreshed twice a day.
const sharedSeries = unstable_cache(loadSeries, ['ipl-squads-v1'], { revalidate: 12 * 60 * 60 });

export function getIplSquads(seriesId: string, seriesSlug: string): Promise<TeamSquads> {
  const key = `${seriesId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.squads;
  const squads = sharedSeries(seriesId, seriesSlug).catch((e) => {
    console.error('[ipl-squads]', seriesId, e);
    cache.delete(key);
    return {} as TeamSquads;
  });
  cache.set(key, { at: Date.now(), squads });
  return squads;
}

// ─── Name lookup ─────────────────────────────────────────────────────────────

const norm = (s: string) =>
  cleanPlayerName(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, '').trim();

export type PlayerIndex = (name: string) => SquadMember | null;

/**
 * Builds a name lookup over one or more seasons' squads (earlier lists win).
 * Falls back to surname + first initial when the AI spells a first name
 * differently ("Varun Chakravarthy" vs "Varun Chakaravarthy" won't match, but
 * "R Gaikwad" vs "Ruturaj Gaikwad" will).
 */
export function buildPlayerIndex(...seasons: TeamSquads[]): PlayerIndex {
  const exact = new Map<string, SquadMember>();
  const byInitial = new Map<string, SquadMember | null>();
  for (const season of seasons) {
    for (const members of Object.values(season)) {
      for (const p of members) {
        const n = norm(p.name);
        if (!exact.has(n)) exact.set(n, p);
        const parts = n.split(' ');
        const k = `${parts[0]?.[0]} ${parts[parts.length - 1]}`;
        // Ambiguous surname+initial pairs are disabled rather than guessed.
        if (!byInitial.has(k)) byInitial.set(k, p);
        else if (byInitial.get(k)?.id !== p.id) byInitial.set(k, null);
      }
    }
  }
  return (name: string) => {
    const n = norm(name);
    if (!n) return null;
    const hit = exact.get(n);
    if (hit) return hit;
    const parts = n.split(' ');
    if (parts.length < 2) return null;
    return byInitial.get(`${parts[0][0]} ${parts[parts.length - 1]}`) ?? null;
  };
}
