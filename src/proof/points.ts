// What a request asks for, point by point. The worker is told the points
// before it starts, answers each when it says it is done, and the reviewer
// rules on each. A session that has seen none of the work writes them, so the
// worker does not set its own exam.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Consult, Consulted, Executor } from '../executor/executor.ts';

/** One thing the work must do or must not do. */
export interface Point {
  /** P1, P2. Kept when the point is reworded, so what was said about it still names it. */
  id: string;
  text: string;
  /** Set when a later message withdrew it. */
  dropped?: true;
}

const MOST = 12;

const given = z.object({
  id: z.string().optional().describe('For a point already on the list: its id, such as P2. Leave out for a new point.'),
  text: z.string().trim().min(1).max(400).describe('One thing the work must do or must not do, as a sentence that can be checked against the finished code.'),
});
const shape = { points: z.array(given).max(MOST).describe('Every point the request makes, each once, in the order the person made them.') };
const answer = z.object(shape);

const instructions = () => readFileSync(join(import.meta.dirname, '../../prompts/framer.md'), 'utf8');

/** The points that still stand. */
export const active = (points: Point[] = []): Point[] => points.filter((point) => !point.dropped);

/**
 * The list after a new answer. A point named by its id keeps it, a point the
 * answer leaves out is withdrawn, and a new one gets the next number. Nothing
 * is ever removed, so an id always names the same point.
 */
export function merge(existing: Point[], answered: Array<{ id?: string; text: string }>): Point[] {
  const kept = new Map(answered.filter((each) => each.id && existing.some((point) => point.id === each.id)).map((each) => [each.id!, each.text]));
  let next = Math.max(0, ...existing.map((point) => Number(point.id.slice(1)) || 0)) + 1;
  return [
    ...existing.map((point): Point => (kept.has(point.id) ? { id: point.id, text: kept.get(point.id)! } : { ...point, dropped: true })),
    ...answered.filter((each) => !each.id || !kept.has(each.id)).map((each): Point => ({ id: `P${next++}`, text: each.text })),
  ];
}

export function framePrompt(messages: Array<{ from: string; text: string }>, existing: Point[]): string {
  const said = messages.map((message) => `<message from="${message.from}">\n${message.text}\n</message>`).join('\n\n');
  const list = active(existing);
  const so = list.length ? `\n\n<points-so-far>\n${list.map((point) => `${point.id}: ${point.text}`).join('\n')}\n</points-so-far>\n\nThe last message is new. Give the list as it stands now.` : '';
  return `${said}${so}\n\nCall the points tool.`;
}

export interface Framed extends Omit<Consulted, 'answer'> {
  /** The whole list as it now stands. Absent when the session gave none that could be used; `error` then says why. */
  points?: Point[];
}

/** Have a fresh session say what the messages ask for, point by point. It never throws. */
export async function frame(executor: Executor, job: Pick<Consult, 'dir' | 'signal' | 'spent' | 'did'> & { messages: Array<{ from: string; text: string }>; points?: Point[] }): Promise<Framed> {
  if (!executor.consult) return { error: 'this executor cannot run a session to read the request' };
  const { messages, points = [], ...where } = job;
  const { answer: got, ...rest } = await executor
    .consult({ ...where, role: 'review', instructions: instructions(), prompt: framePrompt(messages, points), answer: { name: 'points', description: 'Give the points the request makes. Call this exactly once.', shape } })
    .catch((error): Consulted => ({ error: error instanceof Error ? error.message : String(error) }));
  if (got === undefined) return { ...rest, error: rest.error ?? 'the session ended without giving the points' };
  const parsed = answer.safeParse(got);
  if (!parsed.success) return { ...rest, error: 'the session gave points that could not be read' };
  return { ...rest, points: merge(points, parsed.data.points) };
}

/** The points as a worker is told them, at the start of each turn. */
export function pointFacts(points: Point[]): string[] {
  const list = active(points);
  if (list.length === 0) return [];
  return [
    `What this ticket asks for, point by point. This is what your work is judged against, by a reviewer who rules on each. When you report ready, say for each point how you met it and what shows it. If a point is wrong or cannot be met, say so in your report instead of working around it.\n${list.map((point) => `${point.id}: ${point.text}`).join('\n')}`,
  ];
}
