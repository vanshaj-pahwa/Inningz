import { getNewsBody } from '@/lib/news-body';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  const u = new URL(request.url);
  const body = await getNewsBody(u.searchParams.get('id') || '', u.searchParams.get('slug') || '');
  if (!body) return Response.json({ error: 'Story body unavailable' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  return Response.json(body, {
    headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=604800, stale-while-revalidate=86400' },
  });
}
