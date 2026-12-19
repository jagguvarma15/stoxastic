import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnose } from '../src/diagnose.ts';
import type { Traced, TraceEvent } from '../src/trace.ts';

const turn = (...events: TraceEvent[]): Traced[] => [{ kind: 'start', inputs: ['request'] } as TraceEvent, ...events].map((event, index) => ({ ...event, at: new Date(Date.UTC(2026, 0, 1, 12, 0, index)).toISOString() }));
const end = (outcome: string, error?: string): TraceEvent => ({ kind: 'end', outcome, ms: 1000, ...(error && { error }) });
const bash = (input: string, ok: boolean, output?: string): TraceEvent => ({ kind: 'tool', name: 'Bash', input, ok, ms: 5, ...(output && { output }) });
const reported: TraceEvent = { kind: 'tool', name: 'mcp__stoxastic__report', input: 'failed', ok: true, ms: 1 };

test('a turn that went as it should has nothing wrong with it', () => {
  assert.deepEqual(diagnose(turn(bash('npm test', false), bash('npm test', true), reported, end('ready'))), []);
  assert.deepEqual(diagnose(turn(reported, end('failed'))), [], 'a worker that says it failed has said why itself');
  assert.deepEqual(diagnose(turn(bash('npm test', true))), [], 'a turn still running has not gone wrong');
  assert.deepEqual(diagnose([]), []);
});

test('what stopped a turn from outside is named, and only the cause', () => {
  assert.deepEqual(diagnose(turn({ kind: 'stop', why: 'a turn ran for 60 minutes, the limit for one turn' }, end('stopped', 'aborted'))), [
    { kind: 'limit', what: 'A limit stopped it: a turn ran for 60 minutes, the limit for one turn.' },
  ]);
  assert.deepEqual(diagnose(turn(end('failed', 'the provider refused the key.'))), [{ kind: 'error', what: 'The session failed: the provider refused the key.' }]);
  assert.deepEqual(diagnose(turn(bash('ls', true), end('failed'))), [{ kind: 'no-report', what: 'It ended without reporting.' }]);
});

test('work that was sent back says what did not pass, with the first thing that shows why', () => {
  const failed: TraceEvent = { kind: 'proof', pass: false, round: 1, failed: ['check: npm test'], ms: 9, checks: [{ command: 'npm run lint', ok: true, ms: 1, output: '' }, { command: 'npm test', ok: false, ms: 1, output: 'expected 2, got 4' }] };
  assert.deepEqual(diagnose(turn(reported, failed, end('unproven'))), [{ kind: 'sent-back', what: 'Its work did not pass: check: npm test.', detail: 'expected 2, got 4' }]);
  const reviewed: TraceEvent = { kind: 'proof', pass: false, round: 2, failed: ['review: 1 must-fix finding'], ms: 9, verdict: { pass: false, summary: 'No.', findings: [{ severity: 'note', what: 'Fine.' }, { severity: 'must-fix', where: 'a.ts:2', what: 'Order matters.' }] } };
  assert.deepEqual(diagnose(turn(reviewed, end('unproven')))[0]?.detail, 'a.ts:2: Order matters.');
  assert.deepEqual(diagnose(turn({ kind: 'proof', pass: true, round: 1, failed: [], ms: 9 }, end('ready'))), []);
});

test('going round in circles and being refused are seen in the calls', () => {
  const circles = turn(bash('npm test', false, 'one'), bash('npm test', false, 'two'), bash('npm  test', true), bash('npm test', false, 'three'), bash('ls', false), reported, end('blocked'));
  assert.deepEqual(diagnose(circles), [{ kind: 'loop', what: '`npm test` failed 3 times.', detail: 'three' }]);

  const refusal = '/etc/hosts is outside your working directory. stoXastic keeps each worker to its own directory. If the work cannot be done without this, report blocked and say why.';
  const refused = turn({ kind: 'tool', name: 'Write', input: '/etc/hosts', ok: false, ms: 1, output: refusal }, bash('rm /x', false, 'rm: /x: Operation not permitted'), bash('false', false, 'Exit code 1'), reported, end('blocked'));
  assert.deepEqual(diagnose(refused), [
    { kind: 'denied', what: 'It was refused: Write /etc/hosts.', detail: refusal },
    { kind: 'denied', what: 'It was refused: Bash rm /x.', detail: 'rm: /x: Operation not permitted' },
  ]);
  // A helper's dead ends are its own.
  assert.deepEqual(diagnose(turn(...[1, 2, 3].map((): TraceEvent => ({ kind: 'tool', by: 'agent', name: 'Grep', input: 'x', ok: false, ms: 1 })), reported, end('ready'))), []);
});

test('the worst is first', () => {
  const all = turn(bash('npm test', false), bash('npm test', false), bash('npm test', false), { kind: 'stop', why: 'the day is full' }, end('stopped', 'aborted'));
  assert.deepEqual(diagnose(all).map((trouble) => trouble.kind), ['limit', 'loop']);
});
