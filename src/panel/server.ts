import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { loadChange } from '../change.ts';
import type { Limits } from '../core/limits.ts';
import { loadProfile } from '../knowledge/profile.ts';
import { runningPid } from '../lock.ts';
import { requestStop, statePath } from '../runtime.ts';
import { loadState } from '../store.ts';
import { Trace } from '../trace.ts';
import { readNotes, SETTINGS, writeNotes, type Settings } from './notes.ts';
import { changeView, local, overviewView, ticketView } from './view.ts';

export interface PanelOptions {
  stateDir: string;
  limits: Limits;
  /** 0, or nothing, takes a free port. */
  port?: number;
  now?: () => Date;
  /** Where the built app is. */
  app?: string;
}

export interface Panel {
  /** Where to open it. The key is after the #, which a browser never sends in a request line. */
  url: string;
  close(): Promise<void>;
}

const APP = join(import.meta.dirname, '../../panel/dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/**
 * Only the app's own files run or load, whatever text a ticket manages to put
 * on the page, and nothing comes from or goes to anywhere else.
 */
const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** An address inside the app. The app itself shows the right screen for it. */
const SCREEN = /^\/(t\/T\d+)?$/;

const sha256 = (text: string) => createHash('sha256').update(text).digest();

interface File {
  type: string;
  body: Buffer;
}

/** Every file of the built app, by the path it is asked for. What is not in here is never served. */
function loadApp(dir: string): Map<string, File> {
  if (!existsSync(join(dir, 'index.html'))) throw new Error('The panel has not been built. In a clone of stoXastic, run: npm install && npm run build:panel');
  const files = new Map<string, File>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(`/${path.slice(dir.length + 1).replaceAll('\\', '/')}`, { type, body: readFileSync(path) });
  }
  return files;
}

/**
 * A page on this machine where a person decides on the work. It is a process
 * of its own: it reads the files stoXastic writes, and changes none of them. A
 * stop goes the way `stoxastic stop` does, and the one thing it keeps is its
 * own notes: which finished work a person said they have decided on, which
 * files they have looked at, and how they like the page.
 *
 * Nothing but the empty app is served without the key. Workers are closed off
 * from stoXastic's state but can reach services on this machine, so an open
 * panel would hand them that state, and let them stop each other's work.
 */
export async function openPanel(options: PanelOptions): Promise<Panel> {
  const { stateDir, limits, now = () => new Date() } = options;
  const key = randomBytes(24).toString('base64url');
  const expected = sha256(key);
  const trace = new Trace(stateDir);
  const app = loadApp(options.app ?? APP);
  const common = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': POLICY };

  /**
   * The page, saying how the person likes it before any script runs, so it is
   * never drawn one way and then another. Only values from the fixed list are
   * ever written into it.
   */
  const page = (settings: Settings): Buffer =>
    Buffer.from(app.get('/index.html')!.body.toString('utf8').replace('<html ', `<html data-theme="${settings.theme}" data-density="${settings.density}" `));

  const allowed = (request: IncomingMessage) => {
    const given = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    return given !== undefined && timingSafeEqual(sha256(given), expected);
  };

  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    const path = new URL(request.url ?? '/', 'http://panel').pathname;
    const send = (status: number, body: unknown) => {
      const text = JSON.stringify(body);
      // Most of the time nothing has changed since the page last asked, and it is told only that.
      const tag = `"${sha256(text).toString('base64url')}"`;
      const same = status === 200 && request.headers['if-none-match'] === tag;
      response.writeHead(same ? 304 : status, { ...common, 'cache-control': 'no-store', 'content-type': 'application/json', etag: tag });
      response.end(same ? undefined : text);
    };
    const screen = SCREEN.test(path) || path === '/index.html';
    const file = request.method === 'GET' ? app.get(screen ? '/index.html' : path) : undefined;
    if (file) {
      // A built file's name changes with its content. The page that names them must always be fresh.
      const lasting = path.startsWith('/assets/');
      response.writeHead(200, { ...common, 'cache-control': lasting ? 'max-age=31536000, immutable' : 'no-store', 'content-type': file.type });
      return void response.end(screen ? page(readNotes(stateDir).settings) : file.body);
    }
    if (!path.startsWith('/api/')) return send(404, { error: 'There is nothing here.' });
    if (!allowed(request)) return send(401, { error: 'This address has no valid key.' });

    const running = runningPid(stateDir) !== undefined;
    const state = loadState(statePath(stateDir));
    const notes = readNotes(stateDir);
    if (request.method === 'GET' && path === '/api/overview') {
      return send(200, { ...overviewView(state, limits, now(), running, (id) => trace.read(id), (id) => loadChange(stateDir, id) !== undefined, new Set(notes.decided)), settings: notes.settings });
    }

    const [, name = '', value = ''] = /^\/api\/settings\/([a-z]+)\/([a-z]+)$/.exec(path) ?? [];
    if (name) {
      if (request.method !== 'POST') return send(405, { error: 'That cannot be done here.' });
      if (!Object.hasOwn(SETTINGS, name) || !(SETTINGS[name as keyof Settings] as readonly string[]).includes(value)) return send(404, { error: 'There is no such setting.' });
      writeNotes(stateDir, { ...notes, settings: { ...notes.settings, [name]: value } });
      return send(200, { [name]: value });
    }

    const [, id = '', part, hash = ''] = /^\/api\/tickets\/(T\d+)(?:\/(stop|change|decided|undecided|viewed|unviewed)(?:\/([0-9a-f]{16}))?)?$/.exec(path) ?? [];
    const ticket = Object.hasOwn(state.tickets, id) ? state.tickets[id] : undefined;
    if (!ticket) return send(404, { error: 'There is no such ticket.' });
    const marking = part === 'viewed' || part === 'unviewed';
    if (Boolean(hash) !== marking) return send(404, { error: 'There is nothing here.' });
    if (request.method === 'GET' && !part) return send(200, ticketView(ticket, limits, running, trace.read(id), loadChange(stateDir, id) !== undefined, notes.decided.includes(id)));
    const change = () => changeView(loadChange(stateDir, id), trace.read(id), loadProfile(stateDir)?.tests, notes.viewed[id]);
    if (request.method === 'GET' && part === 'change') return send(200, change());
    if (request.method === 'POST' && marking) {
      // Only a file of the change as it is now can be marked: a mark on an older state of it would say nothing.
      if (!Object.values(change().hashes).includes(hash)) return send(409, { error: 'That file has changed since. Look at it again.' });
      const others = (notes.viewed[id] ?? []).filter((each) => each !== hash);
      writeNotes(stateDir, { ...notes, viewed: { ...notes.viewed, [id]: part === 'viewed' ? [...others, hash] : others } });
      return send(200, { viewed: part === 'viewed' });
    }
    if (request.method === 'POST' && (part === 'decided' || part === 'undecided')) {
      if (!local(ticket, loadChange(stateDir, id) !== undefined)) return send(409, { error: `${id} has no decision that is taken here.` });
      const others = notes.decided.filter((each) => each !== id);
      writeNotes(stateDir, { ...notes, decided: part === 'decided' ? [...others, id] : others });
      return send(200, { decided: part === 'decided' });
    }
    if (request.method === 'POST' && part === 'stop') {
      if (ticket.state === 'ended') return send(409, { error: `${id} has already ended.` });
      requestStop(stateDir, id);
      return send(202, { running });
    }
    return send(405, { error: 'That cannot be done here.' });
  };

  const server = createServer((request, response) => {
    try {
      handle(request, response);
    } catch (error) {
      // A file caught halfway through being written reads fine on the next try.
      if (!response.headersSent) response.writeHead(500, { ...common, 'cache-control': 'no-store', 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => reject(error.code === 'EADDRINUSE' ? new Error(`Port ${options.port} is in use. Name another with --port, or leave it out for a free one.`) : error));
    // Loopback only: nothing outside this machine can reach it.
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/#${key}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
