import { notFound, redirect } from 'next/navigation';
import { auctionHref, getAuctionSeason } from '@/lib/ai/auction';

// /ipl/<season> is the season hub. Until it has its own page (schedule,
// squads...), send visitors to the auction, its only section today.
export default async function IplSeasonIndex({ params }: { params: Promise<{ season: string }> }) {
  const { season } = await params;
  if (!getAuctionSeason(season)) notFound();
  redirect(auctionHref(season));
}
