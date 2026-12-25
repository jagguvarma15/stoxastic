import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';

/**
 * A model provider is data: where Chat Completions requests go, and which
 * variable holds the key. Definitions live as JSON in `providers/`, one file
 * per provider, and a file of the same name next to the config replaces a
 * built-in one.
 */
const definition = z
  .object({
    title: z.string(),
    /** Includes `/v1`. Completions are posted to `{baseUrl}/chat/completions`. */
    baseUrl: z.string().optional(),
    /** A variable that overrides baseUrl. */
    baseUrlEnv: z.string().optional(),
    /** The variable that holds the key. */
    keyEnv: z.string().optional(),
    /** Local servers usually need no key. */
    keyOptional: z.boolean().default(false),
    auth: z.enum(['bearer', 'x-api-key']).default('bearer'),
    /** Other variables that must be set. */
    requires: z.array(z.string()).default([]),
    model: z.string().optional(),
    smallModel: z.string().optional(),
    contextWindow: z.number().int().positive().optional(),
    quirks: z
      .object({
        maxTokensField: z.enum(['max_tokens', 'max_completion_tokens']).default('max_tokens'),
        drop: z.array(z.string()).default([]),
      })
      .prefault({}),
    headers: z.record(z.string(), z.string()).default({}),
    /** The script that starts this provider's server, for the ones that run locally. */
    serve: z.string().optional(),
    docs: z.string().optional(),
  })
  .strict();

export type Definition = z.infer<typeof definition>;

/** The definitions that ship with stoXastic. */
export const BUILT_IN = join(import.meta.dirname, '../providers');

/** A script that ships with stoXastic, by its full path: an installed stoXastic is not run from its own folder. */
function shipped(script: string): string {
  const path = join(import.meta.dirname, '..', script);
  if (!existsSync(path)) return script;
  return /^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
}

/** Read every definition in the given directories. A later directory replaces an earlier one's provider of the same name. */
export function loadProviders(dirs: string[] = [BUILT_IN]): Record<string, Definition> {
  const providers: Record<string, Definition> = {};
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.json')).sort()) {
      const parsed = definition.safeParse(JSON.parse(readFileSync(join(dir, file), 'utf8')));
      if (!parsed.success) throw new Error(`${join(dir, file)} is not a valid provider definition: ${z.prettifyError(parsed.error)}`);
      providers[basename(file, '.json')] = parsed.data;
    }
  }
  return providers;
}

/** What the central config may set for one provider. */
export interface Settings {
  model?: string;
  smallModel?: string;
  baseUrl?: string;
  contextWindow?: number;
}

/** A provider made concrete: its definition, the config's settings and the environment's keys, joined. */
export interface Route {
  name: string;
  title: string;
  baseUrl?: string;
  key?: string;
  /** The variable the key is read from, for telling a person what to set. */
  keyEnv?: string;
  auth: Definition['auth'];
  model: string;
  smallModel?: string;
  contextWindow?: number;
  quirks: Definition['quirks'];
  headers: Record<string, string>;
  keep: string[];
  /** What must be set before this route can work. Empty when it is ready to try. */
  missing: string[];
  serve?: string;
  docs?: string;
}

type Env = Record<string, string | undefined>;

export function resolveRoute(name: string, provider: Definition, settings: Settings = {}, env: Env = process.env): Route {
  const missing: string[] = [];
  const key = provider.keyEnv ? env[provider.keyEnv] || undefined : undefined;
  if (provider.keyEnv && !key && !provider.keyOptional) missing.push(provider.keyEnv);
  for (const variable of provider.requires) if (!env[variable]) missing.push(variable);

  const baseUrl = (settings.baseUrl ?? (provider.baseUrlEnv ? env[provider.baseUrlEnv] : undefined) ?? provider.baseUrl)?.replace(/\/+$/, '');
  if (!baseUrl) missing.push(provider.baseUrlEnv ?? `models.settings.${name}.baseUrl`);
  const model = settings.model ?? provider.model ?? '';
  if (!model) missing.push(`a model name (models.settings.${name}.model in the config, or STOXASTIC_MODEL)`);

  return {
    name,
    title: provider.title,
    baseUrl,
    key,
    keyEnv: provider.keyEnv,
    auth: provider.auth,
    model,
    smallModel: settings.smallModel ?? provider.smallModel,
    contextWindow: settings.contextWindow ?? provider.contextWindow,
    quirks: provider.quirks,
    headers: provider.headers,
    keep: [...provider.requires],
    missing,
    serve: provider.serve && shipped(provider.serve),
    docs: provider.docs,
  };
}

/** The routes to try, in the config's order of preference. */
export function resolveRoutes(
  models: { use: string[]; settings: Record<string, Settings> },
  providers: Record<string, Definition>,
  env: Env = process.env,
): Route[] {
  return models.use.map((name) => {
    const provider = providers[name];
    if (!provider) throw new Error(`Unknown model provider "${name}". Known providers: ${Object.keys(providers).join(', ')}.`);
    return resolveRoute(name, provider, models.settings[name], env);
  });
}

/** Every variable that holds a provider's key. None of them belongs in a worker's environment. */
export function secretsOf(providers: Record<string, Definition>, own: string[] = []): string[] {
  const names = Object.values(providers).flatMap((provider) => [...(provider.keyEnv ? [provider.keyEnv] : []), ...provider.requires]);
  // What .env sets is stoXastic's own, whatever it is called. Only a GitHub token is there for a worker's pushes.
  const mine = own.filter((name) => name !== 'GH_TOKEN' && name !== 'GITHUB_TOKEN');
  return [...new Set([...names, ...mine])];
}

/**
 * The environment a shell command runs in. Provider keys and everything `.env`
 * sets are removed, so a command a model chose never sees them.
 */
export function workerEnv(env: Env, secrets: string[]): Env {
  const out: Env = {};
  for (const [name, value] of Object.entries(env)) {
    if (!secrets.includes(name)) out[name] = value;
  }
  return out;
}

/** Where a route sends requests, for a person to read. */
export function describe(route: Route): string {
  return `${route.name} · ${route.model || 'no model'}${route.baseUrl ? ` at ${route.baseUrl}` : ''}`;
}
