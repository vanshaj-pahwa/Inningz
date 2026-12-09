import { UPSTREAM_BASE_URL } from '@/lib/upstream';
import { batterMatches } from '@/lib/shot-map-match';

export { batterMatches };

// A wagon wheel built from ball-by-ball commentary. The upstream feed has no
// shot coordinates, but almost every scoring ball names where it went
// ("through cover", "over long-on"), so each shot gets the angle of the field
// position it names. Angles are batter-relative and handedness-neutral:
// 0 is straight down the ground, positive is the off side, negative the leg
// side, 180 is behind the keeper.

export type Shot = {
  ball: number;          // ballMetric, e.g. 14.3
  batter: string;
  batterId: number;
  bowler: string;
  runs: number;          // runs off the bat
  out: boolean;
  zone: string | null;   // field position named in the commentary
  angle: number | null;  // degrees, see above; null when no direction given
};

export type ShotMap = {
  matchId: string;
  inningsId: number;
  teamName: string;
  shots: Shot[];
};

const ZONES: [RegExp, string, number][] = [
  [/third[ -]man/, 'Third man', 150],
  [/(?:fine[ -]leg|short fine|fine of|very fine|down to fine)/, 'Fine leg', -155],
  [/(?:slips?|gully|gulley)\b/, 'Slips/gully', 135],
  [/(?:keeper|behind the stumps|behind square on the off|over the keeper)/, 'Behind', 180],
  [/backward point/, 'Backward point', 112],
  [/backward square/, 'Backward square', -120],
  [/deep square|square leg|square on the leg/, 'Square leg', -95],
  [/extra[ -]cover/, 'Extra cover', 50],
  [/deep cover|covers?\b/, 'Cover', 68],
  [/\bpoint\b|square on the off|square of the wicket on the off/, 'Point', 92],
  [/cow[ -]corner/, 'Cow corner', -42],
  [/mid[ -]?wicket/, 'Midwicket', -62],
  [/long[ -]off/, 'Long-off', 18],
  [/long[ -]on/, 'Long-on', -18],
  [/mid[ -]off/, 'Mid-off', 25],
  [/mid[ -]on/, 'Mid-on', -25],
  [/(?:straight|down the ground|bowler'?s head|past the bowler|back past)/, 'Straight', 0],
  [/(?:leg[ -]side|on[ -]side|fine on the leg|flick)/, 'Leg side', -70],
  [/off[ -]side/, 'Off side', 65],
];

function zoneOf(text: string): { zone: string; angle: number } | null {
  const t = text.toLowerCase();
  let best: { zone: string; angle: number; at: number } | null = null;
  // The first position named is usually where the ball went; later mentions
  // tend to be the fielder chasing it.
  for (const [re, zone, angle] of ZONES) {
    const m = re.exec(t);
    if (m && (!best || m.index < best.at)) best = { zone, angle, at: m.index };
  }
  return best && { zone: best.zone, angle: best.angle };
}

// "Stokes to Siraj, FOUR, hammered..." -> runs and whether they came off the bat.
function outcomeOf(text: string): { runs: number; offBat: boolean; out: boolean } | null {
  const plain = text.replace(/<[^>]+>/g, '');
  const m = /^\s*[^,]{2,60}? to [^,]{2,40},\s*([^,!]+)/.exec(plain);
  if (!m) return null;
  const o = m[1].trim().toLowerCase();
  if (/^(?:wide|\d+ wides?)/.test(o)) return null;
  if (/^out\b|that'?s out/.test(o)) return { runs: 0, offBat: true, out: true };
  if (/^four\b/.test(o)) return { runs: 4, offBat: true, out: false };
  if (/^six\b/.test(o)) return { runs: 6, offBat: true, out: false };
  if (/^no run/.test(o)) return { runs: 0, offBat: true, out: false };
  const r = /^(\d)\s*runs?/.exec(o);
  if (r) return { runs: Number(r[1]), offBat: true, out: false };
  if (/byes?|leg byes?|no ball/.test(o)) return { runs: 0, offBat: false, out: false };
  return null;
}

type Cached = { at: number; map: ShotMap };
const g = globalThis as unknown as { __shotMaps?: Map<string, Cached> };
const cache = (g.__shotMaps ??= new Map());

const MAX_PAGES = 60;

export async function getShotMap(matchId: string, inningsId: number, live = false): Promise<ShotMap | null> {
  const key = `${matchId}:${inningsId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (live ? 45_000 : 6 * 3600_000)) return hit.map;

  const byBall = new Map<number, Shot>();
  let teamName = '';
  let ts = 9999999999999;

  for (let page = 0; page < MAX_PAGES; page++) {
    let data: any[];
    try {
      const res = await fetch(`${UPSTREAM_BASE_URL}/api/mcenter/commentary-pagination/${matchId}/${inningsId}/${ts}`, {
        cache: 'no-store',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) break;
      data = await res.json();
    } catch {
      break;
    }
    if (!Array.isArray(data) || data.length === 0) break;

    let foundNew = false;
    for (const item of data) {
      if (item.inningsId && item.inningsId !== inningsId) continue;
      if (typeof item.ballMetric !== 'number' || !item.commText || byBall.has(item.ballMetric)) continue;
      const outcome = outcomeOf(item.commText);
      if (!outcome) continue;
      foundNew = true;
      if (!teamName && item.teamName) teamName = item.teamName;
      const isWicket = Array.isArray(item.event) && item.event.includes('wicket');
      const z = outcome.offBat && !isWicket ? zoneOf(item.commText.replace(/<[^>]+>/g, '')) : null;
      byBall.set(item.ballMetric, {
        ball: item.ballMetric,
        batter: item.batsmanDetails?.playerName || '',
        batterId: item.batsmanDetails?.playerId || 0,
        bowler: item.bowlerDetails?.playerName || '',
        runs: outcome.offBat ? outcome.runs : 0,
        out: isWicket || outcome.out,
        zone: z?.zone ?? null,
        angle: z?.angle ?? null,
      });
    }

    const older = data.map((d) => d.timestamp).filter((t) => typeof t === 'number' && t < ts);
    if (!older.length || !foundNew) break;
    ts = Math.min(...older);
  }

  if (!byBall.size) return null;
  const map: ShotMap = {
    matchId,
    inningsId,
    teamName,
    shots: [...byBall.values()].sort((a, b) => a.ball - b.ball),
  };
  cache.set(key, { at: Date.now(), map });
  return map;
}

export function shotsFor(map: ShotMap, batter?: string): Shot[] {
  return batter ? map.shots.filter((s) => batterMatches(s.batter, batter)) : map.shots;
}
