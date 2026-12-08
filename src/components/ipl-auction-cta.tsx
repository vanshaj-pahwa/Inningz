'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';
import {
  AUCTION_SEASONS, CURRENT_AUCTION_SEASON, auctionHref, auctionPhase, daysUntilAuction,
} from '@/lib/ai/auction';
import type { AuctionPhase } from '@/lib/ai/types';
import { IPL_TEAMS } from '@/lib/ipl-teams';

const COPY: Record<AuctionPhase, { title: string; dek: string; cta: string }> = {
  pre: {
    title: 'Who needs what before the hammer falls',
    dek: 'Purses, gaps and likely targets for all ten franchises, ranked and explained.',
    cta: 'Read the preview',
  },
  live: {
    title: 'The auction is live',
    dek: 'Who is buying, for how much, and what each team still needs.',
    cta: 'Follow live',
  },
  post: {
    title: 'Who won the auction?',
    dek: 'Report cards for all ten teams, the strongest squads, and the calls that will age badly.',
    cta: 'See the grades',
  },
};

/**
 * Home-page entry point to the IPL auction hub. A plain link: it never calls
 * the AI itself, so the home page stays fast and free.
 */
export default function IplAuctionCta() {
  const season = AUCTION_SEASONS[CURRENT_AUCTION_SEASON];
  // Phase depends on the clock, so compute it after mount to keep server and
  // client markup identical.
  const [state, setState] = useState<{ phase: AuctionPhase; days: number } | null>(null);
  useEffect(() => {
    setState({ phase: auctionPhase(season), days: daysUntilAuction(season) });
  }, [season]);

  if (!season) return null;
  const phase = state?.phase ?? 'pre';
  const copy = COPY[phase];
  const date = new Date(`${season.date}T00:00:00+05:30`).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric',
  });

  return (
    <section aria-label={`${season.name} auction`}>
      <Link
        href={auctionHref(season.slug)}
        className="group surface-card relative isolate block overflow-hidden transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* Stadium photo on the right, fading into the card so the headline stays clean */}
        <div aria-hidden className="absolute inset-y-0 right-0 -z-10 w-full sm:w-[68%] [mask-image:linear-gradient(to_right,transparent,black_45%)]">
          <Image
            src="/images/ipl-cover.jpg"
            alt=""
            fill
            sizes="(max-width: 640px) 100vw, 900px"
            className="object-cover object-[center_42%] opacity-30 dark:opacity-25 transition-opacity duration-500 group-hover:opacity-40 dark:group-hover:opacity-35"
          />
        </div>
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-card via-card/70 to-transparent sm:via-card/40" />

        {/* Franchise colour ribbon */}
        <div aria-hidden className="flex h-1">
          {IPL_TEAMS.map((t) => <span key={t.code} className="flex-1" style={{ background: t.color }} />)}
        </div>

        <div className="flex items-stretch">
          <div className="flex-1 min-w-0 p-4 md:p-6">
            <p className="text-[10px] md:text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
              {season.name} · Player auction
            </p>
            <h2 className="font-display text-xl md:text-[28px] leading-tight tracking-tight mt-2 text-foreground">
              {copy.title}
            </h2>
            <p className="text-xs md:text-sm text-muted-foreground mt-1.5 max-w-lg">{copy.dek}</p>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                {copy.cta}
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="text-[11px] text-muted-foreground">
                {date} · {season.venue}
                {/* The countdown column is hidden on phones; keep the status inline there. */}
                {state && (
                  <span className="sm:hidden">
                    {' · '}
                    {phase === 'pre' ? `${state.days} day${state.days === 1 ? '' : 's'} to go` : phase === 'live' ? 'Live now' : 'Grades out'}
                  </span>
                )}
              </span>
            </div>
          </div>

          {/* Countdown / status column */}
          <div className="hidden sm:flex w-36 md:w-44 shrink-0 flex-col items-center justify-center border-l border-border/40 bg-card/60 backdrop-blur-sm px-4 text-center">
            {!state ? null : phase === 'pre' ? (
              <>
                <span className="font-display text-5xl md:text-6xl leading-none tabular-nums text-foreground">
                  {String(state.days).padStart(2, '0')}
                </span>
                <span className="mt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                  {state.days === 1 ? 'Day to go' : 'Days to go'}
                </span>
              </>
            ) : phase === 'live' ? (
              <>
                <span className="inline-flex items-center gap-2 font-display text-3xl text-foreground">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />Live
                </span>
                <span className="mt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Bidding now</span>
              </>
            ) : (
              <>
                <span className="font-display text-3xl text-foreground">A–D</span>
                <span className="mt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Grades out</span>
              </>
            )}
          </div>
        </div>
      </Link>
    </section>
  );
}
