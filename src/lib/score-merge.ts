// Keep the live score from ever getting worse than what we already showed.
//
// The upstream feed is flaky: a poll can come back with no commentary, no
// batters, an empty score string, or a snapshot from a CDN node that is a few
// balls behind. Each of those used to replace good data on screen. This merge
// runs on every new payload (server cache and client state) and:
//   - refuses snapshots that are behind the one we already have,
//   - fills empty fields from the last good payload,
//   - keeps balls that scrolled out of the feed's short window.

type Ball = { type?: string; text?: string };

type ScoreLike = {
    score?: string;
    status?: string;
    batsmen?: unknown[];
    bowlers?: unknown[];
    commentary?: Ball[];
    currentInningsId?: number;
    [key: string]: unknown;
};

const MAX_BALLS = 400;

// "65.3: Smith to Head, FOUR" -> "65.3". Corrections rewrite the text of a
// ball, so the over number is the stable id; other entries use their text.
export function ballKey(c: Ball): string {
    const text = c.text || '';
    if (c.type === 'live') {
        const head = text.split(':')[0].trim();
        if (/^\d+\.\d+$/.test(head)) return `ball:${head}`;
    }
    return `${c.type}:${text.slice(0, 160)}`;
}

function latestBall(list: Ball[] = []): number | null {
    for (const c of list) {
        if (c.type !== 'live') continue;
        const head = (c.text || '').split(':')[0].trim();
        if (/^\d+\.\d+$/.test(head)) return parseFloat(head);
    }
    return null;
}

// Runs and wickets out of "AUS 226/4 (64.2)" style strings, summed over
// innings so a later innings always counts as further along.
function progress(score?: string): number | null {
    if (!score) return null;
    const parts = [...score.matchAll(/(\d+)(?:[/-](\d+))?/g)];
    if (parts.length === 0) return null;
    return parts.reduce((n, m) => n + Number(m[1]) * 11 + Number(m[2] || 0), 0);
}

const isFilled = (v: unknown) =>
    v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

export function mergeScore<T>(prev: T | null | undefined, next: T): T {
    const p = prev as unknown as ScoreLike | null | undefined;
    const n = next as unknown as ScoreLike;
    if (!p || !n) return next;

    // A snapshot that is behind what we showed (same innings, earlier ball)
    // came from a stale cache. Keep ours; the next poll will catch up.
    if (n.currentInningsId === p.currentInningsId) {
        const nb = latestBall(n.commentary);
        const pb = latestBall(p.commentary);
        if (nb !== null && pb !== null && nb < pb) return prev as T;
    }

    const out: ScoreLike = { ...n };

    // Same moment in the match (or the score went missing): any field the new
    // payload dropped is a glitch, so keep the old value. Once the score moves
    // on, empty batters or bowlers can be real (innings break), so trust it.
    const sameMoment = !isFilled(n.score) || n.score === p.score || progress(n.score) === progress(p.score);
    for (const [key, value] of Object.entries(p)) {
        if (key === 'commentary') continue;
        if (isFilled(out[key])) continue;
        if (!isFilled(value)) continue;
        if ((key === 'batsmen' || key === 'bowlers') && !sameMoment) continue;
        out[key] = value;
    }

    // New balls first, then older ones we already had that the feed's short
    // window no longer includes.
    const fresh = n.commentary || [];
    const seen = new Set(fresh.map(ballKey));
    const kept = (p.commentary || []).filter((c) => !seen.has(ballKey(c)));
    out.commentary = kept.length ? [...fresh, ...kept].slice(0, MAX_BALLS) : fresh;

    return out as unknown as T;
}
