import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Consult, Consulted, Executor } from '../executor/executor.ts';
import type { Checked } from './checks.ts';
import type { Flag } from './flags.ts';
import type { Point } from './points.ts';
import type { Trial } from './trial.ts';

const finding = z.object({
  severity: z.enum(['must-fix', 'should-fix', 'note']).describe('must-fix: the work goes back. should-fix: a real weakness, acceptable as is. note: worth knowing.'),
  where: z.string().optional().describe('The file and line, such as src/total.ts:14.'),
  what: z.string().describe('What is wrong and what would fix it, in one or two sentences.'),
});

const ruling = z.object({
  id: z.string().describe('The point, such as P2.'),
  met: z.enum(['yes', 'no', 'unconfirmed']).describe('yes: you saw in the code that it is met. no: it is not met, or only in part. unconfirmed: you could not tell from the code.'),
  why: z.string().describe('What you saw that says so, in one sentence, with the file and line.'),
  test: z.string().optional().describe('The test file that shows the point is met, when there is one.'),
});

const allowed = z.object({
  id: z.string().describe('The flag, such as F1.'),
  asked: z.boolean().describe('True when the request asks for this, or the work cannot be done without it.'),
  why: z.string().describe('Why, in one sentence.'),
});

const shape = {
  pass: z.boolean().describe('True when nothing must be fixed.'),
  summary: z.string().describe('The verdict in one sentence.'),
  findings: z.array(finding).describe('Everything you found. Empty when there is nothing.'),
  points: z.array(ruling).optional().describe('One ruling for each point you were given. Leave out when you were given none.'),
  flags: z.array(allowed).optional().describe('One ruling for each flag you were given. Leave out when you were given none.'),
};
const verdict = z.object(shape);

export type Finding = z.infer<typeof finding>;
export type Ruling = z.infer<typeof ruling>;
export type Verdict = z.infer<typeof verdict>;

/** The most of a diff a reviewer is handed. Beyond it, it reads the files. */
const MOST = 60_000;

const instructions = () => readFileSync(join(import.meta.dirname, '../../prompts/reviewer.md'), 'utf8');

/** What a reviewer is told beyond the change itself. */
export interface Brief {
  /** The points the work must meet, each with how the author says it met it. */
  points?: Array<Point & { how?: string }>;
  /** What the change does that weakens its proof, found by rule. */
  flags?: Flag[];
  /** The files of the change that hold tests, and whether it touches anything else. Absent when that is not known. */
  tests?: { files: string[]; source: boolean };
  /** How the checks went with those tests and the code as it was before. */
  without?: Trial['without'];
  /** Whether the checks ran on a clean copy of the commits. */
  clean?: boolean;
  /** Rules the repository states. */
  conventions?: string[];
}

function ran(check: Checked): string {
  if (check.before) return `FAILED, and fails on the code as it was before the change too, so it says nothing about this change\n${check.output}`;
  if (!check.ok) return `FAILED\n${check.output}`;
  return check.flaky ? 'failed once, then passed when run again with nothing changed' : 'passed';
}

/** What the change's tests were seen to do, in a sentence. Empty when there is nothing to say. */
function tested({ tests, without }: Brief): string {
  if (without) {
    const which = `The tests this change adds or changes (${without.tests.join(', ')}) were run against the code as it was before the change`;
    return without.outcome === 'failed' ? `${which}, and \`${without.command}\` failed there, as tests of a change should.` : `${which}, and every check still passed. They do not show that the change does anything.`;
  }
  return tests && tests.files.length === 0 && tests.source ? 'This change adds or changes no test.' : '';
}

export function reviewPrompt(request: string, said: string, diff: string, checks: Checked[], brief: Brief = {}): string {
  const judging = checks.filter((check) => !check.setup);
  const where = brief.clean ? ' They were run on a clean copy of what was committed.' : '';
  const results = judging.length
    ? `${judging.map((check) => `- \`${check.command}\`: ${ran(check)}`).join('\n')}${where ? `\n${where.trim()}` : ''}`
    : 'No check commands are configured, so nothing was run. Whether the change is tested is for you to judge from the code.';
  const cut = diff.length > MOST ? `\n\n(The diff is ${diff.length} characters long and is cut here. Read the changed files for the rest.)` : '';
  const points = brief.points?.length ? `<points>\n${brief.points.map((point) => `${point.id}: ${point.text}\n  The author says: ${point.how ?? 'nothing about this point.'}`).join('\n')}\n</points>` : '';
  const flags = brief.flags?.length ? `<flags>\n${brief.flags.map((each) => `${each.id}: ${each.what}${each.line ? ` (${each.file}:${each.line})` : ''}`).join('\n')}\n</flags>` : '';
  const tests = tested(brief);
  const rules = brief.conventions?.length ? `<conventions>\n${brief.conventions.map((rule) => `- ${rule}`).join('\n')}\n</conventions>` : '';
  const asks = ['Review this change against the request', points && 'rule on each point', flags && 'rule on each flag'].filter(Boolean);
  return [
    `<request>\n${request}\n</request>`,
    points,
    `<author-says>\n${said}\n</author-says>`,
    `<checks>\n${results}\n</checks>`,
    tests && `<tests>\n${tests}\n</tests>`,
    flags,
    rules,
    `<diff>\n${diff.slice(0, MOST)}${cut}\n</diff>`,
    `${asks.length > 1 ? `${asks.slice(0, -1).join(', ')} and ${asks.at(-1)}` : asks[0]}, and call the verdict tool.`,
  ].filter(Boolean).join('\n\n');
}

export interface Reviewed extends Omit<Consulted, 'answer'> {
  /** Absent when the reviewing session did not give a usable verdict. `error` then says why. */
  verdict?: Verdict;
}

/** Have a fresh session review the change. It never throws: a review that cannot be had is reported, not hidden. */
export async function review(executor: Executor, job: Pick<Consult, 'dir' | 'signal' | 'spent' | 'did'> & { request: string; said: string; diff: string; checks: Checked[]; brief?: Brief }): Promise<Reviewed> {
  if (!executor.consult) return { error: 'this executor cannot run a reviewing session' };
  const { request, said, diff, checks, brief, ...where } = job;
  const consulted = await executor
    .consult({
      ...where,
      role: 'review',
      instructions: instructions(),
      prompt: reviewPrompt(request, said, diff, checks, brief),
      answer: { name: 'verdict', description: 'Give your verdict on the change. Call this exactly once, when your review is complete.', shape },
    })
    .catch((error): Consulted => ({ error: error instanceof Error ? error.message : String(error) }));
  const { answer, ...rest } = consulted;
  if (answer === undefined) return { ...rest, error: rest.error ?? 'the reviewing session ended without a verdict' };
  const parsed = verdict.safeParse(answer);
  if (!parsed.success) return { ...rest, error: 'the reviewing session gave a verdict that could not be read' };
  return { ...rest, verdict: parsed.data };
}

/** What sends the work back. A verdict that fails without naming a must-fix is itself the finding. */
export function blocking(given: Verdict): Finding[] {
  const must = given.findings.filter((found) => found.severity === 'must-fix');
  if (must.length || given.pass) return must;
  return [{ severity: 'must-fix', what: given.summary }];
}

export const describeFinding = (found: Finding) => `${found.where ? `${found.where}: ` : ''}${found.what}`;
