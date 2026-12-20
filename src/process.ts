import { spawn } from 'node:child_process';

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdin?: string;
  timeoutMs?: number;
  /** How much of a failing program's output to keep. 500 characters unless set. */
  tail?: number;
  /** Aborting it stops the program. */
  signal?: AbortSignal;
}

export class ProcessError extends Error {
  /** The end of what the program wrote to stderr, or to stdout when stderr is empty. */
  readonly detail: string;
  constructor(command: string, detail: string) {
    super(`${command} failed: ${detail}`);
    this.detail = detail;
  }
}

/**
 * Run a program with an argument vector and return its standard output.
 * Nothing passes through a shell, so no argument is ever interpreted as one.
 */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, timeout: options.timeoutMs, signal: options.signal, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve(out);
      const detail = (err.trim() || out.trim()).slice(-(options.tail ?? 500));
      reject(new ProcessError([command, ...args.slice(0, 2)].join(' '), detail));
    });
    // A program may exit without reading its input. That is judged by its exit code, not as a failure to write.
    child.stdin.on('error', () => {});
    child.stdin.end(options.stdin ?? '');
  });
}

/** One line of a failing command's output that says why: the first that names a failure, else the last with words in it. */
export function telling(output: string): string {
  const lines = output.split('\n').map((text) => text.trim()).filter((text) => /[A-Za-z]{3}/.test(text) && !/complete log of this run/i.test(text));
  const telling = lines.find((text) => /\b(error|fail(ed|ing|ure)?|missing|not found|cannot|no such)\b/i.test(text));
  return (telling ?? lines.at(-1) ?? 'it failed').slice(0, 200);
}
