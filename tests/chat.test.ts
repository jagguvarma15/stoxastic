import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import { ChatError, complete } from '../src/executor/chat.ts';

async function serve(handler: (request: IncomingMessage, response: ServerResponse, body: string) => void): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk as Buffer));
    request.on('end', () => handler(request, response, Buffer.concat(chunks).toString('utf8')));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

function sse(response: ServerResponse, chunks: object[]): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const chunk of chunks) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  response.write('data: [DONE]\n\n');
  response.end();
}

test('a streamed reply carries text, tool calls and usage', async () => {
  const seen: unknown[] = [];
  const server = await serve((request, response, body) => {
    assert.equal(request.url, '/v1/chat/completions');
    assert.equal(request.headers.authorization, 'Bearer sk-test');
    const asked = JSON.parse(body) as { stream: boolean; model: string };
    assert.equal(asked.stream, true);
    assert.equal(asked.model, 'coder');
    sse(response, [
      { id: 'r1', choices: [{ delta: { content: 'Looking.' } }] },
      { id: 'r1', choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'Read', arguments: '{"file_path":' } }] } }] },
      { id: 'r1', choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"a.ts"}' } }] }, finish_reason: 'tool_calls' }] },
      { id: 'r1', usage: { prompt_tokens: 11, completion_tokens: 4 } },
    ]);
  });
  try {
    const reply = await complete({
      baseUrl: server.url,
      key: 'sk-test',
      model: 'coder',
      messages: [{ role: 'user', content: 'hi' }],
      onEvent: (event) => seen.push(event.type),
    });
    assert.equal(reply.content, 'Looking.');
    assert.deepEqual(reply.toolCalls, [{ id: 'c1', type: 'function', function: { name: 'Read', arguments: '{"file_path":"a.ts"}' } }]);
    assert.deepEqual(reply.usage, { prompt_tokens: 11, completion_tokens: 4 });
    assert.ok(seen.includes('text') && seen.includes('tool') && seen.includes('usage'));
  } finally {
    await server.close();
  }
});

test('provider failures are mapped: auth, quota, server, unreachable', async () => {
  const refuse = async (status: number, kind: string) => {
    const server = await serve((_request, response) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: `nope ${status}` } }));
    });
    try {
      await assert.rejects(complete({ baseUrl: server.url, model: 'coder', messages: [{ role: 'user', content: 'hi' }] }), (error: unknown) => {
        assert.ok(error instanceof ChatError);
        assert.equal(error.failure.kind, kind);
        assert.match(error.failure.detail, new RegExp(`answered ${status}`));
        return true;
      });
    } finally {
      await server.close();
    }
  };
  await refuse(401, 'auth');
  await refuse(403, 'auth');
  await refuse(402, 'quota');
  await refuse(429, 'quota');
  await refuse(503, 'server');
  await assert.rejects(complete({ baseUrl: 'http://127.0.0.1:1/v1', model: 'coder', messages: [{ role: 'user', content: 'hi' }] }), (error: unknown) => {
    assert.ok(error instanceof ChatError);
    assert.equal(error.failure.kind, 'unreachable');
    return true;
  });
});

test('effort is sent as reasoning_effort, and dropped when the provider rejects it', async () => {
  const bodies: string[] = [];
  const server = await serve((_request, response, body) => {
    bodies.push(body);
    const asked = JSON.parse(body) as { reasoning_effort?: string };
    if (asked.reasoning_effort) {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'unknown field reasoning_effort' } }));
      return;
    }
    sse(response, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }]);
  });
  try {
    const reply = await complete({ baseUrl: server.url, model: 'coder', messages: [{ role: 'user', content: 'hi' }], effort: 'high' });
    assert.equal(reply.content, 'ok');
    assert.equal(bodies.length, 2);
    assert.match(bodies[0] ?? '', /"reasoning_effort":"high"/);
    assert.doesNotMatch(bodies[1] ?? '', /reasoning_effort/);
  } finally {
    await server.close();
  }
});
