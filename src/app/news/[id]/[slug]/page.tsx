import type { Metadata } from 'next';
import { cache } from 'react';
import NewsArticleClient, { type ArticleShell } from './news-article-client';
import JsonLd from '@/components/json-ld';
import { getCricketNews, getCricketNewsArticle, getLiveMatches, getRecentMatches, getUpcomingMatches } from '@/app/actions';
import { pickMatch } from '@/lib/story-match';
import { getNewsBody } from '@/lib/news-body';
import { buildNewsHref } from '@/lib/utils';
import { buildMetadata, absoluteUrl, SITE_NAME } from '@/lib/seo';

type Params = { id: string; slug: string };

// The article shell (title, standfirst, hero, date) comes from the cached news
// feed, which is fast. Only a story missing from the feed falls back to the
// slower direct scrape. One fetch per request, shared by metadata and page.
const getShell = cache(async (id: string, slug: string): Promise<ArticleShell | null> => {
  const feed = await getCricketNews().catch(() => null);
  const items = feed?.success && feed.data ? feed.data.items : [];
  const item = items.find((i) => i.id === id);
  if (item) {
    return {
      article: {
        id: item.id,
        slug: item.slug,
        title: item.title,
        description: item.description,
        publishedAt: item.publishedAt,
        heroImageUrl: item.imageUrl,
        heroImageCaption: undefined,
        category: undefined,
        author: undefined,
        wordCount: 0,
        readTimeMinutes: 0,
        paragraphs: [],
        blocks: [],
        tags: [],
        related: [],
        mostRead: [],
      },
      related: items.filter((i) => i.id !== id).slice(0, 8),
      feedHero: item.imageUrl,
    };
  }
  const res = await getCricketNewsArticle(id, slug).catch(() => null);
  return res?.success && res.data ? { article: res.data, related: items.slice(0, 8) } : null;
});

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { id, slug } = await params;
  const a = (await getShell(id, slug))?.article;
  if (!a) return buildMetadata({ title: 'Cricket News', path: buildNewsHref(id, slug), type: 'article' });
  const images = a.heroImageUrl
    ? [a.heroImageUrl]
    : [
        `/api/og-image?headline=${encodeURIComponent(a.title)}&excerpt=${encodeURIComponent(a.description || a.paragraphs?.[0] || '')}&category=${encodeURIComponent(a.category || 'CRICKET')}`,
      ];
  return buildMetadata({
    title: a.title,
    path: buildNewsHref(a.id || id, a.slug || slug),
    description: a.description || a.paragraphs?.[0],
    images,
    type: 'article',
    publishedTime: a.publishedAt,
  });
}

// Bodies from the reader only belong to main-feed stories.
const origin = (shell: ArticleShell) => !shell.article.blocks?.length;

export default async function NewsArticlePage({ params }: { params: Promise<Params> }) {
  const { id, slug } = await params;
  // Start building the body now. If it is already cached (top stories are
  // pre-built when the news list loads) it lands in the HTML; otherwise the
  // page doesn't wait on it and the browser picks it up when ready.
  const bodyP = getNewsBody(id, slug);
  // Match lists are cached upstream; start them now so the match card can be
  // in the first paint alongside the headline.
  const listsP = Promise.all([
    getLiveMatches().catch(() => null),
    getRecentMatches().catch(() => null),
    getUpcomingMatches().catch(() => null),
  ]).then(([live, recent, upcoming]) => ({
    live: live?.matches || [],
    result: recent?.matches || [],
    upcoming: upcoming?.matches || [],
  }));
  const [shell, body] = await Promise.all([
    getShell(id, slug),
    Promise.race([bodyP, new Promise<null>((r) => setTimeout(() => r(null), 400))]),
  ]);
  if (shell && body && origin(shell)) {
    shell.article = {
      ...shell.article,
      blocks: body.blocks,
      paragraphs: body.paragraphs,
      wordCount: body.wordCount,
      readTimeMinutes: body.readTimeMinutes,
      heroImageUrl: shell.article.heroImageUrl || body.heroImageUrl,
      heroImageCaption: body.heroImageCaption,
      // Resolved to app links in the browser (see useResolvedTags).
      tags: shell.article.tags?.length
        ? shell.article.tags
        : (body.tags || []).map((t) => ({ label: t.label, href: `inningz:${t.kind}` })),
    };
  }
  if (shell) {
    const lists = await Promise.race([listsP, new Promise<null>((r) => setTimeout(() => r(null), 600))]);
    const art = shell.article;
    const text = [art.title, art.description, ...(art.paragraphs || []).slice(0, 3), ...(art.tags || []).map((t) => t.label)]
      .filter(Boolean)
      .join(' ');
    shell.storyMatch = lists ? pickMatch(text, lists) : null;
  }
  const a = shell?.article;
  let jsonLd: Record<string, unknown> | null = null;
  if (a) {
    const url = absoluteUrl(buildNewsHref(a.id || id, a.slug || slug));
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: a.title,
      url,
      mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      ...(a.description ? { description: a.description } : {}),
      ...(a.heroImageUrl ? { image: [a.heroImageUrl] } : {}),
      ...(a.publishedAt ? { datePublished: a.publishedAt } : {}),
      ...(a.author ? { author: { '@type': 'Person', name: a.author } } : {}),
      ...(a.category ? { articleSection: a.category } : {}),
      publisher: {
        '@type': 'Organization',
        name: SITE_NAME,
        logo: { '@type': 'ImageObject', url: absoluteUrl('/icon-512.png') },
      },
    };
  }

  return (
    <>
      {jsonLd && <JsonLd data={jsonLd} />}
      <NewsArticleClient initial={shell} />
    </>
  );
}
