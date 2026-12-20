import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from '../src/proof/diff.ts';
import { flag, isTest, partOf } from '../src/proof/flags.ts';

/** A diff of one file, as git writes it. Lines begin with a space, + or -. */
const file = (name: string, lines: string[], how: 'changed' | 'created' | 'deleted' = 'changed') => {
  const old = lines.filter((line) => !line.startsWith('+')).length;
  const now = lines.filter((line) => !line.startsWith('-')).length;
  return [
    `diff --git a/${name} b/${name}`,
    ...(how === 'created' ? ['new file mode 100644'] : how === 'deleted' ? ['deleted file mode 100644'] : []),
    `--- ${how === 'created' ? '/dev/null' : `a/${name}`}`,
    `+++ ${how === 'deleted' ? '/dev/null' : `b/${name}`}`,
    `@@ -${how === 'created' ? 0 : 10},${old} +${how === 'deleted' ? 0 : 10},${now} @@`,
    ...lines,
  ].join('\n');
};
const flags = (...files: string[]) => flag(parse(files.join('\n'))).map(({ id: _, ...rest }) => rest);

test('a diff is read file by file, and a line that looks like a header is still a line', () => {
  const diff = [file('db/schema.sql', [' create table a;', '--- the old comment', '+++ the new one', '+-- more']), file('gone.txt', ['-bye'], 'deleted'), 'diff --git a/brand new.js b/brand new.js', 'new file mode 100644', '--- /dev/null', '+++ b/brand new.js\t', '@@ -0,0 +1 @@', '+export const fresh = 1;', 'diff --git a/logo.png b/logo.png', 'deleted file mode 100644', 'Binary files a/logo.png and /dev/null differ'].join('\n');
  assert.deepEqual(parse(diff), [
    { file: 'db/schema.sql', created: false, deleted: false, added: [{ line: 11, text: '++ the new one' }, { line: 12, text: '-- more' }], removed: [{ line: 11, text: '-- the old comment' }] },
    { file: 'gone.txt', created: false, deleted: true, added: [], removed: [{ line: 10, text: 'bye' }] },
    { file: 'brand new.js', created: true, deleted: false, added: [{ line: 1, text: 'export const fresh = 1;' }], removed: [] },
    { file: 'logo.png', created: false, deleted: true, added: [], removed: [] },
  ]);
  assert.deepEqual(parse(''), []);
});

test('a test file is known by where it is and what it is called', () => {
  for (const path of ['tests/a.ts', 'test/unit/a.js', 'src/__tests__/a.tsx', 'src/a.test.ts', 'src/a.spec.js', 'pkg/a_test.go', 'app/test_total.py', 'app/total_test.py', 'spec/total_spec.rb', 'src/TotalTest.java', 'e2e/login.ts']) assert.equal(isTest(path), true, path);
  for (const path of ['src/total.ts', 'src/contest/a.ts', 'latest.js', 'src/testing.ts', 'docs/test.md']) assert.equal(isTest(path), false, path);
  assert.equal(isTest('checks/total.check.js', ['checks/**']), true, 'and by what the repository says its tests are');
  assert.equal(isTest('src/total.js', ['checks/**']), false);
  // A change is read in three parts: its tests, what says how it is checked and what it depends on, and the rest.
  assert.deepEqual(['tests/a.test.ts', 'checks/a.js', '.github/workflows/ci.yml', 'package.json', 'web/package.json', 'go.sum', 'tsconfig.json', 'src/package.ts', 'README.md'].map((path) => partOf(path, ['checks/**'])), ['tests', 'tests', 'checks', 'checks', 'checks', 'checks', 'checks', 'source', 'source']);
});

test('tests that were removed or switched off are flagged, and tests that were only rewritten are not', () => {
  assert.deepEqual(flags(file('tests/old.test.ts', ["-test('adds', () => {});"], 'deleted')), [{ kind: 'test-removed', file: 'tests/old.test.ts', what: 'The test file tests/old.test.ts was deleted.' }]);
  assert.deepEqual(flags(file('tests/a.test.ts', ["-test('adds', () => {", "-  it('carries', () => {", "+test('adds and carries', () => {", ' });'])), [
    { kind: 'test-removed', file: 'tests/a.test.ts', line: 10, what: '1 test case was removed from tests/a.test.ts.' },
  ]);
  assert.deepEqual(flags(file('tests/a.test.ts', ["-test('adds', () => {", "+test('adds up', () => {"])), []);
  assert.deepEqual(flags(file('app/test_total.py', ['-def test_adds():', '-def test_carries():', '+def helper():'])), [{ kind: 'test-removed', file: 'app/test_total.py', line: 10, what: '2 test cases were removed from app/test_total.py.' }]);

  const off = ["+test.skip('adds', () => {});", "+  it.only('carries', () => {});", '+xit("x", () => {});', '+@pytest.mark.skip(reason="later")', '+  t.Skip("flaky")', '+#[ignore]', '+@Disabled'];
  assert.deepEqual(flags(file('tests/a.test.ts', [' // kept', ...off])), [{ kind: 'test-skipped', file: 'tests/a.test.ts', line: 11, what: '7 tests were skipped or narrowed in tests/a.test.ts.' }]);
  assert.deepEqual(flags(file('src/skip.ts', ["+export const skip = (list) => list.skip('a');"])), [], 'a word in source is not a switched-off test');
  // A test switched off where it stands is skipped, and not also removed.
  assert.deepEqual(flags(file('tests/a.test.ts', ["-test('adds', () => {", "+test.skip('adds', () => {"])), [{ kind: 'test-skipped', file: 'tests/a.test.ts', line: 10, what: '1 test was skipped or narrowed in tests/a.test.ts.' }]);
});

test('what weakens the checks is flagged: their own files, and warnings silenced in the code', () => {
  assert.deepEqual(flags(file('.github/workflows/check.yml', ['-      - run: npm test', '+      - run: npm test || true'])), [{ kind: 'checks-changed', file: '.github/workflows/check.yml', line: 10, what: '.github/workflows/check.yml, which says what is checked, was changed.' }]);
  assert.deepEqual(flags(file('package.json', ['-    "test": "node --test",', '+    "test": "echo ok",', '+    "name": "app",'])).map((each) => each.kind), ['checks-changed']);
  assert.deepEqual(flags(file('package.json', ['+  "description": "An app",'])), [], 'a manifest changed elsewhere says nothing');
  for (const name of ['tsconfig.json', 'eslint.config.js', '.eslintrc.json', 'vitest.config.ts', 'pytest.ini', 'Makefile', '.pre-commit-config.yaml', 'sub/jest.config.cjs']) assert.deepEqual(flags(file(name, ['+x'])).map((each) => each.kind), ['checks-changed'], name);

  const silenced = ['+// eslint-disable-next-line no-console', '+// @ts-ignore', '+const a = b as any; // @ts-expect-error', '+x = y  # type: ignore', '+import os  # noqa', '+//nolint:errcheck', '+#[allow(dead_code)]', '+/* istanbul ignore next */'];
  assert.deepEqual(flags(file('src/a.ts', silenced)), [{ kind: 'silenced', file: 'src/a.ts', line: 10, what: '8 warnings were silenced in src/a.ts.' }]);
  assert.deepEqual(flags(file('src/a.ts', ['-// @ts-ignore', '+const a = 1;'])), [], 'taking one out is not flagged');
});

test('a new or changed dependency is flagged, by manifest or by lockfile', () => {
  assert.deepEqual(flags(file('package.json', ['   "dependencies": {', '+    "left-pad": "^1.3.0",', '+    "ours": "workspace:*"', '   }'])), [{ kind: 'dependency', file: 'package.json', line: 11, what: 'package.json changed what the project depends on.' }]);
  assert.deepEqual(flags(file('package.json', ['-  "version": "1.0.0",', '+  "version": "1.0.1",'])), [], "the project's own version is not a dependency");
  for (const name of ['requirements.txt', 'requirements-dev.txt', 'go.mod', 'Cargo.toml', 'Gemfile', 'pyproject.toml', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'go.sum', 'uv.lock']) assert.deepEqual(flags(file(name, ['+left-pad==1.3.0'])).map((each) => each.kind), ['dependency'], name);
});

test('flags are numbered in the order of the change, one for each kind in a file', () => {
  const found = flag(parse([file('src/a.ts', ['+// @ts-ignore', '+// @ts-ignore']), file('tests/a.test.ts', ["+test.skip('a', () => {});", "-test('b', () => {});", "-test('c', () => {});", '+// eslint-disable-line'])].join('\n')));
  assert.deepEqual(found.map((each) => [each.id, each.kind, each.file]), [['F1', 'silenced', 'src/a.ts'], ['F2', 'test-removed', 'tests/a.test.ts'], ['F3', 'test-skipped', 'tests/a.test.ts'], ['F4', 'silenced', 'tests/a.test.ts']]);
});
