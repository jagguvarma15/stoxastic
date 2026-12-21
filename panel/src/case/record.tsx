// How the work went, turn by turn, for when the case raises a question.

import { AlertIcon, ShieldCheckIcon, ShieldIcon, ShieldXIcon } from '@primer/octicons-react';
import { AnimatePresence, m } from 'motion/react';
import { memo, useState, type ReactNode } from 'react';
import type { Call, Step, TicketView, Turn } from '../api.ts';
import { compact, span, timeOf } from '../format.ts';
import { Arrow, Folding } from '../ui/fold.tsx';
import { Label, Spinner } from '../ui/label.tsx';
import type { Tone } from '../ui/standing.tsx';
import { Command, Elapsed, Inline, Output, Prose } from '../ui/text.tsx';
import { Found, No, Yes } from './found.tsx';
import { Part } from './part.tsx';
import { some } from './shown.ts';

const OUTCOME: Record<string, { label: string; tone: Tone }> = {
  ready: { label: 'Reported ready', tone: 'good' },
  unproven: { label: 'Said ready, sent back', tone: 'ask' },
  waiting: { label: 'Waiting', tone: 'none' },
  blocked: { label: 'Blocked', tone: 'bad' },
  failed: { label: 'Failed', tone: 'bad' },
  stopped: { label: 'Stopped', tone: 'ask' },
  dropped: { label: 'Dropped', tone: 'none' },
  interrupted: { label: 'Interrupted', tone: 'ask' },
};

/** The record of a ticket. Shut until asked for, but for work that is not ready, which is why a person opens it. */
export function Record({ ticket }: { ticket: TicketView }) {
  const { turns, sentBack, ms, models } = ticket.record;
  const [open, setOpen] = useState(ticket.standing === 'not-ready');
  const facts = [sentBack > 0 && `sent back ${sentBack === 1 ? 'once' : `${sentBack} times`}`, span(ms), `${compact(ticket.tokens)} tokens`, ...models].filter(Boolean).join(' · ');
  if (!turns) return <Part id="record" title="Record"><p className="text-soft">{ticket.running && ticket.stage === 'queued' ? 'Work starts in a moment.' : 'Nothing has run yet.'}</p></Part>;
  return (
    <section id="record" data-part aria-labelledby="record-title" className="scroll-mt-16">
      <h2 id="record-title" className={`box ${open ? '' : 'overflow-hidden'}`}>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="box-header w-full text-left last:border-b-0">
          <Arrow open={open} />
          <span className="font-semibold">Record</span>
          <span className="text-label font-normal text-soft">{some(turns, 'turn')} · {facts}</span>
        </button>
      </h2>
      <Folding open={open}><div className="space-y-3 pt-3">{ticket.story.map((turn) => <TurnPart key={turn.number} turn={turn} starts={turn.number === ticket.story.at(-1)?.number} />)}</div></Folding>
    </section>
  );
}

const TurnPart = memo(function TurnPart({ turn, starts }: { turn: Turn; starts: boolean }) {
  // Only a person opens or closes a turn after the page opened, so nothing moves while they read.
  const [open, setOpen] = useState(starts);
  // Steps arrive in a turn that was live when it came on the page. They stay the same elements when it ends, so one that is open stays open.
  const [grows] = useState(turn.live);
  const ended = turn.outcome ? (OUTCOME[turn.outcome] ?? { label: turn.outcome, tone: 'none' as const }) : turn.live ? { label: 'Working', tone: 'live' as const } : { label: 'Cut off', tone: 'ask' as const };
  const facts = [turn.ms !== undefined && span(turn.ms), turn.usage && `${compact(turn.usage.input + turn.usage.output)} tokens`, turn.model].filter(Boolean).join(' · ');
  return (
    <section className="box">
      <h3>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="box-header w-full text-left">
          <Arrow open={open} />
          <span className="font-semibold">Turn {turn.number}</span>
          <span className="text-soft">{turn.title}</span>
          <Label tone={ended.tone}>{ended.label}</Label>
          <span className="ml-auto text-label text-soft tabular-nums">{timeOf(turn.at)}{facts && ` · ${facts}`}</span>
        </button>
      </h3>
      <Folding open={open}>
        <ol className="rail px-4 py-3">
          {grows
            ? <AnimatePresence initial={false}>{turn.steps.map((step, index) => <StepPart key={step.id} step={step} live={turn.live && index === turn.steps.length - 1} arriving />)}</AnimatePresence>
            : turn.steps.map((step) => <StepPart key={step.id} step={step} live={false} />)}
          {turn.trouble.map((trouble) => (
            <Row key={trouble.kind} mark={<span data-tone={trouble.kind === 'error' ? 'bad' : 'ask'} className="rail-badge"><AlertIcon size={16} /></span>}>
              <p data-tone={trouble.kind === 'error' ? 'bad' : 'ask'} className="tone pt-1.5 wrap-anywhere">{trouble.what}</p>
              {trouble.detail && <div className="mt-1.5"><Output text={trouble.detail} /></div>}
            </Row>
          ))}
          {turn.reports.filter((report) => report.kind !== 'progress' || turn.outcome === 'unproven').map((report, index) => (
            <Row key={index} mark={<span data-tone={ended.tone} className="rail-dot" />}>
              <p data-tone={ended.tone} className="tone text-label font-semibold">{ended.label}</p>
              <Prose text={report.question ? `${report.summary}\n\n${report.question}` : report.summary} />
            </Row>
          ))}
        </ol>
      </Folding>
    </section>
  );
});

/** One line of the story: a mark on the rail, and what happened beside it. */
function Row({ mark, children, id, arriving }: { mark: ReactNode; children: ReactNode; id?: string; arriving?: boolean }) {
  const content = (
    <>
      <span aria-hidden className="shrink-0 bg-ground">{mark}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </>
  );
  const shape = { id, className: 'offscreen-cheap relative flex gap-2 py-1.5' };
  return arriving ? <m.li {...shape} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>{content}</m.li> : <li {...shape}>{content}</li>;
}

const StepPart = memo(function StepPart({ step, live, arriving }: { step: Step; live: boolean; arriving?: boolean }) {
  const proof = step.kind === 'proof';
  const [open, setOpen] = useState(proof && step.proof?.pass === false);
  const more = step.calls.length > 0 || step.said !== undefined || step.proof !== undefined;
  const running = live ? step.calls.findLast((call) => call.ms === undefined) : undefined;
  // A try that failed and then worked is how work goes. One that was left failing is worth a look.
  const failing = step.calls.findLast((call) => !call.by && call.work !== 'report')?.ok === false;
  const mark = live ? <span data-tone="live" className="tone rail-dot after:hidden"><Spinner /></span>
    : proof ? <span data-tone={step.proof ? (step.proof.pass ? 'good' : 'ask') : 'none'} className="rail-badge">{step.proof ? (step.proof.pass ? <ShieldCheckIcon size={16} /> : <ShieldXIcon size={16} />) : <ShieldIcon size={16} />}</span>
    : <span data-tone={failing ? 'bad' : undefined} className="rail-dot" />;
  const head = (
    <>
      <span className="min-w-0 flex-1">
        <span className={`wrap-anywhere ${proof || live ? 'font-semibold' : ''}`}><Inline text={step.title} /></span>
        {step.summary && !proof && <span className="block text-label text-soft">{step.summary}</span>}
        {failing && <span className="sr-only">, left failing</span>}
      </span>
      <span className="shrink-0 text-label leading-5 text-soft tabular-nums">{live ? <Elapsed since={step.at} /> : step.ms >= 1000 && span(step.ms)}</span>
    </>
  );
  return (
    <Row mark={mark} id={live ? 'now' : undefined} arriving={arriving}>
      <div className={proof ? 'pt-1.5' : ''}>
        {more
          ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-md px-2 text-left hover:bg-hover">{head}<Arrow open={open} /></button>
          : <p className="flex items-start gap-3 pr-7">{head}</p>}
      </div>
      {running && !open && <p className="truncate font-mono text-label text-soft">{running.input || running.name}</p>}
      <Folding open={open}>
        <div className="space-y-3 pt-2 pb-2">
          {step.said && <Prose text={step.said} className="text-soft" />}
          {step.proof && <ProofPart proof={step.proof} />}
          {step.calls.length > 0 && <Calls calls={step.calls} live={live} />}
        </div>
      </Folding>
    </Row>
  );
});

const plain = (name: string) => name.replace(/^review:/, '').replace(/^mcp__stoxastic__/, '');

function Calls({ calls, live }: { calls: Call[]; live: boolean }) {
  return (
    <ul aria-label="Tool calls" className="box box-rows font-mono text-label">
      {calls.map((call) => (
        <li key={call.id} className={`offscreen-cheap flex items-start gap-3 px-3 py-1 ${call.by ? 'pl-8' : ''} ${call.ok === false ? 'bg-bad-muted' : ''}`}>
          <span className="w-14 shrink-0 truncate text-soft" title={plain(call.name)}>{plain(call.name)}</span>
          <span className="min-w-0 flex-1 wrap-anywhere">{call.input}</span>
          {call.ok === false && <span className="text-bad">failed</span>}
          <span className="shrink-0 text-soft tabular-nums">{call.ms !== undefined ? span(call.ms) : live ? <Elapsed since={call.at} /> : 'cut off'}</span>
        </li>
      ))}
    </ul>
  );
}

/** What stoXastic established itself: each check it ran, and what a second session found. */
function ProofPart({ proof }: { proof: NonNullable<Step['proof']> }) {
  const { checks = [], verdict, unreviewed, failed } = proof;
  // What sent the work back that is neither a check nor a review finding: a point, a flag, a secret, a file not committed.
  const others = failed.filter((what) => !(checks.length && what.startsWith('check: ')) && !(verdict && what.startsWith('review: ')));
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {others.map((what) => <li key={what} className="flex gap-2 text-bad"><No /> {what}</li>)}
        {checks.map((check) => (
          <li key={check.command}>
            <p className="flex flex-wrap items-start gap-x-2">
              {check.ok ? <Yes /> : <No />}
              <Command>{check.command}</Command>
              <span className={`shrink-0 text-label leading-6 ${check.ok ? 'text-soft' : 'text-bad'}`}>{check.ok ? 'passed' : 'failed'} in {span(check.ms)}</span>
            </p>
            {check.output && <div className="mt-1.5 ml-6"><Output text={check.output} /></div>}
          </li>
        ))}
      </ul>
      {verdict && (
        <div>
          <p><span className="font-semibold">A second session reviewed it.</span> <Inline text={verdict.summary} /></p>
          <ul className="mt-2 space-y-3">{verdict.findings.map((found, index) => <Found key={index} found={found} />)}</ul>
        </div>
      )}
      {unreviewed && <p className="text-soft">The change was not reviewed: {unreviewed}</p>}
    </div>
  );
}
