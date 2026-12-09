'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from 'recharts';
import { ImageIcon, Loader2 } from 'lucide-react';
import {
  getWinProbHistory, getInningsOverData, getPartnershipData, getBallMapData, getShotMapAction,
  type WinProbHistory, type InningsOverData, type PartnershipInnings, type BallMapData,
} from '@/app/actions';
import type { ShotMap, Shot } from '@/lib/shot-map';
import { batterMatches } from '@/lib/shot-map-match';
import WinProbabilityChart from './graphs/win-probability-chart';
import WormChart from './graphs/worm-chart';
import RunRateChart from './graphs/run-rate-chart';
import PartnershipsChart from './graphs/partnerships-chart';
import BallMap from './graphs/ball-map';
import OverByOverChart from './over-by-over-chart';
import { cn } from '@/lib/utils';

// The AI answers in text, and can drop two kinds of visual into it:
//   [[viz:wagon inn=1 batter="Shubman Gill"]]   a chart the app draws from real match data
//   ```chart {...json...} ```                    a chart the AI built from numbers in the brief

export type VizKind = 'wagon' | 'worm' | 'runrate' | 'winprob' | 'manhattan' | 'partnerships' | 'ballmap';
const KINDS: VizKind[] = ['wagon', 'worm', 'runrate', 'winprob', 'manhattan', 'partnerships', 'ballmap'];

export type ChartSpec = {
  type: 'bar' | 'line' | 'donut' | 'compare';
  title?: string;
  unit?: string;
  labels?: (string | number)[];
  series?: { name: string; values: number[] }[];
  // compare: two sides, one row per stat
  a?: string;
  b?: string;
  rows?: { label: string; a: number; b: number }[];
};

export type Segment =
  | { type: 'text'; text: string }
  | { type: 'viz'; kind: VizKind; args: Record<string, string> }
  | { type: 'chart'; spec: ChartSpec | null; pending: boolean };

export function parseAnswer(text: string): Segment[] {
  const out: Segment[] = [];
  const re = /```chart\s*([\s\S]*?)(```|$)|\[\[viz:(\w+)([^\]]*)\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
    if (m[0].startsWith('```')) {
      const closed = m[2] === '```';
      let spec: ChartSpec | null = null;
      if (closed) {
        try { spec = JSON.parse(m[1]); } catch { spec = null; }
      }
      out.push({ type: 'chart', spec, pending: !closed });
    } else if (KINDS.includes(m[3] as VizKind)) {
      const args: Record<string, string> = {};
      for (const a of m[4].matchAll(/(\w+)=(?:"([^"]*)"|(\S+))/g)) args[a[1]] = a[2] ?? a[3];
      out.push({ type: 'viz', kind: m[3] as VizKind, args });
    }
    last = re.lastIndex;
    if (m[0].length === 0) re.lastIndex++;
  }
  // Hide a half-streamed "[[viz:..." tag until it closes.
  const tail = text.slice(last).replace(/\[\[[^\]]*$/, '');
  if (tail) out.push({ type: 'text', text: tail });
  return out;
}

const PALETTE = ['#0588F0', '#E6A937', '#22c55e', '#ef4444', '#8b5cf6', '#14b8a6'];

// ---------- data loading (one fetch per match/innings, shared across answers) ----------

const store = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!store.has(key)) {
    const p = load().catch((e) => { store.delete(key); throw e; });
    store.set(key, p);
  }
  return store.get(key) as Promise<T>;
}
async function unwrap<T>(r: Promise<{ success: boolean; data?: T; error?: string }>): Promise<T> {
  const x = await r;
  if (!x.success || !x.data) throw new Error(x.error || 'No data');
  return x.data;
}
async function allOvers(matchId: string): Promise<{ inningsId: number; data: InningsOverData }[]> {
  const res = await Promise.all([1, 2, 3, 4].map((i) => getInningsOverData(matchId, i)));
  return res
    .map((r, i) => ({ inningsId: i + 1, data: r.data! }))
    .filter((r) => r.data && r.data.overs.length > 0);
}

function useData<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let alive = true;
    setState({});
    once(key, load).then(
      (data) => alive && setState({ data: data as T }),
      (e) => alive && setState({ error: (e as Error).message }),
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

// ---------- frame ----------

function Frame({ title, sub, children, foot }: { title: string; sub?: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <figure className="my-2 rounded-xl border border-border/60 bg-background/60 p-3 overflow-hidden">
      <figcaption className="mb-2">
        <p className="font-display text-[15px] leading-tight text-foreground">{title}</p>
        {sub && <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>}
      </figcaption>
      {children}
      {foot && <div className="mt-2 text-[10.5px] text-muted-foreground">{foot}</div>}
    </figure>
  );
}

function Waiting({ label }: { label: string }) {
  return (
    <div className="my-2 h-40 rounded-xl border border-border/60 bg-muted/30 flex items-center justify-center gap-2 text-xs text-muted-foreground">
      <Loader2 className="w-3.5 h-3.5 animate-spin" /> {label}
    </div>
  );
}
function Missing({ label }: { label: string }) {
  return <p className="my-2 text-xs text-muted-foreground italic">{label}</p>;
}

// ---------- wagon wheel ----------

const FOUR = '#3b82f6';
const SIX = '#8b5cf6';

// Field geometry (SVG units). Shots start at the striker's stumps, which sit
// at the lower end of the pitch, below the centre of the ground.
const FIELD_R = 140;
const STUMPS_Y = 18;

// Distance from the striker's stumps to the rope along a direction (radians,
// 0 = straight down the ground). Shorter straight, longer behind the wicket.
function toRope(a: number) {
  const uy = -Math.cos(a);
  const od = STUMPS_Y * uy; // stumps offset (0, STUMPS_Y) dotted with u
  return -od + Math.sqrt(od * od - STUMPS_Y * STUMPS_Y + FIELD_R * FIELD_R);
}

function rayLength(runs: number, a: number) {
  const rope = toRope(a);
  if (runs >= 6) return rope + 9;
  if (runs === 4) return rope - 3;
  if (runs === 3) return rope * 0.7;
  if (runs === 2) return rope * 0.55;
  return rope * 0.36;
}

// Spread shots to the same named position a little, so 10 cover drives don't
// draw as one line. Deterministic, so the picture doesn't jump on re-render.
function jitter(s: Shot) {
  const seed = Math.sin(s.ball * 9301 + s.runs * 49297) * 10000;
  return ((seed - Math.floor(seed)) - 0.5) * 18;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const statLine = (runs: number, balls: number, fours: number, sixes: number) =>
  `${runs} runs${balls ? ` off ${balls} balls` : ''} · ${plural(fours, 'four', 'fours')} · ${plural(sixes, 'six', 'sixes')}`;

// Enough shots with a direction to draw a wheel that means something.
export function canDrawWheel(shots: Shot[]) {
  const scoring = shots.filter((s) => s.runs > 0);
  const placed = scoring.filter((s) => s.angle !== null).length;
  return placed >= 3 && placed >= scoring.length * 0.25;
}

// When the commentary names no fielding positions (common for women's and
// associate matches) there is no honest wheel to draw. Show how the runs
// came instead.
export function ScoringBreakdown({ shots, title }: { shots: Shot[]; title: string }) {
  const balls = shots.length;
  const runs = shots.reduce((n, s) => n + s.runs, 0);
  const count = (f: (s: Shot) => boolean) => shots.filter(f).length;
  const rows = [
    { label: 'Dots', n: count((s) => s.runs === 0 && !s.out), runs: 0 },
    { label: 'Singles', n: count((s) => s.runs === 1), runs: count((s) => s.runs === 1) },
    { label: 'Twos & threes', n: count((s) => s.runs === 2 || s.runs === 3), runs: shots.filter((s) => s.runs === 2 || s.runs === 3).reduce((n, s) => n + s.runs, 0) },
    { label: 'Fours', n: count((s) => s.runs === 4), runs: count((s) => s.runs === 4) * 4, color: FOUR },
    { label: 'Sixes', n: count((s) => s.runs === 6), runs: count((s) => s.runs === 6) * 6, color: SIX },
  ];
  const max = Math.max(1, ...rows.map((r) => r.n));
  const boundaryRuns = rows[3].runs + rows[4].runs;
  return (
    <Frame
      title={title.replace(/: wagon wheel$/, ': how the runs came')}
      sub={statLine(runs, balls, rows[3].n, rows[4].n)}
      foot="The commentary for this match doesn't say where shots went, so there is no wagon wheel. This is every ball faced, by outcome."
    >
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-3 text-[12px]">
            <span className="text-muted-foreground">{r.label}</span>
            <span className="h-2 rounded-full bg-muted overflow-hidden">
              <span
                className="block h-full rounded-full bg-foreground/40"
                style={{ width: `${(r.n / max) * 100}%`, ...(r.color ? { background: r.color } : {}) }}
              />
            </span>
            <span className="text-right tabular-nums text-foreground">
              {r.n}
              {r.runs > 0 && r.label !== 'Singles' && <span className="text-muted-foreground"> · {r.runs}r</span>}
            </span>
          </li>
        ))}
      </ul>
      {runs > 0 && (
        <p className="mt-4 text-[12px] text-muted-foreground">
          {Math.round((boundaryRuns / runs) * 100)}% of runs in boundaries · dot-ball rate {Math.round((rows[0].n / Math.max(1, balls)) * 100)}%
        </p>
      )}
    </Frame>
  );
}

export function WagonWheel({ shots, title, sub }: { shots: Shot[]; title: string; sub?: string }) {
  const [boundariesOnly, setBoundariesOnly] = useState(false);
  const scoring = shots.filter((s) => s.runs > 0);
  const placed = scoring.filter((s) => s.angle !== null);
  const drawn = boundariesOnly ? placed.filter((s) => s.runs >= 4) : placed;
  const runs = scoring.reduce((n, s) => n + s.runs, 0);
  const balls = shots.length;
  const fours = scoring.filter((s) => s.runs === 4).length;
  const sixes = scoring.filter((s) => s.runs === 6).length;
  const offRuns = placed.filter((s) => s.angle! > 0 && s.angle! < 180).reduce((n, s) => n + s.runs, 0);
  const legRuns = placed.filter((s) => s.angle! < 0).reduce((n, s) => n + s.runs, 0);
  const sideTotal = offRuns + legRuns || 1;

  const zones = useMemo(() => {
    const z = new Map<string, number>();
    for (const s of placed) z.set(s.zone!, (z.get(s.zone!) || 0) + s.runs);
    return [...z.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  }, [placed]);

  const C = 160;
  return (
    <Frame
      title={title}
      sub={sub ?? statLine(runs, balls, fours, sixes)}
      foot={`Directions read from ball-by-ball commentary (${placed.length} of ${scoring.length} scoring shots placed). Off side drawn on the right for every batter.`}
    >
      <div className="relative">
        <svg viewBox="0 0 320 320" className="w-full max-w-[300px] mx-auto block" role="img" aria-label={`Wagon wheel: ${title}`}>
          <circle cx={C} cy={C} r={140} className="fill-emerald-900/40 dark:fill-emerald-950/60" />
          <circle cx={C} cy={C} r={140} fill="none" className="stroke-foreground/50" strokeWidth={1.5} />
          <circle cx={C} cy={C} r={62} fill="none" className="stroke-foreground/25" strokeWidth={1} strokeDasharray="3 4" />
          <rect x={C - 5} y={C - 22} width={10} height={44} rx={1.5} className="fill-amber-200/50" />
          {/* striker's stumps */}
          <rect x={C - 3.5} y={C + STUMPS_Y - 1} width={7} height={2.4} rx={0.6} className="fill-foreground/80" />
          <text x={C + 128} y={C + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-semibold tracking-widest">OFF</text>
          <text x={C - 128} y={C + 4} textAnchor="start" className="fill-muted-foreground text-[10px] font-semibold tracking-widest">LEG</text>
          {drawn.map((s, i) => {
            const a = ((s.angle! + jitter(s)) * Math.PI) / 180;
            const len = rayLength(s.runs, a);
            const x = C + Math.sin(a) * len;
            const y = C + STUMPS_Y - Math.cos(a) * len;
            const color = s.runs >= 6 ? SIX : s.runs === 4 ? FOUR : undefined;
            return (
              <g key={i}>
                <line
                  x1={C} y1={C + STUMPS_Y} x2={x} y2={y}
                  stroke={color}
                  className={color ? undefined : 'stroke-foreground/35'}
                  strokeWidth={s.runs >= 4 ? 1.6 : 1}
                  strokeLinecap="round"
                >
                  <title>{`${s.ball}: ${s.runs} to ${s.zone}${s.batter ? ` (${s.batter})` : ''}`}</title>
                </line>
                {s.runs >= 6 && <circle cx={x} cy={y} r={2.2} fill={SIX} />}
              </g>
            );
          })}
          {/* Pitch ends, small and drawn last so the rays never hide them. */}
          <g className="fill-muted-foreground text-[7px] font-semibold tracking-[0.12em]" style={{ paintOrder: 'stroke', stroke: 'hsl(var(--card))', strokeWidth: 3, strokeLinejoin: 'round' }}>
            <text x={C} y={C - 27} textAnchor="middle">BOWLER&apos;S END</text>
            <text x={C} y={C + STUMPS_Y + 11} textAnchor="middle">BATTER&apos;S END</text>
          </g>
        </svg>
      </div>

      <div className="mt-2 grid grid-cols-[auto_1fr_auto] items-center gap-2 text-[11px]">
        <span className="text-muted-foreground">Leg {Math.round((legRuns / sideTotal) * 100)}%</span>
        <div className="h-1.5 rounded-full bg-muted overflow-hidden flex">
          <div className="h-full bg-foreground/40" style={{ width: `${(legRuns / sideTotal) * 100}%` }} />
          <div className="h-full bg-primary" style={{ width: `${(offRuns / sideTotal) * 100}%` }} />
        </div>
        <span className="text-muted-foreground">Off {Math.round((offRuns / sideTotal) * 100)}%</span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-0.5 rounded" style={{ background: FOUR }} /> Four</span>
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-0.5 rounded" style={{ background: SIX }} /> Six</span>
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-0.5 rounded bg-foreground/40" /> 1-3</span>
        {zones.length > 0 && (
          <span className="ml-auto text-foreground/80">
            Best: {zones.map(([z, r]) => `${z} ${r}`).join(' · ')}
          </span>
        )}
      </div>
      <button
        onClick={() => setBoundariesOnly((b) => !b)}
        className={cn(
          'mt-2 h-7 px-2.5 rounded-full text-[11px] font-medium border transition-colors',
          boundariesOnly ? 'bg-foreground text-background border-foreground' : 'border-border hover:bg-muted'
        )}
      >
        Boundaries only
      </button>
    </Frame>
  );
}

function WagonArt({ matchId, inn, batter, live, caption }: { matchId: string; inn: number; batter?: string; live?: boolean; caption: string }) {
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [src, setSrc] = useState('');
  const [err, setErr] = useState('');

  const draw = async () => {
    setState('loading');
    const q = new URLSearchParams({ match: matchId, inn: String(inn), ...(batter ? { batter } : {}), ...(live ? { live: '1' } : {}) });
    try {
      const res = await fetch(`/api/ai/wagon-art?${q}&v=2`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'AI could not draw this.');
      setSrc(URL.createObjectURL(await res.blob()));
      setState('done');
    } catch (e) {
      setErr((e as Error).message);
      setState('error');
    }
  };

  if (state === 'done') {
    return (
      <figure className="my-2 relative rounded-xl overflow-hidden border border-border/60">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`AI artwork of ${caption}`} className="w-full block" />
        <figcaption className="absolute left-0 right-0 bottom-0 px-3 py-2 bg-gradient-to-t from-black/80 to-transparent text-white">
          <p className="font-display text-sm leading-tight">{caption}</p>
          <p className="text-[10px] text-white/70">AI artwork from the shot data. Illustrative: the chart above is exact.</p>
        </figcaption>
        <a href={src} download={`${caption.replace(/\W+/g, '-').toLowerCase()}-wagon-wheel.jpg`} className="absolute top-2 right-2 h-7 px-2.5 rounded-full bg-black/60 text-white text-[11px] font-medium inline-flex items-center">
          Save
        </a>
      </figure>
    );
  }
  return (
    <div className="my-1">
      <button
        onClick={draw}
        disabled={state === 'loading'}
        className="h-8 px-3 rounded-full border border-border bg-card/60 hover:bg-muted text-[12px] font-medium inline-flex items-center gap-1.5 disabled:opacity-70"
      >
        {state === 'loading' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
        {state === 'loading' ? 'Drawing artwork…' : 'Make AI artwork'}
      </button>
      {state === 'error' && <p className="mt-1 text-[11px] text-destructive">{err}</p>}
    </div>
  );
}

function WagonViz({ matchId, args, live }: { matchId: string; args: Record<string, string>; live?: boolean }) {
  const inn = Math.min(4, Math.max(1, Number(args.inn) || 1));
  const batter = args.batter?.trim() || undefined;
  const { data, error } = useData<ShotMap>(`wagon:${matchId}:${inn}`, () => unwrap(getShotMapAction(matchId, inn, live)));
  if (error) return <Missing label="Wagon wheel isn't available for this innings yet." />;
  if (!data) return <Waiting label="Plotting every shot…" />;
  const shots = batter ? data.shots.filter((s) => batterMatches(s.batter, batter)) : data.shots;
  if (!shots.length) return <Missing label={`No shots found for ${batter} in this innings.`} />;
  const name = batter ? (shots.find((s) => s.batter.includes(' '))?.batter || batter) : `${data.teamName || 'Team'}, innings ${inn}`;
  const title = `${name}: wagon wheel`;
  // No directions in the commentary: no wheel, and no artwork that would
  // invent one.
  if (!canDrawWheel(shots)) return <ScoringBreakdown shots={shots} title={title} />;
  return (
    <>
      <WagonWheel shots={shots} title={title} />
      <WagonArt matchId={matchId} inn={inn} batter={batter} live={live} caption={name} />
    </>
  );
}

// ---------- data charts the app already has ----------

function DataViz({ matchId, kind, args, live }: { matchId: string; kind: VizKind; args: Record<string, string>; live?: boolean }) {
  const inn = Math.min(4, Math.max(1, Number(args.inn) || 1));
  const loaders: Record<Exclude<VizKind, 'wagon'>, [string, () => Promise<unknown>]> = {
    winprob: [`wp:${matchId}`, () => unwrap(getWinProbHistory(matchId))],
    worm: [`overs:${matchId}`, () => allOvers(matchId)],
    runrate: [`overs:${matchId}`, () => allOvers(matchId)],
    manhattan: [`overs:${matchId}`, () => allOvers(matchId)],
    partnerships: [`pship:${matchId}`, () => unwrap(getPartnershipData(matchId))],
    ballmap: [`bm:${matchId}:${inn}`, () => unwrap(getBallMapData(matchId, inn))],
  };
  const [key, load] = loaders[kind as Exclude<VizKind, 'wagon'>];
  const { data, error } = useData<unknown>(key, load);
  if (error) return <Missing label="That chart isn't available for this match yet." />;
  if (!data) return <Waiting label="Drawing the chart…" />;

  switch (kind) {
    case 'winprob':
      return <Frame title="Win probability" sub="How the match tilted"><WinProbabilityChart data={data as WinProbHistory} /></Frame>;
    case 'worm':
      return <Frame title="Worm" sub="Cumulative runs, side by side"><WormChart allInnings={data as { inningsId: number; data: InningsOverData }[]} /></Frame>;
    case 'runrate':
      return <Frame title="Run rate" sub="Scoring pace through the innings"><RunRateChart allInnings={data as { inningsId: number; data: InningsOverData }[]} /></Frame>;
    case 'manhattan': {
      const o = (data as { inningsId: number; data: InningsOverData }[]).find((x) => x.inningsId === inn);
      if (!o) return <Missing label="No over data for that innings." />;
      return <Frame title={`Over by over: ${o.data.teamName}`} sub="Runs and wickets each over"><OverByOverChart data={o.data} /></Frame>;
    }
    case 'partnerships': {
      const p = (data as PartnershipInnings[]).find((x) => x.inningsId === inn) || (data as PartnershipInnings[])[0];
      if (!p) return <Missing label="No partnerships yet." />;
      return <Frame title={`Partnerships: ${p.teamShortName || p.teamName}`}><PartnershipsChart data={p} /></Frame>;
    }
    case 'ballmap':
      return <Frame title="Ball map" sub={`Innings ${inn}, every ball`}><BallMap data={data as BallMapData} /></Frame>;
    default:
      return null;
  }
}

// ---------- charts the AI specifies ----------

const axis = { fontSize: 10, fill: 'hsl(var(--muted-foreground))' };
const tip = {
  contentStyle: { background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 10, fontSize: 12 },
  labelStyle: { color: 'hsl(var(--foreground))' },
};

export function SpecChart({ spec }: { spec: ChartSpec }) {
  const title = spec.title || 'Chart';
  const sub = spec.unit ? `In ${spec.unit}` : undefined;

  if (spec.type === 'compare' && spec.rows?.length) {
    return (
      <Frame title={title} sub={sub}>
        <div className="flex justify-between text-[11px] font-semibold mb-1.5">
          <span style={{ color: PALETTE[0] }}>{spec.a}</span>
          <span style={{ color: PALETTE[1] }}>{spec.b}</span>
        </div>
        <div className="space-y-2">
          {spec.rows.map((r) => {
            const max = Math.max(Math.abs(r.a), Math.abs(r.b)) || 1;
            return (
              <div key={r.label}>
                <div className="flex justify-between text-[11px] tabular-nums">
                  <span className={cn(r.a > r.b && 'font-semibold text-foreground')}>{r.a}</span>
                  <span className="text-muted-foreground">{r.label}</span>
                  <span className={cn(r.b > r.a && 'font-semibold text-foreground')}>{r.b}</span>
                </div>
                <div className="mt-0.5 grid grid-cols-2 gap-0.5 h-1.5">
                  <div className="flex justify-end rounded-l-full bg-muted overflow-hidden">
                    <div className="h-full" style={{ width: `${(Math.abs(r.a) / max) * 100}%`, background: PALETTE[0] }} />
                  </div>
                  <div className="rounded-r-full bg-muted overflow-hidden">
                    <div className="h-full" style={{ width: `${(Math.abs(r.b) / max) * 100}%`, background: PALETTE[1] }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Frame>
    );
  }

  const labels = spec.labels || [];
  const series = (spec.series || []).filter((s) => Array.isArray(s.values));
  if (!series.length) return <Missing label="The AI's chart came back empty." />;

  if (spec.type === 'donut') {
    const s = series[0];
    const rows = s.values.map((v, i) => ({ name: String(labels[i] ?? i + 1), value: v }));
    return (
      <Frame title={title} sub={sub}>
        <ResponsiveContainer width="100%" height={200}>
          <PieChart>
            <Pie data={rows} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={2} stroke="none">
              {rows.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
            </Pie>
            <Tooltip {...tip} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
          </PieChart>
        </ResponsiveContainer>
      </Frame>
    );
  }

  const rows = labels.map((l, i) => {
    const r: Record<string, string | number> = { label: String(l) };
    for (const s of series) r[s.name] = s.values[i] ?? 0;
    return r;
  });
  const Chart = spec.type === 'line' ? LineChart : BarChart;
  return (
    <Frame title={title} sub={sub}>
      <ResponsiveContainer width="100%" height={210}>
        <Chart data={rows} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={42} />
          <Tooltip {...tip} cursor={{ fill: 'hsl(var(--muted) / 0.4)' }} />
          {series.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {series.map((s, i) =>
            spec.type === 'line' ? (
              <Line key={s.name} type="monotone" dataKey={s.name} stroke={PALETTE[i % PALETTE.length]} strokeWidth={2} dot={false} />
            ) : (
              <Bar key={s.name} dataKey={s.name} fill={PALETTE[i % PALETTE.length]} radius={[4, 4, 0, 0]} maxBarSize={28} />
            )
          )}
        </Chart>
      </ResponsiveContainer>
    </Frame>
  );
}

// ---------- entry ----------

export function AiVisual({ seg, matchId, live }: { seg: Exclude<Segment, { type: 'text' }>; matchId: string; live?: boolean }) {
  if (seg.type === 'chart') {
    if (seg.pending) return <Waiting label="Building the chart…" />;
    if (!seg.spec) return <Missing label="Couldn't draw that chart." />;
    return <SpecChart spec={seg.spec} />;
  }
  if (seg.kind === 'wagon') return <WagonViz matchId={matchId} args={seg.args} live={live} />;
  return <DataViz matchId={matchId} kind={seg.kind} args={seg.args} live={live} />;
}
