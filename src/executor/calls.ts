import type { Activity, Calling } from './executor.ts';
import type { ChatEvent } from './chat.ts';
import { parseArgs } from './chat.ts';

/** The part of a tool's input a person reads first: the command, the file, the pattern. */
const TELLING = ['command', 'file_path', 'pattern', 'path', 'url', 'query', 'description', 'kind', 'prompt', 'summary', 'note'];

/** A tool call's input in one short line, for the trace. */
export function brief(input: unknown): string {
  const fields = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const telling = TELLING.map((name) => fields[name]).find((value) => typeof value === 'string');
  const text = typeof telling === 'string' ? telling : JSON.stringify(input ?? '');
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

/** The most of one message that is kept. A worker's running account is a sentence or two. */
const MOST_SAID = 2000;

/** The most of a failed call's output that is kept: its end, where a command says what went wrong. */
const MOST_PRINTED = 1500;

/**
 * Follows a Chat Completions stream and the tools it then runs, and returns
 * what the session did: what it said, each tool call as it begins, and each as
 * it finishes, with whether it worked and how long it took.
 */
export class Calls {
  private open = new Map<string, Calling & { at: number }>();
  private said = new Set<string>();
  private spoken = new Map<string, string>();
  private now: () => number;
  private by?: string;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Nested helper calls are marked with the call that sent the helper. */
  nest(by: string | undefined): void {
    this.by = by;
  }

  read(event: ChatEvent): Activity[] {
    if (event.type === 'text') {
      const text = `${this.spoken.get(event.id) ?? ''}${event.text}`;
      this.spoken.set(event.id, text);
      return [];
    }
    if (event.type === 'done') {
      const text = this.spoken.get(event.id)?.trim() ?? '';
      this.spoken.delete(event.id);
      if (!text || this.by) return [];
      const key = `${event.id}:${text}`;
      if (this.said.has(key)) return [];
      this.said.add(key);
      return [{ kind: 'say', text: text.length > MOST_SAID ? `${text.slice(0, MOST_SAID - 1)}…` : text }];
    }
    return [];
  }

  began(id: string, name: string, input: unknown): Activity {
    const call = { id, ...(this.by && { by: this.by }), name, input: brief(input) };
    this.open.set(id, { ...call, at: this.now() });
    return { kind: 'call', ...call };
  }

  ended(id: string, ok: boolean, output?: string): Activity | undefined {
    const started = this.open.get(id);
    if (!started) return undefined;
    this.open.delete(id);
    const { at, ...call } = started;
    const printed = !ok && output ? output.trim().slice(-MOST_PRINTED) : '';
    return { kind: 'tool', ...call, ok, ms: this.now() - at, ...(printed && { output: printed }) };
  }

  fromCall(call: { id: string; function: { name: string; arguments: string } }): Activity {
    return this.began(call.id, call.function.name, parseArgs(call.function.arguments));
  }
}
