import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Report } from '../src/core/model.ts';
import type { TurnResult } from '../src/executor/executor.ts';
import { Cooldowns, runWithFailover, type Attempt } from '../src/executor/failover.ts';

const routes = [{ name: 'openrouter' }, { name: 'ollama' }, { name: 'vllm' }];
const done = (extra: Partial<TurnResult> = {}): TurnResult => ({ reports: [], finalText: 'done', ...extra });
const report: Report = { kind: 'ready', summary: 'done', at: 'now' };

/** Attempts scripted per provider, recording the order they were tried in. */
function scripted(script: Record<string, Attempt>) {
  const tried: string[] = [];
  const attempt = async (route: { name: string }): Promise<Attempt> => {
    tried.push(route.name);
    return script[route.name] ?? { result: done() };
  };
  return { tried, attempt };
}

test('the first provider that works serves the turn', async () => {
  const { tried, attempt } = scripted({});
  const result = await runWithFailover(routes, attempt, new Cooldowns(300));
  assert.deepEqual(tried, ['openrouter']);
  assert.equal(result.route, 'openrouter');
});

test('a provider failure moves the turn to the next provider, and says so', async () => {
  const { tried, attempt } = scripted({ openrouter: { result: done({ finalText: '', error: 'answered 401' }), failure: 'answered 401' } });
  const log: string[] = [];
  const result = await runWithFailover(routes, attempt, new Cooldowns(300), { log: (line) => log.push(line) });
  assert.deepEqual(tried, ['openrouter', 'ollama']);
  assert.equal(result.route, 'ollama');
  assert.equal(result.error, undefined);
  assert.deepEqual(log, ['openrouter could not serve the turn (answered 401); trying ollama']);
});

test('work that failed on its own merits is not tried again elsewhere', async () => {
  const { tried, attempt } = scripted({ openrouter: { result: done({ finalText: '', error: 'the session ended with error_max_turns' }) } });
  const result = await runWithFailover(routes, attempt, new Cooldowns(300));
  assert.deepEqual(tried, ['openrouter']);
  assert.equal(result.error, 'the session ended with error_max_turns');
});

test('a turn that already reported is kept, even if its provider then failed', async () => {
  const { tried, attempt } = scripted({ openrouter: { result: done({ reports: [report], sessionId: 's1' }), failure: 'answered 529' } });
  const result = await runWithFailover(routes, attempt, new Cooldowns(300));
  assert.deepEqual(tried, ['openrouter']);
  assert.deepEqual(result.reports, [report]);
  assert.equal(result.route, 'openrouter');
});

test('a provider that failed is passed over until its cooldown ends, then tried again', async () => {
  let now = 0;
  const cooldowns = new Cooldowns(300, () => now);
  const failing = scripted({ openrouter: { result: done(), failure: 'answered 401' } });
  await runWithFailover(routes, failing.attempt, cooldowns);
  assert.deepEqual(failing.tried, ['openrouter', 'ollama']);

  const during = scripted({});
  assert.equal((await runWithFailover(routes, during.attempt, cooldowns)).route, 'ollama');
  assert.deepEqual(during.tried, ['ollama']);

  now = 301_000;
  const after = scripted({});
  assert.equal((await runWithFailover(routes, after.attempt, cooldowns)).route, 'openrouter');
});

test('when every provider fails, the turn fails with each reason and keeps no session', async () => {
  const down = (why: string): Attempt => ({ result: done({ finalText: '', sessionId: 'half-made', error: why }), failure: why });
  const { tried, attempt } = scripted({ openrouter: down('answered 401'), ollama: down('answered 402'), vllm: down('could not be reached') });
  const cooldowns = new Cooldowns(300);
  const result = await runWithFailover(routes, attempt, cooldowns);
  assert.deepEqual(tried, ['openrouter', 'ollama', 'vllm']);
  assert.equal(result.error, 'no model provider could serve this turn. openrouter: answered 401; ollama: answered 402; vllm: could not be reached');
  assert.equal(result.sessionId, undefined);
  assert.equal(result.route, undefined);

  // With all of them resting, the next turn still tries rather than giving up.
  const next = scripted({});
  assert.equal((await runWithFailover(routes, next.attempt, cooldowns)).route, 'openrouter');
});

test('a single provider reports its own failure plainly', async () => {
  const { attempt } = scripted({ openrouter: { result: done({ finalText: '' }), failure: 'answered 401' } });
  assert.equal((await runWithFailover([{ name: 'openrouter' }], attempt, new Cooldowns(300))).error, 'openrouter: answered 401');
});

test('a stopped turn is not moved to another provider', async () => {
  const abort = new AbortController();
  const tried: string[] = [];
  const attempt = async (route: { name: string }): Promise<Attempt> => {
    tried.push(route.name);
    abort.abort();
    return { result: done({ finalText: '' }), failure: 'aborted' };
  };
  await runWithFailover(routes, attempt, new Cooldowns(300), { signal: abort.signal });
  assert.deepEqual(tried, ['openrouter']);
});
