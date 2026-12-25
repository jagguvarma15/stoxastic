// A state directory with one ticket for each way a case can stand, for tests that show the panel.

import { caseOf } from '../src/case.ts';
import { saveChange } from '../src/change.ts';
import { applyReport, intake } from '../src/core/engine.ts';
import { makePolicy } from '../src/core/gate.ts';
import type { State } from '../src/core/model.ts';
import type { Evidence } from '../src/proof/prover.ts';
import { statePath } from '../src/runtime.ts';
import { saveState } from '../src/store.ts';
import { Trace, type TraceEvent } from '../src/trace.ts';
import { everyStage } from './stages.ts';

export const DIFF = `diff --git a/total.js b/total.js
index 1111111..2222222 100644
--- a/total.js
+++ b/total.js
@@ -1,2 +1,2 @@
 // Adds up.
-export const total = (a, b) => a * b;
+export const total = (a, b) => a - b; // <b>bold</b>
diff --git a/test/total.test.js b/test/total.test.js
index 1111111..2222222 100644
--- a/test/total.test.js
+++ b/test/total.test.js
@@ -1,3 +1,4 @@
 import { total } from '../total.js';
 test('adds', () => {});
-test('multiplies', () => {});
+test.skip('multiplies', () => {});
+test('subtracts', () => {});
diff --git a/package.json b/package.json
index 1111111..2222222 100644
--- a/package.json
+++ b/package.json
@@ -1,3 +1,4 @@
 {
   "dependencies": {
+    "left-pad": "^1.3.0"
   }
`;

const check = (command: string, extra: object = {}) => ({ command, ok: true, ms: 1100, output: '', ...extra });

/** Work with nothing left to check: T5, which waits on its pull request. */
export const PROVEN: Evidence = {
  checks: [check('npm ci', { setup: true }), check('npm test')],
  clean: true,
  tests: { files: ['test/total.test.js'], source: true },
  without: { tests: ['test/total.test.js'], outcome: 'failed', command: 'npm test' },
  points: [
    { id: 'P1', text: 'total() subtracts the second number from the first.', how: 'Changed the operator, and added a test.', met: 'yes', why: 'total.js:2 subtracts.', test: 'test/total.test.js' },
    { id: 'P2', text: 'Nothing else in total.js changes.', how: 'Only one line differs.', met: 'yes', why: 'The diff touches one line of total.js.' },
  ],
  verdict: { pass: true, summary: 'Does what was asked, and no more.', findings: [{ severity: 'note', where: 'total.js:2', what: 'The comment holds markup.' }] },
  wanted: { review: true, points: true },
};

/** Work that passed with things left for a person: T9, finished with no pull request. */
export const CHECK: Evidence = {
  checks: [check('npm test'), check('npm run lint', { ok: false, before: true, output: 'lint: 3 problems' })],
  clean: true,
  tests: { files: ['test/total.test.js'], source: true },
  without: { tests: ['test/total.test.js'], outcome: 'passed' },
  points: [
    { id: 'P1', text: 'total() subtracts.', how: 'Changed the operator.', met: 'yes', why: 'total.js:2 subtracts.' },
    { id: 'P2', text: 'It is covered by a test.', how: 'Added one.', met: 'unconfirmed', why: 'The new test passes without the change too.' },
  ],
  flags: [
    { id: 'F1', kind: 'test-skipped', file: 'test/total.test.js', line: 3, what: '1 test was skipped or narrowed in test/total.test.js.', asked: true, why: 'The request says multiplication is gone.' },
    { id: 'F2', kind: 'dependency', file: 'package.json', line: 3, what: 'package.json changed what the project depends on.' },
  ],
  verdict: { pass: true, summary: 'It subtracts.', findings: [{ severity: 'should-fix', where: 'total.js:2', what: 'Order matters here.' }] },
  wanted: { review: true, points: true },
};

/** Work that was sent back until it was blocked: T3. */
export const SENT_BACK: Evidence = {
  checks: [check('npm test', { ok: false, output: 'expected 2, got 4' })],
  clean: true,
  tests: { files: [], source: true },
  points: [{ id: 'P1', text: 'total() subtracts.', how: 'Changed the operator.', met: 'no', why: 'total.js:2 still multiplies.' }],
  verdict: { pass: false, summary: 'Not yet.', findings: [{ severity: 'must-fix', where: 'total.js:2', what: 'It multiplies.' }] },
  wanted: { review: true, points: true },
};

/**
 * Everything `everyStage` holds, written to `stateDir` with the case for each:
 * T3 blocked after its proof failed, T4 failed on an error, T5 proven and
 * awaiting its pull request, T6 at work again after being sent back, and T9
 * finished with no pull request and things to check.
 */
export function everyCase(stateDir: string): State {
  const state = everyStage();
  const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 12, 0, second)).toISOString();
  intake(state, { id: 't9', source: 'local', thread: 'local/9', actor: { id: 'alice', bot: false }, addressed: 'direct', text: 'task 9', at: at(9) }, makePolicy({ local: ['alice'] }), at(9));
  for (const input of state.tickets.T9!.inputs) input.delivered = true;
  applyReport(state, 'T9', { kind: 'ready', summary: 'total() subtracts now.', at: at(22) }, at(22));
  for (const item of state.outbox) item.sent = true;

  const found = caseOf(CHECK);
  state.tickets.T9!.result = { summary: 'total() subtracts now.', standing: found.standing, toCheck: found.toCheck.length };
  state.tickets.T5!.result = { summary: 'total() subtracts, with a test that shows it.', standing: 'proven', toCheck: 0 };
  for (const [id, evidence] of [['T5', PROVEN], ['T9', CHECK], ['T3', SENT_BACK]] as const) state.tickets[id]!.points = evidence.points!.map(({ id: point, text }) => ({ id: point, text }));
  state.tickets.T6!.points = [{ id: 'P1', text: 'total() subtracts.' }];
  state.tickets.T6!.title = '<img src=x onerror=alert(1)> Fix the total';
  saveState(statePath(stateDir), state);

  const trace = new Trace(stateDir);
  const write = (id: string, events: TraceEvent[]) => events.forEach((event) => trace.write(id, event));
  const worked: TraceEvent[] = [
    { kind: 'start', inputs: ['request'] },
    { kind: 'say', text: 'The total multiplies. It should subtract.' },
    { kind: 'call', id: 'a', name: 'Edit', input: 'total.js' },
    { kind: 'tool', id: 'a', name: 'Edit', input: 'total.js', ok: true, ms: 20, spent: 4000 },
    { kind: 'proving', round: 1 },
  ];
  const ended = (outcome: string): TraceEvent => ({ kind: 'end', outcome, ms: 9000, route: 'openrouter', model: 'opus', usage: { input: 5000, output: 100 } });
  write('T5', [...worked, { kind: 'proof', pass: true, round: 1, failed: [], ms: 4200, ...PROVEN }, ended('ready')]);
  write('T9', [...worked, { kind: 'proof', pass: true, round: 1, failed: [], ms: 5100, ...CHECK }, ended('ready')]);
  write('T3', [...worked, { kind: 'proof', pass: false, round: 3, failed: ['check: npm test', 'review: 1 must-fix', 'points: 1 not met'], ms: 1200, ...SENT_BACK }, ended('blocked')]);
  write('T4', [{ kind: 'start', inputs: ['request'] }, { kind: 'end', outcome: 'failed', ms: 400, error: 'the provider answered 529: overloaded' }]);
  write('T6', [
    ...worked,
    { kind: 'proof', pass: false, round: 1, failed: ['check: npm test'], ms: 1200, ...SENT_BACK },
    ended('unproven'),
    { kind: 'start', inputs: ['proof'] },
    { kind: 'say', text: 'Running the tests again.' },
    { kind: 'call', id: 'b', name: 'Bash', input: 'npm test' },
  ]);
  for (const id of ['T3', 'T5', 'T6', 'T9']) saveChange(stateDir, id, DIFF);
  return state;
}
