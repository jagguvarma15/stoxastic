// The case for a change: what stoXastic established about it, and what a
// person still has to check for themselves. Pure, and worked out from the
// evidence alone, so the panel and the reply on the thread cannot disagree.

import type { Evidence, Ruled } from './proof/prover.ts';
import { describeFinding } from './proof/review.ts';

export interface Case {
  /** proven: nothing rests on less than full evidence. check: something does, and `toCheck` lists it. */
  standing: 'proven' | 'check';
  /** What was established, in sentences. */
  established: string[];
  /** Everything that rests on less than full evidence, for a person to look at. */
  toCheck: string[];
  /** What each of those is about, in the same order, so a page can lead from one to its evidence. */
  about: About[];
  /** Each point, with how far the evidence for it goes. */
  points: Array<Ruled & { evidence: PointEvidence }>;
}

/** The part of the evidence one thing to check is about. */
export type About = { part: 'checks'; command?: string } | { part: 'tests' } | { part: 'point'; id: string } | { part: 'asked' } | { part: 'flag'; id: string } | { part: 'review' };

/**
 * How far the evidence for a point goes. shown: a test of it fails on the code
 * as it was. read: the reviewer saw it in the code. word: only the worker says
 * so. unconfirmed: the reviewer could not tell. unmet: the reviewer found it is not met.
 */
export type PointEvidence = 'shown' | 'read' | 'word' | 'unconfirmed' | 'unmet';

const some = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const tick = (command: string) => `\`${command}\``;
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''));
const sentence = (text = '') => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

function evidenceFor(point: Ruled, evidence: Evidence): PointEvidence {
  if (point.met === 'no') return 'unmet';
  if (point.met === 'unconfirmed') return 'unconfirmed';
  if (point.met !== 'yes') return 'word';
  // A test the reviewer names counts as showing the point only when stoXastic saw the change's tests fail without the change.
  const tests = evidence.without?.outcome === 'failed' ? evidence.without.tests : [];
  return point.test && tests.some((file) => file === point.test || file.endsWith(`/${point.test}`) || point.test!.endsWith(`/${file}`)) ? 'shown' : 'read';
}

/** The case for a change that passed its proof. What was switched off in the config is not reported as missing. */
export function caseOf(evidence: Evidence): Case {
  const wanted = evidence.wanted ?? { review: true, points: true };
  const established: string[] = [];
  const toCheck: string[] = [];
  const about: About[] = [];
  const left = (text: string, of: About) => void (toCheck.push(text), about.push(of));
  const checks = evidence.checks.filter((check) => !check.setup);
  const points = (evidence.points ?? []).map((point) => ({ ...point, evidence: evidenceFor(point, evidence) }));
  const { verdict, without, tests } = evidence;

  if (evidence.unchecked) left(`stoXastic could not check this work: ${sentence(evidence.unchecked)}`, { part: 'checks' });

  const passed = checks.filter((check) => check.ok);
  if (passed.length) established.push(`${list(passed.map((check) => tick(check.command)))} passed${evidence.clean ? ' on a clean copy of the commits' : ''}.`);
  for (const check of checks.filter((each) => each.flaky)) left(`${tick(check.command)} failed once and passed when it was run again with nothing changed.`, { part: 'checks', command: check.command });
  for (const check of checks.filter((each) => each.before)) left(`${tick(check.command)} fails, and failed before this change too, so it says nothing about the change.`, { part: 'checks', command: check.command });
  if (checks.length === 0 && !evidence.unchecked) left('No check command is configured, so nothing was run.', { part: 'checks' });
  else if (checks.length && evidence.clean === false) left("The checks ran in the worker's own directory, not on a clean copy of the commits.", { part: 'checks' });

  if (without?.outcome === 'failed') established.push(`The change's tests fail on the code as it was before (${tick(without.command ?? '')}), and pass with the change.`);
  if (without?.outcome === 'passed') left(`The change's tests (${list(without.tests)}) pass on the code as it was before too, so they do not show that the change works.`, { part: 'tests' });
  if (tests && tests.source && tests.files.length === 0) left('No test was added or changed.', { part: 'tests' });

  if (points.length) {
    const met = points.filter((point) => point.evidence === 'shown' || point.evidence === 'read');
    const shown = met.filter((point) => point.evidence === 'shown').length;
    const which = met.length < points.length ? `${met.length} of ${some(points.length, 'point')}` : points.length === 1 ? 'the one point' : `all ${points.length} points`;
    const by = shown ? `,${points.length === 1 ? '' : ` ${shown}`} by a test that fails without the change` : '';
    if (met.length) established.push(`A second session confirmed ${which}${by}.`);
    for (const point of points) {
      if (point.evidence === 'unconfirmed') left(`${point.id} could not be confirmed: ${sentence(point.text)} ${sentence(point.why)}`, { part: 'point', id: point.id });
      if (point.evidence === 'word') left(`${point.id} rests on the worker's word: ${sentence(point.text)}`, { part: 'point', id: point.id });
    }
  } else if (wanted.points && !evidence.unchecked) {
    left('The request was not split into points, so the work was not checked point by point.', { part: 'asked' });
  }

  for (const flag of evidence.flags ?? []) {
    left(flag.asked === undefined ? `${flag.what} Nobody ruled on whether the request asks for it.` : `${flag.what} The reviewer judged that the request asks for it: ${sentence(flag.why)}`, { part: 'flag', id: flag.id });
  }

  if (verdict) {
    established.push('A second session reviewed the change and found nothing that must be fixed.');
    for (const found of verdict.findings.filter((each) => each.severity === 'should-fix')) left(`The reviewer suggests: ${describeFinding(found)}`, { part: 'review' });
  } else if (evidence.unreviewed) left(`The change was not reviewed: ${sentence(evidence.unreviewed)}`, { part: 'review' });
  else if (!wanted.review && !evidence.unchecked) left('No second session reviewed the change: reviews are switched off.', { part: 'review' });

  return { standing: toCheck.length ? 'check' : 'proven', established, toCheck, about, points };
}

/** The case as the person who asked is told it, under the worker's own summary. */
export function caseLines(found: Case): string[] {
  const lines: string[] = [];
  if (found.established.length) lines.push(`${found.standing === 'proven' ? 'Proven' : 'Checked'}: ${found.established.join(' ')}`);
  if (found.toCheck.length) lines.push(`Check ${some(found.toCheck.length, 'thing')} yourself:\n${found.toCheck.map((item) => `- ${item}`).join('\n')}`);
  return lines;
}
