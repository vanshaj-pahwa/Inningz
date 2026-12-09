'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { useMatches } from '@/contexts/matches-context';
import { useRecentHistoryContext } from '@/contexts/recent-history-context';
import { getSeriesSchedule } from '@/app/actions';
import { Search } from 'lucide-react';
import { cn, buildMatchHref, buildPlayerHref, buildTeamHref } from '@/lib/utils';
import { usePlayerProfile } from '@/contexts/player-profile-context';
import type { SearchEntry } from '@/app/api/search-index/route';

type SeriesLite = { name: string; seriesId: string; dateRange: string; category: string };

const CommandPaletteContext = createContext<{ open: () => void } | null>(null);

export function useCommandPalette() {
    const ctx = useContext(CommandPaletteContext);
    if (!ctx) throw new Error('useCommandPalette must be used within CommandPaletteProvider');
    return ctx;
}

export function CommandPaletteTrigger({ className }: { className?: string }) {
    const { open } = useCommandPalette();
    return (
        <button
            type="button"
            onClick={open}
            aria-label="Search (press /)"
            className={cn(
                'inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/40 hover:bg-card/70 transition-colors px-3 h-10 text-muted-foreground',
                className
            )}
        >
            <Search className="w-4 h-4" />
            <span className="hidden sm:inline text-xs">Search</span>
            <kbd className="hidden sm:inline-flex items-center rounded-md border border-border/70 bg-muted/50 px-1.5 py-0.5 text-[10px] font-mono">
                /
            </kbd>
        </button>
    );
}

type Item = {
    id: string;
    kind: 'match' | 'series' | 'recent-match' | 'recent-series' | 'recent-player' | 'player' | 'team';
    title: string;
    subtitle?: string;
    href: string;
    group: string;
    /** Players open in the profile popup, like everywhere else in the app. */
    profileId?: string;
};

export default function CommandPaletteProvider({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const { openPlayer } = usePlayerProfile();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    const { liveMatches } = useMatches();
    const { history } = useRecentHistoryContext();
    const [series, setSeries] = useState<SeriesLite[]>([]);
    const seriesFetched = useRef(false);
    const [people, setPeople] = useState<SearchEntry[]>([]);
    const peopleFetched = useRef(false);

    // Players and teams index, loaded on first open.
    useEffect(() => {
        if (!open || peopleFetched.current) return;
        peopleFetched.current = true;
        fetch('/api/search-index')
            .then((r) => r.json())
            .then((d: { entries?: SearchEntry[] }) => setPeople(d.entries || []))
            .catch(() => { peopleFetched.current = false; });
    }, [open]);

    // Fetch all series on first palette open (cached for the session)
    useEffect(() => {
        if (!open || seriesFetched.current) return;
        seriesFetched.current = true;
        (async () => {
            try {
                const res = await getSeriesSchedule();
                if (res.success && res.data) {
                    const all: SeriesLite[] = [];
                    res.data.months.forEach((m) => {
                        m.series.forEach((s) => {
                            all.push({
                                name: s.name,
                                seriesId: s.seriesId,
                                dateRange: s.dateRange,
                                category: s.category,
                            });
                        });
                    });
                    setSeries(all);
                }
            } catch {
                seriesFetched.current = false;
            }
        })();
    }, [open]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                const target = e.target as HTMLElement | null;
                if (target) {
                    const tag = target.tagName;
                    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
                }
                e.preventDefault();
                setOpen(true);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // "/?q=kohli" (the site's search URL) opens the palette with that query.
    const pendingQuery = useRef<string | null>(null);
    useEffect(() => {
        const q = new URLSearchParams(window.location.search).get('q');
        if (q) {
            pendingQuery.current = q.slice(0, 80);
            setOpen(true);
        }
    }, []);

    useEffect(() => {
        if (open) {
            setQuery(pendingQuery.current ?? '');
            pendingQuery.current = null;
            setActiveIndex(0);
            // Skip auto-focus on mobile viewports so the soft keyboard doesn't pop up
            const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
            if (!isMobile) {
                requestAnimationFrame(() => inputRef.current?.focus());
            }
        }
    }, [open]);

    const items = useMemo<Item[]>(() => {
        const out: Item[] = [];

        // Live matches
        liveMatches.forEach((m) => {
            out.push({
                id: `live-${m.matchId}`,
                kind: 'match',
                title: m.title,
                subtitle: m.status,
                href: buildMatchHref(m.matchId, m.title),
                group: 'Matches',
            });
        });

        // Series
        series.forEach((s) => {
            out.push({
                id: `series-${s.seriesId}`,
                kind: 'series',
                title: s.name,
                subtitle: `${s.dateRange} · ${s.category}`,
                href: `/series/${s.seriesId}/${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
                group: 'Series',
            });
        });

        // Recent history (skip matches that are already in live list)
        const liveIds = new Set(liveMatches.map((m) => m.matchId));
        history.forEach((h) => {
            if (h.type === 'match' && liveIds.has(h.id)) return;
            const kind =
                h.type === 'match' ? 'recent-match' :
                    h.type === 'series' ? 'recent-series' : 'recent-player';
            const href =
                h.type === 'match' ? buildMatchHref(h.id, h.title) :
                    h.type === 'series' ? `/series/${h.id}/${h.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}` :
                        buildPlayerHref(h.id, h.title);
            out.push({
                id: `hist-${h.type}-${h.id}`,
                kind,
                title: h.title,
                subtitle: h.subtitle,
                href,
                group: 'Recent',
                ...(h.type === 'player' ? { profileId: h.id } : {}),
            });
        });

        return out;
    }, [liveMatches, history, series]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return items;
        const base = items.filter((it) =>
            it.title.toLowerCase().includes(q) ||
            (it.subtitle?.toLowerCase().includes(q) ?? false)
        );
        // Players and teams only appear once you type. Names that start with
        // the query ("koh" -> "Virat Kohli") rank above loose matches.
        const score = (e: SearchEntry) => {
            const n = e.n.toLowerCase();
            if (n.startsWith(q)) return 0;
            if (n.split(/\s+/).some((w) => w.startsWith(q))) return 1;
            if (n.includes(q)) return 2;
            if (e.s.toLowerCase().includes(q)) return 3;
            return 9;
        };
        const hits = people
            .map((e) => ({ e, r: score(e) }))
            .filter((x) => x.r < 9)
            .sort((a, b) => a.r - b.r || a.e.n.localeCompare(b.e.n));
        const teams: Item[] = hits.filter((x) => x.e.k === 't').slice(0, 5).map(({ e }) => ({
            id: 'team-' + e.id, kind: 'team', title: e.n, subtitle: e.s,
            href: buildTeamHref(e.id, e.n) || '/', group: 'Teams',
        }));
        const players: Item[] = hits.filter((x) => x.e.k === 'p').slice(0, 8).map(({ e }) => ({
            id: 'player-' + e.id, kind: 'player', title: e.n, subtitle: e.s, profileId: e.id,
            href: buildPlayerHref(e.id, e.n), group: 'Players',
        }));
        return [...base, ...teams, ...players];
    }, [items, query, people]);

    // Group items while preserving filtered order
    const grouped = useMemo(() => {
        const map = new Map<string, Item[]>();
        filtered.forEach((it) => {
            if (!map.has(it.group)) map.set(it.group, []);
            map.get(it.group)!.push(it);
        });
        return Array.from(map.entries());
    }, [filtered]);

    useEffect(() => {
        setActiveIndex(0);
    }, [query]);

    const select = (item: Item) => {
        setOpen(false);
        if (item.profileId) openPlayer(item.profileId, item.title);
        else router.push(item.href);
    };

    const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((i) => Math.min(i + 1, filtered.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const item = filtered[activeIndex];
            if (item) select(item);
        }
    };

    useEffect(() => {
        const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
        el?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex]);

    // Index-lookup from grouped render
    let runningIdx = -1;

    return (
        <CommandPaletteContext.Provider value={{ open: () => setOpen(true) }}>
            {children}
            <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="max-w-xl p-0 rounded-2xl overflow-hidden gap-0">
                <DialogHeader className="sr-only">
                    <DialogTitle>Command palette</DialogTitle>
                </DialogHeader>
                <div className="flex items-center gap-3 px-4 py-3 pr-12 border-b border-border/50">
                    <Search className="w-4 h-4 text-muted-foreground shrink-0" />
                    <input
                        ref={inputRef}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={onInputKeyDown}
                        placeholder="Search matches, series, players, teams…"
                        className="flex-1 bg-transparent outline-none text-sm placeholder:text-muted-foreground"
                    />
                </div>
                <div ref={listRef} className="max-h-[60vh] overflow-y-auto py-2">
                    {filtered.length === 0 && (
                        <div className="flex flex-col items-center justify-center py-10 gap-2 text-muted-foreground">
                            <Search className="w-5 h-5" />
                            <p className="text-sm">{people.length === 0 && query.trim() ? 'Searching players and teams…' : <>No results for &quot;{query}&quot;</>}</p>
                        </div>
                    )}
                    {grouped.map(([group, groupItems]) => (
                        <div key={group} className="mb-1">
                            <div className="px-4 py-1.5 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                                {group}
                            </div>
                            {groupItems.map((it) => {
                                runningIdx += 1;
                                const idx = runningIdx;
                                const active = idx === activeIndex;
                                return (
                                    <button
                                        key={it.id}
                                        data-idx={idx}
                                        onMouseEnter={() => setActiveIndex(idx)}
                                        onClick={() => select(it)}
                                        className={cn(
                                            'w-full flex flex-col items-start gap-0.5 px-4 py-2.5 text-left transition-colors',
                                            active ? 'bg-muted/70' : 'hover:bg-muted/40'
                                        )}
                                    >
                                        <p className="text-sm font-medium truncate w-full">{it.title}</p>
                                        {it.subtitle && (
                                            <p className="text-xs text-muted-foreground truncate w-full">{it.subtitle}</p>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                </div>
                <div className="hidden md:flex items-center justify-between px-4 py-2 border-t border-border/50 text-[10px] text-muted-foreground font-mono">
                    <div className="flex items-center gap-3">
                        <span>↑↓ navigate</span>
                        <span>↵ select</span>
                    </div>
                    <span>Press / to open</span>
                </div>
            </DialogContent>
            </Dialog>
        </CommandPaletteContext.Provider>
    );
}
