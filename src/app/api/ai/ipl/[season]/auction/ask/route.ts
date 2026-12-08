import { streamGemini, rateLimited, GeminiError, CHAT_MODEL, type ChatTurn } from '@/lib/ai/gemini';
import { auctionPhase, getAuctionSeason, todayIST } from '@/lib/ai/auction';
import { peekAuctionReport } from '@/lib/ai/auction-report';
import type { AuctionReport } from '@/lib/ai/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const STYLE = `Rules:
- Reply in the fan's language and style (English, Hindi or Hinglish).
- 2-6 short sentences or a tight bullet list. Use **bold** for players and prices sparingly. No headings, no tables.
- Always write players' and teams' full names (e.g. "Matheesha Pathirana", "Chennai Super Kings") so the app can show their photos.
- When asked "should X buy Y" type questions, give a clear opinion with the reasoning.
- If the fan is new, explain any jargon in a few words.
- Stay on IPL and cricket.`;

const SYSTEM_FROM_REPORT = `You are the IPL auction analyst inside the Inningz cricket app. Answer from the AUCTION DATA below (researched earlier today): purses, slots, squads, needs, targets and rankings. Never invent prices or signings; if the data does not cover it, say so briefly.
${STYLE}`;

const SYSTEM_SEARCH = `You are the IPL auction analyst inside the Inningz cricket app. ALWAYS use Google Search for the latest auction facts (purses, retentions, the auction pool, and sold prices once bidding starts). Facts must come from search results; never invent prices or signings. If unsure, say so.
${STYLE}`;

/** Questions about breaking news need a live search; everything else is answered from the cached report, which is several times faster. */
const NEEDS_FRESH = /\b(latest|news|today|live|sold|bought|unsold|bid|bidding|price went|abhi|aaj|kitne me|kitne mein|bika|bik gaya|khareed)/i;

function compact(r: AuctionReport): string {
  return JSON.stringify({
    headline: r.headline,
    summary: r.summary,
    storylines: r.storylines,
    topBuys: r.topBuys.map(({ player, team, price }) => ({ player, team, price })),
    powerRankings: r.powerRankings,
    teams: r.teams.map((t) => ({
      code: t.code, name: t.name, purseLeft: t.purseLeft, slotsLeft: t.slotsLeft, overseasSlotsLeft: t.overseasSlotsLeft,
      strength: t.strength, grade: t.grade, strengths: t.strengths, needs: t.needs, take: t.take, risk: t.couldDoBetter,
      targets: t.players.map((p) => `${p.name}: ${p.detail}`),
      squad: (t.squad ?? []).map((p) => `${p.name} (${p.role})`),
    })),
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ season: string }> }) {
  const { season: slug } = await params;
  const season = getAuctionSeason(slug);
  if (!season) return Response.json({ error: 'Unknown auction season.' }, { status: 404 });

  if (rateLimited(request, 'auction-ask', Number(process.env.AI_ASK_LIMIT || 30))) {
    return Response.json({ error: 'Too many questions. Try again in a few minutes.' }, { status: 429 });
  }
  let body: { question?: unknown; history?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 400) : '';
  if (!question) return Response.json({ error: 'Ask something about the auction.' }, { status: 400 });
  const history: ChatTurn[] = Array.isArray(body.history)
    ? body.history
        .filter((t): t is ChatTurn => !!t && (t.role === 'user' || t.role === 'model') && typeof t.text === 'string')
        .slice(-6)
        .map((t) => ({ role: t.role, text: t.text.slice(0, 1500) }))
    : [];

  const phase = auctionPhase(season);
  const report = peekAuctionReport(season);
  // Live bidding changes by the minute, so search then; otherwise use the report.
  const search = !report || phase === 'live' || NEEDS_FRESH.test(question);
  const context = `Today is ${todayIST()} (IST). ${season.name} ${season.kind} auction: ${season.date}, ${season.venue}. Phase: ${phase}.`
    + (report && !search ? `\n\nAUCTION DATA:\n${compact(report)}` : '');

  try {
    const stream = await streamGemini(
      search ? SYSTEM_SEARCH : SYSTEM_FROM_REPORT,
      [{ role: 'user', text: context }, { role: 'model', text: 'Got it.' }, ...history, { role: 'user', text: question }],
      { search, model: CHAT_MODEL }
    );
    return new Response(stream, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Answer-Source': search ? 'search' : 'report' } });
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 500;
    return Response.json({ error: e instanceof GeminiError ? e.message : 'AI is unavailable right now.' }, { status });
  }
}
