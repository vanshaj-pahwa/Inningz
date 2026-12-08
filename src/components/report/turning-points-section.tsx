'use client';

import { Sparkles, TrendingUp, Star } from 'lucide-react';
import type { TurningPoint } from '@/lib/ai/types';

interface Props {
  points: TurningPoint[];
  teamColors?: { name: string; color: string }[];
  live?: boolean;
  /** Static render for share cards: no footer note. */
  compact?: boolean;
}

function colorFor(team: string, teamColors?: { name: string; color: string }[]) {
  const t = team.toLowerCase();
  return (
    teamColors?.find((c) => c.name.toLowerCase() === t || t.includes(c.name.toLowerCase()) || c.name.toLowerCase().includes(t))
      ?.color || 'hsl(var(--primary))'
  );
}

export default function TurningPointsSection({ points, teamColors, live, compact }: Props) {
  if (!points.length) {
    return (
      <p className="text-sm text-muted-foreground py-6 text-center">
        Not enough play yet. Turning points appear once the match gets going.
      </p>
    );
  }

  return (
    <div className="flex flex-col">
      <ol className="relative flex flex-col gap-4 md:gap-5">
        {/* timeline spine */}
        <span aria-hidden className="absolute left-[15px] top-3 bottom-3 w-px bg-border" />
        {points.map((p, i) => {
          const color = colorFor(p.team, teamColors);
          const hasSwing = p.before !== null && p.after !== null;
          return (
            <li key={`${p.innings}-${p.over}-${i}`} className="relative pl-11">
              <span
                className="absolute left-0 top-1 h-8 w-8 rounded-full flex items-center justify-center text-[11px] font-bold text-white shadow-md"
                style={{ background: color }}
              >
                {i + 1}
              </span>
              <div className="rounded-xl border border-border/60 bg-card/50 p-3.5 md:p-4">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground mb-1.5">
                  <span className="font-semibold uppercase tracking-wider">
                    Inn {p.innings} · Over {p.over}
                  </span>
                  {p.team && (
                    <span
                      className="px-1.5 py-0.5 rounded-md font-semibold"
                      style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}
                    >
                      {p.team}
                    </span>
                  )}
                  {hasSwing && (
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <TrendingUp className="w-3 h-3" style={{ color }} />
                      {p.before}% → <span className="font-semibold text-foreground">{p.after}%</span>
                    </span>
                  )}
                </div>
                <h3 className="font-display text-base md:text-lg leading-snug text-foreground">{p.headline}</h3>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{p.story}</p>
                {hasSwing && (
                  <div className="mt-3 h-1.5 rounded-full bg-muted overflow-hidden relative">
                    <div className="absolute inset-y-0 left-0 rounded-full opacity-30" style={{ width: `${p.before}%`, background: color }} />
                    <div className="absolute inset-y-0 left-0 rounded-full transition-all" style={{ width: `${p.after}%`, background: color }} />
                  </div>
                )}
                {p.keyPlayer && (
                  <p className="mt-2.5 text-xs inline-flex items-center gap-1.5 text-foreground/80">
                    <Star className="w-3 h-3" style={{ color }} />
                    {p.keyPlayer}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!compact && (
        <p className="mt-4 text-[11px] text-muted-foreground inline-flex items-center gap-1.5">
          <Sparkles className="w-3 h-3" />
          AI-written from this match&apos;s scorecard, overs and win probability.{live ? ' Updates as the match goes on.' : ''}
        </p>
      )}
    </div>
  );
}
