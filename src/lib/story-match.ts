import type { LiveMatch } from '@/ai/flows/scraper-flow';

export type MatchKind = 'live' | 'result' | 'upcoming';

// "West Indies Women" -> "west indies": the story rarely repeats the suffix.
export const baseTeam = (name: string) =>
    name.toLowerCase().replace(/\b(women|men|u-?19|u-?23|a|xi)\b/g, '').replace(/\s+/g, ' ').trim();

// Finds the match a story is about: live first, then just finished, then
// coming up. A match qualifies when both teams are named in the headline,
// standfirst, opening paragraphs or tags.
export function pickMatch(text: string, lists: Record<MatchKind, LiveMatch[]>): { match: LiveMatch; kind: MatchKind } | null {
    const t = text.toLowerCase();
    const womenStory = /\bwomen'?s?\b|\bwpl\b|\bwbbl\b/.test(t);
    for (const kind of ['live', 'result', 'upcoming'] as MatchKind[]) {
        let best: { match: LiveMatch; score: number } | null = null;
        for (const m of lists[kind]) {
            const names = (m.teams || []).map((x) => x.name || '');
            if (names.length < 2) continue;
            const hits = names.filter((n) => {
                const b = baseTeam(n);
                return b.length > 1 && t.includes(b);
            }).length;
            if (hits < 2) continue;
            const isWomen = names.some((n) => /\bwomen\b/i.test(n));
            // Exact names beat base names; the right gender beats the wrong one.
            const exact = names.filter((n) => t.includes(n.toLowerCase())).length;
            const score = hits * 10 + exact * 3 + (isWomen === womenStory ? 2 : 0);
            if (!best || score > best.score) best = { match: m, score };
        }
        if (best) return { match: best.match, kind };
    }
    return null;
}

export type StoryMatch = { match: LiveMatch; kind: MatchKind };
