// What a reviewer found and what a rule flagged. The evidence shows them, and so does the change, at the line each is about.

import { CheckIcon, ReportIcon, XIcon, AlertIcon } from '@primer/octicons-react';
import type { Finding, Flag } from '../api.ts';
import { Label } from '../ui/label.tsx';
import type { Tone } from '../ui/standing.tsx';
import { Inline } from '../ui/text.tsx';

export const Yes = () => <span data-tone="good" className="tone mt-0.5 shrink-0"><CheckIcon size={16} /></span>;
export const No = () => <span data-tone="bad" className="tone mt-0.5 shrink-0"><XIcon size={16} /></span>;
export const Maybe = () => <span data-tone="ask" className="tone mt-0.5 shrink-0"><AlertIcon size={16} /></span>;

const SEVERITY: Record<string, { label: string; tone: Tone }> = {
  'must-fix': { label: 'Must fix', tone: 'bad' },
  'should-fix': { label: 'Should fix', tone: 'ask' },
  note: { label: 'Note', tone: 'none' },
};

export function Found({ found, id }: { found: Finding; id?: string }) {
  const { label, tone } = SEVERITY[found.severity]!;
  return (
    <li id={id} className="max-w-[80ch] scroll-mt-28">
      <Label tone={tone}>{label}</Label>
      {found.where && <code className="ml-2 font-mono text-label text-soft wrap-anywhere">{found.where}</code>}
      <span className="mt-0.5 block text-soft"><Inline text={found.what} /></span>
    </li>
  );
}

/** Something in the change that can weaken a check, and what the reviewer ruled on it. */
export function Flagged({ flag, id, where }: { flag: Flag; id?: string; where?: boolean }) {
  const tone = flag.asked === false ? 'bad' : 'ask';
  return (
    <li id={id} className="flex max-w-[80ch] scroll-mt-28 items-start gap-2">
      <span data-tone={tone} className="tone mt-0.5 shrink-0"><ReportIcon size={16} /></span>
      <span className="min-w-0">
        <Label tone={tone}>Flagged</Label> <span className="wrap-anywhere">{flag.what}</span>
        {where && <> <code className="font-mono text-label text-soft wrap-anywhere">{flag.file}{flag.line !== undefined && `:${flag.line}`}</code></>}
        <span data-tone={flag.asked === false ? 'bad' : undefined} className={`mt-0.5 block ${flag.asked === false ? 'tone' : 'text-soft'}`}>
          {flag.asked === undefined ? 'Nobody ruled on whether the request asks for it.' : <>{flag.asked ? 'The reviewer judged that the request asks for it' : 'The reviewer found that the request does not ask for it'}{flag.why ? <>: <Inline text={flag.why} /></> : '.'}</>}
        </span>
      </span>
    </li>
  );
}
