import { generateImage, rateLimited, GeminiError } from '@/lib/ai/gemini';
import { getShotMap, shotsFor, type Shot } from '@/lib/shot-map';

export const runtime = 'nodejs';
export const maxDuration = 120;

// AI artwork of a wagon wheel, drawn by the image model from the real shot
// data. The exact chart is the SVG in the chat; this is the poster version.
// GET so the CDN can keep a finished match's artwork.

const g = globalThis as unknown as { __wagonArt?: Map<string, { at: number; data: Buffer; mime: string }> };
const cache = (g.__wagonArt ??= new Map());

function clock(angle: number): string {
  const h = Math.round((((angle % 360) + 360) % 360) / 30) % 12;
  return `${h === 0 ? 12 : h} o'clock`;
}

function describe(shots: Shot[]): string {
  const scoring = shots.filter((s) => s.runs > 0 && s.angle !== null);
  const groups = new Map<string, { angle: number; ones: number; twos: number; fours: number; sixes: number }>();
  for (const s of scoring) {
    const g = groups.get(s.zone!) || { angle: s.angle!, ones: 0, twos: 0, fours: 0, sixes: 0 };
    if (s.runs === 6) g.sixes++;
    else if (s.runs === 4) g.fours++;
    else if (s.runs >= 2) g.twos++;
    else g.ones++;
    groups.set(s.zone!, g);
  }
  return [...groups.entries()]
    .map(([zone, g]) => {
      const parts = [
        g.sixes && `${g.sixes} violet six line${g.sixes > 1 ? 's' : ''} going past the rope`,
        g.fours && `${g.fours} blue four line${g.fours > 1 ? 's' : ''} ending at the rope`,
        g.twos && `${g.twos} medium grey line${g.twos > 1 ? 's' : ''} ending halfway`,
        g.ones && `${g.ones} short pale line${g.ones > 1 ? 's' : ''} ending inside the inner circle`,
      ].filter(Boolean);
      return `- toward ${clock(g.angle)} (${zone}): ${parts.join(', ')}`;
    })
    .join('\n');
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const matchId = url.searchParams.get('match') || '';
  const inn = Number(url.searchParams.get('inn') || 1);
  const batter = (url.searchParams.get('batter') || '').slice(0, 60);
  const live = url.searchParams.get('live') === '1';
  if (!/^\d{1,10}$/.test(matchId) || !(inn >= 1 && inn <= 4)) {
    return Response.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const key = `v2:${matchId}:${inn}:${batter.toLowerCase()}`;
  const ttl = live ? 5 * 60_000 : 24 * 3600_000;
  const hit = cache.get(key);
  const send = (data: Buffer, mime: string) =>
    new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': mime,
        'Cache-Control': live ? 'public, s-maxage=300' : 'public, max-age=86400, s-maxage=604800, immutable',
      },
    });
  if (hit && Date.now() - hit.at < ttl) return send(hit.data, hit.mime);

  if (rateLimited(request, 'wagon-art', Number(process.env.AI_IMAGE_LIMIT || 12))) {
    return Response.json({ error: 'Too many drawings. Try again in a few minutes.' }, { status: 429 });
  }

  const map = await getShotMap(matchId, inn, live);
  const shots = map ? shotsFor(map, batter || undefined) : [];
  const runs = shots.reduce((n, s) => n + s.runs, 0);
  if (!shots.some((s) => s.runs > 0 && s.angle !== null)) {
    return Response.json({ error: 'Not enough shot data to draw this.' }, { status: 404 });
  }
  const fours = shots.filter((s) => s.runs === 4).length;
  const sixes = shots.filter((s) => s.runs === 6).length;

  // No names: the image model refuses prompts about real people. The caption
  // with the batter's name is laid over the image by the app.
  const prompt = `Flat editorial sports infographic: a cricket wagon wheel seen from directly above.
Dark charcoal background. A dark green oval cricket field with a thin white boundary rope and a dashed white inner circle. The pitch is a vertical beige strip in the middle of the field with small white stumps at its lower end: that is the batter's end. Every shot line starts exactly at those lower stumps (a single shared origin point just below the centre of the field), never from the middle of the pitch. 12 o'clock is straight down the ground, past the far end of the pitch; 3 o'clock is square on the off side (right); 9 o'clock is square on the leg side (left); 6 o'clock is behind the batter. Fours end exactly on the boundary rope; sixes cross over it and end in a small dot; ones, twos and threes are short thin grey lines that stop well inside the field.
Draw exactly these straight shot lines:
${describe(shots)}
Small white labels "OFF" on the right edge and "LEG" on the left edge. Tiny grey labels "BOWLER'S END" just above the top of the pitch and "BATTER'S END" just below the stumps. Headline at the top in bold white sans-serif: "${runs} RUNS". Below it, small grey text: "${fours} FOURS · ${sixes} SIXES".
Clean, precise, minimal, no people, no logos, no other text.`;

  try {
    const img = await generateImage(prompt);
    cache.set(key, { at: Date.now(), ...img });
    return send(img.data, img.mime);
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 500;
    return Response.json({ error: e instanceof GeminiError ? e.message : 'AI could not draw this right now.' }, { status });
  }
}
