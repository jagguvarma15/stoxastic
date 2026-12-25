import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { glob } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import type { Report } from '../core/model.ts';
import { ProcessError, run } from '../process.ts';
import { confined, type Sandbox } from '../sandbox.ts';
import type { ChatTool } from './chat.ts';
import { guard } from './guards.ts';

export interface ToolResult {
  ok: boolean;
  output: string;
}

export interface ToolContext {
  dir: string;
  box?: Sandbox;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  disallowed: string[];
  reports?: Report[];
  notes?: string[];
  answer?: { name: string; value?: unknown };
  explore?(prompt: string, by: string): Promise<string>;
}

const MOST_NOTES = 5;
const MOST_READ = 200_000;
const MOST_BASH = 80_000;

const schema = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'integer', description });
const bool = (description: string) => ({ type: 'boolean', description });

export const TOOLS: Record<string, ChatTool> = {
  Read: {
    type: 'function',
    function: {
      name: 'Read',
      description: 'Read a file. Paths are relative to the working directory unless they are absolute.',
      parameters: schema({ file_path: str('The file to read.'), offset: num('Line to start from, 1-based.'), limit: num('How many lines to read.') }, ['file_path']),
    },
  },
  Write: {
    type: 'function',
    function: {
      name: 'Write',
      description: 'Write a file, creating directories as needed. Overwrites the file if it exists.',
      parameters: schema({ file_path: str('The file to write.'), content: str('The full contents of the file.') }, ['file_path', 'content']),
    },
  },
  Edit: {
    type: 'function',
    function: {
      name: 'Edit',
      description: 'Replace text in a file. old_string must match exactly, including whitespace.',
      parameters: schema(
        {
          file_path: str('The file to edit.'),
          old_string: str('The text to replace.'),
          new_string: str('The text to put in its place.'),
          replace_all: bool('Replace every occurrence. Default false: old_string must be unique.'),
        },
        ['file_path', 'old_string', 'new_string'],
      ),
    },
  },
  Glob: {
    type: 'function',
    function: {
      name: 'Glob',
      description: 'Find files by glob pattern, such as **/*.ts.',
      parameters: schema({ pattern: str('The glob pattern.'), path: str('Directory to search. Defaults to the working directory.') }, ['pattern']),
    },
  },
  Grep: {
    type: 'function',
    function: {
      name: 'Grep',
      description: 'Search file contents with a regular expression.',
      parameters: schema(
        {
          pattern: str('The regular expression.'),
          path: str('File or directory to search. Defaults to the working directory.'),
          glob: str('Only search files matching this glob.'),
        },
        ['pattern'],
      ),
    },
  },
  Bash: {
    type: 'function',
    function: {
      name: 'Bash',
      description: 'Run a shell command in the working directory. Returns stdout and stderr.',
      parameters: schema({ command: str('The command to run.'), timeout: num('Seconds before the command is stopped. Default 120.') }, ['command']),
    },
  },
  Agent: {
    type: 'function',
    function: {
      name: 'Agent',
      description: 'Ask a read-only helper to find something in the repository. It reads and searches, then replies with conclusions and the places that prove them.',
      parameters: schema({ prompt: str('The question for the helper.'), description: str('A short name for the search.') }, ['prompt']),
    },
  },
  report: {
    type: 'function',
    function: {
      name: 'report',
      description: 'Tell the host where this ticket stands. Call it before ending every turn. Only ready, blocked, failed and a question reach the person who asked.',
      parameters: schema(
        {
          kind: {
            type: 'string',
            enum: ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'],
            description:
              'progress: internal note, work continues. waiting: paused for a person or an event; give a question if you need an answer. ready: the result is complete, checked and reviewable. blocked: cannot proceed until a person acts. failed: the work could not be done. dropped: nothing for a person to do.',
          },
          summary: str('What a person needs to know, in one to three plain sentences. No internal jargon.'),
          question: str('One concrete question a person must answer. Ask at most one.'),
          url: str('Where the result can be reviewed, such as a pull request URL. Omit if there is none.'),
          points: {
            type: 'array',
            description: 'With ready, when the ticket lists points: one entry for every point.',
            items: schema({ id: str('The point, such as P2.'), how: str('How you met it and what shows it: the test, by file and name, or the command you ran and what it printed.') }, ['id', 'how']),
          },
        },
        ['kind', 'summary'],
      ),
    },
  },
  remember: {
    type: 'function',
    function: {
      name: 'remember',
      description: 'Record one lesson about this repository that would have saved you time, for whoever works here next. Not about this ticket. It is used only after a person has merged the work it came from.',
      parameters: schema({ note: str('One or two sentences, true of the repository whatever the task: how something is built or tested, a trap, a convention that is not written down.') }, ['note']),
    },
  },
};

export function offer(names: string[]): ChatTool[] {
  return names.flatMap((name) => (TOOLS[name] ? [TOOLS[name]!] : []));
}

export function answerTool(name: string, description: string, parameters: Record<string, unknown>): ChatTool {
  return { type: 'function', function: { name, description, parameters } };
}

const field = (input: unknown, name: string): unknown => (typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[name] : undefined);
const text = (input: unknown, name: string): string => {
  const value = field(input, name);
  if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  return value;
};

const at = (dir: string, path: string) => (isAbsolute(path) ? path : resolve(dir, path));

/** True when a Bash command matches a disallowedTools pattern such as Bash(git push --force*). */
export function denied(command: string, patterns: string[]): string | undefined {
  for (const pattern of patterns) {
    const inner = /^Bash\((.*)\)$/.exec(pattern)?.[1];
    if (inner === undefined) {
      if (pattern === 'Bash') return pattern;
      continue;
    }
    const source = `^${inner.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`;
    if (new RegExp(source).test(command.trim()) || new RegExp(source.replace(/^\^/, '').replace(/\$$/, '')).test(command)) return pattern;
  }
  return undefined;
}

function clip(output: string, most: number): string {
  return output.length <= most ? output : `${output.slice(0, most)}\n… truncated`;
}

async function walkGrep(pattern: string, root: string, fileGlob?: string): Promise<string> {
  const re = new RegExp(pattern);
  const hits: string[] = [];
  const visit = (path: string) => {
    let stat;
    try {
      stat = statSync(path);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) {
        if (name === '.git' || name === 'node_modules') continue;
        visit(join(path, name));
      }
      return;
    }
    if (fileGlob) {
      const rel = relative(root, path);
      const source = `^${fileGlob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*')}$`;
      if (!new RegExp(source).test(rel) && !new RegExp(source).test(path)) return;
    }
    let body: string;
    try {
      body = readFileSync(path, 'utf8');
    } catch {
      return;
    }
    body.split('\n').forEach((line, index) => {
      if (re.test(line)) hits.push(`${path}:${index + 1}:${line}`);
    });
  };
  visit(root);
  return hits.slice(0, 200).join('\n') || 'No matches.';
}

async function bash(command: string, context: ToolContext, timeout: number): Promise<ToolResult> {
  const blocked = denied(command, context.disallowed);
  if (blocked) return { ok: false, output: `This command is denied by ${blocked}. Do not look for a way around it. If the work needs it, report blocked and name the command.` };
  try {
    if (context.box) {
      const output = await confined(command, context.box, { env: context.env, timeoutMs: timeout, signal: context.signal, tail: MOST_BASH });
      return { ok: true, output: clip(output, MOST_BASH) };
    }
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn('sh', ['-c', command], { cwd: context.dir, env: context.env, signal: context.signal, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
      child.stdout.on('data', (chunk) => (out += chunk));
      child.stderr.on('data', (chunk) => (err += chunk));
      child.on('error', reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        const printed = `${out}${err}`;
        if (code === 0) resolve(printed);
        else reject(new Error(printed.trim() || `exit ${code}`));
      });
    });
    return { ok: true, output: clip(output, MOST_BASH) };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}

export async function runTool(name: string, input: unknown, context: ToolContext, callId: string): Promise<ToolResult> {
  try {
    if (context.box) {
      const verdict = guard(name, input, context.box);
      if (!verdict.allow) return { ok: false, output: verdict.reason };
    }
    if (name === 'Read') {
      const path = at(context.dir, text(input, 'file_path'));
      const lines = readFileSync(path, 'utf8').split('\n');
      const offset = typeof field(input, 'offset') === 'number' ? Math.max(1, field(input, 'offset') as number) : 1;
      const limit = typeof field(input, 'limit') === 'number' ? (field(input, 'limit') as number) : lines.length;
      const slice = lines.slice(offset - 1, offset - 1 + limit);
      const body = slice.map((line, index) => `${String(offset + index).padStart(6, ' ')}\t${line}`).join('\n');
      return { ok: true, output: clip(body, MOST_READ) };
    }
    if (name === 'Write') {
      const path = at(context.dir, text(input, 'file_path'));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text(input, 'content'));
      return { ok: true, output: `Wrote ${path}` };
    }
    if (name === 'Edit') {
      const path = at(context.dir, text(input, 'file_path'));
      const old = text(input, 'old_string');
      const next = text(input, 'new_string');
      const body = readFileSync(path, 'utf8');
      const all = field(input, 'replace_all') === true;
      const count = body.split(old).length - 1;
      if (count === 0) return { ok: false, output: 'old_string was not found in the file.' };
      if (!all && count > 1) return { ok: false, output: `old_string appears ${count} times. Make it unique, or set replace_all.` };
      writeFileSync(path, all ? body.replaceAll(old, next) : body.replace(old, next));
      return { ok: true, output: `Edited ${path}` };
    }
    if (name === 'Glob') {
      const pattern = text(input, 'pattern');
      const root = typeof field(input, 'path') === 'string' ? at(context.dir, field(input, 'path') as string) : context.dir;
      const found: string[] = [];
      for await (const file of glob(pattern, { cwd: root })) found.push(file);
      return { ok: true, output: found.slice(0, 500).join('\n') || 'No files matched.' };
    }
    if (name === 'Grep') {
      const pattern = text(input, 'pattern');
      const root = typeof field(input, 'path') === 'string' ? at(context.dir, field(input, 'path') as string) : context.dir;
      const fileGlob = typeof field(input, 'glob') === 'string' ? (field(input, 'glob') as string) : undefined;
      try {
        const args = ['-n', '--no-heading', '--color', 'never', pattern, root];
        if (fileGlob) args.splice(0, 0, '--glob', fileGlob);
        const output = await run('rg', args, { timeoutMs: 30_000, tail: MOST_READ });
        return { ok: true, output: clip(output || 'No matches.', MOST_READ) };
      } catch (error) {
        if (error instanceof ProcessError && !error.detail) return { ok: true, output: 'No matches.' };
        if (error instanceof ProcessError) return { ok: false, output: error.detail };
        return { ok: true, output: clip(await walkGrep(pattern, root, fileGlob), MOST_READ) };
      }
    }
    if (name === 'Bash') {
      const timeout = typeof field(input, 'timeout') === 'number' ? Math.max(1, field(input, 'timeout') as number) * 1000 : 120_000;
      return bash(text(input, 'command'), context, timeout);
    }
    if (name === 'Agent') {
      if (!context.explore) return { ok: false, output: 'The explore helper is not available in this session.' };
      return { ok: true, output: await context.explore(text(input, 'prompt'), callId) };
    }
    if (name === 'report') {
      const kind = text(input, 'kind') as Report['kind'];
      const summary = text(input, 'summary');
      const points = field(input, 'points');
      const report: Report = {
        kind,
        summary,
        at: new Date().toISOString(),
        ...(typeof field(input, 'question') === 'string' && { question: field(input, 'question') as string }),
        ...(typeof field(input, 'url') === 'string' && { url: field(input, 'url') as string }),
        ...(Array.isArray(points) && points.length > 0 && { answers: points as Report['answers'] }),
      };
      context.reports?.push(report);
      return { ok: true, output: 'Recorded.' };
    }
    if (name === 'remember') {
      const notes = context.notes;
      if (notes && notes.length < MOST_NOTES) notes.push(text(input, 'note').slice(0, 400));
      return { ok: true, output: notes && notes.length < MOST_NOTES ? 'Noted.' : 'Noted. That is the most one turn may record.' };
    }
    if (context.answer && name === context.answer.name) {
      context.answer.value ??= input;
      return { ok: true, output: 'Recorded. End your turn now.' };
    }
    if (name === 'ready') {
      context.answer && (context.answer.value = input);
      return { ok: true, output: 'Ready.' };
    }
    return { ok: false, output: `Unknown tool ${name}.` };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
