import type { TicketView } from '../api.ts';
import { show } from '../ui/keys.ts';
import { Inline } from '../ui/text.tsx';
import { Part } from './part.tsx';
import { evidenceFor, NAMED } from './shown.ts';

/**
 * Everything that rests on less than full evidence. This is the list the
 * person is here for, so each line leads to what it is about.
 */
export function ToCheck({ ticket, at, onShow }: { ticket: TicketView; at?: number; onShow(index: number): void }) {
  return (
    <Part id="to-check" title="Check these yourself" count={ticket.toCheck.length} side="Each rests on less than full evidence" flush>
      <ol data-tone="ask" className="box-rows">
        {ticket.toCheck.map((item, index) => {
          const about = ticket.about[index];
          return (
            <li key={index} id={`to-check-${index}`} aria-current={at === index || undefined} className="flex scroll-mt-28 flex-wrap items-start gap-x-3 gap-y-1 px-4 py-(--row-block) aria-[current]:bg-ask-muted">
              <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-ask-strong text-label font-semibold text-on">{index + 1}</span>
              <span className="max-w-[80ch] min-w-0 flex-1 wrap-anywhere"><Inline text={item} /></span>
              <button type="button" onClick={() => onShow(index)} className="link shrink-0 basis-full pl-8 text-left text-label leading-6 sm:basis-auto sm:pl-0">See {about ? NAMED[about.part] : 'the evidence'}</button>
            </li>
          );
        })}
      </ol>
    </Part>
  );
}

/** Bring the evidence for a thing to check into view. */
export const showEvidence = (ticket: TicketView, index: number) => show(evidenceFor(ticket.about[index], ticket)) || show('evidence');
