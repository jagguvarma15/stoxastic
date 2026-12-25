import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatMessage } from './chat.ts';

export interface Session {
  id: string;
  route: string;
  messages: ChatMessage[];
}

const pathOf = (stateDir: string, id: string) => join(stateDir, 'sessions', `${id}.json`);

export function loadSession(stateDir: string, id: string): Session | undefined {
  const path = pathOf(stateDir, id);
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Session;
  } catch {
    return undefined;
  }
}

export function saveSession(stateDir: string, session: Session): void {
  mkdirSync(join(stateDir, 'sessions'), { recursive: true });
  writeFileSync(pathOf(stateDir, session.id), `${JSON.stringify(session)}\n`);
}

/** A rough count, about four characters a token. */
export function estimateTokens(messages: ChatMessage[]): number {
  return Math.ceil(JSON.stringify(messages).length / 4);
}

/**
 * Shrink a conversation so it fits the model's window. Tool results lose their
 * middles first; then older turns are dropped, keeping the system prompt and
 * the latest messages.
 */
export function compact(messages: ChatMessage[], window: number): ChatMessage[] {
  if (estimateTokens(messages) <= window) return messages;
  const trimmed = messages.map((message) => {
    if (message.role !== 'tool' || typeof message.content !== 'string' || message.content.length <= 800) return message;
    return { ...message, content: `${message.content.slice(0, 400)}\n…\n${message.content.slice(-400)}` };
  });
  if (estimateTokens(trimmed) <= window) return trimmed;
  const system = trimmed.filter((message) => message.role === 'system');
  const rest = trimmed.filter((message) => message.role !== 'system');
  while (rest.length > 4 && estimateTokens([...system, ...rest]) > window) rest.shift();
  const kept = [...system, ...rest];
  if (estimateTokens(kept) > window) throw new Error(`the conversation exceeded the model's context window of ${window} tokens`);
  return kept;
}
