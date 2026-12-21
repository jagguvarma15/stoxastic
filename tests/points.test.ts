import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Consult, Consulted, Executor } from '../src/executor/executor.ts';
import { active, frame, framePrompt, merge, pointFacts, type Point } from '../src/proof/points.ts';

const signal = new AbortController().signal;
const asking = (answer: (job: Consult) => Consulted | Promise<Consulted>): Executor & { jobs: Consult[] } => {
  const jobs: Consult[] = [];
  return { jobs, run: async () => ({ reports: [], finalText: '' }), consult: async (job) => (jobs.push(job), answer(job)) };
};

test('a point keeps its id for as long as it stands, and none is ever removed', () => {
  const first = merge([], [{ text: 'It rounds half up.' }, { text: 'It refuses a discount above 100.' }, { id: 'P9', text: 'It has tests.' }]);
  assert.deepEqual(first, [{ id: 'P1', text: 'It rounds half up.' }, { id: 'P2', text: 'It refuses a discount above 100.' }, { id: 'P3', text: 'It has tests.' }]);
  // The person changed one point, withdrew one, and added one.
  const second = merge(first, [{ id: 'P1', text: 'It rounds half down.' }, { id: 'P3', text: 'It has tests.' }, { text: 'It logs the discount.' }]);
  assert.deepEqual(second, [{ id: 'P1', text: 'It rounds half down.' }, { id: 'P2', text: 'It refuses a discount above 100.', dropped: true }, { id: 'P3', text: 'It has tests.' }, { id: 'P4', text: 'It logs the discount.' }]);
  assert.deepEqual(active(second).map((point) => point.id), ['P1', 'P3', 'P4']);
  // A withdrawn point that is asked for again comes back under its own id.
  assert.deepEqual(merge(second, [{ id: 'P2', text: 'It refuses a discount above 100.' }]).filter((point) => !point.dropped), [{ id: 'P2', text: 'It refuses a discount above 100.' }]);
  assert.deepEqual(active(undefined), []);
});

test('a fresh session on the reviewer\'s seat reads the request, and is shown the points so far', async () => {
  const executor = asking(() => ({ answer: { points: [{ text: '  It rounds half up.  ' }] }, usage: { input: 300, output: 20 }, model: 'reviewer' }));
  const read = await frame(executor, { dir: '/work', signal, messages: [{ from: 'alice', text: 'Round it half up.' }] });
  assert.deepEqual(read, { points: [{ id: 'P1', text: 'It rounds half up.' }], usage: { input: 300, output: 20 }, model: 'reviewer' });
  const [job] = executor.jobs;
  assert.deepEqual([job!.role, job!.answer.name, job!.dir], ['review', 'points', '/work']);
  assert.match(job!.instructions, /Take every point from what the person wrote\./);
  assert.equal(job!.prompt, '<message from="alice">\nRound it half up.\n</message>\n\nCall the points tool.');

  const existing: Point[] = [{ id: 'P1', text: 'It rounds half up.' }, { id: 'P2', text: 'Gone.', dropped: true }];
  assert.match(framePrompt([{ from: 'alice', text: 'Round it.' }, { from: 'alice', text: 'And log it.' }], existing), /And log it\.\n<\/message>\n\n<points-so-far>\nP1: It rounds half up\.\n<\/points-so-far>\n\nThe last message is new\. Give the list as it stands now\.\n\nCall the points tool\.$/);
});

test('a list that cannot be had is said, and never thrown', async () => {
  const none = { dir: '/work', signal, messages: [{ from: 'alice', text: 'x' }] };
  assert.deepEqual(await frame({ run: async () => ({ reports: [], finalText: '' }) }, none), { error: 'this executor cannot run a session to read the request' });
  assert.deepEqual(await frame(asking(() => ({ usage: { input: 9, output: 1 } })), none), { usage: { input: 9, output: 1 }, error: 'the session ended without giving the points' });
  assert.deepEqual(await frame(asking(() => ({ answer: { points: 'all of them' } })), none), { error: 'the session gave points that could not be read' });
  assert.deepEqual(await frame(asking(() => Promise.reject(new Error('no provider answered'))), none), { error: 'no provider answered' });
  // No points is an answer: the message asked for nothing.
  assert.deepEqual(await frame(asking(() => ({ answer: { points: [] } })), { ...none, points: [{ id: 'P1', text: 'Stands.' }] }), { points: [{ id: 'P1', text: 'Stands.', dropped: true }] });
});

test('a worker is told the points that stand, and what they are for', () => {
  assert.deepEqual(pointFacts([]), []);
  assert.deepEqual(pointFacts([{ id: 'P1', text: 'Gone.', dropped: true }]), []);
  const [fact] = pointFacts([{ id: 'P1', text: 'It rounds.' }, { id: 'P2', text: 'Gone.', dropped: true }, { id: 'P3', text: 'It logs.' }]);
  assert.match(fact!, /^What this ticket asks for, point by point\. .* say for each point how you met it and what shows it\..*\nP1: It rounds\.\nP3: It logs\.$/);
});
