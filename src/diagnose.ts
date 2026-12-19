// What went wrong in a turn, worked out from its trace. Pure: no model reads
// anything here, so it costs nothing and names only what was recorded.

import { describeFinding } from './proof/review.ts';
import type { Traced } from './trace.ts';

export interface Trouble {
  /**
   * limit: a limit stopped the turn. error: the session itself failed.
   * sent-back: the work did not pass its proof. no-report: the turn ended and
   * said nothing. loop: one call kept failing. denied: a call was refused.
   */
  kind: 'limit' | 'error' | 'sent-back' | 'no-report' | 'loop' | 'denied';
  /** One sentence for a person. */
  what: string;
  /** What shows why: the end of an output, or a finding. */
  detail?: string;
}

/** A call that fails this often with nothing learned in between is a circle. */
const CIRCLE = 3;

/** How a refusal reads: the guard's words, the sandbox's, or the session's own. */
const REFUSED = /stoXastic keeps each worker|operation not permitted|permission denied|has been denied|not allowed/i;

const sentence = (text: string) => `${text.trim().replace(/[.\s]+$/, '')}.`;

/** What went wrong in one turn, the worst first. Nothing, when it went as it should or is still going. */
export function diagnose(turn: Traced[]): Trouble[] {
  const troubles: Trouble[] = [];
  const end = turn.find((event) => event.kind === 'end');
  const stop = turn.find((event) => event.kind === 'stop');
  // Only the worker's own calls: a helper's dead ends are its own.
  const calls = turn.filter((event) => event.kind === 'tool' && !event.by);

  if (stop?.kind === 'stop') troubles.push({ kind: 'limit', what: sentence(`A limit stopped it: ${stop.why}`) });
  // A turn that a limit stopped ends with an error too, which is the same thing said twice.
  else if (end?.kind === 'end' && end.error) troubles.push({ kind: 'error', what: sentence(`The session failed: ${end.error}`) });

  const failed = turn.findLast((event) => event.kind === 'proof');
  if (failed?.kind === 'proof' && !failed.pass) {
    const check = failed.checks?.find((each) => !each.ok)?.output;
    const found = failed.verdict?.findings.find((each) => each.severity === 'must-fix');
    const detail = check || (found && describeFinding(found)) || undefined;
    troubles.push({ kind: 'sent-back', what: sentence(`Its work did not pass: ${failed.failed.join('; ')}`), ...(detail && { detail }) });
  }

  const reported = calls.some((event) => event.kind === 'tool' && event.name.endsWith('__report'));
  if (end?.kind === 'end' && end.outcome === 'failed' && !end.error && !stop && !reported) troubles.push({ kind: 'no-report', what: 'It ended without reporting.' });

  const failures = new Map<string, { input: string; times: number; output?: string }>();
  for (const call of calls) {
    if (call.kind !== 'tool' || call.ok) continue;
    if (call.output && REFUSED.test(call.output)) {
      troubles.push({ kind: 'denied', what: sentence(`It was refused: ${call.name} ${call.input}`), detail: call.output });
      continue;
    }
    const key = `${call.name} ${call.input}`;
    const seen = failures.get(key) ?? { input: call.input, times: 0 };
    failures.set(key, { input: call.input, times: seen.times + 1, output: call.output ?? seen.output });
  }
  for (const { input, times, output } of failures.values()) {
    if (times >= CIRCLE) troubles.push({ kind: 'loop', what: `\`${input}\` failed ${times} times.`, ...(output && { detail: output }) });
  }

  const order: Trouble['kind'][] = ['limit', 'error', 'sent-back', 'no-report', 'loop', 'denied'];
  return troubles.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}
