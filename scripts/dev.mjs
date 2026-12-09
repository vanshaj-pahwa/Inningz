// `npm run dev`: starts Next with Turbopack, then compiles the main pages in
// the background so the first click on each one is instant instead of waiting
// 5-10s for Turbopack to build it on demand.
import { spawn } from 'node:child_process';

const port = process.env.PORT || '3000';
const args = ['next', 'dev', '--turbopack', '-p', port, ...process.argv.slice(2)];
const child = spawn('npx', args, { stdio: ['inherit', 'pipe', 'inherit'], shell: process.platform === 'win32' });

// Most-visited first. Ids only need to exist for the route to compile.
const ROUTES = [
  '/',
  '/match/105778',
  '/news',
  '/rankings',
  '/ipl/2027/auction',
  '/series/9249/indian-premier-league-2027',
  '/team/2/india',
  '/player/1413/virat-kohli',
];

let warmed = false;
async function warm(base) {
  if (warmed || process.env.NO_WARM) return;
  warmed = true;
  const t0 = Date.now();
  for (const r of ROUTES) {
    try {
      await fetch(base + r, { headers: { 'x-inningz-warmup': '1' } });
    } catch {
      /* the server may still be starting */
    }
  }
  console.log(`\n  ✓ Warmed ${ROUTES.length} pages in ${((Date.now() - t0) / 1000).toFixed(1)}s, first clicks are instant now\n`);
}

child.stdout.on('data', (buf) => {
  const text = buf.toString();
  process.stdout.write(text);
  const url = /Local:\s+(http:\/\/[^\s]+)/.exec(text)?.[1];
  if (url) child.__base = url;
  if (/Ready in/.test(text)) warm(child.__base || `http://localhost:${port}`);
});

const stop = () => child.kill('SIGINT');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
