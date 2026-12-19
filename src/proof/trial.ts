// The checks, run where a worker cannot have arranged for them to pass: on a
// clean copy of what it committed, again when one fails, on the code as it
// was, and with the change's tests against the code as it was.

import { rmSync } from 'node:fs';
import { run } from '../process.ts';
import { runChecks, type Checked, type Exec } from './checks.ts';

export interface TrialJob {
  /** The ticket's directory, and how a command is run there. */
  dir: string;
  exec: Exec;
  /** Where the clean copy goes, and how a command is run there. */
  copy: { dir: string; exec: Exec };
  /** The commit the work started from. */
  base?: string;
  /** Commands that make a fresh copy ready to build and test. */
  setup: string[];
  checks: string[];
  /** How long one command may run. */
  minutes: number;
  /** The files of the change that hold tests. */
  tests: string[];
  /** Whether the change touches anything that is not a test. */
  source: boolean;
  signal: AbortSignal;
}

export interface Trial {
  /** Files changed or new in the directory that no commit holds. With any, nothing was run. */
  uncommitted: string[];
  /** How the setup and each check went on the clean copy. */
  checks: Checked[];
  /**
   * How the checks went with the change's tests and the code as it was before.
   * `failed` is what tests of a change should do there, and `command` is the
   * check that did. Absent when there was nothing to try.
   */
  without?: { tests: string[]; outcome: 'failed' | 'passed'; command?: string };
}

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const COMMIT = /^[0-9a-f]{40,64}$/;
/** git in the worker's repository, with the settings that name a program to run switched off. */
const GIT = 'git -c core.fsmonitor=false -c core.hooksPath=/dev/null';

/**
 * Try committed work on a clean copy. Resolves with undefined when the
 * directory is not a git repository of its own, where there are no commits to
 * copy. stoXastic makes the copy as an empty repository, which involves nothing
 * of the worker's. The commits are then fetched into it by a command confined
 * as the worker's are, so nothing in the worker's repository (a hook, a setting
 * that names a program) runs with more than the worker had.
 */
export async function trial(job: TrialJob): Promise<Trial | undefined> {
  const { copy, signal } = job;
  const own = `${GIT} rev-parse --is-inside-work-tree >/dev/null 2>&1 && [ -z "$(${GIT} rev-parse --show-prefix 2>/dev/null)" ]`;
  const head = (await job.exec(`${own} && ${GIT} rev-parse --verify --quiet HEAD`).catch(() => '')).trim();
  if (!COMMIT.test(head)) return undefined;

  // -z ends each name with a NUL and leaves it unquoted. Each entry is two letters of state, a space, the name.
  const status = await job.exec(`${GIT} status --porcelain -z --untracked-files=all | tr "\\0" "\\n"`);
  const uncommitted = status.split('\n').filter(Boolean).map((entry) => entry.slice(3)).sort();
  if (uncommitted.length || job.checks.length === 0) return { uncommitted, checks: [] };

  const commands = [...job.setup, ...job.checks];
  const all = async (wanted = commands) => (await runChecks(wanted, copy.exec, job.minutes, signal)).map((check): Checked => (job.setup.includes(check.command) ? { ...check, setup: true } : check));
  const at = (commit: string) => copy.exec(`git checkout -q --detach ${commit}`, { timeoutMs: 600_000, signal });
  rmSync(copy.dir, { recursive: true, force: true });
  try {
    await run('git', ['init', '-q', copy.dir]);
    await copy.exec(`${GIT} fetch -q --no-tags ${quote(job.dir)} HEAD '+refs/heads/*:refs/remotes/work/*' && git checkout -q --detach ${head}`, { timeoutMs: 600_000, signal });
    const checks = await all();

    // Once more, for each that failed: a check that passes the second time is flaky, not broken.
    for (const [index, check] of checks.entries()) {
      if (check.ok || signal.aborted) continue;
      const [again] = await runChecks([check.command], copy.exec, job.minutes, signal);
      if (again?.ok) checks[index] = { ...check, ok: true, flaky: true };
    }

    // Where the work started is in the copy when the work was built on it, which is nearly always.
    const known = job.base && COMMIT.test(job.base) && job.base !== head ? job.base : undefined;
    const base = known && (await copy.exec(`git cat-file -e ${known}^{commit}`).then(() => known, () => undefined));
    const failing = checks.filter((check) => !check.ok);
    if (failing.length && base && !signal.aborted) {
      // What failed before the change says nothing about the change.
      await at(base);
      const before = await all([...job.setup, ...failing.map((check) => check.command).filter((command) => !job.setup.includes(command))]);
      for (const [index, check] of checks.entries()) {
        if (!check.ok && before.some((was) => was.command === check.command && !was.ok)) checks[index] = { ...check, before: true };
      }
    }

    let without: Trial['without'];
    if (failing.length === 0 && base && job.tests.length && job.source && !signal.aborted) {
      // The code as it was, with the tests as they are now. A test the change removed is not there to bring back.
      await at(base);
      await copy.exec(`for file in ${job.tests.map(quote).join(' ')}; do git checkout -q ${head} -- "$file" 2>/dev/null || true; done`, { signal });
      const failed = (await all()).find((check) => !check.ok && !check.setup);
      without = { tests: job.tests, outcome: failed ? 'failed' : 'passed', ...(failed && { command: failed.command }) };
    }
    return { uncommitted, checks, ...(without && { without }) };
  } finally {
    rmSync(copy.dir, { recursive: true, force: true });
  }
}
