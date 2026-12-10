// Claude fallback for the text features. Server-only: the key never reaches the browser.
// Used when Gemini is unavailable (no key, credits gone, outage). Claude does not draw
// images, so wagon-wheel artwork stays on Gemini.

import Anthropic from '@anthropic-ai/sdk';
import type { BetaContentBlock, BetaMessageParam, BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { GeminiError, SOURCES_MARKER, parseJsonText, type ChatTurn, type Source } from './shared';

/** Reports, turning points and research: the most capable model. */
const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
/** Live chat: a faster model so answers start streaming in about a second. */
const CHAT_MODEL = process.env.CLAUDE_CHAT_MODEL || 'claude-sonnet-5-5';
// If Opus declines a request, the API retries it on a fallback model in the same call.
const BETAS = ['server-side-fallback-2026-07-01'];
const MAX_PAUSES = 3;

let client: Anthropic | null = null;

export function claudeConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

function anthropic(): Anthropic {
  if (!claudeConfigured()) throw new GeminiError('AI is not configured on the server.', 500);
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 150_000, maxRetries: 1 });
  return client;
}

function toError(e: unknown): GeminiError {
  if (e instanceof GeminiError) return e;
  if (e instanceof Anthropic.RateLimitError) return new GeminiError('AI is busy right now. Try again in a minute.', 429, 429);
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new GeminiError('AI took too long to answer. Please try again.', 504);
  if (e instanceof Anthropic.APIError) {
    console.error('[claude]', e.status, e.message.slice(0, 500));
    return new GeminiError('AI is unavailable right now. Please try again.', 502, e.status);
  }
  console.error('[claude] request failed', e);
  return new GeminiError('AI is unavailable right now. Please try again.');
}

/** The prompts were written for Gemini; point them at Claude's web search tool. */
function adaptSystem(system: string): string {
  return system.replace(/Google Search/g, 'web search');
}

/**
 * Gemini-style turns to Claude messages. The first turn carries the big context
 * (match data, auction data), so it is marked for prompt caching: follow-up
 * questions on the same match reuse it at a fraction of the cost.
 */
function toMessages(turns: ChatTurn[]): BetaMessageParam[] {
  return turns.map((t, i) => ({
    role: t.role === 'model' ? 'assistant' : 'user',
    content: [
      i === 0 && turns.length > 1
        ? { type: 'text' as const, text: t.text, cache_control: { type: 'ephemeral' as const } }
        : { type: 'text' as const, text: t.text },
    ],
  }));
}

function baseParams(system: string, turns: ChatTurn[], effort: 'low' | 'medium', search: boolean, model = MODEL): BetaMessageStreamParams {
  return {
    model,
    max_tokens: 32000,
    system: adaptSystem(system),
    messages: toMessages(turns),
    output_config: { effort },
    betas: BETAS,
    fallbacks: 'default',
    ...(search ? { tools: [{ type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 5 }] } : {}),
  };
}

/** Sources Claude actually cited first, then the rest of what it read. */
function sourcesFrom(content: BetaContentBlock[]): Source[] {
  const seen = new Set<string>();
  const out: Source[] = [];
  const add = (url?: string | null, title?: string | null) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    let name = title || '';
    if (!name) {
      try { name = new URL(url).hostname; } catch { name = url; }
    }
    out.push({ title: name, url });
  };
  for (const b of content) {
    if (b.type === 'text') for (const c of b.citations ?? []) if (c.type === 'web_search_result_location') add(c.url, c.title);
  }
  for (const b of content) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) add(r.url, r.title);
  }
  return out.slice(0, 8);
}

function textOf(content: BetaContentBlock[]): string {
  return content.filter((b) => b.type === 'text').map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
}

/** Non-streaming call that resumes a paused web-search turn. */
async function complete(params: BetaMessageStreamParams) {
  const messages = [...params.messages];
  const content: BetaContentBlock[] = [];
  try {
    for (let i = 0; i <= MAX_PAUSES; i++) {
      // Streamed under the hood so long answers don't hit HTTP timeouts.
      const msg = await anthropic().beta.messages.stream({ ...params, messages }).finalMessage();
      content.push(...msg.content);
      if (msg.stop_reason === 'refusal' && !textOf(content)) throw new GeminiError('AI could not answer that one. Try asking differently.', 422);
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
    }
  } catch (e) {
    throw toError(e);
  }
  return content;
}

/** Streams the answer as plain UTF-8 text, like streamGemini. */
export async function streamClaude(
  system: string,
  turns: ChatTurn[],
  opts: { search?: boolean } = {}
): Promise<ReadableStream<Uint8Array>> {
  const params = baseParams(system, turns, 'low', !!opts.search, CHAT_MODEL);
  const encoder = new TextEncoder();
  const api = anthropic();

  // Open the first stream before returning, so a bad key or outage surfaces
  // as an error the route can report instead of an empty answer.
  let stream = api.beta.messages.stream(params);
  try {
    await stream.withResponse();
  } catch (e) {
    throw toError(e);
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const messages = [...params.messages];
      const all: BetaContentBlock[] = [];
      try {
        for (let i = 0; i <= MAX_PAUSES; i++) {
          for await (const event of stream) {
            if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
              controller.enqueue(encoder.encode(event.delta.text));
            }
          }
          const msg = await stream.finalMessage();
          all.push(...msg.content);
          if (msg.stop_reason !== 'pause_turn') break;
          // A long web search paused the turn; send it back so Claude carries on.
          messages.push({ role: 'assistant', content: msg.content });
          stream = api.beta.messages.stream({ ...params, messages });
        }
      } catch (e) {
        console.error('[claude] stream error', e);
      } finally {
        const sources = opts.search ? sourcesFrom(all) : [];
        if (sources.length) controller.enqueue(encoder.encode(SOURCES_MARKER + JSON.stringify(sources)));
        controller.close();
      }
    },
    cancel() {
      stream.abort();
    },
  });
}

export async function researchClaude(system: string, prompt: string): Promise<{ text: string; sources: Source[]; searched: boolean }> {
  const content = await complete(baseParams(system, [{ role: 'user', text: prompt }], 'medium', true));
  return {
    text: textOf(content),
    sources: sourcesFrom(content),
    searched: content.some((b) => b.type === 'server_tool_use'),
  };
}

export async function generateJsonClaude<T>(
  system: string,
  prompt: string,
  opts: { search?: boolean } = {}
): Promise<{ data: T; sources: Source[] }> {
  const content = await complete(
    baseParams(`${system}\n\nReply with one valid JSON object only: no prose, no code fences.`, [{ role: 'user', text: prompt }], 'medium', !!opts.search)
  );
  return { data: parseJsonText<T>(textOf(content)), sources: sourcesFrom(content) };
}
