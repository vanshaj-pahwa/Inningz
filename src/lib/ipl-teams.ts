// IPL franchises in a stable display order, with a primary kit colour used
// for small accents (ribbons, rules, team marks).
export const IPL_TEAMS = [
  { code: 'CSK', name: 'Chennai Super Kings', color: '#F2C500' },
  { code: 'MI', name: 'Mumbai Indians', color: '#0B5CAD' },
  { code: 'RCB', name: 'Royal Challengers Bengaluru', color: '#C8102E' },
  { code: 'KKR', name: 'Kolkata Knight Riders', color: '#4B2A82' },
  { code: 'SRH', name: 'Sunrisers Hyderabad', color: '#F26522' },
  { code: 'RR', name: 'Rajasthan Royals', color: '#E5197E' },
  { code: 'DC', name: 'Delhi Capitals', color: '#1E4FA3' },
  { code: 'PBKS', name: 'Punjab Kings', color: '#D71920' },
  { code: 'LSG', name: 'Lucknow Super Giants', color: '#1FA2C6' },
  { code: 'GT', name: 'Gujarat Titans', color: '#2B3A55' },
] as const;

export const iplTeamColor = (code: string): string =>
  IPL_TEAMS.find((t) => t.code === code)?.color ?? 'hsl(var(--muted-foreground))';
