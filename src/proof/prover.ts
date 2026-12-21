import { createHash } from 'node:crypto';
import type { Usage } from '../core/model.ts';
import type { Activity, Executor } from '../executor/executor.ts';
import { changes, runChecks, type Checked, type Exec } from './checks.ts';
import { parse } from './diff.ts';
import { flag, isTest, type Flag } from './flags.ts';
import { active, type Point } from './points.ts';
import { blocking, describeFinding, review, type Brief, type Reviewed, type Ruling, type Verdict } from './review.ts';
import { scan } from './secrets.ts';
import { trial, type Trial } from './trial.ts';

export interface ProofSettings {
  /** Shell commands that must pass, such as the repository's tests. */
  checks: string[];
  /** Whether a fresh session reviews the change. */
  review: boolean;
  /** How long one check command may run. */
  checkMinutes: number;
  /** Whether requests are split into points. Only said in the evidence: the points themselves come with the job. */
  points?: boolean;
}

export interface ProofJob {
  dir: string;
  /** Runs a command in the directory, confined as the worker was. */
  exec: Exec;
  /**
   * Where a clean copy of the commits can be made, how a command is run there,
   * and what makes a fresh copy ready. Without it the checks run in the
   * worker's own directory.
   */
  copy?: { dir: string; exec: Exec; setup: string[] };
  /** The commit the work started from. */
  base?: string;
  /** The branch the work will be merged into, such as origin/main. */
  upstream?: string;
  /** The change that last passed, as `digest` gave it. The same change is not proven twice. */
  proven?: string;
  /** What was asked for, in the requester's words. */
  request: string;
  /** The same, point by point, when a session could say. */
  points?: Point[];
  /** What the worker said when it reported ready, and how it says it met each point. */
  said: string;
  answers?: Array<{ id: string; how: string }>;
  /** The repository's own patterns for its test files, and the rules it states. */
  tests?: string[];
  conventions?: string[];
  /** Values that must never appear in a change: stoXastic's own keys. */
  known: string[];
  signal: AbortSignal;
  spent?(usage: Usage): void;
  did?(activity: Activity): void;
}

/** A point, with how the worker says it met it and what the reviewer ruled. */
export type Ruled = Point & { how?: string } & Partial<Omit<Ruling, 'id'>>;
/** A flag, with whether the reviewer found it asked for. Unruled when no reviewer said. */
export type Flagged = Flag & { asked?: boolean; why?: string };

/** Everything stoXastic established about a change, as the trace keeps it and a person is shown it. */
export interface Evidence {
  /** How each check went. */
  checks: Checked[];
  /** Whether they ran on a clean copy of the commits. False when one was wanted and could not be made. */
  clean?: boolean;
  /** Files in the directory that no commit holds. With any, nothing was run. */
  uncommitted?: string[];
  /** The files of the change that hold tests, and whether it touches anything else. */
  tests?: { files: string[]; source: boolean };
  /** How the checks went with those tests and the code as it was before. */
  without?: Trial['without'];
  flags?: Flagged[];
  points?: Ruled[];
  /** The reviewer's verdict, in full. Absent when there was no review, or none could be had. */
  verdict?: Verdict;
  /** Why there is no verdict, when one was wanted. */
  unreviewed?: string;
  /** Why nothing could be checked at all, when stoXastic itself failed. */
  unchecked?: string;
  /** What the config asked for, so that what was switched off is not read as missing. */
  wanted?: { review: boolean; points: boolean };
}

/** What stoXastic itself established about work a worker called ready. */
export interface Proof extends Evidence {
  pass: boolean;
  /** For the worker, when it failed: everything that must be fixed. */
  findings: string[];
  /** For the trace: what failed, in a few words each. */
  failed: string[];
  /** Names the change that was judged. */
  digest: string;
  /** What the review used. */
  usage?: Usage;
  route?: string;
  model?: string;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * Establish whether work a worker called ready is ready: its report answers
 * every point, no secret is in the change, everything is committed, the checks
 * pass on a clean copy when stoXastic runs them, and a session that saw none of
 * the work finds every point met, every flag asked for, and nothing that must
 * be fixed. Resolves with undefined when there is nothing to prove: nothing
 * changed and nothing is to be run, or this very change has already passed.
 */
export async function prove(settings: ProofSettings, executor: Executor, job: ProofJob): Promise<Proof | undefined> {
  const diff = await changes(job.exec, job.base, job.upstream);
  if (!diff && settings.checks.length === 0) return undefined;
  const digest = createHash('sha256').update(diff ?? '').digest('hex');
  if (digest === job.proven) return undefined;

  const findings: string[] = [];
  const failed: string[] = [];
  const files = diff ? parse(diff) : [];
  const how = (id: string) => job.answers?.find((answer) => answer.id === id)?.how.trim() || undefined;
  const points: Ruled[] = active(job.points).map((point) => ({ ...point, ...(how(point.id) && { how: how(point.id) }) }));
  const flags: Flagged[] = flag(files, job.tests);
  const tests = { files: files.filter((file) => !file.deleted && isTest(file.file, job.tests)).map((file) => file.file), source: files.some((file) => !isTest(file.file, job.tests)) };
  const evidence: Evidence = { checks: [], ...(diff && { tests }), ...(flags.length && { flags }), ...(points.length && { points }), wanted: { review: settings.review, points: settings.points ?? true } };
  const done = (more: Partial<Proof> = {}): Proof => ({ ...evidence, pass: findings.length === 0, findings, failed, digest, ...more });

  // By rule, and before anything is run or paid for: a report that passes over a point.
  const silent = points.filter((point) => !point.how);
  if (silent.length) {
    findings.push(`Your report does not say how ${silent.length === 1 ? 'this point was' : 'these points were'} met:\n${silent.map((point) => `${point.id}: ${point.text}`).join('\n')}\nReport ready again, and say for every point how you met it and what shows it.`);
    failed.push(`points: ${count(silent.length, 'unanswered point')}`);
    return done();
  }

  // A secret in the change blocks whatever else is true of it.
  const leaks = diff ? scan(diff, job.known) : [];
  for (const leak of leaks) findings.push(`${leak.file}:${leak.line} holds ${leak.what}. Remove it from the change, and from the commits if it was committed.`);
  if (leaks.length) failed.push(`secrets: ${leaks.length}`);

  // On a clean copy of the commits where there can be one. If the copy cannot be made, in the directory, and said so.
  const { copy } = job;
  let tried: Trial | undefined;
  if (copy) {
    tried = await trial({ dir: job.dir, exec: job.exec, copy, base: job.base, setup: copy.setup, checks: settings.checks, minutes: settings.checkMinutes, tests: tests.files, source: tests.source, signal: job.signal }).catch(() => {
      evidence.clean = false;
      return undefined;
    });
  }
  if (tried?.uncommitted.length) {
    const some = tried.uncommitted.slice(0, 10).join(', ');
    const more = tried.uncommitted.length > 10 ? ` and ${tried.uncommitted.length - 10} more` : '';
    evidence.uncommitted = tried.uncommitted;
    findings.push(`These files are changed or new in your directory, and no commit holds them: ${some}${more}. What a person merges is what is committed, so that is what is checked. Commit what belongs to the work, and remove what does not.`);
    failed.push(`uncommitted: ${count(tried.uncommitted.length, 'file')}`);
  } else if (tried) {
    evidence.checks = tried.checks;
    evidence.clean = true;
    if (tried.without) evidence.without = tried.without;
  } else {
    evidence.checks = await runChecks(settings.checks, job.exec, settings.checkMinutes, job.signal);
  }
  const where = evidence.clean ? ' on a clean copy of your commits' : '';
  // A check that failed before the change too is not the worker's to fix, and is told to the person instead.
  for (const result of evidence.checks.filter((check) => !check.ok && !check.before)) {
    findings.push(`The ${result.setup ? 'setup command' : 'check'} \`${result.command}\` failed when stoXastic ran it${where}:\n${result.output}`);
    failed.push(`check: ${result.command}`);
  }

  // A review of work that already fails its checks would be spent on the wrong thing.
  let reviewed: Reviewed | undefined;
  if (settings.review && diff && findings.length === 0 && !job.signal.aborted) {
    const brief: Brief = { points, flags, tests, without: evidence.without, clean: evidence.clean, conventions: job.conventions };
    reviewed = await reviewOf(executor, job, diff, evidence.checks, brief);
    const { verdict } = reviewed;
    if (verdict) {
      evidence.verdict = verdict;
      const must = blocking(verdict);
      for (const found of must) findings.push(`The reviewer found: ${describeFinding(found)}`);
      if (must.length) failed.push(`review: ${count(must.length, 'must-fix finding')}`);

      for (const point of points) {
        const { id: _, ...ruling } = verdict.points?.find((each) => each.id === point.id) ?? { id: point.id };
        Object.assign(point, ruling);
        if (point.met === 'no') findings.push(`The reviewer found that ${point.id} is not met (${point.text}): ${point.why}`);
      }
      const unmet = points.filter((point) => point.met === 'no').length;
      if (unmet) failed.push(`points: ${unmet} not met`);

      for (const each of flags) {
        const ruling = verdict.flags?.find((given) => given.id === each.id);
        if (!ruling) continue;
        Object.assign(each, { asked: ruling.asked, why: ruling.why });
        if (!ruling.asked) findings.push(`${each.what} The reviewer found that the request does not ask for this: ${ruling.why} Undo it, or say in your report why the work cannot be done without it.`);
      }
      const unasked = flags.filter((each) => each.asked === false).length;
      if (unasked) failed.push(`flags: ${unasked} not asked for`);
    } else if (!job.signal.aborted) {
      // Kept, so nobody takes unreviewed work for reviewed.
      evidence.unreviewed = reviewed.error ?? 'the reviewing session gave no verdict';
    }
  }

  return done({ usage: reviewed?.usage, route: reviewed?.route, model: reviewed?.model });
}

/** One review, tried once more when the session ends without a verdict. The tokens of both tries count. */
async function reviewOf(executor: Executor, job: ProofJob, diff: string, checks: Checked[], brief: Brief): Promise<Reviewed> {
  const ask = () => review(executor, { dir: job.dir, signal: job.signal, spent: job.spent, did: job.did, request: job.request, said: job.said, diff, checks, brief });
  const first = await ask();
  if (first.verdict || job.signal.aborted || !executor.consult) return first;
  const second = await ask();
  const usage = first.usage || second.usage ? { input: (first.usage?.input ?? 0) + (second.usage?.input ?? 0), output: (first.usage?.output ?? 0) + (second.usage?.output ?? 0) } : undefined;
  return { ...second, usage };
}
