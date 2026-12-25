import type { Usage } from '../core/model.ts';
import type { ChatEvent, ChatUsage } from './chat.ts';

/** What one model response says it used. A later count fills in or corrects an earlier one. */
interface Counts {
  input: number;
  output: number;
}

const of = (usage: ChatUsage | undefined): Counts => ({
  input: usage?.prompt_tokens ?? 0,
  output: usage?.completion_tokens ?? 0,
});

/**
 * Counts a turn's tokens while it runs, from Chat Completions stream events.
 * The session's own total only arrives when a turn ends, which is too late for
 * a limit and never comes for a turn that is cut short.
 */
export class Meter {
  private responses = new Map<string, Counts>();

  /**
   * Take in one event from the stream. Returns true when a response's count
   * became final, which is when a limit should look.
   */
  read(event: ChatEvent): boolean {
    if (event.type === 'start') {
      this.responses.set(event.id, of(event.usage));
      return false;
    }
    if (event.type !== 'usage') return false;
    const previous = this.responses.get(event.id) ?? { input: 0, output: 0 };
    const next = of(event.usage);
    this.responses.set(event.id, {
      input: next.input || previous.input,
      output: next.output || previous.output,
    });
    return event.done;
  }

  total(): Usage {
    const usage = { input: 0, output: 0 };
    for (const counts of this.responses.values()) {
      usage.input += counts.input;
      usage.output += counts.output;
    }
    return usage;
  }
}
