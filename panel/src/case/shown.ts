import { createContext, use } from 'react';
import type { About, TicketView } from '../api.ts';

export const Shown = createContext<TicketView | undefined>(undefined);
/** The ticket on show, for the parts of its page. */
export const useShown = () => use(Shown)!;

export const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Where on the page the evidence for a thing to check is. */
export function evidenceFor(about: About | undefined, ticket: TicketView): string {
  if (!about) return 'evidence';
  if (about.part === 'point') return `point-${about.id}`;
  if (about.part === 'flag') return `flag-${about.id}`;
  if (about.part === 'asked') return 'asked';
  if (about.part === 'tests') return 'evidence-tests';
  if (about.part === 'review') return 'evidence-review';
  const at = about.command === undefined ? -1 : (ticket.proof?.checks ?? []).findIndex((check) => check.command === about.command);
  return at < 0 ? 'evidence-checks' : `check-${at}`;
}

/** What the evidence for a thing to check is called, for the link to it. */
export const NAMED: Record<About['part'], string> = { point: 'the point', flag: 'the flag', asked: 'the request', tests: 'the tests', review: 'the review', checks: 'the checks' };
