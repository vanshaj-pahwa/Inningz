'use client';

import { useState } from 'react';
import type { AuctionTeam, PlayerRef, SquadMember } from '@/lib/ai/types';
import { iplTeamColor } from '@/lib/ipl-teams';
import { playerFaceImageUrl } from '@/lib/upstream';
import { usePlayerProfile } from '@/contexts/player-profile-context';

/**
 * Overseas marker, the same on every device: a 3D airplane (Microsoft Fluent
 * Emoji, MIT) instead of the platform emoji, which is flat on Windows.
 */
export function Overseas({ className = '' }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/emoji/airplane.png"
      alt="Overseas player"
      title="Overseas player"
      width={16}
      height={16}
      draggable={false}
      className={`inline-block h-[1.05em] w-[1.05em] shrink-0 select-none align-[-0.15em] ${className}`}
    />
  );
}

// ─── Player face ─────────────────────────────────────────────────────────────

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');

const SIZES = { xs: 'h-7 w-7 text-[9px]', sm: 'h-9 w-9 text-[10px]', md: 'h-12 w-12 text-xs', lg: 'h-20 w-20 text-base' } as const;

/** Round headshot; falls back to initials. Opens the player profile when we know who it is. */
export function PlayerFace({
  name, imageId, profileId, size = 'sm', ring,
}: { name: string; imageId?: number | null; profileId?: string; size?: keyof typeof SIZES; ring?: string }) {
  const { openPlayer } = usePlayerProfile();
  const [failed, setFailed] = useState(false);
  const face = (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted font-semibold text-muted-foreground ring-2 ${SIZES[size]}`}
      style={{ ['--tw-ring-color' as string]: ring ?? 'hsl(var(--card))' }}
    >
      {imageId && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={playerFaceImageUrl(imageId)}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        initials(name)
      )}
    </span>
  );
  if (!profileId) return face;
  return (
    <button type="button" onClick={() => openPlayer(profileId, name)} aria-label={`Open ${name}'s profile`} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {face}
    </button>
  );
}

function TeamMarkMini({ code }: { code: string }) {
  return (
    <span className="inline-flex h-5 min-w-8 items-center justify-center rounded px-1 text-[9px] font-bold tracking-wide text-white ring-1 ring-inset ring-white/10" style={{ background: iplTeamColor(code) }}>
      {code}
    </span>
  );
}

// ─── Most wanted: players several teams are expected to chase ────────────────

type Wanted = { name: string; detail: string; teams: string[] } & PlayerRef;

export function mostWanted(teams: AuctionTeam[], limit = 8): Wanted[] {
  const map = new Map<string, Wanted>();
  for (const t of teams) {
    for (const p of t.players) {
      const key = p.name.toLowerCase();
      const cur = map.get(key);
      if (cur) {
        if (!cur.teams.includes(t.code)) cur.teams.push(t.code);
        if (!cur.imageId && p.imageId) Object.assign(cur, { imageId: p.imageId, profileId: p.profileId, role: p.role });
      } else {
        map.set(key, { name: p.name, detail: p.detail, teams: [t.code], profileId: p.profileId, imageId: p.imageId, role: p.role });
      }
    }
  }
  return [...map.values()]
    .sort((a, b) => b.teams.length - a.teams.length || Number(!!b.imageId) - Number(!!a.imageId))
    .slice(0, limit);
}

export function MostWanted({ players }: { players: Wanted[] }) {
  return (
    <div className="-mx-4 md:mx-0 px-4 md:px-0 flex md:grid md:grid-cols-4 gap-3 overflow-x-auto no-scrollbar snap-x">
      {players.map((p) => (
        <div key={p.name} className="surface-card snap-start shrink-0 w-56 md:w-auto p-4 flex flex-col">
          <div className="flex items-center gap-3">
            <PlayerFace name={p.name} imageId={p.imageId} profileId={p.profileId} size="lg" ring="hsl(var(--border))" />
            <div className="min-w-0">
              <p className="font-display text-lg leading-tight text-foreground">{p.name}</p>
              {p.role && <p className="text-[11px] text-muted-foreground mt-0.5">{p.role}</p>}
            </div>
          </div>
          <p className="text-[12px] text-muted-foreground leading-snug mt-3 line-clamp-3">{p.detail}</p>
          <div className="mt-auto pt-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">
              {p.teams.length > 1 ? `${p.teams.length} teams in for him` : 'Likely bidder'}
            </p>
            <div className="flex flex-wrap gap-1">{p.teams.map((c) => <TeamMarkMini key={c} code={c} />)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Who has the money ───────────────────────────────────────────────────────

/** "₹47.45 Cr" → 47.45; "₹75 L" → 0.75. */
export function crore(text: string): number | null {
  const m = text.replace(/,/g, '').match(/([\d.]+)\s*(cr|crore|l|lakh)?/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  return /^l/i.test(m[2] || '') ? n / 100 : n;
}

export function PurseChart({ teams }: { teams: AuctionTeam[] }) {
  const rows = teams
    .map((t) => ({ t, cr: crore(t.purseLeft) }))
    .filter((r): r is { t: AuctionTeam; cr: number } => r.cr !== null)
    .sort((a, b) => b.cr - a.cr);
  if (rows.length < 3) return null;
  const max = rows[0].cr || 1;
  return (
    <div className="surface-card p-4 md:p-5">
      <div className="grid grid-cols-[3rem_1fr_auto] md:grid-cols-[3.5rem_1fr_5.5rem_7rem] gap-x-3 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground pb-2 border-b border-border/60">
        <span>Team</span><span>Purse left</span><span className="text-right">₹ Cr</span><span className="hidden md:block text-right">Slots · OS</span>
      </div>
      <ol>
        {rows.map(({ t, cr }) => (
          <li key={t.code} className="grid grid-cols-[3rem_1fr_auto] md:grid-cols-[3.5rem_1fr_5.5rem_7rem] items-center gap-x-3 py-2 border-b border-border/40 last:border-b-0">
            <TeamMarkMini code={t.code} />
            <span className="h-2.5 rounded-sm bg-muted overflow-hidden">
              <span className="block h-full rounded-sm" style={{ width: `${(cr / max) * 100}%`, background: iplTeamColor(t.code) }} />
            </span>
            <span className="text-sm font-semibold tabular-nums text-right text-foreground">{cr.toFixed(2)}</span>
            <span className="hidden md:block text-xs tabular-nums text-right text-muted-foreground">
              {t.slotsLeft ?? '—'} · {t.overseasSlotsLeft ?? '—'}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-muted-foreground mt-3">Slots = squad places left to fill · OS = overseas places left.</p>
    </div>
  );
}

// ─── Squad faces ─────────────────────────────────────────────────────────────

/** Face preview of the squad; tapping it opens the full squad. */
export function SquadStack({ squad, max = 8, onOpen }: { squad: SquadMember[]; max?: number; onOpen?: () => void }) {
  if (!squad.length) return null;
  const shown = squad.slice(0, max);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`See all ${squad.length} players`}
      className="group/stack flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex -space-x-2">
        {shown.map((p) => <PlayerFace key={p.id} name={p.name} imageId={p.imageId} size="xs" />)}
      </span>
      <span className="ml-2 text-[11px] font-medium text-muted-foreground tabular-nums group-hover/stack:text-foreground underline-offset-2 group-hover/stack:underline">
        {squad.length > max ? `+${squad.length - max}` : ''} Squad
      </span>
    </button>
  );
}

const ROLE_ORDER = ['Batsman', 'WK-Batsman', 'Batting Allrounder', 'Bowling Allrounder', 'Bowler'];
const ROLE_LABEL: Record<string, string> = {
  Batsman: 'Batters', 'WK-Batsman': 'Keepers', 'Batting Allrounder': 'All-rounders', 'Bowling Allrounder': 'All-rounders', Bowler: 'Bowlers',
};

export function SquadGrid({ squad }: { squad: SquadMember[] }) {
  const groups = new Map<string, SquadMember[]>();
  for (const p of [...squad].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role))) {
    const label = ROLE_LABEL[p.role] ?? 'Others';
    groups.set(label, [...(groups.get(label) ?? []), p]);
  }
  return (
    <div className="space-y-3">
      {[...groups.entries()].map(([label, members]) => (
        <div key={label}>
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">{label}</p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {members.map((p) => (
              <li key={p.id} className="flex items-center gap-2 min-w-0">
                <PlayerFace name={p.name} imageId={p.imageId} profileId={p.id} size="xs" ring={p.isNew ? 'rgb(16 185 129)' : undefined} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1 text-[12px] text-foreground/85">
                    <span className="truncate">{p.name}</span>
                    {p.overseas && <Overseas />}
                  </span>
                  {(p.isNew || p.price) && (
                    <span className="block text-[10px] tabular-nums text-muted-foreground leading-tight">
                      {p.isNew && <span className="font-bold text-emerald-600 dark:text-emerald-400 mr-1">NEW</span>}
                      {p.price}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export type { Wanted };
