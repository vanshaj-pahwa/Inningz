// AI entry point for the routes. Text features run on Claude first and fall back to
// Gemini when Claude fails; image artwork runs on Gemini only. Server-only: keys
// never reach the browser.

import { GeminiError, SOURCES_MARKER, parseJsonText, type ChatTurn, type Source } from './shared';
import { claudeConfigured, generateJsonClaude, researchClaude, streamClaude } from './claude';

export { GeminiError, SOURCES_MARKER, type ChatTurn, type Source };

const MODEL = process.env.GEMINI_MODEL || 'gemini-4-neon';
const THINKING_LEVEL = process.env.GEMINI_THINKING_LEVEL || 'low';
/** Gemini model for interactive chat. Defaults to the main model; set GEMINI_CHAT_MODEL for a faster one. */
export const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || MODEL;
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

function geminiConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

function apiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError('AI is not configured on the server.', 500);
  return key;
}

// ---------------------------------------------------------------------------
// Provider order and fallback
// ---------------------------------------------------------------------------

type Provider = 'claude' | 'gemini';
/** A provider that rejected the key or billing is skipped for a while instead of failing every request first. */
const COOLDOWN_MS = 10 * 60 * 1000;
const downUntil: Record<Provider, number> = { claude: 0, gemini: 0 };

function available(p: Provider): boolean {
  return (p === 'claude' ? claudeConfigured() : geminiConfigured()) && Date.now() >= downUntil[p];
}

async function withFallback<T>(run: Record<Provider, () => Promise<T>>): Promise<T> {
  const order: Provider[] = ['claude', 'gemini'];
  let candidates = order.filter(available);
  // Everything is cooling down: try the configured ones anyway rather than refuse.
  if (!candidates.length) candidates = order.filter((p) => (p === 'claude' ? claudeConfigured() : geminiConfigured()));
  if (!candidates.length) throw new GeminiError('AI is not configured on the server.', 500);

  let lastError: unknown;
  for (const p of candidates) {
    try {
      return await run[p]();
    } catch (e) {
      lastError = e;
      const upstream = e instanceof GeminiError ? e.upstream : undefined;
      if (upstream === 401 || upstream === 402 || upstream === 403) downUntil[p] = Date.now() + COOLDOWN_MS;
      console.error(`[ai] ${p} failed${upstream ? ` (${upstream})` : ''}${p !== candidates.at(-1) ? ', falling back' : ''}`);
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------
// Public API used by the routes
// ---------------------------------------------------------------------------

/** Streams the answer as plain UTF-8 text. */
export function streamGemini(
  system: string,
  turns: ChatTurn[],
  opts: { search?: boolean; model?: string } = {}
): Promise<ReadableStream<Uint8Array>> {
  return withFallback({
    claude: () => streamClaude(system, turns, { search: opts.search }),
    gemini: () => geminiStream(system, turns, opts),
  });
}

/**
 * Plain-text answer grounded in a web search, plus the sources it used.
 * Keep the prompt short and research-only: long, output-heavy instructions
 * make the model answer from memory instead of searching.
 */
export function researchWithSources(
  system: string,
  prompt: string
): Promise<{ text: string; sources: Source[]; searched: boolean }> {
  return withFallback({
    claude: () => researchClaude(system, prompt),
    gemini: () => geminiResearch(system, prompt),
  });
}

/** One-shot call that returns parsed JSON. */
export async function generateJson<T>(system: string, prompt: string): Promise<T> {
  return (await generateJsonWithSources<T>(system, prompt)).data;
}

/** JSON answer, optionally grounded in a web search; returns the cited sources too. */
export function generateJsonWithSources<T>(
  system: string,
  prompt: string,
  opts: { search?: boolean } = {}
): Promise<{ data: T; sources: Source[] }> {
  return withFallback({
    claude: () => generateJsonClaude<T>(system, prompt, opts),
    gemini: () => geminiJson<T>(system, prompt, opts),
  });
}

// ---------------------------------------------------------------------------
// Gemini implementation
// ---------------------------------------------------------------------------

async function call(
  method: 'streamGenerateContent?alt=sse' | 'generateContent',
  system: string,
  turns: ChatTurn[],
  extraConfig: Record<string, unknown> = {},
  search = false,
  model = MODEL
): Promise<Response> {
  const send = (withThinking: boolean) =>
    fetch(`${BASE}/${encodeURIComponent(model)}:${method}`, {
      method: 'POST',
      // A stuck request should fail fast instead of holding the page for minutes.
      signal: AbortSignal.timeout(method === 'generateContent' ? 150_000 : 90_000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey() },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
        // Google Search grounding: lets the model pull fresh facts (e.g. auction news).
        ...(search ? { tools: [{ google_search: {} }] } : {}),
        generationConfig: {
          temperature: 0.7,
          ...extraConfig,
          ...(withThinking ? { thinkingConfig: { thinkingLevel: THINKING_LEVEL } } : {}),
        },
      }),
    });

  let res: Response;
  try {
    res = await send(true);
    // A model that doesn't know thinkingConfig answers 400; retry without it.
    if (res.status === 400) res = await send(false);
  } catch (e) {
    console.error('[gemini] request failed', (e as Error).name, (e as Error).message);
    throw new GeminiError('AI took too long to answer. Please try again.', 504);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('[gemini]', res.status, detail.slice(0, 500));
    throw new GeminiError(
      res.status === 429 ? 'AI is busy right now. Try again in a minute.' : 'AI is unavailable right now. Please try again.',
      502,
      res.status
    );
  }
  return res;
}

type Part = { text?: string; thought?: boolean };

function sourcesFrom(candidate: unknown): Source[] {
  const chunks = (candidate as { groundingMetadata?: { groundingChunks?: { web?: { title?: string; uri?: string } }[] } })
    ?.groundingMetadata?.groundingChunks || [];
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const c of chunks) {
    const url = c.web?.uri;
    const title = c.web?.title || '';
    if (!url || seen.has(title || url)) continue;
    seen.add(title || url);
    out.push({ title: title || new URL(url).hostname, url });
  }
  return out.slice(0, 8);
}

/** Streams the answer as plain UTF-8 text, dropping any "thought" parts. */
async function geminiStream(
  system: string,
  turns: ChatTurn[],
  opts: { search?: boolean; model?: string } = {}
): Promise<ReadableStream<Uint8Array>> {
  const res = await call('streamGenerateContent?alt=sse', system, turns, {}, opts.search, opts.model);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = '';
      let sources: Source[] = [];
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            try {
              const evt = JSON.parse(line.slice(5));
              const cand = evt?.candidates?.[0];
              const parts: Part[] = cand?.content?.parts || [];
              for (const p of parts) if (p.text && !p.thought) controller.enqueue(encoder.encode(p.text));
              const found = sourcesFrom(cand);
              if (found.length) sources = found;
            } catch {
              // skip a malformed event
            }
          }
        }
      } catch (e) {
        console.error('[gemini] stream error', e);
      } finally {
        if (opts.search && sources.length) {
          controller.enqueue(encoder.encode(SOURCES_MARKER + JSON.stringify(sources)));
        }
        controller.close();
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
}

async function geminiResearch(system: string, prompt: string): Promise<{ text: string; sources: Source[]; searched: boolean }> {
  const res = await call('generateContent', system, [{ role: 'user', text: prompt }], { temperature: 0.2 }, true);
  const json = await res.json();
  const cand = json?.candidates?.[0];
  const parts: Part[] = cand?.content?.parts || [];
  return {
    text: parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim(),
    sources: sourcesFrom(cand),
    searched: !!cand?.groundingMetadata?.webSearchQueries?.length,
  };
}

async function geminiJson<T>(system: string, prompt: string, opts: { search?: boolean } = {}): Promise<{ data: T; sources: Source[] }> {
  const res = await call(
    'generateContent',
    system,
    [{ role: 'user', text: prompt }],
    // JSON mode makes the model skip Google Search, so with search on we ask
    // for JSON in plain text and extract it ourselves.
    opts.search ? { temperature: 0.6 } : { responseMimeType: 'application/json', temperature: 0.6 },
    opts.search
  );
  const json = await res.json();
  const cand = json?.candidates?.[0];
  const parts: Part[] = cand?.content?.parts || [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text || '').join('');
  return { data: parseJsonText<T>(text), sources: sourcesFrom(cand) };
}

// ---------------------------------------------------------------------------
// Rate limiting and images
// ---------------------------------------------------------------------------

// Best-effort per-IP limiter so a public deploy can't drain the key. In-memory,
// so it resets per server instance; use a real limiter for heavy traffic.
const hits = new Map<string, number[]>();
export function rateLimited(request: Request, bucket: string, max: number, windowMs = 10 * 60 * 1000): boolean {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}

/** Image model for AI artwork. Claude does not generate images, so this is Gemini only. */
export const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';

/** Generates one image from a prompt. Returns the bytes and mime type. */
export async function generateImage(prompt: string, aspectRatio = '1:1'): Promise<{ data: Buffer; mime: string }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${encodeURIComponent(IMAGE_MODEL)}:generateContent`, {
      method: 'POST',
      signal: AbortSignal.timeout(90_000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey() },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio } },
      }),
    });
  } catch (e) {
    console.error('[gemini] image request failed', (e as Error).message);
    throw new GeminiError('AI took too long to draw this. Please try again.', 504);
  }
  if (!res.ok) {
    console.error('[gemini] image', res.status, (await res.text().catch(() => '')).slice(0, 300));
    throw new GeminiError(res.status === 429 ? 'AI is busy right now. Try again in a minute.' : 'AI could not draw this right now.', res.status === 429 ? 429 : 502);
  }
  const j = await res.json();
  const part = j?.candidates?.[0]?.content?.parts?.find((p: { inlineData?: unknown }) => p.inlineData);
  if (!part) throw new GeminiError('AI could not draw this one. Try another view.', 502);
  return { data: Buffer.from(part.inlineData.data, 'base64'), mime: part.inlineData.mimeType || 'image/png' };
}
