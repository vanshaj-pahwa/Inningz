import { getScoreForMatchId } from '@/ai/flows/scraper-flow';
import { mergeScore } from '@/lib/score-merge';

const POLL_INTERVAL = 10000; // 10 seconds
const HEARTBEAT_INTERVAL = 30000; // 30 seconds

// Cache for server-side polling
const scoreCache = new Map<string, { data: unknown; timestamp: number }>();
const CACHE_TTL = 5000; // 5 seconds

async function getScoreWithCache(matchId: string) {
  const cached = scoreCache.get(matchId);
  const now = Date.now();

  if (cached && now - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }

  try {
    // A partial or behind payload is merged into the last good one, so one
    // bad upstream response never blanks the score for every viewer.
    const result = mergeScore(cached?.data, await getScoreForMatchId(matchId));
    if (result) {
      scoreCache.set(matchId, { data: result, timestamp: now });
    }
    return result;
  } catch (error) {
    // Return cached data on error if available
    if (cached) {
      return cached.data;
    }
    throw error;
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ matchId: string }> }
) {
  const { matchId } = await params;

  if (!matchId) {
    return new Response('Match ID is required', { status: 400 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: unknown) => {
        try {
          const message = `data: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(message));
        } catch {
          // Controller might be closed
        }
      };

      const sendHeartbeat = () => {
        send({ type: 'heartbeat', timestamp: Date.now() });
      };

      // Only push an update when the score actually changed; most 10s ticks
      // between balls carry nothing new.
      let lastSent = '';

      // Initial data fetch
      try {
        const initialData = await getScoreWithCache(matchId);
        lastSent = JSON.stringify(initialData);
        send({
          type: 'initial',
          data: initialData,
          timestamp: Date.now(),
        });
      } catch (error) {
        send({
          type: 'error',
          error: error instanceof Error ? error.message : 'Failed to fetch initial data',
          timestamp: Date.now(),
        });
      }

      // Set up polling interval
      const pollInterval = setInterval(async () => {
        try {
          const data = await getScoreWithCache(matchId);
          const body = JSON.stringify(data);
          if (body === lastSent) return;
          lastSent = body;
          send({
            type: 'update',
            data,
            timestamp: Date.now(),
          });
        } catch (error) {
          // The viewer already has a score; a failed tick just means no news
          // this time. Only report when there is nothing to show at all.
          if (lastSent) return;
          send({
            type: 'error',
            error: error instanceof Error ? error.message : 'Failed to fetch update',
            timestamp: Date.now(),
          });
        }
      }, POLL_INTERVAL);

      // Heartbeat to keep connection alive
      const heartbeatInterval = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL);

      // Cleanup on disconnect
      request.signal.addEventListener('abort', () => {
        clearInterval(pollInterval);
        clearInterval(heartbeatInterval);
        try {
          controller.close();
        } catch {
          // Already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no', // Disable nginx buffering
    },
  });
}
