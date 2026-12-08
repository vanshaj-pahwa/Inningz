import { generateJson, rateLimited, GeminiError } from '@/lib/ai/gemini';
import { getMatchBrief, type MatchBrief } from '@/lib/ai/match-context';
import type { TurningPoint } from '@/lib/ai/types';

export const runtime = 'nodejs';
export const maxDuration = 120;

type Candidate = { innings: number; over: number; team: string; before: number; after: number; swing: number };

const SYSTEM = `You are the analyst behind "Turning Points" in the Inningz cricket app.
From the match data, pick the moments that decided (or are deciding) the match and explain each one.
Rules:
- Use ONLY the supplied data. Never invent events, players or numbers.
- If CANDIDATE SWINGS are given, choose your moments from them (keep their innings and over exactly). Otherwise choose from the over-by-over data.
- Return 3 moments for a finished match, 2-3 for a live one, ordered chronologically.
- headline: max 8 words, vivid, like a broadcast caption (e.g. "Bumrah's double strike kills the chase").
- story: 2 sentences, max 45 words, citing the over's actual runs/wickets and who did it.
- keyPlayer: the single player most responsible.
- team: the team the moment favoured, exactly as named in the data.
Respond as JSON: {"points":[{"innings":1,"over":14,"team":"...","headline":"...","story":"...","keyPlayer":"..."}]}`;

const cache = new Map<string, { at: number; points: TurningPoint[] }>();

// Largest over-to-over moves in win probability, from the favoured team's side.
function swings(brief: MatchBrief): Candidate[] {
  const wp = brief.winProb;
  if (!wp || wp.points.length < 3) return [];
  const out: Candidate[] = [];
  for (let i = 1; i < wp.points.length; i++) {
    const a = wp.points[i - 1];
    const b = wp.points[i];
    const d = b.team1Prob - a.team1Prob;
    const team1Gained = d >= 0;
    out.push({
      innings: b.innings,
      over: b.over,
      team: team1Gained ? wp.team1Name : wp.team2Name,
      before: Math.round(team1Gained ? a.team1Prob : a.team2Prob),
      after: Math.round(team1Gained ? b.team1Prob : b.team2Prob),
      swing: Math.abs(d),
    });
  }
  // Keep the biggest, but don't return three neighbouring overs of one collapse.
  const picked: Candidate[] = [];
  for (const c of out.sort((x, y) => y.swing - x.swing)) {
    if (picked.length >= 6) break;
    if (c.swing < 4) break;
    if (picked.some((p) => p.innings === c.innings && Math.abs(p.over - c.over) <= 1)) continue;
    picked.push(c);
  }
  return picked;
}

export async function GET(request: Request) {
  const matchId = new URL(request.url).searchParams.get('matchId') || '';
  if (!/^\d{1,10}$/.test(matchId)) return Response.json({ error: 'Bad match id.' }, { status: 400 });

  const brief = await getMatchBrief(matchId);
  if (!brief) return Response.json({ error: "Couldn't load this match's data." }, { status: 502 });

  const hasPlay = brief.overs.length > 0 || (brief.winProb?.points.length ?? 0) > 0;
  if (!hasPlay) return Response.json({ points: [], complete: brief.complete });

  // Finished matches never change; live ones refresh every few minutes. Cache
  // key includes the amount of play so a new over invalidates it.
  const progress = brief.overs.reduce((n, o) => n + o.overs.length, 0) + (brief.winProb?.points.length ?? 0);
  const key = `${matchId}:${progress}`;
  const hit = cache.get(key);
  if (hit && (brief.complete || Date.now() - hit.at < 3 * 60 * 1000)) {
    return Response.json({ points: hit.points, complete: brief.complete });
  }

  if (rateLimited(request, 'turning', Number(process.env.AI_TURNING_LIMIT || 20))) {
    return Response.json({ error: 'Too many requests. Try again in a few minutes.' }, { status: 429 });
  }

  const candidates = swings(brief);
  const prompt = [
    candidates.length
      ? `CANDIDATE SWINGS (team, innings.over, that team's win % before -> after):\n${candidates
          .map((c) => `- ${c.team}, ${c.innings}.${c.over}, ${c.before}% -> ${c.after}%`)
          .join('\n')}`
      : 'No win-probability data: pick moments from the over-by-over data.',
    `MATCH DATA:\n${brief.text}`,
  ].join('\n\n');

  try {
    const res = await generateJson<{ points?: Partial<TurningPoint>[] }>(SYSTEM, prompt);
    const points: TurningPoint[] = (res.points || [])
      .filter((p) => typeof p.headline === 'string' && typeof p.story === 'string')
      .slice(0, 3)
      .map((p) => {
        const innings = Number(p.innings) || 1;
        const over = Number(p.over) || 0;
        // Numbers come from our data, never from the model.
        const c = candidates.find((x) => x.innings === innings && x.over === over);
        return {
          innings,
          over,
          team: c?.team || String(p.team || ''),
          before: c?.before ?? null,
          after: c?.after ?? null,
          headline: String(p.headline).slice(0, 80),
          story: String(p.story).slice(0, 400),
          keyPlayer: String(p.keyPlayer || '').slice(0, 60),
        };
      })
      .sort((a, b) => a.innings - b.innings || a.over - b.over);

    cache.set(key, { at: Date.now(), points });
    return Response.json({ points, complete: brief.complete });
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 500;
    const msg = e instanceof GeminiError ? e.message : 'AI is unavailable right now.';
    return Response.json({ error: msg }, { status });
  }
}
