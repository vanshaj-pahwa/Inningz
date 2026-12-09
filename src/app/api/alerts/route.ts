import { getScoreForMatchId } from '@/ai/flows/scraper-flow';
import { isComplete } from '@/lib/ai/match-context';

export const runtime = 'nodejs';

// A compact pulse for followed matches: just what alerts need, so a phone
// following three games polls a few hundred bytes, not three full scorecards.

export type MatchPulse = {
  id: string;
  title: string;
  score: string;
  wickets: number;
  status: string;
  complete: boolean;
  lastWicket: string;
  batters: { name: string; runs: number }[];
};

const cache = new Map<string, { at: number; pulse: MatchPulse | null }>();

async function pulse(id: string): Promise<MatchPulse | null> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 8000) return hit.pulse;
  let p: MatchPulse | null = null;
  try {
    const d = await getScoreForMatchId(id);
    if (d) {
      const score = (d.score || '').replace(/\s+/g, ' ').trim();
      p = {
        id,
        title: d.title,
        score,
        wickets: Number(/\d+[-/](\d+)/.exec(score)?.[1] ?? 0),
        status: d.status,
        complete: isComplete(d.status),
        lastWicket: (d.lastWicket || '').replace(/\s+/g, ' ').trim(),
        batters: (d.batsmen || []).map((b) => ({ name: b.name, runs: Number(b.runs) || 0 })),
      };
    }
  } catch {
    p = null;
  }
  cache.set(id, { at: Date.now(), pulse: p });
  return p;
}

export async function GET(request: Request) {
  const ids = (new URL(request.url).searchParams.get('ids') || '')
    .split(',')
    .filter((x) => /^\d{1,10}$/.test(x))
    .slice(0, 5);
  if (!ids.length) return Response.json({ matches: [] });
  const matches = (await Promise.all(ids.map(pulse))).filter(Boolean);
  return Response.json({ matches }, { headers: { 'Cache-Control': 'public, s-maxage=8' } });
}
