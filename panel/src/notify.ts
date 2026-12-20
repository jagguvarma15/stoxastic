import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { OverviewView } from './api.ts';

const NAME = 'stoxastic-notify';
const listeners = new Set<() => void>();

export const canNotify = 'Notification' in window;
export const wantsNotice = () => canNotify && Notification.permission === 'granted' && localStorage.getItem(NAME) === 'on';

/** Turn notifications on, which asks the browser's leave, or off. Returns whether they are on. */
export async function setNotices(on: boolean): Promise<boolean> {
  if (on && Notification.permission === 'default') await Notification.requestPermission();
  localStorage.setItem(NAME, on ? 'on' : 'off');
  for (const tell of listeners) tell();
  return wantsNotice();
}

export const useNotices = () =>
  useSyncExternalStore((tell) => {
    listeners.add(tell);
    return () => listeners.delete(tell);
  }, wantsNotice);

/** What waits for a person, each with what a notice of it says. */
export const waiting = (all: OverviewView) => [
  ...all.decide.map((ticket) => ({ id: ticket.id, title: ticket.title, is: `decide ${ticket.standing}`, says: 'A decision is waiting' })),
  ...all.answer.map((ticket) => ({ id: ticket.id, title: ticket.title, is: ticket.stage, says: ticket.label })),
];

/** Tell a person who is elsewhere when something begins to wait for them. What waited already is not news. */
export function useWaitingNotices(all: OverviewView | undefined, open: (id: string) => void): void {
  const known = useRef<Set<string>>(undefined);
  useEffect(() => {
    if (!all) return;
    const now = waiting(all);
    const before = known.current;
    known.current = new Set(now.map((each) => `${each.id} ${each.is}`));
    document.title = now.length ? `(${now.length}) stoXastic` : 'stoXastic';
    if (!before || !wantsNotice() || !document.hidden) return;
    for (const each of now) {
      if (before.has(`${each.id} ${each.is}`)) continue;
      const notice = new Notification(`${each.id}: ${each.says}`, { body: each.title, tag: each.id });
      notice.onclick = () => {
        window.focus();
        open(each.id);
      };
    }
  }, [all, open]);
}
