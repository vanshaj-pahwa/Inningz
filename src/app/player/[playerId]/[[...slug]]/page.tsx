import type { Metadata } from 'next';
import { cache } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import JsonLd from '@/components/json-ld';
import PlayerProfileDisplay from '@/components/player-profile';
import { getPlayerProfile } from '@/app/actions';
import { buildPlayerHref } from '@/lib/utils';
import { buildMetadata, absoluteUrl, SITE_NAME } from '@/lib/seo';

type Params = { playerId: string; slug?: string[] };

// Player profiles change slowly: render on the server and keep for an hour.
export const revalidate = 3600;

const load = cache(async (playerId: string, slug?: string) => {
  if (!/^\d{1,10}$/.test(playerId)) return null;
  const name = slug ? slug.replace(/-/g, ' ') : undefined;
  const res = await getPlayerProfile(playerId, name);
  return res.success && res.data ? res.data : null;
});

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { playerId, slug } = await params;
  const p = await load(playerId, slug?.[0]);
  if (!p) return buildMetadata({ title: 'Player profile', path: `/player/${playerId}` });
  const role = p.info.personal.role;
  return buildMetadata({
    title: `${p.info.name} | Stats, Profile & Recent Form`,
    path: buildPlayerHref(playerId, p.info.name),
    description: `${p.info.name}${role ? `, ${role}` : ''}${p.info.country ? ` (${p.info.country})` : ''}: career stats, rankings and recent form on ${SITE_NAME}.`,
    ...(p.info.imageUrl ? { images: [p.info.imageUrl] } : {}),
  });
}

export default async function PlayerPage({ params }: { params: Promise<Params> }) {
  const { playerId, slug } = await params;
  const p = await load(playerId, slug?.[0]);
  if (!p) notFound();
  return (
    <main className="min-h-screen max-w-4xl mx-auto px-3 md:px-6 pt-4 pb-24">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Person',
          name: p.info.name,
          url: absoluteUrl(buildPlayerHref(playerId, p.info.name)),
          ...(p.info.imageUrl ? { image: p.info.imageUrl } : {}),
          ...(p.info.country ? { nationality: p.info.country } : {}),
          jobTitle: 'Cricketer',
        }}
      />
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-3">
        <ArrowLeft className="w-4 h-4" /> Home
      </Link>
      <div className="surface-card overflow-hidden rounded-2xl">
        <PlayerProfileDisplay profile={p} />
      </div>
    </main>
  );
}
