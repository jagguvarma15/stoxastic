import { Link } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { useOverview, type OverviewView } from './api.ts';
import { ago, compact, useNow } from './format.ts';
import { Command, Elapsed, Empty, INK, Inline, Mark } from './parts.tsx';
import { standingOf } from './shell.tsx';

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What waits for you, in the order to take it: decisions, then questions, then what is still coming. */
export function Queue() {
  const { data } = useOverview();
  const [earlier, setEarlier] = useState(false);
  const now = useNow();
  if (!data) return null;
  const nothing = !data.decide.length && !data.answer.length && !data.coming.length && !data.earlier.length;
  if (nothing) return <Empty title="No work yet">Ask for something on a thread stoXastic listens to, or from a terminal: <Command>{'stoxastic ask "fix the flaky login test"'}</Command></Empty>;

  return (
    <div className="space-y-10">
      <h1 className="sr-only">Queue</h1>
      <Section title={data.decide.length ? `${some(data.decide.length, 'decision waits', 'decisions wait')} for you` : 'No decision waits for you'} lead>
        {data.decide.map((ticket) => (
          <Item key={ticket.id} ticket={ticket} running={data.running} note={ticket.said && <Inline text={ticket.said} />} links={ticket.prs} />
        ))}
      </Section>
      {data.answer.length > 0 && (
        <Section title={`${some(data.answer.length, 'ticket needs', 'tickets need')} an answer`}>
          {data.answer.map((ticket) => <Item key={ticket.id} ticket={ticket} running={data.running} note={<Inline text={ticket.text} />} />)}
        </Section>
      )}
      {data.coming.length > 0 && (
        <Section title="Coming">
          {data.coming.map((ticket) => <Item key={ticket.id} ticket={ticket} running={data.running} note={ticket.now ? <Doing now={ticket.now} /> : undefined} />)}
        </Section>
      )}
      {data.earlier.length > 0 && (
        <section>
          <button type="button" aria-expanded={earlier} className="button" onClick={() => setEarlier(!earlier)}>{earlier ? 'Hide' : 'Show'} {some(data.earlierCount, 'earlier ticket')}</button>
          {earlier && (
            <ul aria-label="Earlier" className="mt-3 divide-y divide-line">
              {data.earlier.map((ticket) => <Item key={ticket.id} ticket={ticket} running={data.running} side={ticket.endedAt && ago(ticket.endedAt, now)} />)}
              {data.earlierCount > data.earlier.length && <li className="py-3 text-label text-faint">And {data.earlierCount - data.earlier.length} before these. Find one by its number with Search.</li>}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function Section({ title, lead, children }: { title: string; lead?: boolean; children: ReactNode }) {
  return (
    <section>
      <h2 className={lead ? 'mb-2 text-title font-semibold tracking-tight' : 'mb-1 text-head font-semibold'}>{title}</h2>
      <ul className="divide-y divide-line"><AnimatePresence initial={false}>{children}</AnimatePresence></ul>
    </section>
  );
}

type Row = Parameters<typeof standingOf>[0];

function Item({ ticket, running, note, links = [], side }: { ticket: Row; running: boolean; note?: ReactNode; links?: Array<{ url: string; number: number }>; side?: ReactNode }) {
  const at = standingOf(ticket, running);
  return (
    <m.li initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="relative -mx-3 px-3 py-3 hover:bg-raised/60">
      <div className="flex items-start gap-3">
        <span className="pt-0.5"><Mark of={at} size={18} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <Link to="/t/$id" params={{ id: ticket.id }} className="font-medium wrap-anywhere after:absolute after:inset-0">{ticket.title}</Link>
            <span className={`text-label font-medium ${INK[at.tone]}`}>{at.label}</span>
          </div>
          {note && <div className="mt-0.5 line-clamp-2 max-w-[75ch] whitespace-pre-line wrap-anywhere text-soft">{note}</div>}
          {links.map(({ url, number }) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" className="relative z-1 mt-1 flex w-fit items-center gap-0.5 text-label font-medium underline decoration-line underline-offset-3 hover:decoration-current">
              Pull request {number} <ArrowUpRight size={14} aria-hidden />
            </a>
          ))}
        </div>
        <div className="shrink-0 text-right text-label text-faint">
          <p className="font-mono">{ticket.id}</p>
          <p className="tabular-nums">{side ?? `${compact(ticket.tokens)} tokens`}</p>
        </div>
      </div>
    </m.li>
  );
}

function Doing({ now }: { now: NonNullable<OverviewView['coming'][number]['now']> }) {
  return (
    <>
      <p className="flex gap-2"><span className="min-w-0 truncate text-ink">{now.doing}</span> <span className="shrink-0 text-label leading-5 text-faint"><Elapsed since={now.since} />{now.spent !== undefined && ` · ${compact(now.spent)} tokens`}</span></p>
      {now.call && <p className="truncate font-mono text-label">{now.call.input || now.call.name}</p>}
    </>
  );
}
