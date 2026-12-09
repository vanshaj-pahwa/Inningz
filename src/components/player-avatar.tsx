'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { getMatchSquads } from '@/app/actions';
import { cn } from '@/lib/utils';

// Small round player photo; initials when we have no picture.
export function PlayerAvatar({ name, src, size, className }: { name: string; src?: string; size: number; className?: string }) {
    const [failed, setFailed] = useState(false);
    const initials = name.split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    return (
        <span
            className={cn(
                'shrink-0 rounded-full overflow-hidden bg-muted ring-1 ring-border/60 inline-flex items-center justify-center text-[9px] font-semibold text-muted-foreground',
                className,
            )}
            style={{ width: size, height: size }}
            aria-hidden
        >
            {src && !failed ? (
                <Image src={src} alt="" width={size * 2} height={size * 2} unoptimized onError={() => setFailed(true)} className="w-full h-full object-cover object-top" />
            ) : (
                initials
            )}
        </span>
    );
}

type Roster = { photos: Map<string, string>; ids: Map<string, string> };

// One squads request per match, shared by every component on the page.
const rosters = new Map<string, Promise<Roster>>();

function loadRoster(matchId: string): Promise<Roster> {
    let p = rosters.get(matchId);
    if (!p) {
        p = getMatchSquads(matchId).then((res) => {
            const photos = new Map<string, string>();
            const ids = new Map<string, string>();
            if (res.success && res.squads) {
                for (const t of [res.squads.team1, res.squads.team2]) {
                    for (const pl of [...t.playingXI, ...t.bench]) {
                        const key = pl.name.split('(')[0].trim().toLowerCase();
                        if (pl.imageUrl) photos.set(key, pl.imageUrl);
                        if (pl.profileId) ids.set(key, pl.profileId);
                    }
                }
            }
            return { photos, ids };
        });
        p.catch(() => rosters.delete(matchId));
        rosters.set(matchId, p);
    }
    return p;
}

const clean = (n: string) => n.toLowerCase().replace('*', '').split('(')[0].trim();

function lookup(map: Map<string, string>, name: string): string | undefined {
    const key = clean(name);
    const hit = map.get(key);
    if (hit) return hit;
    // "J Clayton" / "Clayton" in one feed, "Jack Clayton" in another.
    const last = key.split(' ').pop() || '';
    for (const [n, v] of map) if (n.split(' ').pop() === last && n[0] === key[0]) return v;
    return undefined;
}

/** Photos and profile ids for this match's players, by name. */
export function usePlayerPhotos(matchId: string) {
    const [roster, setRoster] = useState<Roster | null>(null);
    useEffect(() => {
        if (!matchId) return;
        let alive = true;
        loadRoster(matchId).then((r) => { if (alive) setRoster(r); }).catch(() => {});
        return () => { alive = false; };
    }, [matchId]);
    return {
        photoFor: (name: string) => (roster ? lookup(roster.photos, name) : undefined),
        squadIdFor: (name: string) => (roster ? lookup(roster.ids, name) : undefined),
    };
}
