import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { run } from '../src/process.ts';
import { execIn } from '../src/proof/checks.ts';
import { trial, type TrialJob } from '../src/proof/trial.ts';
import { sandboxFor } from '../src/sandbox.ts';

const GIT = 'git -c user.name=t -c user.email=t@t';
const CHECK = 'node total.test.js';
const TEST = (expected: number) => `import { total } from './total.js';\nif (total(3, 1) !== ${expected}) { console.log('expected ${expected}, got ' + total(3, 1)); process.exit(1); }\n`;

/** A repository whose one test passes, as a ticket's directory starts. */
async function repo(): Promise<{ dir: string; base: string; commit: (files: Record<string, string>) => Promise<void>; job: (extra?: Partial<TrialJob>) => TrialJob }> {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-trial-'));
  const commit = async (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    await run('sh', ['-c', `git add -A && ${GIT} commit -q -m work`], { cwd: dir });
  };
  await run('git', ['init', '-q', dir]);
  await commit({ 'total.js': 'export const total = (a, b) => a + b;\n', 'total.test.js': TEST(4), '.gitignore': 'built.js\n' });
  const base = (await run('git', ['-C', dir, 'rev-parse', 'HEAD'])).trim();
  const copy = join(mkdtempSync(join(tmpdir(), 'stoxastic-copy-')), 'copy');
  const job = (extra: Partial<TrialJob> = {}): TrialJob => ({ dir, exec: execIn(dir, undefined), copy: { dir: copy, exec: execIn(copy, undefined) }, base, setup: [], checks: [CHECK], minutes: 1, tests: [], source: true, signal: new AbortController().signal, ...extra });
  return { dir, base, commit, job };
}

test('a directory that is not a repository of its own has no trial, and uncommitted work stops one', async () => {
  const plain = mkdtempSync(join(tmpdir(), 'stoxastic-plain-'));
  assert.equal(await trial({ dir: plain, exec: execIn(plain, undefined), copy: { dir: join(plain, 'c'), exec: execIn(join(plain, 'c'), undefined) }, setup: [], checks: ['true'], minutes: 1, tests: [], source: true, signal: new AbortController().signal }), undefined);

  const { dir, job } = await repo();
  writeFileSync(join(dir, 'total.js'), 'export const total = (a, b) => a - b;\n');
  writeFileSync(join(dir, 'brand new.js'), '1\n');
  writeFileSync(join(dir, 'built.js'), 'ignored, so not the work\n');
  assert.deepEqual(await trial(job()), { uncommitted: ['brand new.js', 'total.js'], checks: [] });
  assert.equal(existsSync(job().copy.dir), false, 'nothing is copied or run for work that is not committed');
});

test('the checks run on a clean copy of the commits, after the setup, and the copy is gone afterwards', async () => {
  const { dir, commit, job } = await repo();
  await commit({ 'total.js': 'export const total = (a, b) => a - b;\n', 'total.test.js': TEST(2) });
  // Left over in the worker's directory and ignored by git: no commit holds it.
  writeFileSync(join(dir, 'built.js'), '1\n');
  const ran = (await trial(job({ setup: ['echo 1 > .installed'], checks: [CHECK, 'test -f .installed', 'test -f built.js'] })))!;
  assert.deepEqual(ran.checks.map((check) => [check.command, check.ok, check.setup ?? false]), [['echo 1 > .installed', true, true], [CHECK, true, false], ['test -f .installed', true, false], ['test -f built.js', false, false]]);
  assert.deepEqual(ran.uncommitted, []);
  assert.equal(existsSync(job().copy.dir), false);
  assert.equal(existsSync(join(dir, '.installed')), false, "nothing is run in the worker's own directory");
});

test('a check that fails once is run again, and one that still fails is tried on the code as it was', async () => {
  const { commit, job } = await repo();
  await commit({ 'total.js': 'export const total = (a, b) => a - b;\n' });
  const flaky = 'test -f .seen || { touch .seen; echo not yet; exit 1; }';
  const ran = (await trial(job({ checks: [flaky, CHECK, 'echo always; exit 3'] })))!;
  assert.deepEqual(ran.checks.map(({ ms: _, ...check }) => check), [
    { command: flaky, ok: true, flaky: true, output: 'not yet' },
    // The change broke this one: it passed before.
    { command: CHECK, ok: false, output: 'expected 4, got 2' },
    // This one never passed, so it says nothing about the change.
    { command: 'echo always; exit 3', ok: false, before: true, output: 'always' },
  ]);
  assert.equal(ran.without, undefined, 'failing work is not tried further');
});

test("the change's tests are run against the code as it was, and must fail there", async () => {
  const { commit, job } = await repo();
  await commit({ 'total.js': 'export const total = (a, b) => a - b;\n', 'total.test.js': TEST(2), 'extra.test.js': '// new, and says nothing\n' });
  const shown = (await trial(job({ tests: ['total.test.js', 'extra.test.js', 'gone.test.js'] })))!;
  assert.deepEqual(shown.checks.map((check) => check.ok), [true]);
  assert.deepEqual(shown.without, { tests: ['total.test.js', 'extra.test.js', 'gone.test.js'], outcome: 'failed', command: CHECK });

  // A test that passes either way shows nothing.
  assert.deepEqual((await trial(job({ tests: ['extra.test.js'] })))!.without, { tests: ['extra.test.js'], outcome: 'passed' });
  // With no test changed, or nothing but tests changed, there is nothing to try.
  assert.equal((await trial(job()))!.without, undefined);
  assert.equal((await trial(job({ tests: ['total.test.js'], source: false })))!.without, undefined);
});

test('nothing the worker left in its repository runs when it is copied', async () => {
  const { dir, commit, job } = await repo();
  await commit({ 'total.js': 'export const total = (a, b) => a - b;\n', 'total.test.js': TEST(2) });
  const mark = join(mkdtempSync(join(tmpdir(), 'stoxastic-mark-')), 'ran');
  for (const hook of ['post-checkout', 'post-merge', 'pre-commit', 'reference-transaction']) {
    writeFileSync(join(dir, '.git', 'hooks', hook), `#!/bin/sh\ntouch '${mark}'\n`, { mode: 0o755 });
  }
  await run('git', ['-C', dir, 'config', 'core.fsmonitor', `touch '${mark}'`]);
  const ran = (await trial(job({ tests: ['total.test.js'] })))!;
  assert.deepEqual([ran.checks[0]?.ok, ran.without?.outcome], [true, 'failed']);
  assert.equal(existsSync(mark), false);
});

const real = process.platform === 'darwin' || process.env.STOXASTIC_TEST_SANDBOX === '1';

test('on this machine, the clean copy is made and checked inside the sandbox, and can write nowhere else', { skip: !real }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'stoxastic-trialbox-')));
  writeFileSync(join(root, 'stoxastic.config.json'), '{}');
  const config = loadConfig(join(root, 'stoxastic.config.json'), {});
  const dir = join(config.stateDir, 'work', 't1-fix');
  const copy = join(config.stateDir, 'work', '_proof-t1-fix');
  mkdirSync(dir, { recursive: true });
  const commit = async (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    await run('sh', ['-c', `git add -A && ${GIT} commit -q -m work`], { cwd: dir });
  };
  await run('git', ['init', '-q', dir]);
  await commit({ 'total.js': 'export const total = (a, b) => a + b;\n', 'total.test.js': TEST(4) });
  const base = (await run('git', ['-C', dir, 'rev-parse', 'HEAD'])).trim();
  await commit({ 'total.js': 'export const total = (a, b) => a - b;\n', 'total.test.js': TEST(2) });

  // As the runtime does it: the copy is confined to itself, and may read the ticket's directory to copy from.
  const box = sandboxFor(copy, config)!;
  const ran = (await trial({
    dir,
    exec: execIn(dir, sandboxFor(dir, config)),
    copy: { dir: copy, exec: execIn(copy, { ...box, readable: [...box.readable, dir] }) },
    base,
    setup: [],
    checks: [CHECK, `touch '${join(root, 'escaped')}'`, `touch '${join(dir, 'escaped')}'`, `cat '${join(config.stateDir, 'state.json')}'`],
    minutes: 1,
    tests: ['total.test.js'],
    source: true,
    signal: new AbortController().signal,
  }))!;
  assert.deepEqual(ran.checks.map((check) => check.ok), [true, false, false, false], JSON.stringify(ran.checks));
  assert.deepEqual([existsSync(join(root, 'escaped')), existsSync(join(dir, 'escaped')), existsSync(copy)], [false, false, false]);
});
