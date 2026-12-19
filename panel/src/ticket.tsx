// The case for one piece of work, on one page, in the order a person needs it
// to decide: the verdict, what was asked, what to check, the evidence, the
// change, and last the record of how the work went.

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { useMutation } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowLeft, ArrowUpRight, Check, CircleAlert, Eye, Flag as FlagIcon, FlaskConical, Minus, Square, TriangleAlert, Undo2, UserRound, X, type LucideIcon } from 'lucide-react';
import { createContext, lazy, Suspense, use, useState, type ReactNode } from 'react';
import { decideTicket, queries, Refused, stopTicket, useTicket, type Point, type Proof, type TicketView } from './api.ts';
import { ago, compact, span, useNow } from './format.ts';
import { CopyButton, decision, Elapsed, Empty, INK, Inline, Mark, Output, Prose, standing, type Tone } from './parts.tsx';
import { Arrow, Folding, Found, Turns } from './story.tsx';

// The change viewer is large, and is fetched when a case with a change is opened.
const Changes = lazy(() => import('./changes.tsx'));

const Shown = createContext<TicketView | undefined>(undefined);
/** The ticket on show, for the parts of its page. */
export const useShown = () => use(Shown)!;

export function Ticket() {
  const { id } = useParams({ from: '/t/$id' });
  // Another ticket starts afresh: what is open and what is closed belongs to one ticket.
  return <One key={id} id={id} />;
}

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function One({ id }: { id: string }) {
  const { data: ticket, error } = useTicket(id);
  const now = useNow();
  if (!ticket) return error instanceof Refused && error.status === 404 ? <Empty title={`There is no ticket ${id}`}><Link to="/" className="underline">Go to the queue</Link></Empty> : null;
  const { used, limit } = ticket.budget;
  return (
    <Shown value={ticket}>
      <article className="space-y-10">
        <header>
          <Link to="/" className="mb-3 inline-flex items-center gap-1 text-label text-soft md:hidden"><ArrowLeft size={14} aria-hidden /> Queue</Link>
          <p className="text-label text-soft">
            <span className="font-mono">{ticket.id}</span> · asked by {ticket.from} {ago(ticket.createdAt, now)} on {ticket.thread} · {compact(used)}{limit !== null && ` of ${compact(limit)}`} tokens
          </p>
          <h1 className="mt-1 text-title font-semibold tracking-tight wrap-anywhere">{ticket.title}</h1>
          <Verdict ticket={ticket} />
        </header>
        <Asked ticket={ticket} />
        {ticket.toCheck.length > 0 && <ToCheck items={ticket.toCheck} />}
        <Evidence ticket={ticket} />
        <Part title="The change" id="change">
          {ticket.changed
            ? <Suspense><Changes /></Suspense>
            : <p className="text-soft">{ticket.standing === 'working' ? 'Nothing to show yet. The change is kept each time a turn ends.' : 'No file in a repository was changed.'}</p>}
        </Part>
        <Record ticket={ticket} />
      </article>
    </Shown>
  );
}

function Part({ title, id, side, children }: { title: string; id: string; side?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 border-b border-line pb-2">
        <h2 id={id} className="text-head font-semibold">{title}</h2>
        {side && <p className="text-label text-soft">{side}</p>}
      </div>
      {children}
    </section>
  );
}

const FRAME: Record<Tone, string> = { good: 'border-good/40 bg-good/5', ask: 'border-ask/40 bg-ask/5', bad: 'border-bad/40 bg-bad/5', live: 'border-live/35 bg-live/5', none: 'border-line bg-surface' };

/** The answer to "can I take this?", in one sentence, with what to do about it. */
function Verdict({ ticket }: { ticket: TicketView }) {
  const at = decision(ticket.standing, ticket.toCheck.length) ?? standing(ticket, ticket.running);
  const stuck = ticket.standing === 'not-ready';
  const trouble = ticket.story.at(-1)?.trouble ?? [];
  return (
    <section aria-labelledby="verdict" className={`mt-5 rounded-lg border p-4 ${FRAME[at.tone]}`}>
      <h2 id="verdict" className="flex items-start gap-2 text-head font-semibold">
        <span className="pt-0.5"><Mark of={at} size={18} /></span>
        <span className={at.tone === 'none' ? '' : INK[at.tone]}>{ticket.verdict}</span>
      </h2>
      {ticket.summary && <Prose text={ticket.summary} className="mt-2" />}
      {stuck && ticket.need?.text && <Prose text={ticket.need.text} className="mt-2" />}
      {stuck && trouble.length > 0 && (
        <div className="mt-3">
          <h3 className="font-medium">What went wrong in the last turn</h3>
          <ul className="mt-1 space-y-2">
            {trouble.map((each) => (
              <li key={each.kind}>
                <p className="flex items-start gap-2"><CircleAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-ask" /> <span className="wrap-anywhere">{each.what}</span></p>
                {each.detail && <div className="mt-1.5 ml-[23px]"><Output text={each.detail} /></div>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {ticket.now && <Now now={ticket.now} />}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {ticket.prs.map((pr) => <a key={pr.url} href={pr.url} target="_blank" rel="noreferrer" className={pr.state === 'open' && !stuck ? 'button border-ink bg-ink text-surface hover:bg-ink/85' : 'button'}>{pr.state === 'open' ? 'Decide on' : 'See'} pull request {pr.number} <ArrowUpRight size={14} aria-hidden /></a>)}
        {stuck && <Answer reply={ticket.reply} />}
        {ticket.local && <Decided ticket={ticket} />}
        <CopyButton text={ticket.writeUp} label="Copy the case" />
        {ticket.stage !== 'ended' && <Stop ticket={ticket} />}
      </div>
      {ticket.local && !ticket.decided && <p className="mt-2 text-label text-soft">This work has no pull request, so only you know when you have decided. It waits in the queue until you say so here.</p>}
    </section>
  );
}

function Answer({ reply }: { reply: TicketView['reply'] }) {
  if (reply.url !== undefined) return <a href={reply.url} target="_blank" rel="noreferrer" className="button">Reply on GitHub <ArrowUpRight size={14} aria-hidden /></a>;
  return (
    <>
      <span className="text-label text-soft">Reply from a terminal:</span>
      <code className="min-w-0 rounded bg-raised px-2 py-1 font-mono text-label wrap-anywhere">{reply.command}</code>
      <CopyButton text={reply.command} label="Copy command" />
    </>
  );
}

function Now({ now }: { now: NonNullable<TicketView['now']> }) {
  return (
    <div aria-label="What it is doing now" className="mt-3 flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{now.doing}</p>
        <p className="truncate font-mono text-label text-soft">{now.call ? now.call.input || now.call.name : now.checking ? 'running the checks' : 'thinking'}</p>
      </div>
      <p className="shrink-0 text-right text-label text-soft"><Elapsed since={now.call?.at ?? now.since} />{now.spent !== undefined && <><br />{compact(now.spent)} tokens</>}</p>
    </div>
  );
}

const EVIDENCE: Record<NonNullable<Point['evidence']>, { label: string; tone: Tone; Icon: LucideIcon }> = {
  shown: { label: 'Shown by a test that fails without the change', tone: 'good', Icon: FlaskConical },
  read: { label: 'Confirmed by the reviewer reading the code', tone: 'good', Icon: Eye },
  word: { label: "The worker's word only", tone: 'ask', Icon: UserRound },
  unconfirmed: { label: 'The reviewer could not confirm it', tone: 'ask', Icon: TriangleAlert },
  unmet: { label: 'Not met', tone: 'bad', Icon: X },
};

/** The request in the person's words, and the points it was read into, each with how far its evidence goes. */
function Asked({ ticket }: { ticket: TicketView }) {
  const now = useNow();
  const judged = ticket.points.some((point) => point.evidence);
  return (
    <Part title="What was asked" id="asked" side={ticket.points.length > 0 && `${some(ticket.points.length, 'point')}${judged ? '' : ', not judged yet'}`}>
      <div className="space-y-3">
        {ticket.asked.map((message, index) => (
          <figure key={index} className="border-l-2 border-line pl-3">
            <blockquote><Prose text={message.text} /></blockquote>
            <figcaption className="mt-1 text-label text-faint">{message.from}{index > 0 && ', later'} · {ago(message.at, now)}</figcaption>
          </figure>
        ))}
      </div>
      {ticket.points.length > 0
        ? <ol aria-label="Points" className="mt-4 divide-y divide-line border-y border-line">{ticket.points.map((point) => <PointRow key={point.id} point={point} />)}</ol>
        : <p className="mt-3 text-label text-soft">The request was not split into points, so the work is judged against the request as a whole.</p>}
    </Part>
  );
}

function PointRow({ point }: { point: Point }) {
  const [open, setOpen] = useState(point.evidence === 'unmet' || point.evidence === 'unconfirmed');
  const how = point.evidence && EVIDENCE[point.evidence];
  const more = Boolean(point.how || point.why || point.test);
  const head = (
    <>
      <span className="w-7 shrink-0 font-mono text-label leading-5.5 text-faint">{point.id}</span>
      <span className="min-w-0 flex-1">
        <span className="block wrap-anywhere"><Inline text={point.text} /></span>
        {how
          ? <span className={`mt-0.5 flex items-center gap-1.5 text-label font-medium ${INK[how.tone]}`}><how.Icon size={14} aria-hidden className="shrink-0" /> {how.label}</span>
          : <span className="mt-0.5 flex items-center gap-1.5 text-label text-faint"><Minus size={14} aria-hidden className="shrink-0" /> Not judged yet</span>}
      </span>
    </>
  );
  return (
    <li className="py-2.5">
      {more
        ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2 rounded-md px-2 text-left hover:bg-raised/70">{head}<span className="pt-1"><Arrow open={open} /></span></button>
        : <div className="flex items-start gap-2">{head}</div>}
      <Folding open={open && more}>
        <dl className="mt-2 ml-9 space-y-2 text-soft">
          {point.why && <Said by="The reviewer">{point.why}</Said>}
          {point.test && <div><dt className="text-label font-medium text-ink">The test that shows it</dt><dd><code className="font-mono text-label wrap-anywhere">{point.test}</code></dd></div>}
          {point.how && <Said by="The worker">{point.how}</Said>}
        </dl>
      </Folding>
    </li>
  );
}

const Said = ({ by, children }: { by: string; children: string }) => (
  <div><dt className="text-label font-medium text-ink">{by} says</dt><dd className="max-w-[75ch] whitespace-pre-wrap wrap-anywhere"><Inline text={children} /></dd></div>
);

/** Everything that rests on less than full evidence. This is the list the person is here for. */
function ToCheck({ items }: { items: string[] }) {
  return (
    <Part title="Check these yourself" id="to-check" side="Each rests on less than full evidence">
      <ol className="space-y-2">
        {items.map((item, index) => (
          <li key={index} className="flex items-start gap-3">
            <span aria-hidden className="grid size-5.5 shrink-0 place-items-center rounded-full border border-ask/50 font-mono text-label text-ask">{index + 1}</span>
            <span className="max-w-[75ch] wrap-anywhere"><Inline text={item} /></span>
          </li>
        ))}
      </ol>
    </Part>
  );
}

const Yes = () => <Check size={15} aria-hidden className="mt-0.5 shrink-0 text-good" />;
const No = () => <X size={15} aria-hidden className="mt-0.5 shrink-0 text-bad" />;
const Maybe = () => <TriangleAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-ask" />;

/** What stoXastic established itself, and how. */
function Evidence({ ticket }: { ticket: TicketView }) {
  const { proof } = ticket;
  if (!proof) {
    const { sentBack } = ticket.record;
    const why = ticket.standing === 'working' && sentBack ? `The work was checked ${sentBack === 1 ? 'once' : `${sentBack} times`} and sent back. What was found is in the record below. It is checked again when the worker says it is ready.`
      : ticket.standing === 'working' ? 'Nothing has been checked yet. stoXastic checks the work when the worker says it is ready.'
      : ticket.standing === 'unproven' ? 'Nothing was checked. Either the work changed no file, or this ticket is from before the evidence was kept.'
      : 'Nothing was checked: the work never came to a result.';
    return <Part title="Evidence" id="evidence"><p className="text-soft">{why}</p></Part>;
  }
  return (
    <Part title="Evidence" id="evidence" side={`${proof.pass ? 'Passed' : 'Did not pass, and was sent back'} · round ${proof.round} · ${span(proof.ms)}`}>
      <div className="space-y-5">
        {ticket.established.length > 0 && (
          <ul aria-label="Established" className="space-y-1.5">
            {ticket.established.map((item) => <li key={item} className="flex items-start gap-2"><Yes /> <span className="max-w-[75ch] wrap-anywhere"><Inline text={item} /></span></li>)}
          </ul>
        )}
        <Checks proof={proof} />
        {proof.flags && proof.flags.length > 0 && (
          <Group title="Flagged by rule" note="Things in the change that can weaken a check. A request can ask for any of them.">
            <ul className="space-y-2">
              {proof.flags.map((flag) => (
                <li key={flag.id} className="flex items-start gap-2">
                  <FlagIcon size={15} aria-hidden className={`mt-0.5 shrink-0 ${flag.asked === false ? 'text-bad' : 'text-ask'}`} />
                  <span className="min-w-0 max-w-[75ch]">
                    <span className="wrap-anywhere">{flag.what}</span> <code className="font-mono text-label text-soft wrap-anywhere">{flag.file}{flag.line !== undefined && `:${flag.line}`}</code>
                    <span className={`block ${flag.asked === false ? 'text-bad' : 'text-soft'}`}>
                      {flag.asked === undefined ? 'Nobody ruled on whether the request asks for it.' : <>{flag.asked ? 'The reviewer judged that the request asks for it' : 'The reviewer found that the request does not ask for it'}{flag.why && <>: <Inline text={flag.why} /></>}</>}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </Group>
        )}
        <Group title="Review by a second session">
          {proof.verdict
            ? <>
                <p className="max-w-[75ch]"><Inline text={proof.verdict.summary} /></p>
                {proof.verdict.findings.length > 0 && <ul className="mt-2 space-y-2">{proof.verdict.findings.map((found, index) => <Found key={index} found={found} />)}</ul>}
              </>
            : <p className="text-soft">{proof.unreviewed ? `The change was not reviewed: ${proof.unreviewed}.` : proof.wanted?.review === false ? 'Reviews are switched off.' : 'The work was sent back before a review was due.'}</p>}
        </Group>
        <Others proof={proof} />
      </div>
    </Part>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="font-medium">{title}</h3>
      {note && <p className="text-label text-soft">{note}</p>}
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

function Checks({ proof }: { proof: Proof }) {
  const { checks = [], without, uncommitted = [] } = proof;
  const where = proof.clean ? 'Run on a clean copy of what was committed.' : proof.clean === false ? "Run in the worker's own directory: a clean copy could not be made." : checks.length ? "Run in the worker's own directory." : undefined;
  return (
    <Group title="Checks" note={where}>
      {uncommitted.length > 0 && <p className="flex items-start gap-2"><No /> <span className="wrap-anywhere">Nothing was run, because these files are in no commit: <code className="font-mono text-label">{uncommitted.join(', ')}</code></span></p>}
      {checks.length === 0 && uncommitted.length === 0 && <p className="text-soft">No check was run.</p>}
      <ul className="space-y-2">
        {checks.map((check) => {
          const said = check.flaky ? 'failed once, then passed when run again' : check.before ? 'fails, and failed before the change too' : check.ok ? 'passed' : 'failed';
          return (
            <li key={check.command}>
              <p className="flex items-start gap-2">
                {check.flaky || check.before ? <Maybe /> : check.ok ? <Yes /> : <No />}
                <code className="min-w-0 font-mono text-label leading-5 wrap-anywhere">{check.command}</code>
                <span className={`text-label leading-5 ${check.flaky || check.before ? 'text-ask' : check.ok ? 'text-soft' : 'text-bad'}`}>{check.setup && 'setup, '}{said} in {span(check.ms)}</span>
              </p>
              {check.output && <div className="mt-1.5 ml-[23px]"><Output text={check.output} /></div>}
            </li>
          );
        })}
        {without && (
          <li className="flex items-start gap-2">
            {without.outcome === 'failed' ? <Yes /> : <Maybe />}
            <span className="max-w-[75ch] wrap-anywhere">
              {without.outcome === 'failed' ? "The change's tests fail on the code as it was before, as tests of a change should." : "The change's tests pass on the code as it was before too, so they do not show that the change works."}{' '}
              <code className="font-mono text-label text-soft">{without.tests.join(', ')}</code>
            </span>
          </li>
        )}
      </ul>
    </Group>
  );
}

/** What sent the work back that no other part shows: a secret, or a report that passed over a point. */
function Others({ proof }: { proof: Proof }) {
  const shown = /^(check|review|uncommitted|flags): /;
  const others = proof.failed.filter((what) => !shown.test(what) && !(what.startsWith('points: ') && proof.points?.some((point) => point.met === 'no')));
  if (!others.length) return null;
  return (
    <Group title="Also found">
      <ul className="space-y-1.5">{others.map((what) => <li key={what} className="flex items-start gap-2 text-bad"><No /> <span className="wrap-anywhere">{what}</span></li>)}</ul>
    </Group>
  );
}

/** How the work went, for when the case raises a question. Shut until asked for. */
function Record({ ticket }: { ticket: TicketView }) {
  const { turns, sentBack, ms, models } = ticket.record;
  // Work that is not ready is why a person opens the record, so the last turn shows at once.
  const [open, setOpen] = useState(ticket.standing === 'not-ready');
  const facts = [some(turns, 'turn'), sentBack > 0 && `sent back ${sentBack === 1 ? 'once' : `${sentBack} times`}`, span(ms), `${compact(ticket.tokens)} tokens`, ...models].filter(Boolean).join(' · ');
  if (!turns) return <Part title="Record" id="record"><p className="text-soft">{ticket.running && ticket.stage === 'queued' ? 'Work starts in a moment.' : 'Nothing has run yet.'}</p></Part>;
  return (
    <section aria-labelledby="record">
      <h2 id="record" className="border-b border-line pb-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-mx-2 flex w-[calc(100%+1rem)] flex-wrap items-baseline gap-x-3 rounded-md px-2 py-0.5 text-left hover:bg-raised/60">
          <span className="text-head font-semibold">Record</span>
          <span className="text-label font-normal text-soft">{facts}</span>
          <span className="ml-auto self-center"><Arrow open={open} /></span>
        </button>
      </h2>
      <Folding open={open}><div className="pt-3"><Turns story={ticket.story} open={ticket.story.at(-1)?.number} /></div></Folding>
    </section>
  );
}

/** For finished work with no pull request: say the decision is taken, so it leaves the queue. */
function Decided({ ticket: { id, decided } }: { ticket: TicketView }) {
  const set = useMutation({
    mutationFn: (to: boolean) => decideTicket(id, to),
    networkMode: 'always',
    onSuccess: () => Promise.all([queries.invalidateQueries({ queryKey: ['ticket', id] }), queries.invalidateQueries({ queryKey: ['overview'] })]),
  });
  return (
    <>
      <button type="button" disabled={set.isPending} onClick={() => set.mutate(!decided)} className="button">
        {decided ? <><Undo2 size={14} aria-hidden /> Put back in the queue</> : <><Check size={14} aria-hidden /> I have decided</>}
      </button>
      {set.error && <span role="alert" className="text-label text-bad">{set.error.message}</span>}
    </>
  );
}

function Stop({ ticket: { id, running } }: { ticket: TicketView }) {
  const stop = useMutation({ mutationFn: () => stopTicket(id), networkMode: 'always', onSuccess: () => queries.invalidateQueries({ queryKey: ['ticket', id] }) });
  if (stop.isSuccess) return <span className="button border-transparent bg-transparent text-soft hover:bg-transparent">{running ? 'Stopping' : 'Stops when stoXastic next starts'}</span>;
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger className="button"><Square size={12} aria-hidden /> Stop</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 bg-black/40 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup className="fixed top-1/3 left-1/2 w-[min(26rem,calc(100vw-2rem))] -translate-1/2 rounded-xl border border-line bg-surface p-5 shadow-xl transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0">
          <AlertDialog.Title className="text-head font-semibold">Stop {id}?</AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 text-soft">The ticket ends, and whoever asked is told. A new message to stoXastic on its thread starts it again.</AlertDialog.Description>
          {stop.error && <p role="alert" className="mt-3 text-bad">{id} could not be stopped: {stop.error.message}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close className="button">Keep working</AlertDialog.Close>
            <button type="button" disabled={stop.isPending} onClick={() => stop.mutate()} className="button border-bad/50 text-bad">Stop {id}</button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
