import type { Commentary } from '@/app/actions';

// The feed stopped sending end-of-over separators, so we build them from the
// balls themselves: the balls of each finished over, its runs, who bowled it,
// who batted, and the score and figures at the end of it. Score and figures
// are worked back from the live scorecard, so they exist only for the
// innings in progress and only for players still in the live scorecard.

type Ball = {
  token: string;
  runs: number;        // all runs off the ball, extras included
  batRuns: number;     // credited to the batter
  bowlerRuns: number;  // charged to the bowler (not byes / leg byes)
  legal: boolean;      // counts towards the over
  faced: boolean;      // counts as a ball faced by the batter
  wicket: boolean;
  bowlerWicket: boolean;
  batter: string;
  bowler: string;
};

const ballRe = /^(\d+)\.(\d+):\s*/;

function outcome(c: Commentary): Ball | null {
  const m = c.text.match(ballRe);
  if (!m) return null;
  const body = c.text.slice(m[0].length);
  const comma = body.indexOf(',');
  const who = (comma >= 0 ? body.slice(0, comma) : '').split(/\s+to\s+/);
  const bowler = (who[0] || '').trim();
  const batter = (who[1] || '').trim();
  const clause = (comma >= 0 ? body.slice(comma + 1) : body).trim().toLowerCase();
  const ev = (c.event || '').toUpperCase();
  const lead = clause.split(',')[0].trim();
  const num = (s: string) => {
    const n = s.match(/(\d+)/);
    return n ? parseInt(n[1], 10) : 1;
  };
  const base = { batter, bowler, wicket: false, bowlerWicket: false, legal: true, faced: true };

  if (ev.includes('WICKET') || /^out\b/.test(lead)) {
    const runOut = /run out/.test(clause);
    return { ...base, token: 'W', runs: 0, batRuns: 0, bowlerRuns: 0, wicket: true, bowlerWicket: !runOut };
  }
  if (/\bwides?\b/.test(lead)) {
    const n = num(lead);
    return { ...base, token: 'Wd', runs: n, batRuns: 0, bowlerRuns: n, legal: false, faced: false };
  }
  if (/no ?ball/.test(lead)) {
    const bat = /(\d+) runs?/.test(lead) ? num(lead) : 0;
    return { ...base, token: 'Nb', runs: 1 + bat, batRuns: bat, bowlerRuns: 1 + bat, legal: false };
  }
  if (/leg ?byes?/.test(lead)) {
    const n = num(lead);
    return { ...base, token: 'Lb', runs: n, batRuns: 0, bowlerRuns: 0 };
  }
  if (/\bbyes?\b/.test(lead)) {
    const n = num(lead);
    return { ...base, token: 'B', runs: n, batRuns: 0, bowlerRuns: 0 };
  }
  if (ev.includes('SIX') || /^six\b/.test(lead)) return { ...base, token: '6', runs: 6, batRuns: 6, bowlerRuns: 6 };
  if (ev.includes('FOUR') || /^four\b/.test(lead)) return { ...base, token: '4', runs: 4, batRuns: 4, bowlerRuns: 4 };
  if (/^no run/.test(lead)) return { ...base, token: '0', runs: 0, batRuns: 0, bowlerRuns: 0 };
  const r = lead.match(/^(\d+) runs?/);
  if (r) {
    const n = parseInt(r[1], 10);
    return { ...base, token: r[1], runs: n, batRuns: n, bowlerRuns: n };
  }
  return null;
}

const overOf = (c: Commentary) => {
  const m = c.type === 'live' ? c.text.match(ballRe) : null;
  return m ? parseInt(m[1], 10) : null;
};

// "Jack Clayton" in the commentary vs "Jack Clayton" / "Clayton" / "J Clayton"
// in the scorecard.
const surname = (n: string) => n.toLowerCase().replace(/\(.*?\)|\*/g, '').trim().split(/\s+/).pop() || '';
const sameName = (a: string, b: string) => {
  const x = a.toLowerCase().replace(/\(.*?\)|\*/g, '').trim();
  const y = b.toLowerCase().replace(/\(.*?\)|\*/g, '').trim();
  return x === y || (surname(x) === surname(y) && x[0] === y[0]);
};

// The non-striker through over `over` (whose last ball is at `at`; the list is
// newest first): the last other batter to face before this over, unless that
// ball got them out; failing that, the next other batter to face after it,
// as long as no wicket fell in between. Stays inside the innings.
function findPartner(list: Commentary[], at: number, over: number, batter: string): string | null {
  // Older balls.
  let prev = over;
  for (let j = at + 1; j < list.length; j++) {
    const o = overOf(list[j]);
    if (o === null) continue;
    if (o > prev) break; // previous innings
    prev = o;
    if (o === over) continue;
    const b = outcome(list[j]);
    if (!b || !b.batter || sameName(b.batter, batter)) continue;
    if (b.wicket) break; // they were out; whoever came in next isn't known here
    return b.batter;
  }
  // Newer balls.
  let next = over;
  for (let j = at - 1; j >= 0; j--) {
    const o = overOf(list[j]);
    if (o === null) continue;
    if (o < next) break; // next innings
    next = o;
    if (o === over) continue;
    const b = outcome(list[j]);
    if (!b || !b.batter) continue;
    if (!sameName(b.batter, batter)) return b.batter;
    if (b.wicket) break;
  }
  return null;
}

export type ScorecardInnings = {
  score?: string;
  total?: string;
  battingTeamName?: string;
  batsmen: LiveBatter[];
  bowlers: LiveBowler[];
};

export type LiveBatter ={ name?: string; runs?: string; balls?: string };
export type LiveBowler = { name?: string; overs?: string; maidens?: string; runs?: string; wickets?: string };

type BatLine = { name: string; runs: number; balls: number } | { name: string; runs: null; balls: null };
type BowlLine = { name: string; balls: number; maidens: number; runs: number; wkts: number } | null;

const oversText = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? '.' + (balls % 6) : ''}`;
const ballsOf = (overs: string) => {
  const [o, b] = overs.split('.');
  return (parseInt(o, 10) || 0) * 6 + (parseInt(b || '0', 10) || 0);
};

/**
 * `commentary` is newest first. `score` is the live line ("AUS 202/3 (52.2
 * ov)"); `batsmen` and `bowlers` are the live scorecard. Feeds that already
 * carry over summaries are returned untouched.
 */
export function withOverSummaries(
  commentary: Commentary[],
  score?: string,
  batsmen: LiveBatter[] = [],
  bowlers: LiveBowler[] = [],
  scorecard: ScorecardInnings[] = [],
): Commentary[] {
  if (!commentary.length) return commentary;
  if (commentary.some((c) => c.overSummary)) return commentary;

  let team: string | undefined;
  let runs: number | null = null;
  let wkts: number | null = null;
  const bats = new Map<string, { runs: number; balls: number }>();
  const bowls = new Map<string, { balls: number; maidens: number; runs: number; wkts: number }>();
  let trusted = true; // false once we misread a ball or run out of data

  const addBat = (b: LiveBatter) => {
    if (b.name) bats.set(b.name.replace('*', '').trim(), { runs: parseInt(b.runs || '', 10) || 0, balls: parseInt(b.balls || '', 10) || 0 });
  };
  const addBowl = (b: LiveBowler) => {
    if (!b.name) return;
    bowls.set(b.name.replace('*', '').trim(), {
      balls: ballsOf(b.overs || '0'),
      maidens: parseInt(b.maidens || '', 10) || 0,
      runs: parseInt(b.runs || '', 10) || 0,
      wkts: parseInt(b.wickets || '', 10) || 0,
    });
  };
  const batKey = (n: string) => [...bats.keys()].find((k) => sameName(k, n));
  const bowlKey = (n: string) => [...bowls.keys()].find((k) => sameName(k, n));

  // Start figures for the Nth innings back (0 = in progress), from the full
  // scorecard. The live line and live batters/bowlers win for the current
  // innings because they update first.
  const startInnings = (seg: number) => {
    bats.clear();
    bowls.clear();
    const inn = scorecard[scorecard.length - 1 - seg];
    if (inn) {
      inn.batsmen.forEach(addBat);
      inn.bowlers.forEach(addBowl);
    }
    if (seg === 0) {
      batsmen.forEach((b) => { const k = b.name && batKey(b.name); if (k) bats.delete(k); addBat(b); });
      bowlers.forEach((b) => { const k = b.name && bowlKey(b.name); if (k) bowls.delete(k); addBowl(b); });
      const sm = score?.match(/^(\S+)\s+(\d+)(?:\/(\d+))?/);
      team = sm?.[1];
      runs = sm ? parseInt(sm[2], 10) : null;
      wkts = sm ? parseInt(sm[3] ?? '10', 10) : null;
    } else if (inn) {
      const tm = (inn.score || inn.total || '').match(/(\d+)(?:\s*[-/]\s*(\d+))?/);
      team = inn.battingTeamName || undefined;
      runs = tm ? parseInt(tm[1], 10) : null;
      wkts = tm ? parseInt(tm[2] ?? '10', 10) : null;
    } else {
      team = undefined;
      runs = wkts = null;
    }
    trusted = seg === 0 || !!inn;
  };
  let seg = 0;
  startInnings(0);

  const out = commentary.slice();
  let prevOver: number | null = null;

  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    const over = overOf(c);
    if (over === null) continue;

    // Over numbers only go down as we read older balls; a jump up means the
    // previous innings, which starts from its own final figures.
    if (prevOver !== null && over > prevOver) {
      seg += 1;
      startInnings(seg);
    }

    if (prevOver !== null && over < prevOver) {
      const balls: Ball[] = [];
      let ok = true;
      for (let j = i; j < out.length; j++) {
        const o = overOf(out[j]);
        if (o === null) continue;
        if (o !== over) break;
        const b = outcome(out[j]);
        if (!b) ok = false;
        else balls.unshift(b);
      }
      if (balls.length) {
        // Batters in the order they appear in the over; bowler of the over.
        const names: string[] = [];
        for (const b of balls) if (b.batter && !names.some((n) => sameName(n, b.batter))) names.push(b.batter);
        // If one batter faced the whole over, the other was at the non-striker's end.
        if (names.length === 1) {
          const partner = findPartner(out, i, over, names[0]);
          if (partner) names.push(partner);
        }
        const bowlerName = balls[balls.length - 1].bowler;

        const batLines: BatLine[] = names.map((n) => {
          const k = trusted ? batKey(n) : undefined;
          const s = k ? bats.get(k) : undefined;
          return s ? { name: n, runs: s.runs, balls: s.balls } : { name: n, runs: null, balls: null };
        });
        const bk = trusted ? bowlKey(bowlerName) : undefined;
        const bs = bk ? bowls.get(bk) : undefined;
        const bowl: BowlLine = bs ? { name: bowlerName, ...bs } : null;

        out[i] = {
          ...c,
          overSummary: balls.map((b) => b.token).join(' '),
          overRuns: ok ? balls.reduce((n, b) => n + b.runs, 0) : undefined,
          overNumber: over + 1,
          teamShortName: team,
          teamScore: runs !== null ? runs : undefined,
          teamWickets: wkts !== null ? wkts : undefined,
          overBatsmen: batLines.map((l) => ({ name: l.name, score: l.runs === null ? '' : `${l.runs} (${l.balls})` })),
          overBowler: {
            name: bowlerName,
            figures: bowl ? `${oversText(bowl.balls)}-${bowl.maidens}-${bowl.runs}-${bowl.wkts}` : '',
          },
        } as Commentary;

        // A maiden in this over is undone once we step before it.
        if (bk && ok && balls.filter((b) => b.legal).length === 6 && balls.every((b) => b.bowlerRuns === 0)) {
          const s = bowls.get(bk)!;
          s.maidens = Math.max(0, s.maidens - 1);
        }
      }
    }

    // Undo this ball.
    const b = outcome(c);
    if (!b) {
      runs = wkts = null;
      trusted = false;
    } else {
      if (runs !== null && wkts !== null) {
        runs -= b.runs;
        if (b.wicket) wkts -= 1;
        if (runs < 0 || wkts < 0) runs = wkts = null;
      }
      if (trusted) {
        const k = batKey(b.batter);
        if (k) {
          const s = bats.get(k)!;
          s.runs -= b.batRuns;
          if (b.faced) s.balls -= 1;
          if (s.runs < 0 || s.balls < 0) bats.delete(k);
        }
        const bk2 = bowlKey(b.bowler);
        if (bk2) {
          const s = bowls.get(bk2)!;
          s.runs -= b.bowlerRuns;
          if (b.legal) s.balls -= 1;
          if (b.bowlerWicket) s.wkts -= 1;
          if (s.runs < 0 || s.balls < 0 || s.wkts < 0) bowls.delete(bk2);
        }
      }
    }
    prevOver = over;
  }
  return out;
}
