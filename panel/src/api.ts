import { QueryClient, useQuery } from '@tanstack/react-query';
import type { Settings } from '../../src/panel/notes.ts';
import type { ChangeView, OverviewView as Queue, TicketView } from '../../src/panel/view.ts';
import { key } from './key.ts';
import { useNotices } from './notify.ts';

/** The queue, with how the person likes the page. */
export type OverviewView = Queue & { settings: Settings };
export type { ChangeView, Settings, TicketView };
export type About = TicketView['about'][number];
export type Standing = TicketView['standing'];
export type Point = TicketView['points'][number];
export type Proof = NonNullable<TicketView['proof']>;
export type Story = TicketView['story'];
export type Turn = Story[number];
export type Step = Turn['steps'][number];
export type Call = Step['calls'][number];
export type Finding = ChangeView['findings'][number];
export type Flag = ChangeView['flags'][number];

/** The panel answered, and the answer was no. */
export class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** What each address last answered, so an answer that has not changed need not be sent again. */
const answers = new Map<string, { tag: string; body: unknown }>();

async function ask<T>(path: string, method = 'GET'): Promise<T> {
  const last = method === 'GET' ? answers.get(path) : undefined;
  const response = await fetch(path, { method, headers: { authorization: `Bearer ${key()}`, ...(last && { 'if-none-match': last.tag }) } });
  if (response.status === 304 && last) return last.body as T;
  const body = await response.json();
  if (!response.ok) throw new Refused(response.status, body.error ?? `The panel answered ${response.status}.`);
  const tag = response.headers.get('etag');
  if (tag && method === 'GET') answers.set(path, { tag, body });
  return body as T;
}

export const queries = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchInterval: 1000, refetchOnWindowFocus: true, networkMode: 'always' } },
});

export const useOverview = () =>
  // Asking on in the background is only for a person who wants to be told there.
  useQuery({ queryKey: ['overview'], queryFn: () => ask<OverviewView>('/api/overview'), refetchIntervalInBackground: useNotices() });

export const useTicket = (id: string) => useQuery({ queryKey: ['ticket', id], queryFn: () => ask<TicketView>(`/api/tickets/${id}`) });

/** The change a ticket made. It is asked for only where there is one. */
export const useChange = (id: string, on = true) => useQuery({ queryKey: ['change', id], queryFn: () => ask<ChangeView>(`/api/tickets/${id}/change`), refetchInterval: 3000, enabled: on });

export const stopTicket = (id: string) => ask<{ running: boolean }>(`/api/tickets/${id}/stop`, 'POST');

/** Say that the decision on finished work with no pull request is taken, or that it is not after all. */
export const decideTicket = (id: string, decided: boolean) => ask<{ decided: boolean }>(`/api/tickets/${id}/${decided ? 'decided' : 'undecided'}`, 'POST');

/** Say that a file of a change has been looked at, or that it has not after all. The file is named by the hash of its change. */
export const viewFile = (id: string, hash: string, viewed: boolean) => ask<{ viewed: boolean }>(`/api/tickets/${id}/${viewed ? 'viewed' : 'unviewed'}/${hash}`, 'POST');

/** Keep one setting. The page takes it on at once, and the panel remembers it for the next start. */
export async function keep<Name extends keyof Settings>(name: Name, value: Settings[Name]): Promise<void> {
  if (name !== 'diff') document.documentElement.dataset[name] = value;
  queries.setQueryData<OverviewView>(['overview'], (all) => all && { ...all, settings: { ...all.settings, [name]: value } });
  await ask(`/api/settings/${name}/${value}`, 'POST');
  await queries.invalidateQueries({ queryKey: ['overview'] });
}
