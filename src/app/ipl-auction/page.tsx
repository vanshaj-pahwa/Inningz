import { redirect } from 'next/navigation';
import { CURRENT_AUCTION_SEASON, auctionHref } from '@/lib/ai/auction';

// /ipl-auction always lands on the current season. Temporary redirect, since
// the target moves every year.
export default function IplAuctionIndex() {
  redirect(auctionHref(CURRENT_AUCTION_SEASON));
}
