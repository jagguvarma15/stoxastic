import type { Proof, TicketView } from '../api.ts';
import { span } from '../format.ts';
import { Command, Inline, Output } from '../ui/text.tsx';
import { Flagged, Found, Maybe, No, Yes } from './found.tsx';
import { Group, Part } from './part.tsx';

/** What stoXastic established itself, and how. */
export function Evidence({ ticket }: { ticket: TicketView }) {
  const { proof } = ticket;
  if (!proof) {
    const { sentBack } = ticket.record;
    const why = ticket.standing === 'working' && sentBack ? `The work was checked ${sentBack === 1 ? 'once' : `${sentBack} times`} and sent back. What was found is in the record below. It is checked again when the worker says it is ready.`
      : ticket.standing === 'working' ? 'Nothing has been checked yet. stoXastic checks the work when the worker says it is ready.'
      : ticket.standing === 'unproven' ? 'Nothing was checked. Either the work changed no file, or this ticket is from before the evidence was kept.'
      : 'Nothing was checked: the work never came to a result.';
    return <Part id="evidence" title="Evidence"><p className="text-soft">{why}</p></Part>;
  }
  return (
    <Part id="evidence" title="Evidence" side={`${proof.pass ? 'Passed' : 'Did not pass, and was sent back'} · round ${proof.round} · ${span(proof.ms)}`} flush>
      <div className="divide-y divide-line-muted">
        {ticket.established.length > 0 && (
          <ul aria-label="Established" className="space-y-1.5 p-4">
            {ticket.established.map((item) => <li key={item} className="flex items-start gap-2"><Yes /> <span className="max-w-[80ch] wrap-anywhere"><Inline text={item} /></span></li>)}
          </ul>
        )}
        <Checks proof={proof} />
        {proof.flags && proof.flags.length > 0 && (
          <Group title="Flagged by rule" note="Things in the change that can weaken a check. A request can ask for any of them.">
            <ul className="space-y-3">{proof.flags.map((flag) => <Flagged key={flag.id} id={`flag-${flag.id}`} flag={flag} where />)}</ul>
          </Group>
        )}
        <Group id="evidence-review" title="Review by a second session">
          {proof.verdict
            ? <>
                <p className="max-w-[80ch]"><Inline text={proof.verdict.summary} /></p>
                {proof.verdict.findings.length > 0 && <ul className="mt-3 space-y-3">{proof.verdict.findings.map((found, index) => <Found key={index} found={found} />)}</ul>}
              </>
            : <p className="text-soft">{proof.unreviewed ? `The change was not reviewed: ${proof.unreviewed}.` : proof.wanted?.review === false ? 'Reviews are switched off.' : 'The work was sent back before a review was due.'}</p>}
        </Group>
        <Others proof={proof} />
      </div>
    </Part>
  );
}

function Checks({ proof }: { proof: Proof }) {
  const { checks = [], without, uncommitted = [] } = proof;
  const where = proof.clean ? 'Run on a clean copy of what was committed.' : proof.clean === false ? "Run in the worker's own directory: a clean copy could not be made." : checks.length ? "Run in the worker's own directory." : undefined;
  return (
    <Group id="evidence-checks" title="Checks" note={where}>
      {uncommitted.length > 0 && <p className="flex items-start gap-2"><No /> <span className="wrap-anywhere">Nothing was run, because these files are in no commit: <code className="font-mono text-label">{uncommitted.join(', ')}</code></span></p>}
      {checks.length === 0 && uncommitted.length === 0 && <p className="text-soft">No check was run.</p>}
      <ul className="space-y-2">
        {checks.map((check, index) => {
          const said = check.flaky ? 'failed once, then passed when run again' : check.before ? 'fails, and failed before the change too' : check.ok ? 'passed' : 'failed';
          const tone = check.flaky || check.before ? 'ask' : check.ok ? 'none' : 'bad';
          return (
            <li key={check.command} id={`check-${index}`} className="scroll-mt-28">
              <p className="flex flex-wrap items-start gap-x-2">
                {check.flaky || check.before ? <Maybe /> : check.ok ? <Yes /> : <No />}
                <Command>{check.command}</Command>
                <span data-tone={tone} className="tone text-label leading-6">{check.setup && 'setup, '}{said} in {span(check.ms)}</span>
              </p>
              {check.output && <div className="mt-1.5 ml-6"><Output text={check.output} /></div>}
            </li>
          );
        })}
        {without && (
          <li id="evidence-tests" className="flex scroll-mt-28 items-start gap-2">
            {without.outcome === 'failed' ? <Yes /> : <Maybe />}
            <span className="max-w-[80ch] wrap-anywhere">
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
      <ul className="space-y-1.5">{others.map((what) => <li key={what} data-tone="bad" className="tone flex items-start gap-2"><No /> <span className="wrap-anywhere">{what}</span></li>)}</ul>
    </Group>
  );
}
