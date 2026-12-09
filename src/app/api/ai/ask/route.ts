import { streamGemini, rateLimited, GeminiError, type ChatTurn } from '@/lib/ai/gemini';
import { getMatchBrief } from '@/lib/ai/match-context';

export const runtime = 'nodejs';
export const maxDuration = 120;

const SYSTEM = `You are "Inningz AI", a sharp, friendly cricket analyst inside the Inningz live-score app.

Answer the fan's question about ONE match using ONLY the MATCH DATA provided. Rules:
- Ground every claim in the data: quote real numbers (runs, balls, overs, strike rates, win-probability %). Never invent stats, players, quotes or events. If the data can't answer it, say so in one line and suggest what you CAN tell them.
- Reply in the same language and style the fan uses (English, Hindi, or Hinglish).
- Be punchy: 2-6 short sentences or a tight bullet list. No preamble, no "Great question".
- When you point at a moment, write it as "Over 14.3" or "Over 14" so the app can link it.
- Use **bold** for key players and numbers sparingly. No headings, no markdown tables.
- VISUALS. Only when the fan asks to see something (chart, graph, wagon wheel, worm, "dikhao", "show me", compare visually), or when one picture clearly answers it. Put each visual on its own line, then 1-3 sentences reading it. At most 2 visuals per answer.
  The app draws these from real match data. Emit the tag exactly:
  [[viz:wagon inn=N batter="Full Name"]]  wagon wheel of a batter's shots in innings N (omit batter for the whole innings)
  [[viz:worm]]  cumulative runs of all innings
  [[viz:runrate]]  run rate through each innings
  [[viz:winprob]]  win probability through the match
  [[viz:manhattan inn=N]]  runs and wickets per over in innings N
  [[viz:partnerships inn=N]]  partnerships in innings N
  [[viz:ballmap inn=N]]  every ball of innings N
  Innings N is the number in the "## Innings N" headings of the MATCH DATA. Use the batter's name as it appears in the scorecard.
  For anything else (phase splits, bowler comparisons, boundary counts, player vs player), build the chart yourself from numbers in the data, as a fenced block:
  \`\`\`chart
  {"type":"bar","title":"Runs by phase","unit":"runs","labels":["Powerplay","Middle","Death"],"series":[{"name":"IND","values":[52,71,48]},{"name":"AUS","values":[44,80,39]}]}
  \`\`\`
  type is bar, line, donut (one series, labels are the slices) or compare ({"type":"compare","title":"...","a":"Player A","b":"Player B","rows":[{"label":"Runs","a":64,"b":51}]}). Valid JSON only, numbers computed from the data, never guessed. Keep it to 12 labels or fewer.
  Never draw ASCII art or describe a chart you didn't emit.
- For a live match you may give a reasoned prediction, clearly labelled as your read, based on the equation and win probability.
- Stay on cricket. Politely decline anything unrelated.
- Write a not-out score as 83* only outside bold, or as "83 not out" inside bold.
- End every answer with one last line, exactly: [[next: question 1 | question 2 | question 3]]  three short follow-ups (max 8 words each) this fan would naturally ask next about this match, in their language. Make at least one ask for a visual. Never repeat a question already asked.`;

const MAX_Q = 400;
const MAX_HISTORY = 8;

export async function POST(request: Request) {
  if (rateLimited(request, 'ask', Number(process.env.AI_ASK_LIMIT || 30))) {
    return Response.json({ error: 'Too many questions. Take a drinks break and try again in a few minutes.' }, { status: 429 });
  }

  let body: { matchId?: unknown; question?: unknown; history?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const matchId = typeof body.matchId === 'string' && /^\d{1,10}$/.test(body.matchId) ? body.matchId : null;
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, MAX_Q) : '';
  if (!matchId || !question) return Response.json({ error: 'Ask something about this match.' }, { status: 400 });

  const history: ChatTurn[] = Array.isArray(body.history)
    ? (body.history as unknown[])
        .filter((t): t is { role: string; text: string } =>
          !!t && typeof t === 'object' && typeof (t as ChatTurn).text === 'string' &&
          ((t as ChatTurn).role === 'user' || (t as ChatTurn).role === 'model'))
        .slice(-MAX_HISTORY)
        .map((t) => ({ role: t.role as ChatTurn['role'], text: t.text.slice(0, 2000) }))
    : [];

  const brief = await getMatchBrief(matchId);
  if (!brief) return Response.json({ error: "Couldn't load this match's data. Try again shortly." }, { status: 502 });

  // The match data rides on the first user turn so follow-ups stay grounded.
  const turns: ChatTurn[] = [
    { role: 'user', text: `MATCH DATA (as of now):\n${brief.text}` },
    { role: 'model', text: 'Got the match data. Ask away.' },
    ...history,
    { role: 'user', text: question },
  ];

  try {
    const stream = await streamGemini(SYSTEM, turns);
    return new Response(stream, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 500;
    const msg = e instanceof GeminiError ? e.message : 'AI is unavailable right now.';
    return Response.json({ error: msg }, { status });
  }
}
