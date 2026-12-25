import { AlertIcon, CheckIcon, SquareFillIcon, UndoIcon } from '@primer/octicons-react';
import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import { lazy, Suspense, useState, type Ref } from 'react';
import { decideTicket, queries, stopTicket, type TicketView } from '../api.ts';
import { compact } from '../format.ts';
import { Button, LinkButton } from '../ui/button.tsx';
import { Mark } from '../ui/label.tsx';
import type { Standing } from '../ui/standing.tsx';
import { Command, CopyButton, Elapsed, Output, Prose } from '../ui/text.tsx';

const Stop = lazy(() => import('./stop.tsx'));

/** What a person can do about a ticket. The page holds one of these, and shows its buttons in two places. */
export interface Acts {
  stop: UseMutationResult<unknown, Error, void>;
  decide: UseMutationResult<unknown, Error, boolean>;
  asking: boolean;
  ask(open: boolean): void;
}

export function useActs(id: string): Acts {
  const [asking, ask] = useState(false);
  const again = () => Promise.all([queries.invalidateQueries({ queryKey: ['ticket', id] }), queries.invalidateQueries({ queryKey: ['overview'] })]);
  const stop = useMutation({ mutationFn: () => stopTicket(id), networkMode: 'always', onSuccess: again });
  const decide = useMutation({ mutationFn: (to: boolean) => decideTicket(id, to), networkMode: 'always', onSuccess: again });
  return { stop, decide, asking, ask };
}

/** The buttons of a case, in the order of how much each settles. */
export function Actions({ ticket, acts, small }: { ticket: TicketView; acts: Acts; small?: boolean }) {
  const size = small ? 'small' : undefined;
  const stuck = ticket.standing === 'not-ready';
  return (
    <>
      {ticket.prs.map((pr) => <LinkButton key={pr.url} data-pr size={size} href={pr.url} variant={pr.state === 'open' && !stuck ? 'primary' : undefined}>{pr.state === 'open' ? 'Decide on' : 'See'} pull request {pr.number}</LinkButton>)}
      {stuck && ticket.reply.url !== undefined && <LinkButton size={size} href={ticket.reply.url}>Reply on GitHub</LinkButton>}
      {ticket.local && (
        <Button size={size} variant={ticket.decided ? undefined : 'primary'} icon={ticket.decided ? UndoIcon : CheckIcon} disabled={acts.decide.isPending} onClick={() => acts.decide.mutate(!ticket.decided)}>
          {ticket.decided ? 'Put back in the queue' : 'I have decided'}
        </Button>
      )}
      <CopyButton data-copy-case="" size={size} text={ticket.writeUp} label="Copy the case" />
      {ticket.stage !== 'ended' && (acts.stop.isSuccess
        ? <span className="px-2 text-label text-soft">{ticket.running ? 'Stopping' : 'Stops when stoXastic next starts'}</span>
        : <Button size={size} variant="danger" icon={SquareFillIcon} onClick={() => acts.ask(true)}>Stop</Button>)}
    </>
  );
}

/** The answer to "can I take this?", in one sentence, with what to do about it. */
export function Verdict({ ticket, at, acts, actions }: { ticket: TicketView; at: Standing; acts: Acts; actions: Ref<HTMLDivElement> }) {
  const stuck = ticket.standing === 'not-ready';
  const trouble = ticket.story.at(-1)?.trouble ?? [];
  return (
    <section id="verdict" aria-labelledby="verdict-title" data-tone={at.tone} className="banner">
      <h2 id="verdict-title" className="flex items-start gap-2 text-head font-semibold">
        <span className="pt-1"><Mark of={at} /></span>
        <span>{ticket.verdict}</span>
      </h2>
      {ticket.summary && <Prose text={ticket.summary} className="mt-2" />}
      {stuck && ticket.need?.text && <Prose text={ticket.need.text} className="mt-2" />}
      {stuck && trouble.length > 0 && (
        <div className="mt-3">
          <h3 className="font-semibold">What went wrong in the last turn</h3>
          <ul className="mt-1 space-y-2">
            {trouble.map((each) => (
              <li key={each.kind}>
                <p className="flex items-start gap-2"><span data-tone="ask" className="tone mt-0.5 shrink-0"><AlertIcon size={16} /></span> <span className="wrap-anywhere">{each.what}</span></p>
                {each.detail && <div className="mt-1.5 ml-6"><Output text={each.detail} /></div>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {ticket.now && <Now now={ticket.now} />}
      <div ref={actions} className="mt-4 flex flex-wrap items-center gap-2"><Actions ticket={ticket} acts={acts} /></div>
      {stuck && ticket.reply.command !== undefined && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-label text-soft">Reply from a terminal: <Command>{ticket.reply.command}</Command> <CopyButton size="small" text={ticket.reply.command} label="Copy command" /></p>
      )}
      {ticket.local && !ticket.decided && <p className="mt-2 text-label text-soft">This work has no pull request, so only you know when you have decided. It waits in the queue until you say so here.</p>}
      <div role="alert" className="text-label text-bad">{acts.decide.error?.message}</div>
      {acts.asking && <Suspense><Stop id={ticket.id} stop={acts.stop} onClose={() => acts.ask(false)} /></Suspense>}
    </section>
  );
}

function Now({ now }: { now: NonNullable<TicketView['now']> }) {
  return (
    <div aria-label="What it is doing now" className="mt-3 flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{now.doing}</p>
        <p className="truncate font-mono text-label text-soft">{now.call ? now.call.input || now.call.name : now.checking ? 'running the checks' : 'thinking'}</p>
      </div>
      <p className="shrink-0 text-right text-label text-soft"><Elapsed since={now.call?.at ?? now.since} />{now.spent !== undefined && <><br />{compact(now.spent)} tokens</>}</p>
    </div>
  );
}
