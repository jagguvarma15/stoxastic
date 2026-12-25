import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { renderProviders } from '../src/cli.ts';
import { loadConfig, loadEnv } from '../src/config.ts';
import { BUILT_IN, loadProviders, resolveRoute, resolveRoutes, secretsOf, workerEnv } from '../src/providers.ts';

const providers = loadProviders();

/** Write a config file in a fresh directory and return its path. */
function configFile(content: object): string {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-config-'));
  writeFileSync(join(dir, 'stoxastic.config.json'), JSON.stringify(content));
  return join(dir, 'stoxastic.config.json');
}

test('every built-in provider definition is valid, and the first choices are all there', () => {
  for (const name of ['openrouter', 'ollama', 'vllm', 'lmstudio', 'llamacpp', 'nim']) {
    assert.ok(providers[name], `${name} is defined`);
  }
  assert.deepEqual(Object.keys(providers).sort(), ['llamacpp', 'lmstudio', 'nim', 'ollama', 'openrouter', 'vllm']);
  for (const [name, provider] of Object.entries(providers)) {
    assert.ok(provider.baseUrl ?? provider.baseUrlEnv, `${name} has an address`);
    assert.match(provider.baseUrl ?? '', /\/v1$/);
  }
});

test('a route joins the definition, the config and the environment', () => {
  const ollama = resolveRoute('ollama', providers.ollama!, { model: 'qwen3-coder' }, {});
  assert.deepEqual(ollama.missing, []);
  assert.equal(ollama.baseUrl, 'http://localhost:11434/v1');

  // The config's address wins over the variable's, which wins over the built-in one. A trailing slash is dropped.
  assert.equal(resolveRoute('ollama', providers.ollama!, { model: 'm' }, { OLLAMA_BASE_URL: 'http://gpu:11434/v1/' }).baseUrl, 'http://gpu:11434/v1');
  assert.equal(resolveRoute('ollama', providers.ollama!, { model: 'm', baseUrl: 'http://box:1/v1' }, { OLLAMA_BASE_URL: 'http://gpu:11434/v1' }).baseUrl, 'http://box:1/v1');

  const openrouter = resolveRoute('openrouter', providers.openrouter!, { model: 'some/model' }, { OPENROUTER_API_KEY: 'sk-or-real' });
  assert.equal(openrouter.key, 'sk-or-real');
  assert.equal(openrouter.baseUrl, 'https://openrouter.ai/api/v1');
});

test('what a provider still needs is named: its key, its address, a model', () => {
  assert.deepEqual(resolveRoute('openrouter', providers.openrouter!, { model: 'm' }, {}).missing, ['OPENROUTER_API_KEY']);
  assert.match(resolveRoute('ollama', providers.ollama!, {}, {}).missing[0] ?? '', /^a model name \(models\.settings\.ollama\.model/);
  assert.match(resolveRoute('openrouter', providers.openrouter!, {}, { OPENROUTER_API_KEY: 'k' }).missing[0] ?? '', /^a model name/);
});

test('an unknown provider name is refused with the names that exist', () => {
  assert.throws(() => resolveRoutes({ use: ['olama'], settings: {} }, providers, {}), /Unknown model provider "olama"\. Known providers: .*ollama/);
});

test('a shell command sees no provider key', () => {
  const shell = {
    PATH: '/usr/bin',
    OPENROUTER_API_KEY: 'sk-or-real',
    OLLAMA_API_KEY: 'ollama-real',
    GH_TOKEN: 'needed-by-gh',
  };
  const env = workerEnv(shell, secretsOf(providers));
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.GH_TOKEN, 'needed-by-gh');
  assert.equal(env.OPENROUTER_API_KEY, undefined);
  assert.equal(env.OLLAMA_API_KEY, undefined);
  for (const secret of ['sk-or-real', 'ollama-real']) {
    assert.ok(!JSON.stringify(env).includes(secret), `${secret} is not in the command environment`);
  }
});

test('the config names providers in order; one name alone still loads', () => {
  const chain = loadConfig(configFile({ models: { use: ['openrouter', 'ollama'], settings: { ollama: { model: 'qwen3-coder' }, openrouter: { model: 'some/model' } } } }), {});
  assert.deepEqual(chain.models.use, ['openrouter', 'ollama']);
  assert.equal(chain.models.cooldownSeconds, 300);

  assert.deepEqual(loadConfig(configFile({ models: { use: 'ollama' } }), {}).models.use, ['ollama']);
  assert.deepEqual(loadConfig(configFile({}), {}).models.use, ['openrouter']);

  // A key in the config file is refused: keys live in the environment.
  assert.throws(() => loadConfig(configFile({ models: { settings: { openrouter: { apiKey: 'sk-oops' } } } }), {}));
});

test('STOXASTIC_PROVIDER and STOXASTIC_MODEL override the config for one run', () => {
  const file = configFile({ models: { use: ['openrouter'], settings: { ollama: { baseUrl: 'http://gpu:11434/v1' }, openrouter: { model: 'some/model' } } } });
  const config = loadConfig(file, { STOXASTIC_PROVIDER: 'ollama, openrouter', STOXASTIC_MODEL: 'qwen3-coder' });
  assert.deepEqual(config.models.use, ['ollama', 'openrouter']);
  assert.deepEqual(config.models.settings.ollama, { baseUrl: 'http://gpu:11434/v1', model: 'qwen3-coder' });
});

test('a .env file fills in what is unset and never overrides the shell', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-env-'));
  writeFileSync(join(dir, '.env'), '# keys\nOPENROUTER_API_KEY=from-file\nOLLAMA_API_KEY="quoted value"\nEMPTY=\n');
  const env: Record<string, string | undefined> = { OPENROUTER_API_KEY: 'from-shell' };
  const names = loadEnv(join(dir, '.env'), env);
  assert.equal(env.OPENROUTER_API_KEY, 'from-shell');
  assert.equal(env.OLLAMA_API_KEY, 'quoted value');
  assert.deepEqual(names.sort(), ['EMPTY', 'OLLAMA_API_KEY', 'OPENROUTER_API_KEY'], 'every name the file sets, whether or not the shell had it');
  assert.deepEqual(loadEnv(join(dir, 'missing.env'), env), []);
});

test('nothing .env sets reaches a worker, whatever it is called, except a GitHub token', () => {
  const secrets = secretsOf(providers, ['DATABASE_URL', 'GH_TOKEN', 'GITHUB_TOKEN']);
  assert.ok(secrets.includes('DATABASE_URL') && !secrets.includes('GH_TOKEN') && !secrets.includes('GITHUB_TOKEN'));
  const env = { PATH: '/bin', DATABASE_URL: 'postgres://production', GH_TOKEN: 'for-pushes', OPENROUTER_API_KEY: 'key' };
  const worker = workerEnv(env, secrets);
  assert.equal(worker.DATABASE_URL, undefined);
  assert.equal(worker.OPENROUTER_API_KEY, undefined);
  assert.equal(worker.GH_TOKEN, 'for-pushes');
  assert.equal(worker.PATH, '/bin');
});

test('a definition next to the config replaces the built-in one, and a broken one is named', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-providers-'));
  mkdirSync(join(dir, 'providers'));
  writeFileSync(join(dir, 'providers', 'ollama.json'), JSON.stringify({ title: 'Our GPU box', baseUrl: 'http://gpu:11434/v1', model: 'house-model' }));
  writeFileSync(join(dir, 'providers', 'inhouse.json'), JSON.stringify({ title: 'In-house gateway', baseUrl: 'https://llm.internal/v1', keyEnv: 'INHOUSE_KEY' }));
  const mine = loadProviders([BUILT_IN, join(dir, 'providers')]);
  assert.equal(mine.ollama?.title, 'Our GPU box');
  assert.equal(mine.inhouse?.baseUrl, 'https://llm.internal/v1');
  assert.ok(mine.openrouter);
  assert.ok(secretsOf(mine).includes('INHOUSE_KEY'));

  writeFileSync(join(dir, 'providers', 'bad.json'), JSON.stringify({ title: 'Bad', dialect: 'telepathy' }));
  assert.throws(() => loadProviders([join(dir, 'providers')]), /bad\.json is not a valid provider definition/);
});

test('stoxastic providers lists each provider, its place in use, and what it still needs', () => {
  const config = loadConfig(configFile({ models: { use: ['ollama', 'openrouter'], settings: { ollama: { model: 'qwen3-coder' } } } }), {});
  const listing = renderProviders(providers, config, {});
  const lines = listing.split('\n');
  assert.equal(lines[0], 'Model providers. In use, in order: ollama, openrouter');
  assert.match(lines[2] ?? '', /^ {2}1 ✓ ollama\s+Ollama/);
  assert.match(lines[3] ?? '', /^ {2}2 ✗ openrouter\s+OpenRouter/);
  assert.match(lines[4] ?? '', /set OPENROUTER_API_KEY; name a model$/);
});

test('the script that starts a local provider is named by where it is, so it can be run from anywhere', () => {
  const providers = loadProviders();
  for (const [name, provider] of Object.entries(providers).filter(([, provider]) => provider.serve)) {
    const { serve } = resolveRoute(name, provider, { model: 'm' }, {});
    assert.ok(isAbsolute(serve!.replaceAll("'", '')), `${name}: ${serve}`);
    assert.ok(serve!.includes(provider.serve!));
  }
  const own = { ...providers.ollama!, serve: 'tools/mine.sh' };
  assert.equal(resolveRoute('ollama', own, { model: 'm' }, {}).serve, 'tools/mine.sh', 'a script of your own is left as you named it');
});
