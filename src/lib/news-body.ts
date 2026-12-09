import { unstable_cache } from 'next/cache';
import { NEWS_ARTICLE_BASE_URLS } from '@/lib/upstream';
import { parseJinaArticle, extractJinaLdImages, LAZY_IMAGE_SENTINEL } from '@/lib/parse-jina-article';
import type { NewsBlock } from '@/app/actions';

// Article bodies via the reader service, built on the server and cached.
// The reader takes ~5s per story and its HTML mode is ~850 KB; doing it in
// the browser meant every reader paid that on every open. Stories don't change
// after publishing, so the first open pays once and the rest are instant.

// Bump when the body shape changes: old cached bodies are then ignored.
const BODY_VERSION = 'news-body-v3';

export type StoryTag = { label: string; kind: 'player' | 'team' | 'match' | 'series' };

export type NewsBody = {
  tags: StoryTag[];
  blocks: NewsBlock[];
  paragraphs: string[];
  wordCount: number;
  readTimeMinutes: number;
  heroImageUrl?: string;
  heroImageCaption?: string;
};

function readerHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const key = process.env.JINA_API_KEY;
  return { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...extra };
}

// The story's tag row is one line of back-to-back links, e.g.
// "[Deandra Dottin](.../cricketers/...)[West Indies Women](.../team/...)".
// The ids are the source site's, so only the label and kind are kept; the app
// maps labels to its own players, teams and matches.
function extractTags(md: string): StoryTag[] {
  const linkRe = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  for (const line of md.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('[') || t.startsWith('[![')) continue;
    const links = [...t.matchAll(linkRe)];
    if (links.length < 3 || t.replace(linkRe, '').trim() !== '') continue;
    const tags: StoryTag[] = [];
    for (const [, label, url] of links) {
      const path = (() => { try { return new URL(url).pathname; } catch { return ''; } })();
      const kind: StoryTag['kind'] | null =
        /^\/cricketers\//.test(path) ? 'player'
        : /^\/team\//.test(path) ? 'team'
        : /^\/series\/[^/]+\/[^/]+/.test(path) ? 'match'
        : /^\/series\//.test(path) ? 'series'
        : null;
      if (kind && !tags.some((x) => x.label === label)) tags.push({ label, kind });
    }
    if (tags.length >= 3 && tags.some((x) => x.kind === 'player' || x.kind === 'team')) return tags;
  }
  return [];
}

async function reader(url: string, extra: Record<string, string> = {}): Promise<string> {
  // One retry, bypassing the reader's own cache: it sometimes returns an
  // empty or cut-off page on the first try.
  for (const attempt of [0, 1]) {
    try {
      const r = await fetch(url, {
        headers: readerHeaders({ ...extra, ...(attempt ? { 'X-No-Cache': 'true' } : {}) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (r.ok) {
        const text = await r.text();
        if (text.length > 500) return text;
      }
    } catch {
      /* retry */
    }
  }
  return '';
}

async function build(id: string, slug: string): Promise<NewsBody | null> {
  for (const base of NEWS_ARTICLE_BASE_URLS) {
    const readerUrl = `https://r.jina.ai/${base}/story/${slug}-${id}`;
    try {
      const md = await reader(readerUrl);
      if (!md) continue;
      const parsed = parseJinaArticle(md);
      if (parsed.blocks.length === 0) continue;

      // The HTML mode is ~850 KB; only fetch it when the markdown has inline
      // images whose real URLs we need, or no hero at all.
      const needsImages = parsed.blocks.some((b) => b.type === 'image' && b.imageUrl === LAZY_IMAGE_SENTINEL) || !parsed.heroImageUrl;
      let heroFromHtml: string | undefined;
      let heroCaptionFromHtml: string | undefined;
      if (needsImages) {
        const html = await reader(readerUrl, { 'X-Return-Format': 'html' });
        if (html) {
          const records = extractJinaLdImages(html);
          let i = 0;
          parsed.blocks = parsed.blocks.map((b) => {
            if (b.type !== 'image' || b.imageUrl !== LAZY_IMAGE_SENTINEL) return b;
            const rec = records[i++];
            return rec ? { ...b, imageUrl: rec.url, caption: b.caption || rec.caption } : b;
          });
          if (!parsed.heroImageUrl && records.length > i) {
            heroFromHtml = records[i].url;
            heroCaptionFromHtml = records[i].caption;
          }
        }
      }
      parsed.blocks = parsed.blocks.filter((b) => b.type !== 'image' || b.imageUrl !== LAZY_IMAGE_SENTINEL);

      const wordCount = parsed.paragraphs.reduce((n, p) => n + p.split(/\s+/).filter(Boolean).length, 0);
      return {
        tags: extractTags(md),
        blocks: parsed.blocks as NewsBlock[],
        paragraphs: parsed.paragraphs,
        wordCount,
        readTimeMinutes: Math.max(1, Math.round(wordCount / 220)),
        heroImageUrl: parsed.heroImageUrl || heroFromHtml,
        heroImageCaption: parsed.heroImageCaption || heroCaptionFromHtml,
      };
    } catch {
      /* try the next base */
    }
  }
  return null;
}

// Shared across instances (data cache) and deduped within one (in-flight map),
// so the page render, the warm-up and the client request share one fetch.
const g = globalThis as unknown as { __newsBody?: Map<string, Promise<NewsBody | null>> };
const inflight = (g.__newsBody ??= new Map());

export function getNewsBody(id: string, slug: string): Promise<NewsBody | null> {
  if (!/^\d{1,10}$/.test(id) || !/^[a-z0-9-]{1,200}$/i.test(slug)) return Promise.resolve(null);
  const key = `${BODY_VERSION}:${id}:${slug}`;
  const hit = inflight.get(key);
  if (hit) return hit;
  const p = (async () => {
    const cached = unstable_cache(
      async () => {
        const body = await build(id, slug);
        // Throwing keeps a failed read out of the cache so the next open retries.
        if (!body) throw new Error('no body');
        return body;
      },
      [BODY_VERSION, id, slug],
      { revalidate: 7 * 24 * 3600 }
    );
    try {
      return await cached();
    } catch {
      return null;
    }
  })();
  inflight.set(key, p);
  // Forget failures quickly; keep successes in memory for a while.
  p.then((b) => setTimeout(() => inflight.delete(key), b ? 30 * 60_000 : 5_000));
  return p;
}
