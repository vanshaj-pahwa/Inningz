import { GeminiError } from '@/lib/ai/gemini';
import { auctionPhase, getAuctionSeason, reportTtlMs } from '@/lib/ai/auction';
import { getAuctionReport, getAuctionReportCore } from '@/lib/ai/auction-report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request, { params }: { params: Promise<{ season: string }> }) {
  const { season: slug } = await params;
  const season = getAuctionSeason(slug);
  if (!season) return Response.json({ error: 'Unknown auction season.' }, { status: 404 });

  try {
    // ?faces=0: the AI text alone, so the page can paint before faces and live squads load.
    const lite = new URL(request.url).searchParams.get('faces') === '0';
    const report = lite ? await getAuctionReportCore(season) : await getAuctionReport(season);
    // The CDN keeps one copy for everyone for as long as the report is fresh,
    // so the AI runs once per period, not once per visitor or per instance.
    // While bidding is live the purses and squads change every few seconds.
    const maxAge = report.liveBidding ? 15 : report.refreshing ? 60 : Math.floor(reportTtlMs(auctionPhase(season)) / 1000);
    return Response.json(report, {
      headers: { 'Cache-Control': `public, s-maxage=${maxAge}, stale-while-revalidate=86400` },
    });
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 500;
    const msg = e instanceof GeminiError ? e.message : 'AI is unavailable right now.';
    return Response.json({ error: msg }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
