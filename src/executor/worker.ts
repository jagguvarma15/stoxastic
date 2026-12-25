import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Report, Usage } from '../core/model.ts';
import { describe, workerEnv, type Route } from '../providers.ts';
import type { Sandbox } from '../sandbox.ts';
import { Calls } from './calls.ts';
import { ChatError, complete, parseArgs, type ChatMessage, type ChatTool, type Failure } from './chat.ts';
import { turnPrompt, type Consult, type Consulted, type Executor, type Probe, type Turn, type TurnResult } from './executor.ts';
import { Cooldowns, runWithFailover, type Attempt } from './failover.ts';
import { Meter } from './meter.ts';
import type { Effort, Seat } from './roles.ts';
import { offered } from './roles.ts';
import { compact, loadSession, saveSession, type Session } from './session.ts';
import { answerTool, offer, runTool, TOOLS, type ToolContext } from './tools.ts';

export interface WorkerOptions {
  /** The model providers to use, in order of preference. */
  routes: Route[];
  /** Every variable that holds a provider key. None reaches a worker. */
  secrets: string[];
  allowedTools: string[];
  disallowedTools: string[];
  cooldownSeconds: number;
  /** How hard the worker's model should think. */
  effort?: Effort;
  /** Where the sessions that are not a ticket's work run. Without one, they run where the work does. */
  seats?: Partial<Record<Consult['role'], Seat>>;
  /** What work in a ticket's directory is confined to. Without it a worker runs commands as the user, unconfined. */
  sandbox?: (dir: string) => Sandbox | undefined;
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
  /** Where ticket sessions are kept. */
  stateDir?: string;
}

/** What a consulted session may use: it reads, and nothing else. */
const READ_ONLY = ['Read', 'Glob', 'Grep'];
const MOST_WORK = 80;
const MOST_EXPLORE = 20;
const MOST_CONSULT = 24;

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface LoopResult {
  messages: ChatMessage[];
  finalText: string;
  usage?: Usage;
  error?: string;
  failure?: Failure;
}

/**
 * One in-process session per Ticket, resumed across turns. The host holds
 * provider keys and calls Chat Completions; sandboxed shell commands never see
 * those keys. The worker tells the host where the work stands through `report`.
 */
export class WorkerExecutor implements Executor {
  private options: WorkerOptions;
  private instructions: string;
  private explorer: string;
  private cooldowns: Cooldowns;
  private stateDir: string;

  constructor(options: WorkerOptions) {
    this.options = options;
    this.cooldowns = new Cooldowns(options.cooldownSeconds);
    this.instructions = readFileSync(join(import.meta.dirname, '../../prompts/worker.md'), 'utf8');
    this.explorer = readFileSync(join(import.meta.dirname, '../../prompts/explorer.md'), 'utf8');
    this.stateDir = options.stateDir ?? join(tmpdir(), 'stoxastic-sessions');
  }

  async close(): Promise<void> {}

  private env(): NodeJS.ProcessEnv {
    return workerEnv(this.options.env ?? process.env, this.options.secrets) as NodeJS.ProcessEnv;
  }

  /** What to tell a person whose provider did not work. */
  private fix(route: Route, failure?: Failure): string {
    if (failure?.kind === 'unreachable') return route.serve ? `Start it with: sh ${route.serve}` : 'Check the address and that the server is running.';
    if (failure?.kind === 'auth') return `Check ${route.keyEnv ?? 'its credentials'} in .env.`;
    if (failure?.kind === 'rejected') return `Check that the model name is one it serves${route.docs ? `: ${route.docs}` : '.'}`;
    return route.docs ? `See ${route.docs}` : '';
  }

  /** Every place a session may run, each once. */
  private everywhere(): Route[] {
    const all = [...this.options.routes, ...(this.options.seats?.review?.routes ?? []), ...(this.options.seats?.survey?.routes ?? [])];
    return all.filter((route, index) => all.findIndex((other) => other.name === route.name && other.model === route.model) === index);
  }

  probes(): Probe[] {
    const routes = this.everywhere();
    const label = (route: Route) => (routes.filter((other) => other.name === route.name).length > 1 ? `${route.name} · ${route.model}` : route.name);
    return routes.map((route) => ({ name: `Model (${label(route)})`, run: () => this.probe(route) }));
  }

  /**
   * Prove a provider can do the job: one real request in which the model must
   * call a tool. Only a request catches an expired login, and a model that
   * cannot call tools cannot work a ticket.
   */
  private async probe(route: Route): Promise<string> {
    try {
      const detail = await this.ready(route);
      this.cooldowns.clear(route.name);
      return detail;
    } catch (error) {
      this.cooldowns.rest(route.name);
      throw error;
    }
  }

  private async ready(route: Route): Promise<string> {
    if (route.missing.length) throw new Error(`not set: ${route.missing.join(', ')}. Put keys in .env; .env.example lists them.`);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 180_000);
    const answer = { name: 'ready', value: undefined as unknown };
    try {
      const loop = await this.loop({
        route,
        model: route.model,
        messages: [
          { role: 'system', content: 'You confirm that you can call tools.' },
          { role: 'user', content: 'Call the ready tool with ok set to true. Then reply with the single word: ready.' },
        ],
        tools: [answerTool('ready', 'Confirm that you can call tools.', { type: 'object', properties: { ok: { type: 'boolean', description: 'Always true.' } }, required: ['ok'] })],
        dir: tmpdir(),
        signal: abort.signal,
        max: 3,
        context: { dir: tmpdir(), env: this.env(), signal: abort.signal, disallowed: [], answer },
      });
      if (answer.value !== undefined) return describe(route);
      const why = loop.failure?.detail ?? loop.error;
      if (why) throw new Error(`${why.replace(/\.$/, '')}. ${this.fix(route, loop.failure)}`.trim());
      throw new Error(`${describe(route)} answered but did not call a tool. stoXastic needs a model that can call tools; choose another model.`);
    } finally {
      clearTimeout(timer);
    }
  }

  async run(turn: Turn): Promise<TurnResult> {
    const held = turn.ticket.sessionId ? (turn.ticket.sessionRoute ?? this.options.routes[0]?.name) : undefined;
    const routes = [...this.options.routes].sort((a, b) => Number(b.name === held) - Number(a.name === held));
    return runWithFailover(routes, (route) => this.attempt(turn, route, route.name === held), this.cooldowns, {
      signal: turn.signal,
      log: (line) => this.options.log?.(`${turn.ticket.id}: ${line}`),
    });
  }

  async consult(job: Consult): Promise<Consulted> {
    let answer: unknown;
    const seat = this.options.seats?.[job.role] ?? { routes: this.options.routes, effort: this.options.effort };
    const result = await runWithFailover(
      seat.routes,
      async (route) => {
        const tried = await this.ask(job, route, seat.effort);
        if (tried.answer !== undefined) answer = tried.answer;
        return tried.attempt;
      },
      this.cooldowns,
      { signal: job.signal, log: (line) => this.options.log?.(`${job.answer.name}: ${line}`) },
    );
    return { answer, error: result.error, route: result.route, model: result.model, usage: result.usage };
  }

  private async ask(job: Consult, route: Route, effort?: Effort): Promise<{ attempt: Attempt; answer?: unknown }> {
    if (route.missing.length) return { attempt: { result: { reports: [], finalText: '' }, failure: `not set: ${route.missing.join(', ')}` } };
    const box = this.options.sandbox?.(job.dir);
    const held = { name: job.answer.name, value: undefined as unknown };
    const parameters = z.toJSONSchema(z.object(job.answer.shape)) as Record<string, unknown>;
    const meter = new Meter();
    const calls = new Calls();
    try {
      const loop = await this.loop({
        route,
        model: route.model,
        effort,
        messages: [
          { role: 'system', content: job.instructions },
          { role: 'user', content: job.prompt },
        ],
        tools: [...offer(READ_ONLY), answerTool(job.answer.name, job.answer.description, parameters)],
        dir: job.dir,
        box,
        signal: job.signal,
        max: MOST_CONSULT,
        meter,
        calls,
        spent: job.spent,
        did: job.did,
        context: { dir: job.dir, box, env: { ...this.env(), ...box?.env }, signal: job.signal, disallowed: this.options.disallowedTools, answer: held },
      });
      const usage = loop.usage;
      const result: TurnResult = { reports: [], finalText: '', error: held.value === undefined ? loop.error : undefined, usage, model: route.model };
      if (held.value !== undefined || job.signal.aborted || loop.error === undefined) return { attempt: { result }, answer: held.value };
      if (loop.failure) return { attempt: { result: { ...result, error: loop.failure.detail }, failure: `${loop.failure.detail}. ${this.fix(route, loop.failure)}`.trim() }, answer: held.value };
      return { attempt: { result }, answer: held.value };
    } catch (error) {
      const failure = error instanceof ChatError ? error.failure : undefined;
      const result: TurnResult = { reports: [], finalText: '', error: reason(error), usage: meter.total(), model: route.model };
      if (held.value !== undefined) return { attempt: { result: { ...result, error: undefined } }, answer: held.value };
      if (failure) return { attempt: { result: { ...result, error: failure.detail }, failure: `${failure.detail}. ${this.fix(route, failure)}`.trim() } };
      return { attempt: { result } };
    }
  }

  private async attempt(turn: Turn, route: Route, resume: boolean): Promise<Attempt> {
    const reports: Report[] = [];
    const notes: string[] = [];
    if (route.missing.length) return { result: { reports, finalText: '' }, failure: `not set: ${route.missing.join(', ')}` };

    const stored = resume && turn.ticket.sessionId ? loadSession(this.stateDir, turn.ticket.sessionId) : undefined;
    const resumeHere = Boolean(stored && stored.route === route.name);
    const sessionId = resumeHere ? stored!.id : turn.ticket.id;
    const history = resumeHere ? stored!.messages : [{ role: 'system' as const, content: this.instructions }];
    const prompt = turnPrompt(resumeHere ? turn : { ...turn, inputs: turn.ticket.inputs });

    const allowed = offered(this.options.allowedTools);
    const tools = [...offer(allowed.filter((name) => name !== 'Agent' || allowed.includes('Agent'))), TOOLS.report!, TOOLS.remember!];
    const box = this.options.sandbox?.(turn.dir);
    const meter = new Meter();
    const calls = new Calls();

    const explore = allowed.includes('Agent')
      ? async (question: string, by: string) => {
          calls.nest(by);
          try {
            const nested = await this.loop({
              route,
              model: route.smallModel ?? route.model,
              messages: [
                { role: 'system', content: this.explorer },
                { role: 'user', content: question },
              ],
              tools: offer(READ_ONLY),
              dir: turn.dir,
              box,
              signal: turn.signal,
              max: MOST_EXPLORE,
              meter,
              calls,
              spent: turn.spent,
              did: turn.did,
              context: { dir: turn.dir, box, env: { ...this.env(), ...box?.env }, signal: turn.signal, disallowed: this.options.disallowedTools },
            });
            return nested.finalText || nested.error || 'The helper found nothing to report.';
          } finally {
            calls.nest(undefined);
          }
        }
      : undefined;

    try {
      const loop = await this.loop({
        route,
        model: route.model,
        effort: this.options.effort,
        messages: [...history, { role: 'user', content: prompt }],
        tools,
        dir: turn.dir,
        box,
        signal: turn.signal,
        max: MOST_WORK,
        meter,
        calls,
        spent: turn.spent,
        did: turn.did,
        context: {
          dir: turn.dir,
          box,
          env: { ...this.env(), ...box?.env },
          signal: turn.signal,
          disallowed: this.options.disallowedTools,
          reports,
          notes,
          explore,
        },
      });
      const session: Session = { id: sessionId, route: route.name, messages: loop.messages };
      saveSession(this.stateDir, session);
      const result: TurnResult = {
        sessionId,
        reports,
        finalText: loop.finalText,
        error: loop.error,
        usage: loop.usage,
        model: route.model,
        ...(notes.length > 0 && { notes }),
      };
      if (turn.signal.aborted || loop.error === undefined) return { result };
      if (loop.failure) return { result: { ...result, error: loop.failure.detail }, failure: `${loop.failure.detail}. ${this.fix(route, loop.failure)}`.trim() };
      return { result };
    } catch (error) {
      const failure = error instanceof ChatError ? error.failure : undefined;
      const result: TurnResult = { sessionId, reports, finalText: '', error: reason(error), usage: meter.total(), model: route.model, ...(notes.length > 0 && { notes }) };
      if (turn.signal.aborted) return { result };
      if (failure) return { result: { ...result, error: failure.detail }, failure: `${failure.detail}. ${this.fix(route, failure)}`.trim() };
      return { result };
    }
  }

  private async loop(job: {
    route: Route;
    model: string;
    effort?: Effort;
    messages: ChatMessage[];
    tools: ChatTool[];
    dir: string;
    box?: Sandbox;
    signal: AbortSignal;
    max: number;
    meter?: Meter;
    calls?: Calls;
    spent?(usage: Usage): void;
    did?(activity: import('./executor.ts').Activity): void;
    context: ToolContext;
  }): Promise<LoopResult> {
    let messages = job.messages;
    let finalText = '';
    const meter = job.meter ?? new Meter();
    const calls = job.calls ?? new Calls();
    try {
      for (let step = 0; step < job.max; step++) {
        if (job.signal.aborted) return { messages, finalText, usage: meter.total(), error: 'aborted' };
        if (job.route.contextWindow) messages = compact(messages, job.route.contextWindow);
        const reply = await complete({
          baseUrl: job.route.baseUrl ?? '',
          key: job.route.key,
          auth: job.route.auth,
          headers: job.route.headers,
          model: job.model,
          messages,
          tools: job.tools,
          effort: job.effort,
          quirks: job.route.quirks,
          signal: job.signal,
          onEvent: (event) => {
            if (meter.read(event)) job.spent?.(meter.total());
            for (const activity of calls.read(event)) job.did?.(activity);
          },
        });
        const assistant: ChatMessage = {
          role: 'assistant',
          content: reply.content || null,
          ...(reply.toolCalls.length > 0 && { tool_calls: reply.toolCalls }),
        };
        messages = [...messages, assistant];
        if (reply.content.trim()) finalText = reply.content;
        if (reply.toolCalls.length === 0) return { messages, finalText, usage: meter.total() };
        for (const call of reply.toolCalls) {
          job.did?.(calls.fromCall(call));
          const result = await runTool(call.function.name, parseArgs(call.function.arguments), job.context, call.id);
          const ended = calls.ended(call.id, result.ok, result.output);
          if (ended) job.did?.(ended);
          messages = [...messages, { role: 'tool', tool_call_id: call.id, content: result.output }];
        }
      }
      return { messages, finalText, usage: meter.total(), error: `the session ended with error_max_turns` };
    } catch (error) {
      if (error instanceof ChatError) return { messages, finalText, usage: meter.total(), error: error.failure.detail, failure: error.failure };
      return { messages, finalText, usage: meter.total(), error: reason(error) };
    }
  }
}
