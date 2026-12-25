// The frame every screen sits in: the side bar with the queue in short, what
// keeps the page from being current, and the dialogs.

import { GearIcon, InboxIcon, SearchIcon } from '@primer/octicons-react';
import { Link, Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Refused, useOverview, type OverviewView } from './api.ts';
import { compact } from './format.ts';
import { useWaitingNotices } from './notify.ts';
import { IconButton } from './ui/button.tsx';
import { useKeys } from './ui/keys.ts';
import { Counter, Kbd, Mark } from './ui/label.tsx';
import { standingOf } from './ui/standing.tsx';
import { Blankslate } from './ui/states.tsx';
import { Command } from './ui/text.tsx';

// Each dialog is fetched when it is first opened.
const Palette = lazy(() => import('./palette.tsx'));
const Settings = lazy(() => import('./dialogs.tsx').then((module) => ({ default: module.Settings })));
const Keys = lazy(() => import('./dialogs.tsx').then((module) => ({ default: module.Keys })));

type Row = OverviewView['earlier'][number] & Partial<Pick<OverviewView['decide'][number], 'standing' | 'toCheck'>>;

/** The tickets in the order the list shows them, which is the order the keyboard walks. */
export const inOrder = (all: OverviewView): Row[] => [...all.decide, ...all.answer, ...all.coming, ...all.earlier];

export function Shell() {
  const { data, error } = useOverview();
  const navigate = useNavigate();
  const { id } = useParams({ strict: false });
  const [dialog, setDialog] = useState<'search' | 'settings' | 'keys'>();
  const open = useCallback((ticket: string) => void navigate({ to: '/t/$id', params: { id: ticket } }), [navigate]);
  useWaitingNotices(data, open);

  // A setting changed in another tab of this panel holds here too.
  const theme = data?.settings.theme;
  const density = data?.settings.density;
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    if (density) document.documentElement.dataset.density = density;
  }, [theme, density]);

  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      // Another question is open, and is answered first.
      if (document.querySelector('[role=alertdialog]')) return;
      setDialog((was) => (was === 'search' ? undefined : 'search'));
    };
    addEventListener('keydown', pressed);
    return () => removeEventListener('keydown', pressed);
  }, []);

  // On a case, j and k go to the next and the previous one. In the queue they move through its rows, which the queue sees to.
  const step = (by: number) => {
    if (!data || !id) return;
    const rows = inOrder(data);
    const next = rows[rows.findIndex((row) => row.id === id) + by];
    if (next) open(next.id);
  };
  useKeys({ j: () => step(1), k: () => step(-1), u: () => id && void navigate({ to: '/' }), '?': () => setDialog('keys') });

  const close = () => setDialog(undefined);
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <Notices data={data} error={error} />
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Tickets" className="hidden w-72 shrink-0 flex-col border-r border-line bg-inset md:flex">
          <div className="space-y-2 p-4 pb-2">
            <div className="flex items-center justify-between">
              <p className="text-head font-semibold">stoXastic</p>
              <IconButton label="Settings" icon={GearIcon} onClick={() => setDialog('settings')} />
            </div>
            <button type="button" onClick={() => setDialog('search')} className="input w-full text-soft">
              <SearchIcon size={16} /> <span className="flex-1 text-left">Search</span> <Kbd>⌘K</Kbd>
            </button>
            <Link to="/" activeOptions={{ exact: true, includeSearch: false }} className="item">
              <InboxIcon size={16} /> <span className="flex-1">Queue</span> {data && data.decide.length + data.answer.length > 0 && <Counter>{data.decide.length + data.answer.length}</Counter>}
            </Link>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{data && <Tickets all={data} />}</div>
          {data && <Foot all={data} />}
        </nav>
        <main id="main" className="relative min-w-0 flex-1 overflow-y-auto">
          <div className="flex items-center gap-1 border-b border-line bg-inset px-3 py-2 md:hidden">
            <Link to="/" className="mr-auto px-1 font-semibold">stoXastic</Link>
            <IconButton label="Search" icon={SearchIcon} onClick={() => setDialog('search')} />
            <IconButton label="Settings" icon={GearIcon} onClick={() => setDialog('settings')} />
          </div>
          <div className="mx-auto max-w-[88rem] px-4 py-6 md:px-8"><Outlet /></div>
        </main>
      </div>
      <Suspense>
        {data && dialog === 'search' && <Palette all={data} onClose={close} />}
        {data && dialog === 'settings' && <Settings settings={data.settings} onClose={close} />}
        {dialog === 'keys' && <Keys onClose={close} />}
      </Suspense>
    </div>
  );
}

function Tickets({ all }: { all: OverviewView }) {
  const groups: Array<[string, Row[]]> = [['Decide', all.decide], ['Needs an answer', all.answer], ['Coming', all.coming], ['Earlier', all.earlier]];
  return groups.map(([name, rows]) => rows.length > 0 && (
    <div key={name} className="mt-4">
      <h2 className="flex items-center justify-between px-2 pb-1 text-label font-semibold text-soft">{name} <span className="font-normal tabular-nums">{name === 'Earlier' ? all.earlierCount : rows.length}</span></h2>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <Link to="/t/$id" params={{ id: row.id }} className="item">
              <Mark of={standingOf(row, all.running)} />
              <span className="min-w-0 flex-1 truncate">{row.title}</span>
              <span className="font-mono text-label font-normal text-soft">{row.id}</span>
              <span className="sr-only">{standingOf(row, all.running).label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  ));
}

/** What today has used of what it may. */
function Foot({ all }: { all: OverviewView }) {
  const { used, limit } = all.today;
  const part = limit ? Math.min(1, used / limit) : 0;
  return (
    <div className="border-t border-line px-6 py-4 text-label text-soft">
      <p className="flex justify-between"><span>Tokens today</span><span className="tabular-nums">{compact(used)}{limit !== null && ` of ${compact(limit)}`}</span></p>
      {limit !== null && (
        <div role="meter" aria-label="Tokens used today" aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit} data-tone={part >= 1 ? 'bad' : part > 0.8 ? 'ask' : 'live'} className="progress mt-2">
          <div style={{ width: `${part * 100}%` }} />
        </div>
      )}
    </div>
  );
}

/** Whatever keeps the page from being true or current, said once and above everything. */
function Notices({ data, error }: { data?: OverviewView; error: Error | null }) {
  const said = !error ? data && !data.running && <>stoXastic is not running, so nothing here will change. Start it with <Command>stoxastic run</Command></>
    : !(error instanceof Refused) ? <>The panel was closed. What you see is from before that. Start it again with <Command>stoxastic panel</Command></>
    : error.status === 401 ? <>This page has no valid key. Open the whole address that <Command>stoxastic panel</Command> printed last.</>
    : <>The work could not be read: {error.message}</>;
  return (
    <div role="status">
      {said && <p data-tone={error ? 'bad' : 'ask'} className="banner-strip">{said}</p>}
      {data && data.unsent > 0 && !data.running && <p data-tone="ask" className="banner-strip">{data.unsent} {data.unsent === 1 ? 'reply is' : 'replies are'} written but not sent yet.</p>}
    </div>
  );
}

export const Lost = () => <Blankslate title="There is nothing at this address"><p><Link to="/" className="link">Go to the queue</Link></p></Blankslate>;
