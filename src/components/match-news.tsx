'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { getCricketNews, getSeriesNews } from '@/app/actions';
import type { NewsItem } from '@/app/actions';
import { buildNewsHref, toFaceCroppedThumb } from '@/lib/utils';
import { baseTeam } from '@/lib/story-match';

type Story = NewsItem & { href: string };

// "Pakistan Women vs West Indies Women, 1st T20I" -> ["pakistan", "west indies"]
function teamsFromTitle(title: string): string[] {
    const [a, b] = title.split(',')[0].split(/\s+vs?\.?\s+/i);
    return [a, b].filter(Boolean).map((t) => baseTeam(t)).filter((t) => t.length > 1);
}

function relTime(iso?: string) {
    if (!iso) return '';
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (!Number.isFinite(mins) || mins < 0) return '';
    if (mins < 60) return `${mins}m ago`;
    if (mins < 60 * 24) return `${Math.round(mins / 60)}h ago`;
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const once = new Map<string, Promise<Story[]>>();

function loadStories(seriesId: string | undefined, title: string): Promise<Story[]> {
    const key = `${seriesId || ''}|${title}`;
    if (once.has(key)) return once.get(key)!;
    const teams = teamsFromTitle(title);
    const p = Promise.all([
        seriesId ? getSeriesNews(seriesId).catch(() => null) : Promise.resolve(null),
        getCricketNews().catch(() => null),
    ]).then(([series, main]) => {
        const hits = (i: NewsItem) => {
            const t = `${i.title} ${i.description || ''}`.toLowerCase();
            return teams.filter((n) => t.includes(n)).length;
        };
        const seen = new Set<string>();
        const out: (Story & { score: number })[] = [];
        // Series stories are about this tour already; one team named is enough.
        for (const i of series?.success && series.data ? series.data.items : []) {
            if (seen.has(i.id)) continue;
            seen.add(i.id);
            out.push({ ...i, href: `${buildNewsHref(i.id, i.slug)}?src=series`, score: 10 + hits(i) * 5 });
        }
        // From the main feed, only stories naming both teams.
        for (const i of main?.success && main.data ? main.data.items : []) {
            if (seen.has(i.id) || teams.length < 2 || hits(i) < 2) continue;
            seen.add(i.id);
            out.push({ ...i, href: buildNewsHref(i.id, i.slug), score: 20 });
        }
        return out
            .sort((a, b) => b.score - a.score || (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0))
            .slice(0, 5);
    });
    once.set(key, p);
    p.catch(() => once.delete(key));
    return p;
}

export default function MatchNews({ seriesId, title }: { seriesId?: string; title: string }) {
    const [stories, setStories] = useState<Story[] | null>(null);

    useEffect(() => {
        if (!title) return;
        let alive = true;
        loadStories(seriesId, title).then((s) => { if (alive) setStories(s); });
        return () => { alive = false; };
    }, [seriesId, title]);

    if (!stories?.length) return null;

    return (
        <section className="surface-card p-5" aria-label="News about this match">
            <h3 className="font-display text-lg tracking-tight text-foreground mb-4">In the news</h3>
            <ul className="space-y-4">
                {stories.map((s) => (
                    <li key={s.id}>
                        <Link href={s.href} className="group flex gap-3 items-start">
                            {s.imageUrl && (
                                <div className="w-20 h-14 rounded-lg overflow-hidden shrink-0 bg-muted">
                                    <Image
                                        src={toFaceCroppedThumb(s.imageUrl, { width: 200, aspect: '16:10' }) || s.imageUrl}
                                        alt=""
                                        width={200}
                                        height={140}
                                        unoptimized
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                    />
                                </div>
                            )}
                            <div className="min-w-0 flex-1">
                                <h4 className="text-[13px] leading-snug font-semibold text-foreground group-hover:text-primary transition-colors line-clamp-3">
                                    {s.title}
                                </h4>
                                {relTime(s.publishedAt) && (
                                    <p className="mt-1 text-[11px] text-muted-foreground">{relTime(s.publishedAt)}</p>
                                )}
                            </div>
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
}
