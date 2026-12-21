import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderStatus } from '../src/cli.ts';
import type { Ticket } from '../src/core/model.ts';
import { lock, runningPid } from '../src/lock.ts';
import { caseOf } from '../src/case.ts';
import { applyReport } from '../src/core/engine.ts';
import { openPanel } from '../src/panel/server.ts';
import { replyTo } from '../src/panel/view.ts';
import { statePath } from '../src/runtime.ts';
import { overview } from '../src/status.ts';
import { saveChange } from '../src/change.ts';
import { saveState } from '../src/store.ts';
import { Trace } from '../src/trace.ts';
import { CHECK, DIFF, everyCase } from './cases.ts';
import { everyStage, limits } from './stages.ts';

/** A built app of two files, so these tests need no build. */
function builtApp(): string {
  const app = mkdtempSync(join(tmpdir(), 'stoxastic-app-'));
  mkdirSync(join(app, 'assets'));
  writeFileSync(join(app, 'index.html'), '<!doctype html><html lang="en"><title>stoXastic</title><script type="module" src="/assets/app.js"></script>');
  writeFileSync(join(app, 'assets/app.js'), 'export {};');
  writeFileSync(join(app, 'notes.txt'), 'not part of the app');
  return app;
}

async function open() {
  const stateDir = mkdtempSync(join(tmpdir(), 'stoxastic-panel-'));
  const state = everyCase(stateDir);
  const panel = await openPanel({ stateDir, limits, app: builtApp() });
  const { origin, hash } = new URL(panel.url);
  const ask = (path: string, options: RequestInit = {}, key = hash.slice(1)) => fetch(`${origin}${path}`, { ...options, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { stateDir, state, panel, origin, ask };
}

test('the terminal and the panel tell the same: what needs a person, in order, then the rest', () => {
  const state = everyStage();
  const seen = overview(state, limits);
  const ids = (tickets: Ticket[]) => tickets.map((ticket) => ticket.id);
  assert.deepEqual(seen.needs.map((need) => `${need.ticket.id} ${need.label}: ${need.text}`), [
    'T1 Paused: out of tokens. Reply on its thread to let it continue.',
    'T2 Question: Which one?',
    'T3 Blocked: blocked it is',
    'T4 Failed: failed it is',
    'T5 Awaiting review: https://github.com/acme/app/pull/9',
  ]);
  assert.deepEqual([ids(seen.working), ids(seen.idle), ids(seen.ended)], [['T6'], ['T7'], ['T8']]);
  const terminal = renderStatus(state, limits);
  for (const need of seen.needs) assert.ok(terminal.includes(`${need.label}: ${need.text}`));
  assert.match(terminal, /In progress\n {2}T6 {2}task 6/);
  assert.match(terminal, /1 waiting on events, 1 ended\./);
});

test('without its key the panel gives out the empty app and nothing else', async () => {
  const { stateDir, panel, origin, ask } = await open();
  try {
    const page = await ask('/', {}, '');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.doesNotMatch(html, /task 1/);
    assert.ok(!html.includes(new URL(panel.url).hash.slice(1)), 'the page does not give its own key away');
    assert.match(page.headers.get('content-security-policy') ?? '', /^default-src 'none'; script-src 'self'; style-src 'self';/);

    assert.doesNotMatch(page.headers.get('content-security-policy') ?? '', /unsafe|http|\*/, 'nothing runs or loads but the app itself');
    assert.equal(await (await ask('/t/T6', {}, '')).text(), html, 'the one other screen is the same empty app');
    assert.match((await ask('/assets/app.js', {}, '')).headers.get('content-type') ?? '', /javascript/);

    for (const key of ['', 'wrong']) {
      for (const [path, method] of [['/api/overview', 'GET'], ['/api/tickets/T1', 'GET'], ['/api/tickets/T1/change', 'GET'], ['/api/tickets/T1/stop', 'POST'], ['/api/tickets/T9/decided', 'POST'], ['/api/tickets/T9/viewed/0123456789abcdef', 'POST'], ['/api/settings/theme/dark', 'POST']] as const) {
        const refused = await ask(path, { method }, key);
        assert.equal(refused.status, 401, `${method} ${path}`);
        assert.doesNotMatch(await refused.text(), /task 1/);
      }
    }
    assert.equal(existsSync(join(stateDir, 'commands.jsonl')), false, 'a worker cannot stop a ticket through it');
    assert.equal(existsSync(join(stateDir, 'panel.json')), false);
    assert.equal(new URL(origin).hostname, '127.0.0.1');
  } finally {
    await panel.close();
  }
});

test('the queue says what waits for a decision, what waits for an answer, and what is coming', async () => {
  const { panel, ask } = await open();
  try {
    const all = await (await ask('/api/overview')).json();
    const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
    assert.equal(all.running, false);
    // A decision waits where a pull request is open, and where finished work has none and changed something.
    assert.deepEqual(all.decide.map((row: Record<string, unknown>) => [row.id, row.standing, row.toCheck, row.local, row.said]), [
      ['T5', 'proven', 0, false, 'total() subtracts, with a test that shows it.'],
      ['T9', 'check', caseOf(CHECK).toCheck.length, true, 'total() subtracts now.'],
    ]);
    assert.deepEqual(all.decide[0].prs, [{ url: 'https://github.com/acme/app/pull/9', number: 9 }]);
    assert.deepEqual(all.answer.map((row: Record<string, unknown>) => `${row.id} ${row.label}: ${row.text}`), ['T1 Paused: out of tokens. Reply on its thread to let it continue.', 'T2 Question: Which one?', 'T3 Blocked: blocked it is', 'T4 Failed: failed it is']);
    assert.deepEqual([ids(all.coming), ids(all.earlier), all.earlierCount, all.today.limit], [['T6', 'T7'], ['T8'], 1, 5000]);
    assert.equal(all.coming[0].now, undefined, 'nothing runs, so nothing is happening now');
    // Each row says when it was asked, and which repository it is from where it is from one.
    assert.deepEqual([all.decide[0].repo, all.decide[0].createdAt], [undefined, '2026-01-01T12:00:05.000Z']);
  } finally {
    await panel.close();
  }
});

test('a ticket is told as a case: the verdict, the points with their evidence, what to check, and the record', async () => {
  const { stateDir, state, panel, ask } = await open();
  try {
    const one = async (id: string) => (await ask(`/api/tickets/${id}`)).json();

    const proven = await one('T5');
    assert.deepEqual([proven.standing, proven.verdict, proven.summary, proven.toCheck], ['proven', 'Proven. Nothing is left for you to check.', 'total() subtracts, with a test that shows it.', []]);
    assert.deepEqual(proven.points.map((point: Record<string, unknown>) => [point.id, point.evidence, point.test]), [['P1', 'shown', 'test/total.test.js'], ['P2', 'read', undefined]]);
    assert.equal(proven.established.length, 4);
    assert.deepEqual([proven.proof.pass, proven.proof.clean, proven.proof.without.outcome, proven.local], [true, true, 'failed', false]);
    assert.deepEqual(proven.record, { turns: 1, sentBack: 0, ms: 9000, models: ['opus'] });

    const check = await one('T9');
    const found = caseOf(CHECK);
    assert.deepEqual([check.standing, check.verdict, check.local, check.decided], ['check', `Ready, with ${found.toCheck.length} things to check yourself.`, true, false]);
    assert.deepEqual([check.toCheck, check.established], [found.toCheck, found.established], 'the page says what the reply on the thread said');
    assert.deepEqual(check.points.map((point: Record<string, unknown>) => point.evidence), ['read', 'unconfirmed']);
    assert.deepEqual(check.asked, [{ kind: 'request', from: 'alice', text: 'task 9', at: '2026-01-01T12:00:09.000Z' }]);
    assert.equal(check.writeUp, `# T9: task 9

**Ready, with ${found.toCheck.length} things to check yourself.**

total() subtracts now.

## What was asked

alice:

> task 9

- P1: total() subtracts. _(confirmed by the reviewer reading the code)_
- P2: It is covered by a test. _(the reviewer could not confirm it)_

## Check yourself

${found.toCheck.map((item) => `- ${item}`).join('\n')}

## Established

${found.established.map((item) => `- ${item}`).join('\n')}

## Record

1 turn, 9s, 0 tokens, opus
`);

    // Work that stands still says why, with what its last check found and what went wrong in its last turn.
    const blocked = await one('T3');
    assert.deepEqual([blocked.standing, blocked.verdict, blocked.need.text, blocked.summary], ['not-ready', 'Not ready: blocked.', 'blocked it is', undefined]);
    assert.deepEqual([blocked.proof.pass, blocked.points[0].evidence, blocked.established, blocked.toCheck], [false, 'unmet', [], []]);
    assert.deepEqual(blocked.story.at(-1).trouble.map((trouble: { kind: string }) => trouble.kind), ['sent-back']);
    assert.match(blocked.writeUp, /## What the last check found \(round 3\)\n\n- `npm test` failed\n- total\.js:2: It multiplies\.\n- P1 is not met: total\.js:2 still multiplies\.\n/);
    const failed = await one('T4');
    assert.deepEqual([failed.verdict, failed.proof, failed.story[0].trouble[0].kind], ['Not ready: failed.', undefined, 'error']);
    assert.match(failed.story[0].trouble[0].detail ?? failed.story[0].trouble[0].what, /529/);

    // While the work goes on, an earlier check judges nothing: the points wait, and the record says it was sent back.
    const working = await one('T6');
    assert.deepEqual([working.standing, working.verdict, working.proof, working.record.sentBack], ['working', 'Not ready yet: it is being worked on.', undefined, 1]);
    assert.deepEqual(working.points, [{ id: 'P1', text: 'total() subtracts.' }]);
    assert.deepEqual(working.story.map((turn: { steps: Array<{ title: string }> }) => turn.steps.map((step) => step.title)), [['The total multiplies. It should subtract.', 'The work did not pass, and was sent back'], ['Running the tests again.']]);
    assert.deepEqual(working.budget, { used: 0, limit: 1000 });

    assert.deepEqual([(await one('T8')).verdict, (await one('T7')).verdict, (await one('T1')).record.turns], ['Stopped before there was a result.', 'Not ready yet: it waits for an event, such as a CI result.', 0]);

    // A ticket from before the result was kept is read from its trace, and one with nothing proven says so.
    delete state.tickets.T5!.result;
    delete state.tickets.T9!.result;
    saveState(statePath(stateDir), state);
    assert.deepEqual([(await one('T5')).standing, (await one('T9')).standing], ['proven', 'check']);
    const queue = await (await ask('/api/overview')).json();
    assert.deepEqual(queue.decide.map((row: Record<string, unknown>) => [row.standing, row.toCheck]), [['proven', 0], ['check', found.toCheck.length]]);
    new Trace(stateDir).write('T2', { kind: 'start', inputs: ['request'] });
    applyReport(state, 'T2', { kind: 'ready', summary: 'Nothing needed changing.', at: new Date().toISOString() });
    saveState(statePath(stateDir), state);
    const bare = await one('T2');
    assert.deepEqual([bare.standing, bare.verdict, bare.local], ['unproven', 'Ready, but stoXastic proved nothing about it.', false]);
  } finally {
    await panel.close();
  }
});

test('the page is told what is new as it happens, and only that', async () => {
  const { stateDir, panel, ask } = await open();
  try {
    const trace = new Trace(stateDir);
    // Asked again with nothing new, it says only that.
    const first = await ask('/api/tickets/T6');
    const again = (etag: string) => fetch(first.url, { headers: { authorization: `Bearer ${new URL(panel.url).hash.slice(1)}`, 'if-none-match': etag } });
    assert.equal((await again(first.headers.get('etag')!)).status, 304);
    trace.write('T6', { kind: 'tool', id: 'b', name: 'Bash', input: 'npm test', ok: true, ms: 900 });
    trace.write('T6', { kind: 'say', text: 'Found it.' });
    assert.equal((await again(first.headers.get('etag')!)).status, 200);

    const unlock = lock(stateDir);
    const live = await (await ask('/api/overview')).json();
    assert.equal(live.coming[0].now.doing, 'Found it.', 'what it is doing shows in the list');
    trace.write('T6', { kind: 'tool', name: 'Read', input: 'a.ts', ok: true, ms: 1, spent: 700 });
    const counted = await (await ask('/api/overview')).json();
    assert.deepEqual([counted.coming[0].tokens, counted.today.used], [700, 700], 'tokens count while the turn runs');
    assert.equal((await (await ask('/api/tickets/T6')).json()).budget.used, 700);
    unlock();

    // A state file that cannot be read is said, and does not bring the panel down.
    writeFileSync(statePath(stateDir), '{"version": 2, "tick');
    assert.equal((await ask('/api/overview')).status, 500);
    assert.equal((await ask('/', {}, '')).status, 200);
  } finally {
    await panel.close();
  }
});

test('a change is read in three parts, with what was found and flagged in it', async () => {
  const { stateDir, panel, ask } = await open();
  try {
    assert.deepEqual(await (await ask('/api/tickets/T7/change')).json(), { diff: '', parts: {}, hashes: {}, viewed: [], findings: [], flags: [] });
    const change = await (await ask('/api/tickets/T9/change')).json();
    assert.equal(change.diff, DIFF);
    assert.deepEqual(change.parts, { 'total.js': 'source', 'test/total.test.js': 'tests', 'package.json': 'checks' });
    assert.deepEqual([change.findings.map((found: { what: string }) => found.what), change.flags.map((flag: { id: string; asked?: boolean }) => [flag.id, flag.asked])], [['Order matters here.'], [['F1', true], ['F2', undefined]]]);

    // Where the survey said the tests are, they are told apart by that too.
    mkdirSync(join(stateDir, 'knowledge'), { recursive: true });
    writeFileSync(join(stateDir, 'knowledge', 'repo.json'), JSON.stringify({ tests: ['total.js'] }));
    assert.equal((await (await ask('/api/tickets/T9/change')).json()).parts['total.js'], 'tests');
  } finally {
    await panel.close();
  }
});

test('finished work with no pull request waits for a decision until a person says it is taken', async () => {
  const { stateDir, panel, ask } = await open();
  try {
    const before = readFileSync(statePath(stateDir), 'utf8');
    const decide = async () => (await (await ask('/api/overview')).json()).decide.map((row: { id: string }) => row.id);
    assert.equal((await ask('/api/tickets/T9/decided')).status, 405, 'looking at it decides nothing');
    assert.equal((await ask('/api/tickets/T5/decided', { method: 'POST' })).status, 409, 'a pull request says for itself when it is decided');
    assert.equal((await ask('/api/tickets/T6/decided', { method: 'POST' })).status, 409);

    assert.deepEqual(await (await ask('/api/tickets/T9/decided', { method: 'POST' })).json(), { decided: true });
    assert.deepEqual(await decide(), ['T5']);
    const all = await (await ask('/api/overview')).json();
    assert.deepEqual(all.earlier.map((row: { id: string }) => row.id), ['T9', 'T8']);
    assert.equal((await (await ask('/api/tickets/T9')).json()).decided, true);

    // It is the panel's own note. The state stoXastic works from is never written.
    assert.equal(readFileSync(join(stateDir, 'panel.json'), 'utf8'), '{"decided":["T9"]}');
    assert.equal(readFileSync(statePath(stateDir), 'utf8'), before);

    await ask('/api/tickets/T9/undecided', { method: 'POST' });
    assert.deepEqual(await decide(), ['T5', 'T9']);
    writeFileSync(join(stateDir, 'panel.json'), 'not json');
    assert.deepEqual(await decide(), ['T5', 'T9'], 'a note that cannot be read is no note');
  } finally {
    await panel.close();
  }
});

test('a file a person has looked at stays marked until its change changes', async () => {
  const { stateDir, panel, ask } = await open();
  const change = async (from = ask) => (await from('/api/tickets/T9/change')).json();
  const post = async (path: string) => (await ask(path, { method: 'POST' })).status;
  try {
    const { hashes, viewed } = await change();
    assert.deepEqual([Object.keys(hashes).sort(), viewed], [['package.json', 'test/total.test.js', 'total.js'], []]);
    for (const hash of Object.values(hashes)) assert.match(hash as string, /^[0-9a-f]{16}$/);
    assert.equal(new Set(Object.values(hashes)).size, 3, 'each file has a name of its own');

    assert.equal((await ask(`/api/tickets/T9/viewed/${hashes['total.js']}`)).status, 405, 'looking at the address marks nothing');
    assert.equal(await post('/api/tickets/T9/viewed/0123456789abcdef'), 409, 'only a file of the change as it is now can be marked');
    assert.equal(await post('/api/tickets/T9/viewed'), 404);
    assert.equal(await post('/api/tickets/T9/viewed/..%2f..%2fstate'), 404);
    assert.equal(await post(`/api/tickets/T9/decided/${hashes['total.js']}`), 404);

    assert.equal(await post(`/api/tickets/T9/viewed/${hashes['total.js']}`), 200);
    assert.equal(await post(`/api/tickets/T9/viewed/${hashes['package.json']}`), 200);
    assert.equal(await post(`/api/tickets/T9/viewed/${hashes['package.json']}`), 200, 'marking twice is marking once');
    assert.deepEqual((await change()).viewed, ['total.js', 'package.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(stateDir, 'panel.json'), 'utf8')), { decided: [], viewed: { T9: [hashes['total.js'], hashes['package.json']] } });
    assert.deepEqual((await (await ask('/api/tickets/T5/change')).json()).viewed, [], 'a mark belongs to one ticket, though another holds the same change');

    // The panel is started again, on another address. The marks are its own notes, so they are still there.
    const again = await openPanel({ stateDir, limits, app: builtApp() });
    try {
      const { origin, hash } = new URL(again.url);
      assert.deepEqual((await change((path) => fetch(`${origin}${path}`, { headers: { authorization: `Bearer ${hash.slice(1)}` } }))).viewed, ['total.js', 'package.json']);
    } finally {
      await again.close();
    }

    // The worker changes total.js once more. It has to be looked at again, and the file it left alone does not.
    saveChange(stateDir, 'T9', DIFF.replace('a - b; // <b>bold</b>', 'b - a;'));
    const after = await change();
    assert.notEqual(after.hashes['total.js'], hashes['total.js']);
    assert.deepEqual(after.viewed, ['package.json']);
    assert.equal(await post(`/api/tickets/T9/viewed/${hashes['total.js']}`), 409, 'a mark for the file as it was is refused');

    assert.equal(await post(`/api/tickets/T9/unviewed/${hashes['package.json']}`), 200);
    assert.deepEqual((await change()).viewed, []);
  } finally {
    await panel.close();
  }
});

test('how a person likes the page is kept by the panel, and only what is on its own list', async () => {
  const { stateDir, panel, ask } = await open();
  const settings = async () => (await (await ask('/api/overview')).json()).settings;
  const page = async (path = '/') => (await ask(path, {}, '')).text();
  const post = async (path: string) => (await ask(path, { method: 'POST' })).status;
  try {
    assert.deepEqual(await settings(), { theme: 'system', density: 'comfortable', diff: 'unified' });
    // The page says it before any script runs, so it is never drawn one way and then another.
    assert.ok((await page()).startsWith('<!doctype html><html data-theme="system" data-density="comfortable" lang="en">'));

    assert.equal((await ask('/api/settings/theme/dimmed')).status, 405, 'looking at the address changes nothing');
    assert.deepEqual(await (await ask('/api/settings/theme/dimmed', { method: 'POST' })).json(), { theme: 'dimmed' });
    assert.equal(await post('/api/settings/diff/split'), 200);
    assert.deepEqual(await settings(), { theme: 'dimmed', density: 'comfortable', diff: 'split' });
    for (const path of ['/', '/t/T9', '/index.html']) assert.ok((await page(path)).startsWith('<!doctype html><html data-theme="dimmed" data-density="comfortable" lang="en">'), path);
    assert.deepEqual(JSON.parse(readFileSync(join(stateDir, 'panel.json'), 'utf8')), { decided: [], settings: { theme: 'dimmed', diff: 'split' } }, 'only what differs from how the page starts is written');

    const kept = readFileSync(join(stateDir, 'panel.json'), 'utf8');
    for (const path of ['/api/settings/theme/pink', '/api/settings/colour/dark', '/api/settings/theme/dark%22%3E%3Cscript%3E', '/api/settings/theme/DARK', '/api/settings/__proto__/dark', '/api/settings/constructor/name', '/api/settings/theme', '/api/settings/theme/dark/extra']) {
      assert.equal(await post(path), 404, path);
    }
    assert.equal(readFileSync(join(stateDir, 'panel.json'), 'utf8'), kept, 'what is refused is not written');

    // A note somebody wrote by hand is believed only as far as the list goes, so nothing in it reaches the page as markup.
    writeFileSync(join(stateDir, 'panel.json'), JSON.stringify({ decided: [], settings: { theme: '"><script>alert(1)</script>', density: 'compact', diff: 7, more: 'x' } }));
    assert.deepEqual(await settings(), { theme: 'system', density: 'compact', diff: 'unified' });
    const html = await page();
    assert.ok(html.startsWith('<!doctype html><html data-theme="system" data-density="compact" lang="en">'));
    assert.doesNotMatch(html, /alert/);
  } finally {
    await panel.close();
  }
});

test('a panel that was never built says how to build it', async () => {
  await assert.rejects(openPanel({ stateDir: tmpdir(), limits, app: join(tmpdir(), 'no-such-app') }), /npm run build:panel/);
});

test('a ticket is looked up by its id, never by a path', async () => {
  const { panel, ask } = await open();
  try {
    for (const path of ['/api/tickets/T99', '/api/tickets/..%2Fstate', '/api/tickets/__proto__', '/api/tickets/T1%2F..%2FT2', '/api/tickets/%', '/api/tickets/T1/changes', '/api/stats', '/api/nothing', '/state.json', '/panel.json', '/notes.txt', '/assets/..%2Findex.html', '/t/T1/nothing', '/t/T6/changes', '/insights']) {
      assert.equal((await ask(path)).status, 404, path);
    }
  } finally {
    await panel.close();
  }
});

test('a stop from the panel goes the way of stoxastic stop, and ended work has nothing to stop', async () => {
  const { stateDir, panel, ask } = await open();
  try {
    const before = readFileSync(statePath(stateDir), 'utf8');
    assert.equal((await ask('/api/tickets/T6/stop')).status, 405, 'looking at it stops nothing');
    assert.equal((await ask('/api/tickets/T8/stop', { method: 'POST' })).status, 409);
    assert.equal(existsSync(join(stateDir, 'commands.jsonl')), false);

    const stopped = await ask('/api/tickets/T6/stop', { method: 'POST' });
    assert.equal(stopped.status, 202);
    assert.deepEqual(await stopped.json(), { running: false }, 'it says when nothing is there to act on it yet');
    assert.equal(readFileSync(join(stateDir, 'commands.jsonl'), 'utf8'), '{"stop":"T6"}\n');
    assert.equal(readFileSync(statePath(stateDir), 'utf8'), before, 'the panel never writes the state');
  } finally {
    await panel.close();
  }
});

test('a person is sent to where a reply is read', () => {
  const ticket = (source: string, thread: string) => ({ source, threads: [thread] }) as Ticket;
  assert.deepEqual(replyTo(ticket('github', 'acme/app#7')), { url: 'https://github.com/acme/app/issues/7' });
  assert.deepEqual(replyTo(ticket('local', 'local/ab12')), { command: 'stoxastic ask --thread local/ab12 "your reply"' });
  assert.deepEqual(replyTo(ticket('local', "it's; here")), { command: `stoxastic ask --thread 'it'\\''s; here' "your reply"` });
});

test('one stoXastic works a state directory, and one that died does not count', () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'stoxastic-lock-'));
  assert.equal(runningPid(stateDir), undefined);
  const unlock = lock(stateDir);
  assert.equal(runningPid(stateDir), process.pid);
  assert.throws(() => lock(stateDir), /already running here/);
  unlock();
  assert.equal(runningPid(stateDir), undefined);
  for (const left of ['', '0', 'nonsense', '99999999']) {
    writeFileSync(join(stateDir, 'runtime.pid'), left);
    assert.equal(runningPid(stateDir), undefined, JSON.stringify(left));
  }
});
