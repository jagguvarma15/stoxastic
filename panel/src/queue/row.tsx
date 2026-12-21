import { Link } from '@tanstack/react-router';
import { CheckIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import type { OverviewView } from '../api.ts';
import { ago, compact } from '../format.ts';
import { Button, LinkButton } from '../ui/button.tsx';
import { Label, Mark } from '../ui/label.tsx';
import { standingOf } from '../ui/standing.tsx';
import { Elapsed } from '../ui/text.tsx';

export type Ticket = OverviewView['earlier'][number] & Partial<Pick<OverviewView['decide'][number], 'standing' | 'toCheck' | 'prs' | 'local'>>;

/** One ticket in the queue: how it stands, what it is, where it is from, and what to do about it. */
export function Row({ ticket, running, now, note, onDecide }: { ticket: Ticket; running: boolean; now: number; note?: ReactNode; onDecide?(id: string): void }) {
  const at = standingOf(ticket, running);
  const when = ticket.endedAt ? `ended ${ago(ticket.endedAt, now)}` : `asked ${ago(ticket.createdAt, now)}`;
  return (
    <li data-ticket={ticket.id} className="box-row relative flex flex-wrap items-start gap-(--row-gap) hover:bg-raised has-[a[data-open]:focus-visible]:bg-raised">
      <span className="pt-0.5"><Mark of={at} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link data-open to="/t/$id" params={{ id: ticket.id }} className="font-semibold wrap-anywhere after:absolute after:inset-0 hover:text-link">{ticket.title}</Link>
          <Label tone={at.tone}>{at.label}</Label>
        </div>
        <p className="mt-0.5 text-label text-soft">
          {ticket.repo ?? 'This machine'} · <span className="font-mono">{ticket.id}</span> · {when} · <span className="tabular-nums">{compact(ticket.tokens)} tokens</span>
        </p>
        {note && <div className="mt-1 line-clamp-2 max-w-[90ch] whitespace-pre-line wrap-anywhere text-soft">{note}</div>}
      </div>
      {(ticket.prs?.length || (ticket.local && onDecide)) && (
        <div className="relative z-1 flex shrink-0 basis-full flex-wrap gap-2 pl-7 sm:basis-auto sm:justify-end sm:pl-0">
          {ticket.prs?.map(({ url, number }) => <LinkButton key={url} data-pr size="small" href={url}>Pull request {number}</LinkButton>)}
          {ticket.local && onDecide && <Button data-decide size="small" icon={CheckIcon} onClick={() => onDecide(ticket.id)}>I have decided</Button>}
        </div>
      )}
    </li>
  );
}

/** What a ticket is doing at this moment. */
export function Doing({ now }: { now: NonNullable<OverviewView['coming'][number]['now']> }) {
  return (
    <>
      <p className="flex gap-2"><span className="min-w-0 truncate text-ink">{now.doing}</span> <span className="shrink-0 text-label leading-5"><Elapsed since={now.since} />{now.spent !== undefined && ` · ${compact(now.spent)} tokens`}</span></p>
      {now.call && <p className="truncate font-mono text-label">{now.call.input || now.call.name}</p>}
    </>
  );
}
