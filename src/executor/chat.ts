import type { Effort } from './roles.ts';

/** Why a provider could not serve a request. */
export interface Failure {
  kind: 'auth' | 'quota' | 'unreachable' | 'server' | 'rejected';
  detail: string;
}

export class ChatError extends Error {
  readonly failure: Failure;
  constructor(failure: Failure) {
    super(failure.detail);
    this.failure = failure;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
}

/** One thing a Chat Completions stream said. */
export type ChatEvent =
  | { type: 'start'; id: string; usage?: ChatUsage }
  | { type: 'text'; id: string; text: string }
  | { type: 'tool'; id: string; call: ChatToolCall }
  | { type: 'usage'; id: string; usage: ChatUsage; done: boolean }
  | { type: 'done'; id: string; finish: string | null };

export interface ChatRequest {
  baseUrl: string;
  key?: string;
  auth?: 'bearer' | 'x-api-key';
  headers?: Record<string, string>;
  model: string;
  messages: ChatMessage[];
  tools?: ChatTool[];
  effort?: Effort;
  quirks?: { maxTokensField: 'max_tokens' | 'max_completion_tokens'; drop: string[] };
  signal?: AbortSignal;
  onEvent?(event: ChatEvent): void;
}

export interface ChatReply {
  id: string;
  content: string;
  toolCalls: ChatToolCall[];
  usage: ChatUsage;
  finish: string | null;
}

interface ToolDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

const reasoning = (effort: Effort): string => (effort === 'low' || effort === 'medium' ? effort : 'high');

function kindOf(status: number): Failure['kind'] {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402 || status === 429) return 'quota';
  if (status >= 500) return 'server';
  return 'rejected';
}

function messageOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    const message = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? parsed.message);
    if (message) return message;
  } catch {}
  return body.trim().slice(0, 500) || 'no details given';
}

function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause as { code?: string; message?: string; errors?: Array<{ code?: string; message?: string }> } | undefined;
  const detail = cause?.code ?? cause?.errors?.[0]?.code ?? cause?.message;
  return detail ? `${error.message} (${detail})` : error.message;
}

function headersOf(request: ChatRequest): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...request.headers };
  if (request.key) {
    if (request.auth === 'x-api-key') headers['x-api-key'] = request.key;
    else headers.authorization = `Bearer ${request.key}`;
  }
  return headers;
}

function bodyOf(request: ChatRequest, extras: { effort: boolean; usage: boolean }): Record<string, unknown> {
  const quirks = request.quirks ?? { maxTokensField: 'max_tokens' as const, drop: [] };
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
    stream: true,
  };
  if (extras.usage) body.stream_options = { include_usage: true };
  if (request.tools?.length) body.tools = request.tools;
  body[quirks.maxTokensField] = 8192;
  if (extras.effort && request.effort) body.reasoning_effort = reasoning(request.effort);
  for (const field of quirks.drop) delete body[field];
  return body;
}

async function* events(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    for (;;) {
      const end = /\r?\n\r?\n/.exec(buffer);
      if (!end) break;
      const block = buffer.slice(0, end.index);
      buffer = buffer.slice(end.index + end[0].length);
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) yield data;
    }
  }
  const last = buffer + decoder.decode();
  const data = last
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
    .join('\n');
  if (data) yield data;
}

async function readStream(reply: Response, request: ChatRequest): Promise<ChatReply> {
  const id = `chat_${Date.now().toString(36)}`;
  request.onEvent?.({ type: 'start', id });
  let content = '';
  let finish: string | null = null;
  let usage: ChatUsage = {};
  const calls = new Map<number, { id: string; name: string; arguments: string }>();

  const take = (chunk: {
    id?: string;
    choices?: Array<{ delta?: { content?: string | null; tool_calls?: ToolDelta[] }; finish_reason?: string | null; message?: { content?: string | null; tool_calls?: ChatToolCall[] } }>;
    usage?: ChatUsage | null;
    error?: { message?: string };
  }) => {
    if (chunk.error) throw new ChatError({ kind: 'server', detail: chunk.error.message ?? 'the model provider reported an error' });
    if (chunk.usage) {
      usage = chunk.usage;
      request.onEvent?.({ type: 'usage', id: chunk.id ?? id, usage, done: false });
    }
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finish = choice.finish_reason;
    const said = choice.delta?.content ?? choice.message?.content;
    if (said) {
      content += said;
      request.onEvent?.({ type: 'text', id: chunk.id ?? id, text: said });
    }
    for (const part of choice.delta?.tool_calls ?? []) {
      const at = part.index ?? 0;
      const call = calls.get(at) ?? { id: '', name: '', arguments: '' };
      if (part.id) call.id = part.id;
      if (part.function?.name) call.name = part.function.name;
      if (part.function?.arguments) call.arguments += part.function.arguments;
      calls.set(at, call);
    }
    for (const [index, part] of (choice.message?.tool_calls ?? []).entries()) {
      calls.set(index, { id: part.id, name: part.function.name, arguments: part.function.arguments });
    }
  };

  const type = reply.headers.get('content-type') ?? '';
  if (type.includes('text/event-stream') || type.includes('text/plain') || !reply.body) {
    for await (const data of events(reply.body ?? empty())) {
      if (data === '[DONE]') break;
      try {
        take(JSON.parse(data) as Parameters<typeof take>[0]);
      } catch (error) {
        if (error instanceof ChatError) throw error;
      }
    }
  } else {
    take((await reply.json()) as Parameters<typeof take>[0]);
  }

  const toolCalls = [...calls]
    .sort(([a], [b]) => a - b)
    .map(([, call], index) => ({
      id: call.id || `call_${index}`,
      type: 'function' as const,
      function: { name: call.name, arguments: call.arguments },
    }));
  for (const call of toolCalls) request.onEvent?.({ type: 'tool', id, call });
  request.onEvent?.({ type: 'usage', id, usage, done: true });
  request.onEvent?.({ type: 'done', id, finish });
  return { id, content, toolCalls, usage, finish };
}

async function* empty(): AsyncGenerator<Uint8Array> {}

async function post(request: ChatRequest, extras: { effort: boolean; usage: boolean }): Promise<Response> {
  const url = `${request.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  try {
    return await fetch(url, {
      method: 'POST',
      headers: headersOf(request),
      body: JSON.stringify(bodyOf(request, extras)),
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal?.aborted) throw error;
    throw new ChatError({ kind: 'unreachable', detail: `could not be reached at ${request.baseUrl}: ${reason(error)}` });
  }
}

/**
 * One Chat Completions request, streamed. Tool calls are assembled from the
 * fragments providers send, and usage is reported as it arrives.
 */
export async function complete(request: ChatRequest): Promise<ChatReply> {
  if (!request.baseUrl) throw new ChatError({ kind: 'rejected', detail: 'no address is set for this provider' });
  let extras = { effort: Boolean(request.effort), usage: true };
  let reply = await post(request, extras);
  if (!reply.ok) {
    const text = await reply.text();
    const lower = text.toLowerCase();
    if (reply.status === 400 && extras.effort && /reasoning_effort|unknown|unexpected|extra/.test(lower)) {
      extras = { ...extras, effort: false };
      reply = await post(request, extras);
    } else if (reply.status === 400 && extras.usage && /stream_options|include_usage/.test(lower)) {
      extras = { ...extras, usage: false };
      reply = await post(request, extras);
    } else {
      const detail = `${request.model} answered ${reply.status}: ${messageOf(text)}`;
      throw new ChatError({ kind: kindOf(reply.status), detail });
    }
    if (!reply.ok) {
      const again = await reply.text();
      throw new ChatError({ kind: kindOf(reply.status), detail: `${request.model} answered ${reply.status}: ${messageOf(again)}` });
    }
  }
  return readStream(reply, request);
}

export function parseArgs(raw: string): unknown {
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { _raw: raw };
  }
}
