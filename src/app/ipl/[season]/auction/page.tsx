import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import IplAuctionClient from './ipl-auction-client';
import JsonLd from '@/components/json-ld';
import SiteFooter from '@/components/site-footer';
import { buildMetadata, absoluteUrl } from '@/lib/seo';
import { AUCTION_SEASONS, auctionHref, getAuctionSeason } from '@/lib/ai/auction';

type Params = Promise<{ season: string }>;

// Only configured seasons exist; anything else is a real 404.
export const dynamicParams = false;
export function generateStaticParams() {
  return Object.keys(AUCTION_SEASONS).map((season) => ({ season }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const season = getAuctionSeason((await params).season);
  if (!season) return {};
  return buildMetadata({
    title: `${season.name} Auction: Team Analysis, Power Rankings & Grades`,
    path: auctionHref(season.slug),
    description: `${season.name} auction in ${season.venue}: every team's purse, gaps and buys, power rankings, report cards, and the auction explained for every fan.`,
  });
}

export default async function IplAuctionPage({ params }: { params: Params }) {
  const season = getAuctionSeason((await params).season);
  if (!season) notFound();

  const startDate = season.date;
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Event',
          name: `${season.name} Player Auction`,
          startDate,
          eventStatus: 'https://schema.org/EventScheduled',
          eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
          location: { '@type': 'Place', name: season.venue, address: season.venue },
          url: absoluteUrl(auctionHref(season.slug)),
        }}
      />
      <IplAuctionClient season={season} />
      <SiteFooter sections={['matches', 'news']} compact />
    </>
  );
}
