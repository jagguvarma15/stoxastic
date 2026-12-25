// The case for one piece of work, on one page, in the order a person needs it
// to decide: the verdict, what was asked, what to check, the evidence, the
// change, and last the record of how the work went.

import { ArrowLeftIcon } from '@primer/octicons-react';
import { Link, useParams } from '@tanstack/react-router';
import { LazyMotion, MotionConfig } from 'motion/react';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Refused, useChange, useTicket, type TicketView } from '../api.ts';
import { ago, compact, useNow } from '../format.ts';
import { useKeys } from '../ui/keys.ts';
import { StateLabel } from '../ui/label.tsx';
import { standingOf } from '../ui/standing.tsx';
import { Blankslate, Skeleton } from '../ui/states.tsx';
import { Asked } from './asked.tsx';
import { showEvidence, ToCheck } from './check.tsx';
import { Evidence } from './evidence.tsx';
import { JumpTo, Outline, useInView, type Section } from './outline.tsx';
import { Part } from './part.tsx';
import { Record } from './record.tsx';
import { Shown } from './shown.ts';
import { Actions, useActs, Verdict } from './verdict.tsx';

// The change viewer is large, so it is a file of its own. It is fetched as soon as a case is opened, beside the case
// itself, and takes its place the moment it is there.
let Viewer: ComponentType | undefined;
const fetched = import('../change/index.tsx').then((module) => (Viewer = module.default));

function Change() {
  const [Shown, setShown] = useState(() => Viewer);
  useEffect(() => void fetched.then((arrived) => setShown(() => arrived), () => undefined), []);
  return Shown ? <Shown /> : <ChangeLoading />;
}
// What makes things move is fetched after the case is up. Until it arrives, they open without moving.
const moving = () => import('../motion.ts').then((module) => module.default);

export function Case() {
  const { id } = useParams({ from: '/t/$id' });
  // Another ticket starts afresh: what is open and what is closed belongs to one ticket.
  return (
    <LazyMotion features={moving} strict>
      <MotionConfig reducedMotion="user" transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}>
        <One key={id} id={id} />
      </MotionConfig>
    </LazyMotion>
  );
}

function One({ id }: { id: string }) {
  const { data: ticket, error } = useTicket(id);
  // The change is asked for as soon as the ticket says it has one, not when the viewer is ready to show it.
  useChange(id, Boolean(ticket?.changed));
  if (ticket) return <Shown value={ticket}><Page ticket={ticket} /></Shown>;
  if (error instanceof Refused && error.status === 404) return <Blankslate title={`There is no ticket ${id}`}><p><Link to="/" className="link">Go to the queue</Link></p></Blankslate>;
  return error ? null : <Loading />;
}

/** True once the element has gone out of view above the window, which is when the bar takes over its buttons. */
function useGone(): [React.RefObject<HTMLDivElement | null>, boolean] {
  const watched = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const root = document.getElementById('main');
    if (!watched.current || !root) return;
    const watch = new IntersectionObserver(([entry]) => entry && setGone(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0) + 1), { root });
    watch.observe(watched.current);
    return () => watch.disconnect();
  }, []);
  return [watched, gone];
}

function Page({ ticket }: { ticket: TicketView }) {
  const now = useNow();
  const acts = useActs(ticket.id);
  const [actions, gone] = useGone();
  const [checking, setChecking] = useState<number>();
  const at = standingOf({ stage: ticket.stage, end: ticket.end, standing: ticket.standing, toCheck: ticket.toCheck.length }, ticket.running);
  const { used, limit } = ticket.budget;

  const sections: Section[] = [
    { id: 'asked', title: 'What was asked', count: ticket.points.length || undefined },
    ...(ticket.toCheck.length ? [{ id: 'to-check', title: 'Check yourself', count: ticket.toCheck.length }] : []),
    { id: 'evidence', title: 'Evidence' },
    { id: 'change', title: 'The change' },
    { id: 'record', title: 'Record', count: ticket.record.turns || undefined },
  ];
  const reading = useInView(sections.map((section) => section.id));

  // n and p walk the things to check, and bring what each is about into view.
  const check = (index: number) => {
    setChecking(index);
    showEvidence(ticket, index);
  };
  const step = (by: number) => {
    const count = ticket.toCheck.length;
    if (count) check(checking === undefined ? (by > 0 ? 0 : count - 1) : (checking + by + count) % count);
  };
  useKeys({
    n: () => step(1),
    p: () => step(-1),
    o: () => document.querySelector<HTMLAnchorElement>('#verdict a[data-pr]')?.click(),
    c: () => document.querySelector<HTMLButtonElement>('#verdict [data-copy-case]')?.click(),
  });

  return (
    <article className="@container">
      {/* The bar holds no room of its own: it lies over the page once the verdict has gone out of view. */}
      <div className="sticky top-0 z-10 h-0">
        {gone && (
          <div role="group" aria-label={`${ticket.id}, in short`} className="absolute inset-x-0 top-0 -mx-4 flex items-center gap-2 border-b border-line bg-ground px-4 py-2 shadow-rest md:-mx-8 md:px-8">
            <StateLabel of={at} size="small" />
            <p className="min-w-0 flex-1 truncate font-semibold">{ticket.title} <span className="font-mono text-label font-normal text-soft">{ticket.id}</span></p>
            <div className="hidden shrink-0 items-center gap-2 lg:flex"><Actions ticket={ticket} acts={acts} small /></div>
            <div className="@5xl:hidden"><JumpTo sections={sections} at={reading} size="small" /></div>
          </div>
        )}
      </div>

      <header className="mb-4">
        <Link to="/" className="link mb-2 inline-flex items-center gap-1 text-label md:hidden"><ArrowLeftIcon size={12} /> Queue</Link>
        <h1 className="text-display font-semibold wrap-anywhere">{ticket.title} <span className="font-mono font-normal text-soft">{ticket.id}</span></h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-2">
          <StateLabel of={at} />
          <p className="order-last min-w-0 basis-full text-soft sm:order-none sm:flex-1 sm:basis-0">
            asked by <span className="font-semibold">{ticket.from}</span> {ago(ticket.createdAt, now)} on {ticket.thread} · <span className="tabular-nums">{compact(used)}{limit !== null && ` of ${compact(limit)}`} tokens</span>
          </p>
          <div className="ml-auto @5xl:hidden"><JumpTo sections={sections} at={reading} /></div>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-x-8 @5xl:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 space-y-4">
          <Verdict ticket={ticket} at={at} acts={acts} actions={actions} />
          <Asked ticket={ticket} />
          {ticket.toCheck.length > 0 && <ToCheck ticket={ticket} at={checking} onShow={check} />}
          <Evidence ticket={ticket} />
          {ticket.changed
            ? <section id="change" data-part aria-labelledby="change-title" className="scroll-mt-16"><Change /></section>
            : <Part id="change" title="The change"><p className="text-soft">{ticket.standing === 'working' ? 'Nothing to show yet. The change is kept each time a turn ends.' : 'No file in a repository was changed.'}</p></Part>}
          <Record ticket={ticket} />
        </div>
        <aside className="hidden @5xl:block">
          <div className="sticky top-14 max-h-[calc(100vh-5rem)] space-y-4 overflow-y-auto pb-4 pl-2">
            <Outline sections={sections} at={reading} />
            {/* The change viewer puts its list of files here. */}
            <div id="rail-files" />
          </div>
        </aside>
      </div>
    </article>
  );
}

const ChangeLoading = () => <div aria-busy className="box"><div className="box-header"><h2 id="change-title" className="font-semibold">The change</h2></div><div className="p-4"><Skeleton lines={[28, 36, 22]} /></div></div>;

/** The shape of a case, while the case is on its way. */
function Loading() {
  return (
    <div aria-busy className="space-y-4">
      <div className="skeleton h-8 w-112 max-w-full" />
      <div className="skeleton h-8 w-40" />
      {[[28, 36], [22, 28, 18], [36, 22]].map((lines, index) => <div key={index} className="box p-4"><Skeleton lines={lines} /></div>)}
    </div>
  );
}
