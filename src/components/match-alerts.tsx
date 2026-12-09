'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Bell, BellRing } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';
import type { MatchPulse } from '@/app/api/alerts/route';

// Follow a match and get a notification for wickets, fifties, hundreds and the
// result. Works while Inningz is open, in any tab or as the installed app in
// the background. (Alerts with the app fully closed need server push.)

type Followed = { id: string; title: string };
const KEY = 'inningz_followed';
const EVENT = 'inningz-followed-change';
const MAX = 5;

function read(): Followed[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
}
function write(list: Followed[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(EVENT));
}

let snapshot: Followed[] = [];
let snapshotRaw = '';
function subscribe(cb: () => void) {
  const on = () => cb();
  window.addEventListener(EVENT, on);
  window.addEventListener('storage', on);
  return () => {
    window.removeEventListener(EVENT, on);
    window.removeEventListener('storage', on);
  };
}
function getSnapshot(): Followed[] {
  const raw = typeof localStorage === 'undefined' ? '[]' : localStorage.getItem(KEY) || '[]';
  if (raw !== snapshotRaw) {
    snapshotRaw = raw;
    snapshot = read();
  }
  return snapshot;
}
const EMPTY: Followed[] = [];
export function useFollowed() {
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
}

async function notify(title: string, body: string, matchId: string) {
  const visible = document.visibilityState === 'visible';
  if (visible) toast({ title, description: body });
  if ((navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive) navigator.vibrate?.([80, 40, 80]);
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (visible && document.hasFocus()) return; // the toast is enough
  await showSystem(title, body, matchId);
}

// A system notification, through the service worker when there is one (needed
// on Android, and it lets a tap open the match).
async function showSystem(title: string, body: string, matchId: string): Promise<boolean> {
  const opts = { body, tag: `inningz-${matchId}-${title}`, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: `/match/${matchId}` } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
    return true;
  } catch {
    return false;
  }
}

const shortTitle = (t: string) => t.split(',')[0];

/** Watches followed matches. Mounted once in the app shell. */
export default function MatchAlerts() {
  const followed = useFollowed();
  const prev = useRef(new Map<string, MatchPulse>());
  const ids = followed.map((f) => f.id).join(',');

  const check = useCallback(async () => {
    if (!ids) return;
    let matches: MatchPulse[] = [];
    try {
      const r = await fetch(`/api/alerts?ids=${ids}`, { cache: 'no-store' });
      matches = (await r.json()).matches || [];
    } catch {
      return;
    }
    for (const m of matches) {
      const before = prev.current.get(m.id);
      prev.current.set(m.id, m);
      if (!before) continue; // first look: remember, don't alert on old news
      const name = shortTitle(m.title);
      if (m.complete && !before.complete) {
        notify(`Result: ${name}`, m.status, m.id);
        write(read().filter((f) => f.id !== m.id));
        continue;
      }
      if (m.wickets > before.wickets && m.score) {
        notify(`Wicket! ${m.score}`, m.lastWicket || name, m.id);
      }
      for (const b of m.batters) {
        const was = before.batters.find((x) => x.name === b.name)?.runs ?? b.runs;
        const hit = [200, 150, 100, 50].find((n) => was < n && b.runs >= n);
        if (hit) notify(`${hit} for ${b.name}`, `${b.name} reaches ${hit}. ${m.score}`, m.id);
      }
    }
  }, [ids]);

  useEffect(() => {
    if (!ids) return;
    check();
    // Deliberately keeps running in a background tab: that's when alerts matter.
    const t = setInterval(check, 20000);
    return () => clearInterval(t);
  }, [ids, check]);

  return null;
}

/** Bell on the match page: follow or unfollow this match. */
export function FollowMatchButton({ matchId, title, className }: { matchId: string; title: string; className?: string }) {
  const followed = useFollowed();
  const on = followed.some((f) => f.id === matchId);
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    if (on) {
      write(read().filter((f) => f.id !== matchId));
      toast({ title: 'Alerts off', description: shortTitle(title) });
      return;
    }
    setBusy(true);
    let permission: NotificationPermission | 'unsupported' = 'unsupported';
    if (typeof Notification !== 'undefined') {
      permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    }
    setBusy(false);
    const list = read().filter((f) => f.id !== matchId);
    list.unshift({ id: matchId, title });
    write(list);
    // Send one right away, so the fan sees alerts work (and we find out now,
    // not at the next wicket, if the OS is blocking them).
    const sent = permission === 'granted'
      && await showSystem(`Following ${shortTitle(title)}`, 'Alerts for wickets, fifties, hundreds and the result, while Inningz is open in any tab.', matchId);
    toast({
      title: 'Following this match',
      description:
        sent
          ? "We just sent a test alert. Didn't see it? Turn on notifications for your browser in your computer's or phone's settings."
          : permission === 'denied'
            ? 'Notifications are blocked for Inningz. Allow them from the lock icon in the address bar to get alerts in other tabs.'
            : 'Alerts will show here in the app. Allow notifications to get them in other tabs too.',
    });
  };

  return (
    <button
      onClick={toggle}
      disabled={busy}
      aria-pressed={on}
      aria-label={on ? 'Stop alerts for this match' : 'Get alerts for this match'}
      title={on ? 'Alerts on' : 'Get alerts'}
      className={cn(
        'h-9 w-9 rounded-xl border inline-flex items-center justify-center transition-colors',
        on ? 'bg-primary text-primary-foreground border-primary' : 'border-border bg-muted/50 hover:bg-muted text-foreground',
        className
      )}
    >
      {on ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
    </button>
  );
}
