import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Ticket } from '../src/core/model.ts';
import { denied } from '../src/executor/tools.ts';
import { WorkerExecutor } from '../src/executor/worker.ts';
import { loadSession } from '../src/executor/session.ts';
import type { Route } from '../src/providers.ts';
import { workerEnv } from '../src/providers.ts';

type Script = Array<(body: { messages: Array<{ role: string; content?: string | null }> }) => object[]>;

async function serve(script: Script): Promise<{ url: string; bodies: unknown[]; close: () => Promise<void> }> {
  const bodies: unknown[] = [];
  let step = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk as Buffer));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages: Array<{ role: string; content?: string | null }> };
      bodies.push(body);
      const chunksOut = script[Math.min(step, script.length - 1)]!(body);
      step += 1;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const chunk of chunksOut) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
      response.write('data: [DONE]\n\n');
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    bodies,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

const route = (url: string, extra: Partial<Route> = {}): Route => ({
  name: 'ollama',
  title: 'Ollama',
  baseUrl: url,
  auth: 'bearer',
  model: 'coder',
  quirks: { maxTokensField: 'max_tokens', drop: [] },
  headers: {},
  keep: [],
  missing: [],
  ...extra,
});

const ticket = (extra: Partial<Ticket> = {}): Ticket =>
  ({
    id: 'T1',
    name: 't1',
    title: 'write a file',
    source: 'local',
    threads: ['local/abc'],
    branch: 'stoxastic/t1',
    prs: [],
    mandate: { policyVersion: '1', strength: 'explicit', source: 'local', actor: 'alice', triggerId: 'x', scope: 'write' },
    state: 'open',
    inputs: [{ id: 'i1', kind: 'request', from: 'alice', text: 'write hello.txt', at: 'now', delivered: false }],
    reports: [],
    ...extra,
  }) as Ticket;

const call = (name: string, args: object, id = 'c1') => [
  { choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }] },
];

test('Bash deny patterns catch force-push and leave ordinary commands alone', () => {
  const patterns = ['Bash(git push --force*)', 'Bash(git push -f*)', 'Bash(gh pr merge*)'];
  assert.equal(denied('git push --force origin HEAD', patterns), 'Bash(git push --force*)');
  assert.equal(denied('git push -f', patterns), 'Bash(git push -f*)');
  assert.equal(denied('gh pr merge 12', patterns), 'Bash(gh pr merge*)');
  assert.equal(denied('git push origin HEAD', patterns), undefined);
  assert.equal(denied('npm test', patterns), undefined);
});

test('the tool loop writes a file, reports, and keeps the session', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-worker-'));
  const stateDir = mkdtempSync(join(tmpdir(), 'stoxastic-state-'));
  const server = await serve([
    () => call('Write', { file_path: 'hello.txt', content: 'stoxastic' }),
    () => call('report', { kind: 'ready', summary: 'Wrote hello.txt.' }, 'c2'),
    () => [{ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] }],
  ]);
  try {
    const executor = new WorkerExecutor({
      routes: [route(server.url)],
      secrets: [],
      allowedTools: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'Agent'],
      disallowedTools: ['Bash(git push --force*)'],
      cooldownSeconds: 1,
      stateDir,
    });
    const result = await executor.run({
      ticket: ticket(),
      inputs: ticket().inputs,
      dir,
      signal: new AbortController().signal,
      facts: [],
    });
    assert.equal(result.error, undefined);
    assert.equal(readFileSync(join(dir, 'hello.txt'), 'utf8'), 'stoxastic');
    assert.equal(result.reports[0]?.kind, 'ready');
    assert.equal(result.sessionId, 'T1');
    const session = loadSession(stateDir, 'T1');
    assert.equal(session?.route, 'ollama');
    assert.ok((session?.messages.length ?? 0) > 2);
  } finally {
    await server.close();
  }
});

test('a later turn resumes the same session on the same provider', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-resume-'));
  const stateDir = mkdtempSync(join(tmpdir(), 'stoxastic-state-'));
  mkdirSync(join(stateDir, 'sessions'), { recursive: true });
  writeFileSync(
    join(stateDir, 'sessions', 'T1.json'),
    JSON.stringify({
      id: 'T1',
      route: 'ollama',
      messages: [
        { role: 'system', content: 'You are a worker.' },
        { role: 'user', content: 'first turn' },
        { role: 'assistant', content: 'working' },
      ],
    }),
  );
  const server = await serve([
    (body) => {
      assert.ok(body.messages.some((message) => message.content === 'first turn'), 'the earlier turn is still in the session');
      return call('report', { kind: 'waiting', summary: 'Need CI.' });
    },
    () => [{ choices: [{ delta: { content: 'Paused.' }, finish_reason: 'stop' }] }],
  ]);
  try {
    const executor = new WorkerExecutor({
      routes: [route(server.url)],
      secrets: [],
      allowedTools: ['Read', 'Bash'],
      disallowedTools: [],
      cooldownSeconds: 1,
      stateDir,
    });
    const held = ticket({ sessionId: 'T1', sessionRoute: 'ollama' });
    const result = await executor.run({
      ticket: held,
      inputs: [{ id: 'i2', kind: 'followup', from: 'alice', text: 'any news?', at: 'later', delivered: false }],
      dir,
      signal: new AbortController().signal,
      facts: [],
    });
    assert.equal(result.reports[0]?.kind, 'waiting');
    assert.equal(result.sessionId, 'T1');
  } finally {
    await server.close();
  }
});

test('a denied Bash command is refused, and a command environment has no provider key', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-deny-'));
  const stateDir = mkdtempSync(join(tmpdir(), 'stoxastic-state-'));
  const seen: string[] = [];
  const server = await serve([
    () => call('Bash', { command: 'git push --force origin HEAD' }),
    (body) => {
      const last = body.messages.at(-1);
      seen.push(String(last?.content ?? ''));
      return call('Bash', { command: 'printf %s "$OPENROUTER_API_KEY"' }, 'c2');
    },
    (body) => {
      const last = body.messages.at(-1);
      seen.push(String(last?.content ?? ''));
      return call('report', { kind: 'blocked', summary: 'Could not force-push.' }, 'c3');
    },
    () => [{ choices: [{ delta: { content: 'Stopped.' }, finish_reason: 'stop' }] }],
  ]);
  try {
    const executor = new WorkerExecutor({
      routes: [route(server.url)],
      secrets: ['OPENROUTER_API_KEY'],
      allowedTools: ['Bash'],
      disallowedTools: ['Bash(git push --force*)'],
      cooldownSeconds: 1,
      stateDir,
      env: { PATH: process.env.PATH, OPENROUTER_API_KEY: 'sk-or-secret', HOME: process.env.HOME },
    });
    const result = await executor.run({
      ticket: ticket(),
      inputs: ticket().inputs,
      dir,
      signal: new AbortController().signal,
      facts: [],
    });
    assert.match(seen[0] ?? '', /denied by Bash\(git push --force\*\)/);
    assert.equal(seen[1], '');
    assert.equal(result.reports[0]?.kind, 'blocked');
    assert.equal(workerEnv({ OPENROUTER_API_KEY: 'sk-or-secret', PATH: '/bin' }, ['OPENROUTER_API_KEY']).OPENROUTER_API_KEY, undefined);
  } finally {
    await server.close();
  }
});

test('consult stays read-only and answers through the named tool', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-consult-'));
  writeFileSync(join(dir, 'README.md'), 'hello');
  const server = await serve([
    () => call('Read', { file_path: 'README.md' }),
    () => call('verdict', { pass: true, summary: 'Fine.' }, 'c2'),
    () => [{ choices: [{ delta: { content: 'Answered.' }, finish_reason: 'stop' }] }],
  ]);
  try {
    const executor = new WorkerExecutor({
      routes: [route(server.url)],
      secrets: [],
      allowedTools: ['Read', 'Write', 'Bash'],
      disallowedTools: [],
      cooldownSeconds: 1,
    });
    const result = await executor.consult!({
      role: 'review',
      dir,
      instructions: 'Read and answer.',
      prompt: 'Review this.',
      answer: { name: 'verdict', description: 'Your verdict.', shape: { pass: (await import('zod')).z.boolean(), summary: (await import('zod')).z.string() } },
      signal: new AbortController().signal,
    });
    assert.deepEqual(result.answer, { pass: true, summary: 'Fine.' });
    const offered = (server.bodies[0] as { tools: Array<{ function: { name: string } }> }).tools.map((tool) => tool.function.name);
    assert.deepEqual(offered.sort(), ['Glob', 'Grep', 'Read', 'verdict']);
  } finally {
    await server.close();
  }
});
