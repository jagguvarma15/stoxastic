import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseLines, caseOf } from '../src/case.ts';
import type { Evidence } from '../src/proof/prover.ts';

const check = (command: string, extra: object = {}) => ({ command, ok: true, ms: 5, output: '', ...extra });
const full: Evidence = {
  checks: [check('npm ci', { setup: true }), check('npm test'), check('npm run lint')],
  clean: true,
  tests: { files: ['tests/total.test.js'], source: true },
  without: { tests: ['tests/total.test.js'], outcome: 'failed', command: 'npm test' },
  points: [
    { id: 'P1', text: 'total() rounds half up.', how: 'test "rounds"', met: 'yes', why: 'total.js:8 rounds.', test: 'total.test.js' },
    { id: 'P2', text: 'It refuses a discount above 100.', how: 'test "refuses"', met: 'yes', why: 'total.js:4 throws.' },
  ],
  verdict: { pass: true, summary: 'Does what was asked.', findings: [{ severity: 'note', what: 'Uses Math.round.' }] },
};

test('work is proven when nothing rests on less than full evidence, and the reply says what was established', () => {
  const found = caseOf(full);
  assert.equal(found.standing, 'proven');
  assert.deepEqual(found.toCheck, []);
  assert.deepEqual(found.established, [
    '`npm test` and `npm run lint` passed on a clean copy of the commits.',
    "The change's tests fail on the code as it was before (`npm test`), and pass with the change.",
    'A second session confirmed all 2 points, 1 by a test that fails without the change.',
    'A second session reviewed the change and found nothing that must be fixed.',
  ]);
  // A test the reviewer names shows a point only when stoXastic saw the tests fail without the change.
  assert.deepEqual(found.points.map((point) => [point.id, point.evidence]), [['P1', 'shown'], ['P2', 'read']]);
  assert.deepEqual(caseOf({ ...full, without: undefined }).points.map((point) => point.evidence), ['read', 'read']);
  assert.deepEqual(caseLines(found), [`Proven: ${found.established.join(' ')}`]);
});

test('everything that rests on less is listed for the person, each once', () => {
  const found = caseOf({
    checks: [check('npm test', { flaky: true, output: 'timed out' }), check('npm run lint', { ok: false, before: true, output: 'x' })],
    clean: false,
    tests: { files: ['a.test.js'], source: true },
    without: { tests: ['a.test.js'], outcome: 'passed' },
    points: [
      { id: 'P1', text: 'It rounds', met: 'unconfirmed', why: 'The rounding is in a file I could not find' },
      { id: 'P2', text: 'It refuses.', how: 'I tested it by hand' },
      { id: 'P3', text: 'It logs.', met: 'yes', why: 'a.js:3' },
    ],
    flags: [
      { id: 'F1', kind: 'test-skipped', file: 'a.test.js', line: 3, what: '1 test was skipped or narrowed in a.test.js.', asked: true, why: 'The request says to skip it until the API exists' },
      { id: 'F2', kind: 'dependency', file: 'package.json', what: 'package.json changed what the project depends on.' },
    ],
    verdict: { pass: true, summary: 'Fine.', findings: [{ severity: 'should-fix', where: 'a.js:9', what: 'Name the constant.' }] },
  });
  assert.equal(found.standing, 'check');
  assert.deepEqual(found.established, ['`npm test` passed.', 'A second session confirmed 1 of 3 points.', 'A second session reviewed the change and found nothing that must be fixed.']);
  assert.deepEqual(found.toCheck, [
    '`npm test` failed once and passed when it was run again with nothing changed.',
    '`npm run lint` fails, and failed before this change too, so it says nothing about the change.',
    "The checks ran in the worker's own directory, not on a clean copy of the commits.",
    "The change's tests (a.test.js) pass on the code as it was before too, so they do not show that the change works.",
    'P1 could not be confirmed: It rounds. The rounding is in a file I could not find.',
    "P2 rests on the worker's word: It refuses.",
    '1 test was skipped or narrowed in a.test.js. The reviewer judged that the request asks for it: The request says to skip it until the API exists.',
    'package.json changed what the project depends on. Nobody ruled on whether the request asks for it.',
    'The reviewer suggests: a.js:9: Name the constant.',
  ]);
  assert.deepEqual(found.points.map((point) => point.evidence), ['unconfirmed', 'word', 'read']);
  // Each thing to check says what it is about, so a page can lead from the sentence to the evidence.
  assert.deepEqual(found.about, [
    { part: 'checks', command: 'npm test' },
    { part: 'checks', command: 'npm run lint' },
    { part: 'checks' },
    { part: 'tests' },
    { part: 'point', id: 'P1' },
    { part: 'point', id: 'P2' },
    { part: 'flag', id: 'F1' },
    { part: 'flag', id: 'F2' },
    { part: 'review' },
  ]);
  const lines = caseLines(found);
  assert.match(lines[0]!, /^Checked: `npm test` passed\. /);
  assert.match(lines[1]!, /^Check 9 things yourself:\n- `npm test` failed once/);
});

test('what could not be had is said, and what was switched off is not reported as missing', () => {
  const bare: Evidence = { checks: [], tests: { files: [], source: true } };
  assert.deepEqual(caseOf(bare).toCheck, ['No check command is configured, so nothing was run.', 'No test was added or changed.', 'The request was not split into points, so the work was not checked point by point.']);
  assert.deepEqual(caseOf(bare).about, [{ part: 'checks' }, { part: 'tests' }, { part: 'asked' }]);
  assert.deepEqual(caseOf({ ...bare, wanted: { review: false, points: false } }).toCheck, ['No check command is configured, so nothing was run.', 'No test was added or changed.', 'No second session reviewed the change: reviews are switched off.']);
  assert.deepEqual(caseOf({ ...bare, unreviewed: 'the session ended with error_max_turns', wanted: { review: true, points: false } }).toCheck.at(-1), 'The change was not reviewed: the session ended with error_max_turns.');
  // A fault in stoXastic itself is the one thing to say.
  const broken = caseOf({ checks: [], unchecked: 'git is not installed' });
  assert.deepEqual([broken.standing, broken.toCheck, caseLines(broken)], ['check', ['stoXastic could not check this work: git is not installed.'], ['Check 1 thing yourself:\n- stoXastic could not check this work: git is not installed.']]);
  // Only tests changed, or nothing but a check to run: there is no missing test to speak of.
  assert.deepEqual(caseOf({ checks: [check('npm test')], clean: true, tests: { files: ['a.test.js'], source: false }, wanted: { review: false, points: false } }).toCheck, ['No second session reviewed the change: reviews are switched off.']);
});
