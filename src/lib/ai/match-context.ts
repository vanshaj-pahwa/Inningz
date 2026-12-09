import {
  getScoreForMatchId,
  getFullScorecard,
  getOverByOverData,
  fetchPartnershipData,
  scrapeWinProbHistory,
  type WinProbHistory,
  type InningsOverData,
} from '@/ai/flows/scraper-flow';

// Collects everything Inningz knows about a match and flattens it into a
// compact text brief for Gemini. Cached briefly so a burst of questions about
// the same match doesn't re-scrape upstream each time.

export type MatchBrief = {
  matchId: string;
  title: string;
  status: string;
  complete: boolean;
  text: string;
  winProb: WinProbHistory | null;
  overs: InningsOverData[];
};

const cache = new Map<string, { at: number; brief: MatchBrief }>();
const LIVE_TTL = 45_000;
const DONE_TTL = 6 * 60 * 60 * 1000;

function settled<T>(r: PromiseSettledResult<T>): T | null {
  return r.status === 'fulfilled' ? r.value : null;
}

export function isComplete(status: string): boolean {
  return /\bwon\b|\bdrawn?\b|\btied?\b|no result|abandoned/i.test(status);
}

export async function getMatchBrief(matchId: string): Promise<MatchBrief | null> {
  const hit = cache.get(matchId);
  if (hit && Date.now() - hit.at < (hit.brief.complete ? DONE_TTL : LIVE_TTL)) return hit.brief;

  const [scoreR, cardR, winR, pshipR, ...overRs] = await Promise.allSettled([
    getScoreForMatchId(matchId),
    getFullScorecard(matchId),
    scrapeWinProbHistory(matchId),
    fetchPartnershipData(matchId),
    getOverByOverData(matchId, 1),
    getOverByOverData(matchId, 2),
    getOverByOverData(matchId, 3),
    getOverByOverData(matchId, 4),
  ]);

  const score = settled(scoreR);
  const card = settled(cardR);
  if (!score && !card) return null;

  const winProb = settled(winR);
  const pships = settled(pshipR) || [];
  const overs = overRs.map(settled).filter((o): o is InningsOverData => !!o && o.overs.length > 0);

  const title = score?.title || card?.title || 'Match';
  const status = score?.status || card?.status || '';
  const L: string[] = [];

  L.push(`# ${title}`);
  if (status) L.push(`Status: ${status}`);
  const info = card?.matchInfo;
  if (score?.seriesName || info?.seriesName) L.push(`Series: ${score?.seriesName || info?.seriesName}`);
  if (score?.venue || info?.venue) L.push(`Venue: ${score?.venue || info?.venue}`);
  if (info?.matchFormat || score?.matchFormat) L.push(`Format: ${info?.matchFormat || score?.matchFormat}`);
  if (score?.toss || info?.tossResults) L.push(`Toss: ${score?.toss || info?.tossResults}`);
  if (info?.playerOfTheMatch?.name) L.push(`Player of the match: ${info.playerOfTheMatch.name}`);

  if (score && !isComplete(status)) {
    L.push('\n## Live situation');
    if (score.score) L.push(`Score: ${score.score.replace(/\s+/g, ' ')}`);
    if (score.currentRunRate) L.push(`CRR ${score.currentRunRate}${score.requiredRunRate ? ` · RRR ${score.requiredRunRate}` : ''}`);
    if (score.batsmen.length) L.push(`At the crease: ${score.batsmen.map((b) => `${b.name}${b.onStrike ? '*' : ''} ${b.runs}(${b.balls})`).join(', ')}`);
    if (score.bowlers.length) L.push(`Bowling: ${score.bowlers.map((b) => `${b.name} ${b.overs}-${b.maidens}-${b.runs}-${b.wickets}`).join(', ')}`);
    if (score.partnership) L.push(`Partnership: ${score.partnership}`);
    if (score.lastWicket) L.push(`Last wicket: ${score.lastWicket}`);
    if (score.recentOvers) L.push(`Recent: ${score.recentOvers}`);
  }

  for (const [idx, inn] of (card?.innings || []).entries()) {
    L.push(`\n## Innings ${idx + 1}, ${inn.name}: ${inn.score}`);
    L.push('Batting (R B 4s 6s SR, dismissal):');
    for (const b of inn.batsmen) {
      L.push(`- ${b.name} ${b.runs} ${b.balls} ${b.fours} ${b.sixes} ${b.strikeRate}, ${b.dismissal}`);
    }
    if (inn.extras) L.push(`Extras: ${inn.extras}`);
    if (inn.yetToBat.length) L.push(`Did not bat: ${inn.yetToBat.join(', ')}`);
    L.push('Bowling (O M R W Econ):');
    for (const b of inn.bowlers) L.push(`- ${b.name} ${b.overs} ${b.maidens} ${b.runs} ${b.wickets} ${b.economy}`);
    if (inn.fallOfWickets.length) {
      L.push(`Fall of wickets: ${inn.fallOfWickets.map((f) => `${f.score} (${f.player}, ${f.over} ov)`).join('; ')}`);
    }
  }

  for (const p of pships) {
    if (!p.partnerships.length) continue;
    L.push(`\n## Partnerships, ${p.teamName}`);
    L.push(p.partnerships.map((x) => `${x.bat1Name} ${x.bat1Runs}(${x.bat1Balls}) & ${x.bat2Name} ${x.bat2Runs}(${x.bat2Balls}) = ${x.totalRuns} off ${x.totalBalls}`).join('; '));
  }

  for (const o of overs) {
    L.push(`\n## Over by over, innings ${o.inningsId} (${o.teamName}). Format: over: runs/wkts, total, balls`);
    for (const ov of o.overs) {
      L.push(`${ov.overNumber}: ${ov.runs}/${ov.wickets}, ${ov.cumulativeScore}-${ov.cumulativeWickets}, ${ov.overSummary}`);
    }
  }

  if (winProb?.points.length) {
    L.push(`\n## Win probability (${winProb.team1Name} %), by innings.over`);
    L.push(winProb.points.map((p) => `${p.innings}.${p.over}:${Math.round(p.team1Prob)}`).join(' '));
    const wkts = winProb.points.filter((p) => p.wicketCommentary);
    if (wkts.length) {
      L.push('Wicket commentary:');
      for (const p of wkts) L.push(`- inn ${p.innings} over ${p.over}: ${p.wicketCommentary}`);
    }
  }

  const recent = (score?.commentary || []).filter((c) => c.type === 'live').slice(0, 25);
  if (recent.length) {
    L.push('\n## Latest ball-by-ball commentary (newest first)');
    for (const c of recent) L.push(`- ${c.text.replace(/\s+/g, ' ').slice(0, 300)}`);
  }

  const brief: MatchBrief = {
    matchId,
    title,
    status,
    complete: isComplete(status),
    text: L.join('\n').slice(0, 120_000),
    winProb,
    overs,
  };
  cache.set(matchId, { at: Date.now(), brief });
  return brief;
}
