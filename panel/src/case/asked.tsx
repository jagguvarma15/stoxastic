import { AlertIcon, BeakerIcon, DashIcon, EyeIcon, PersonIcon, XIcon, type Icon } from '@primer/octicons-react';
import { useState } from 'react';
import type { Point, TicketView } from '../api.ts';
import { ago, useNow } from '../format.ts';
import { Arrow, Folding } from '../ui/fold.tsx';
import type { Tone } from '../ui/standing.tsx';
import { Inline, Prose } from '../ui/text.tsx';
import { Part } from './part.tsx';
import { some } from './shown.ts';

const EVIDENCE: Record<NonNullable<Point['evidence']>, { label: string; tone: Tone; Icon: Icon }> = {
  shown: { label: 'Shown by a test that fails without the change', tone: 'good', Icon: BeakerIcon },
  read: { label: 'Confirmed by the reviewer reading the code', tone: 'good', Icon: EyeIcon },
  word: { label: "The worker's word only", tone: 'ask', Icon: PersonIcon },
  unconfirmed: { label: 'The reviewer could not confirm it', tone: 'ask', Icon: AlertIcon },
  unmet: { label: 'Not met', tone: 'bad', Icon: XIcon },
};

/** The request in the person's words, and the points it was read into, each with how far its evidence goes. */
export function Asked({ ticket }: { ticket: TicketView }) {
  const now = useNow();
  const judged = ticket.points.some((point) => point.evidence);
  return (
    <Part id="asked" title="What was asked" count={ticket.points.length || undefined} side={ticket.points.length > 0 && `${some(ticket.points.length, 'point')}${judged ? '' : ', not judged yet'}`} flush>
      <div className="space-y-3 p-4">
        {ticket.asked.map((message, index) => (
          <figure key={index} className="border-l-4 border-line pl-4">
            <blockquote><Prose text={message.text} /></blockquote>
            <figcaption className="mt-1 text-label text-soft">{message.from}{index > 0 && ', later'} · {ago(message.at, now)}</figcaption>
          </figure>
        ))}
        {ticket.points.length === 0 && <p className="text-label text-soft">The request was not split into points, so the work is judged against the request as a whole.</p>}
      </div>
      {ticket.points.length > 0 && <ol aria-label="Points" className="box-rows border-t border-line">{ticket.points.map((point) => <PointRow key={point.id} point={point} />)}</ol>}
    </Part>
  );
}

function PointRow({ point }: { point: Point }) {
  const [open, setOpen] = useState(point.evidence === 'unmet' || point.evidence === 'unconfirmed');
  const how = point.evidence && EVIDENCE[point.evidence];
  const more = Boolean(point.how || point.why || point.test);
  const head = (
    <>
      <span data-tone={how?.tone ?? 'none'} className="tone pt-0.5">{how ? <how.Icon size={16} /> : <DashIcon size={16} />}</span>
      <span className="min-w-0 flex-1">
        <span className="block wrap-anywhere"><span className="mr-2 font-mono text-label text-soft">{point.id}</span><Inline text={point.text} /></span>
        <span data-tone={how?.tone ?? 'none'} className="tone mt-0.5 block text-label font-medium">{how ? how.label : 'Not judged yet'}</span>
      </span>
    </>
  );
  return (
    <li id={`point-${point.id}`} className="scroll-mt-28">
      {more
        ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 px-4 py-(--row-block) text-left hover:bg-raised">{head}<span className="pt-0.5"><Arrow open={open} /></span></button>
        : <div className="flex items-start gap-3 px-4 py-(--row-block)">{head}</div>}
      <Folding open={open && more}>
        <dl className="space-y-2 pr-4 pb-3 pl-11 text-soft">
          {point.why && <Said by="The reviewer">{point.why}</Said>}
          {point.test && <div><dt className="text-label font-semibold text-ink">The test that shows it</dt><dd><code className="font-mono text-label wrap-anywhere">{point.test}</code></dd></div>}
          {point.how && <Said by="The worker">{point.how}</Said>}
        </dl>
      </Folding>
    </li>
  );
}

const Said = ({ by, children }: { by: string; children: string }) => (
  <div><dt className="text-label font-semibold text-ink">{by} says</dt><dd className="max-w-[80ch] whitespace-pre-wrap wrap-anywhere"><Inline text={children} /></dd></div>
);
