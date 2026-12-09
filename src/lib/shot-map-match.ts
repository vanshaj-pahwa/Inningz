// Client-safe: no upstream fetches here.

/** True when a shot's batter matches a name the AI or user typed ("Gill", "Shubman Gill"). */
export function batterMatches(shotBatter: string, query: string): boolean {
  const a = shotBatter.toLowerCase().trim();
  const q = query.toLowerCase().trim();
  if (!q) return true;
  if (!a) return false;
  if (a === q || a.includes(q) || q.includes(a)) return true;
  const last = (s: string) => s.split(/\s+/).pop() || s;
  return last(a) === last(q);
}
