// What waits for you, in the order to take it: decisions, then questions, then
// what is still coming. What is settled is on a tab of its own.

import { InboxIcon, PlayIcon, SearchIcon } from '@primer/octicons-react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { decideTicket, queries, useOverview, type OverviewView } from '../api.ts';
import { useNow } from '../format.ts';
import { Button } from '../ui/button.tsx';
import { useKeys } from '../ui/keys.ts';
import { Counter } from '../ui/label.tsx';
import { Blankslate, Skeleton } from '../ui/states.tsx';
import { Command, Inline } from '../ui/text.tsx';
import { Doing, Row, type Ticket } from './row.tsx';
import { Toolbar } from './toolbar.tsx';

/** How the queue is shown. Each is left out of the address when it is as it starts. */
export interface Search {
  q?: string;
  tab?: 'earlier';
  group?: 'repository';
  sort?: 'newest' | 'most';
}

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A row with the line under its title, which differs by why the ticket is in the queue. */
type Shown = Ticket & { note?: ReactNode };

function sections(data: OverviewView): Array<{ title: string; rows: Shown[] }> {
  return [
    { title: data.decide.length ? `${some(data.decide.length, 'decision waits', 'decisions wait')} for you` : 'No decision waits for you', rows: data.decide.map((ticket) => ({ ...ticket, note: ticket.said && <Inline text={ticket.said} /> })) },
    { title: `${some(data.answer.length, 'ticket needs', 'tickets need')} an answer`, rows: data.answer.map((ticket) => ({ ...ticket, note: <Inline text={ticket.text} /> })) },
    { title: 'Coming', rows: data.coming.map((ticket) => ({ ...ticket, note: ticket.now && <Doing now={ticket.now} /> })) },
  ];
}

const matches = (row: Ticket, words: string) => `${row.title} ${row.id} ${row.repo ?? ''} ${row.thread} ${row.said ?? ''}`.toLowerCase().includes(words.toLowerCase());

function sorted(rows: Shown[], sort: Search['sort']): Shown[] {
  if (sort === 'newest') return rows.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (sort === 'most') return rows.toSorted((a, b) => (b.toCheck ?? 0) - (a.toCheck ?? 0));
  return rows;
}

const rowLinks = () => [...document.querySelectorAll<HTMLAnchorElement>('#main [data-ticket] a[data-open]')];
const focusedRow = () => document.activeElement?.closest('[data-ticket]');

export function Queue() {
  const { data, error } = useOverview();
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });
  const now = useNow();
  const [undo, setUndo] = useState<string>();
  const decide = useMutation({
    mutationFn: ({ id, decided }: { id: string; decided: boolean }) => decideTicket(id, decided),
    networkMode: 'always',
    onSuccess: (_, { id, decided }) => {
      setUndo(decided ? id : undefined);
      return queries.invalidateQueries({ queryKey: ['overview'] });
    },
  });

  // The keys walk the rows by moving the focus, so Enter opens the row that is marked, as on any link.
  const step = (by: number) => {
    const links = rowLinks();
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    links[at < 0 ? (by > 0 ? 0 : links.length - 1) : Math.max(0, Math.min(links.length - 1, at + by))]?.focus();
  };
  useKeys({
    j: () => step(1),
    k: () => step(-1),
    o: () => focusedRow()?.querySelector<HTMLAnchorElement>('a[data-pr]')?.click(),
    e: () => focusedRow()?.querySelector<HTMLButtonElement>('button[data-decide]')?.click(),
    '/': () => document.getElementById('filter')?.focus(),
  });

  if (!data) return error ? null : <Loading />;
  const nothing = !data.decide.length && !data.answer.length && !data.coming.length && !data.earlier.length;
  if (nothing) return <FirstRun running={data.running} />;

  const set = (next: Partial<Search>) => void navigate({ search: (was) => ({ ...was, ...next }), replace: true });
  const waiting = data.decide.length + data.answer.length + data.coming.length;
  const kept = (rows: Shown[]) => sorted(search.q ? rows.filter((row) => matches(row, search.q!)) : rows, search.sort);
  const onDecide = (id: string) => decide.mutate({ id, decided: true });

  let groups: Array<{ title: string; rows: Shown[]; lead?: boolean }>;
  if (search.tab === 'earlier') groups = [{ title: 'Earlier', rows: kept(data.earlier) }];
  else if (search.group === 'repository') {
    const all = kept(sections(data).flatMap((section) => section.rows));
    const names = [...new Set(all.map((row) => row.repo ?? 'This machine'))];
    groups = names.map((name) => ({ title: name, rows: all.filter((row) => (row.repo ?? 'This machine') === name) }));
  } else groups = sections(data).map((section, index) => ({ ...section, rows: kept(section.rows), lead: index === 0 }));
  // A group with nothing in it says nothing, but for the first: that no decision waits is worth saying.
  const shown = groups.filter((group) => group.rows.length || (group.lead && !search.q));
  const found = shown.reduce((sum, group) => sum + group.rows.length, 0);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-display font-semibold">Queue</h1>
      <div role="tablist" aria-label="Which tickets" className="tabs">
        {([[undefined, 'Waiting', waiting], ['earlier', 'Earlier', data.earlierCount]] as const).map(([tab, name, count]) => (
          <button key={name} type="button" role="tab" aria-selected={search.tab === tab} onClick={() => set({ tab })} className="tab"><span>{name}</span><Counter>{count}</Counter></button>
        ))}
      </div>
      <Toolbar search={search} set={set} />
      <div role="status">
        {undo && (
          <p data-tone="none" className="banner flex flex-wrap items-center gap-3 py-2">
            <span className="flex-1">{undo} is out of the queue. You said you have decided on it.</span>
            <Button size="small" onClick={() => decide.mutate({ id: undo, decided: false })}>Put it back</Button>
          </p>
        )}
        {decide.error && <p data-tone="bad" className="banner py-2 text-bad">{decide.error.message}</p>}
      </div>
      {shown.map((group) => (
        <section key={group.title} aria-label={group.title} className="box">
          <div className="box-header"><h2 className="font-semibold">{group.title}</h2></div>
          {group.rows.length > 0 && (
            <ul className="box-rows">
              {group.rows.map((row) => <Row key={row.id} ticket={row} running={data.running} now={now} note={row.note} onDecide={search.tab ? undefined : onDecide} />)}
            </ul>
          )}
        </section>
      ))}
      {search.tab === 'earlier' && !search.q && data.earlierCount > data.earlier.length && <p className="text-label text-soft">And {data.earlierCount - data.earlier.length} before these. Find one by its number with Search.</p>}
      {found === 0 && (search.q || search.tab) && (
        <Blankslate icon={SearchIcon} title={search.q ? 'No ticket has those words' : 'Nothing has ended yet'}>
          {search.q && <p><Button onClick={() => set({ q: undefined })}>Clear the filter</Button></p>}
        </Blankslate>
      )}
    </div>
  );
}

/** The shape of the queue, while what is in it is on its way. */
function Loading() {
  return (
    <div aria-busy className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-display font-semibold">Queue</h1>
      <div className="box">
        <div className="box-header"><Skeleton lines={[14]} /></div>
        {[0, 1, 2].map((row) => <div key={row} className="box-row"><Skeleton lines={[22, 36]} /></div>)}
      </div>
    </div>
  );
}

/** Nothing has ever been asked. What to do next depends on whether stoXastic is running. */
function FirstRun({ running }: { running: boolean }) {
  if (!running) {
    return (
      <Blankslate icon={PlayIcon} title="stoXastic is not running">
        <p>Start it in a terminal with <Command>stoxastic run</Command>, or start it and this panel together with <Command>make up</Command>.</p>
        <p>Then ask for something: <Command>{'stoxastic ask "fix the flaky login test"'}</Command></p>
      </Blankslate>
    );
  }
  return (
    <Blankslate icon={InboxIcon} title="No work yet">
      <p>Ask for something on a thread stoXastic listens to, or from a terminal: <Command>{'stoxastic ask "fix the flaky login test"'}</Command></p>
      <p>Work that says it is ready shows up here with what was proven about it, and what is left for you to check.</p>
    </Blankslate>
  );
}
