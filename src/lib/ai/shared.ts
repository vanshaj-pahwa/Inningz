// Types and errors shared by the Gemini client and its Claude fallback.

export type ChatTurn = { role: 'user' | 'model'; text: string };
export type Source = { title: string; url: string };

/** Marker the streaming route appends before a JSON list of sources. */
export const SOURCES_MARKER = '\n\n[[SOURCES]]';

export class GeminiError extends Error {
  /** HTTP status the AI provider answered with, when it answered at all. */
  upstream?: number;
  constructor(message: string, public status = 502, upstream?: number) {
    super(message);
    this.upstream = upstream;
  }
}

/** Pulls the JSON object out of a plain-text answer that may fence or wrap it. */
export function parseJsonText<T>(raw: string): T {
  let text = raw.trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) text = text.slice(start, end + 1);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GeminiError('AI returned an unreadable answer. Please try again.');
  }
}
