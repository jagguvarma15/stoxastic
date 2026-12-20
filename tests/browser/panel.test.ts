// The panel in a real browser. Needs Chrome, and the app built: npm run build:panel

import { AxeBuilder } from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { caseOf } from '../../src/case.ts';
import { applyReport } from '../../src/core/engine.ts';
import { openPanel, type Panel } from '../../src/panel/server.ts';
import { statePath } from '../../src/runtime.ts';
import { loadState, saveState } from '../../src/store.ts';
import { Trace } from '../../src/trace.ts';
import { CHECK, everyCase } from '../cases.ts';
import { limits } from '../stages.ts';

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: 'chrome' });
});
after(() => browser?.close());

interface Opened {
  page: Page;
  context: BrowserContext;
  panel: Panel;
  origin: string;
  stateDir: string;
  trace: Trace;
  /** What the browser refused to load or run, and what the page threw. */
  wrong: string[];
}

/** How many things the case for T9 leaves a person to check. */
const LEFT = caseOf(CHECK).toCheck.length;

/**
 * Open the panel on one ticket for each way a case can stand: T5 proven and
 * awaiting its pull request, T9 finished with things to check, T3 blocked after
 * its proof failed, T4 failed, and T6 at work again after being sent back.
 */
async function withPanel(run: (opened: Opened) => Promise<void>, options: Parameters<Browser['newContext']>[0] = {}): Promise<void> {
  const stateDir = mkdtempSync(join(tmpdir(), 'stoxastic-browser-'));
  everyCase(stateDir);
  writeFileSync(join(stateDir, 'runtime.pid'), String(process.pid));
  const trace = new Trace(stateDir);

  const panel = await openPanel({ stateDir, limits });
  const { origin } = new URL(panel.url);
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const wrong: string[] = [];
  page.on('console', (message) => message.type() === 'error' && wrong.push(message.text()));
  page.on('pageerror', (error) => wrong.push(error.message));
  page.on('request', (request) => !request.url().startsWith(origin) && !request.url().startsWith('data:') && wrong.push(`asked ${request.url()}`));
  try {
    await page.goto(panel.url);
    await page.getByRole('heading', { name: '2 decisions wait for you' }).waitFor();
    await run({ page, context, panel, origin, stateDir, trace, wrong });
  } finally {
    await context.close();
    await panel.close();
  }
}

test('the queue puts decisions first, then questions, then what is coming, and keeps the key out of sight', () =>
  withPanel(async ({ page, origin, wrong }) => {
    assert.equal(page.url(), `${origin}/`, 'the key is gone from the address');
    const main = page.getByRole('main');
    await main.getByText('Proven', { exact: true }).waitFor();
    await main.getByText(`Check ${LEFT} things`, { exact: true }).waitFor();
    await main.getByText('Which one?').waitFor();
    await main.getByText('Running the tests again.').waitFor();
    assert.deepEqual(await main.getByRole('heading', { level: 2 }).allTextContents(), ['2 decisions wait for you', '4 tickets need an answer', 'Coming']);
    assert.equal(await main.getByRole('link', { name: 'Pull request 9' }).getAttribute('href'), 'https://github.com/acme/app/pull/9');
    assert.equal(await page.title(), '(6) stoXastic');
    assert.equal(await page.locator('main img').count(), 0, 'a title is text, whatever is in it');

    // What is settled is out of the way until asked for.
    assert.equal(await main.getByText('task 8').count(), 0);
    await main.getByRole('button', { name: 'Show 1 earlier ticket' }).click();
    await main.getByRole('link', { name: 'task 8' }).waitFor();
    assert.deepEqual(wrong, []);
  }));

test('a proven case says so, with the evidence for each point and the change in its parts', () =>
  withPanel(async ({ page, wrong }) => {
    await page.getByRole('main').getByRole('link', { name: 'task 5' }).click();
    await page.getByRole('heading', { level: 1, name: 'task 5' }).waitFor();
    await page.getByRole('heading', { name: 'Proven. Nothing is left for you to check.' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Decide on pull request 9' }).getAttribute('href'), 'https://github.com/acme/app/pull/9');
    assert.equal(await page.getByRole('heading', { name: 'Check these yourself' }).count(), 0);

    const points = page.getByRole('list', { name: 'Points' });
    await points.getByText('Shown by a test that fails without the change').waitFor();
    await points.getByText('Confirmed by the reviewer reading the code').waitFor();
    await points.getByRole('button', { name: /^P1/ }).click();
    await points.getByText('total.js:2 subtracts.').waitFor();

    await page.getByText('Run on a clean copy of what was committed.').waitFor();
    await page.getByText("The change's tests fail on the code as it was before, as tests of a change should.").waitFor();
    for (const part of ['Tests', 'Code', 'Checks and dependencies']) await page.getByRole('region', { name: part, exact: true }).waitFor();
    await page.getByRole('region', { name: 'Code', exact: true }).getByText('// <b>bold</b>').waitFor();
    assert.equal(await page.getByRole('region', { name: 'Tests', exact: true }).getByText('total.js', { exact: true }).count(), 0, 'a file is shown in its own part only');

    // How the work went is there when asked for, and out of the way until then.
    const record = page.getByRole('button', { name: /^Record/ });
    assert.equal(await record.getAttribute('aria-expanded'), 'false');
    await record.click();
    await page.getByRole('button', { name: /^Turn 1/ }).waitFor();
    assert.deepEqual(wrong, []);
  }));

test('a case with things to check lists them, shows each flag on its line, and leaves the queue when decided', () =>
  withPanel(async ({ page, origin, stateDir, wrong }) => {
    await page.goto(`${origin}/t/T9`);
    await page.getByRole('heading', { name: `Ready, with ${LEFT} things to check yourself.` }).waitFor();
    const left = page.getByRole('region', { name: 'Check these yourself' }).getByRole('listitem');
    assert.deepEqual(await left.allTextContents(), caseOf(CHECK).toCheck.map((item, index) => `${index + 1}${item.replaceAll('`', '')}`));
    await page.getByRole('list', { name: 'Points' }).getByText('The new test passes without the change too.').waitFor();
    await page.getByText('fails, and failed before the change too').waitFor();

    const tests = (await page.getByRole('region', { name: 'Tests', exact: true }).locator('table.diff').textContent()) ?? '';
    assert.ok(tests.indexOf("test.skip('multiplies'") < tests.indexOf('1 test was skipped or narrowed') && tests.indexOf('1 test was skipped or narrowed') < tests.indexOf("test('subtracts'"), 'a flag sits under the line it names');
    const code = (await page.getByRole('region', { name: 'Code', exact: true }).locator('table.diff').textContent()) ?? '';
    assert.ok(code.indexOf('a - b') < code.indexOf('Order matters here.'), 'a finding sits under the line it names');
    await page.getByRole('region', { name: 'Checks and dependencies' }).getByText('Nobody ruled on whether the request asks for it.').waitFor();

    // With no pull request, only the person knows when the decision is taken.
    await page.getByRole('button', { name: 'I have decided' }).click();
    await page.getByRole('button', { name: 'Put back in the queue' }).waitFor();
    assert.equal(readFileSync(join(stateDir, 'panel.json'), 'utf8'), '{"decided":["T9"]}');
    await page.getByRole('link', { name: 'Queue' }).click();
    await page.getByRole('heading', { name: '1 decision waits for you' }).waitFor();
    assert.deepEqual(wrong, []);
  }));

test('work that is not ready says why, with what went wrong at hand', () =>
  withPanel(async ({ page, origin, wrong }) => {
    await page.goto(`${origin}/t/T3`);
    await page.getByRole('heading', { name: 'Not ready: blocked.' }).waitFor();
    const verdict = page.getByRole('region', { name: 'Not ready: blocked.' });
    await verdict.getByText('What went wrong in the last turn').waitFor();
    await verdict.getByText('Its work did not pass').waitFor();
    await verdict.getByText('stoxastic ask --thread local/3 "your reply"').waitFor();
    await page.getByRole('list', { name: 'Points' }).getByText('Not met').waitFor();
    await page.getByRole('region', { name: 'Evidence' }).getByText('It multiplies.').waitFor();
    assert.equal(await page.getByRole('button', { name: /^Record/ }).getAttribute('aria-expanded'), 'true', 'the record is open, since it is what a person comes for');

    await page.goto(`${origin}/t/T4`);
    await page.getByRole('heading', { name: 'Not ready: failed.' }).waitFor();
    await page.getByRole('region', { name: 'Not ready: failed.' }).getByText(/529: overloaded/).first().waitFor();

    // Work that is still going says so, and holds nothing back that is known.
    await page.goto(`${origin}/t/T6`);
    await page.getByRole('heading', { name: 'Not ready yet: it is being worked on.' }).waitFor();
    await page.getByText('Not judged yet').first().waitFor();
    await page.getByText('The work was checked once and sent back.').waitFor();
    assert.deepEqual(wrong, []);
  }));

test('new work arrives by itself and moves nothing a person has opened', () =>
  withPanel(async ({ page, origin, trace }) => {
    await page.goto(`${origin}/t/T6`);
    await page.getByRole('button', { name: /^Record/ }).click();
    const first = page.getByRole('button', { name: /^Turn 1/ });
    await first.click();
    await page.getByText('expected 2, got 4').first().waitFor();
    trace.write('T6', { kind: 'tool', id: 'b', name: 'Bash', input: 'npm test', ok: true, ms: 900 });
    trace.write('T6', { kind: 'say', text: 'They pass now.' });
    await page.getByRole('listitem').getByText('They pass now.').waitFor();
    assert.equal(await first.getAttribute('aria-expanded'), 'true');
    const step = page.getByRole('button', { name: /^Running the tests again/ });
    await step.click();
    trace.write('T6', { kind: 'end', outcome: 'ready', ms: 5000 });
    trace.write('T6', { kind: 'start', inputs: ['followup'] });
    await page.getByRole('button', { name: /^Turn 3/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^Turn 2/ }).getAttribute('aria-expanded'), 'true', 'a turn that was open stays open when the next begins');
    assert.equal(await step.getAttribute('aria-expanded'), 'true', 'and so does a step in it');
  }));

test('a stop is asked about first, and sent once', () =>
  withPanel(async ({ page, stateDir }) => {
    const commands = join(stateDir, 'commands.jsonl');
    await page.goto(`${new URL(page.url()).origin}/t/T6`);
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('button', { name: 'Keep working' }).click();
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    assert.equal(existsSync(commands), false);
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('button', { name: 'Stop T6' }).click();
    await page.getByText('Stopping').waitFor();
    assert.equal(readFileSync(commands, 'utf8'), '{"stop":"T6"}\n');
  }));

test('everything can be reached from the keyboard', () =>
  withPanel(async ({ page }) => {
    // The keyboard walks the queue in its own order: decisions first.
    await page.keyboard.press('j');
    await page.getByRole('heading', { level: 1, name: 'task 5' }).waitFor();
    await page.keyboard.press('j');
    await page.getByRole('heading', { level: 1, name: 'task 9' }).waitFor();
    await page.keyboard.press('j');
    await page.getByRole('heading', { level: 1, name: 'task 1' }).waitFor();
    await page.keyboard.press('k');
    await page.getByRole('heading', { level: 1, name: 'task 9' }).waitFor();
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox', { name: 'Search tickets' }).fill('task 7');
    await page.getByRole('option', { name: /task 7/ }).waitFor();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: 'task 7' }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
  }));

test('a page that cannot be true any more says so', () =>
  withPanel(async ({ page, context, panel, origin, stateDir }) => {
    // Another tab of the same panel is handed the key. One with nobody to ask says what to do.
    const second = await context.newPage();
    await second.goto(`${origin}/t/T2`);
    await second.getByRole('heading', { level: 1, name: 'task 2' }).waitFor();
    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(origin);
    await stranger.getByText('This page has no valid key.').waitFor();
    assert.equal(await stranger.getByText('task 1').count(), 0);

    writeFileSync(join(stateDir, 'runtime.pid'), '');
    await page.getByText('stoXastic is not running').waitFor();
    await page.getByRole('main').getByText('Interrupted').waitFor();
    await panel.close();
    await page.getByText('The panel was closed.').waitFor();
    await page.getByRole('main').getByText('Which one?').waitFor();
  }));

test('the case is copied as it would be shared, and a browser that refuses says so', () =>
  withPanel(async ({ page, context, origin }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await page.goto(`${origin}/t/T9`);
    await page.getByRole('button', { name: 'Copy the case' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /^# T9: task 9\n\n\*\*Ready, with \d+ things to check yourself\.\*\*\n/);
    for (const part of ['> task 9', '## Check yourself', '- P2: It is covered by a test. _(the reviewer could not confirm it)_']) assert.ok(copied.includes(part), part);

    await page.getByRole('button', { name: 'Copy the case' }).waitFor();
    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error('no'))));
    await page.getByRole('button', { name: 'Copy the case' }).click();
    await page.getByRole('button', { name: 'Could not copy' }).waitFor();
  }));

test('a person who is elsewhere is told once when a decision or a question begins to wait, if they asked to be', () =>
  withPanel(async ({ page, context, origin, stateDir }) => {
    await context.grantPermissions(['notifications'], { origin });
    await page.addInitScript(() => {
      const told: Array<{ title: string; body?: string; notice: Notification }> = [];
      const Real = window.Notification;
      window.Notification = class extends Real {
        constructor(title: string, options?: NotificationOptions) {
          super(title, options);
          told.push({ title, body: options?.body, notice: this });
        }
      };
      Object.assign(window, { told });
    });
    await page.reload();
    const told = () => page.evaluate(() => (window as unknown as { told: Array<{ title: string; body?: string }> }).told.map(({ title, body }) => ({ title, body })));
    const leave = (away: boolean) =>
      page.evaluate((hidden) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      }, away);
    const asks = (id: string, question: string) => {
      const state = loadState(statePath(stateDir));
      state.tickets[id]!.running = false;
      applyReport(state, id, { kind: 'waiting', summary: question, question, at: new Date().toISOString() }, new Date().toISOString());
      saveState(statePath(stateDir), state);
    };

    const readies = (id: string) => {
      const state = loadState(statePath(stateDir));
      state.tickets[id]!.prs.push({ number: 12, thread: 'acme/app#12', state: 'open', url: 'https://github.com/acme/app/pull/12' });
      applyReport(state, id, { kind: 'ready', summary: 'Done.', at: new Date().toISOString() }, new Date().toISOString());
      saveState(statePath(stateDir), state);
    };

    const notify = page.getByRole('switch', { name: 'Notify me when a decision waits' });
    assert.equal(await notify.getAttribute('aria-checked'), 'false', 'off until asked for');
    await notify.click();
    await page.waitForFunction(() => document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true');
    await leave(true);
    asks('T7', 'Which limit?');
    await page.waitForFunction(() => document.title === '(7) stoXastic', undefined, { timeout: 5000 });
    await page.waitForTimeout(1500);
    assert.deepEqual(await told(), [{ title: 'T7: Question', body: 'task 7' }], 'once, and nothing about what waited already');
    // The same ticket, when its work is ready, is news again: now it is a decision.
    readies('T7');
    await page.waitForFunction(() => (window as unknown as { told: unknown[] }).told.length === 2, undefined, { timeout: 5000 });
    assert.deepEqual((await told())[1], { title: 'T7: A decision is waiting', body: 'task 7' });

    await page.evaluate(() => (window as unknown as { told: Array<{ notice: Notification }> }).told[1]!.notice.onclick!(new Event('click')));
    await page.waitForURL(`${origin}/t/T7`);

    await leave(false);
    asks('T6', 'And this?');
    await page.waitForFunction(() => document.title === '(8) stoXastic');
    assert.equal((await told()).length, 2, 'nobody is told of what they are looking at');
  }));

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every screen can be read by everyone, in ${colorScheme}`, () =>
    withPanel(async ({ page, origin, wrong }) => {
      const check = async (what: string) => {
        const { violations } = await new AxeBuilder({ page }).analyze();
        assert.deepEqual(violations.map((each) => `${what}: ${each.id} at ${each.nodes[0]?.target}: ${each.nodes[0]?.failureSummary}`), []);
      };
      for (const [path, shown] of [['/', 'Which one?'], ['/t/T5', '// Adds up.'], ['/t/T9', '// Adds up.'], ['/t/T3', '// Adds up.'], ['/t/T6', '// Adds up.'], ['/t/T2', 'Which one?'], ['/t/T8', 'Stopped before there was a result.']] as const) {
        await page.goto(`${origin}${path}`);
        await page.getByRole('main').getByText(shown).first().waitFor();
        if (path === '/') await page.getByRole('button', { name: 'Show 1 earlier ticket' }).click();
        if (path === '/t/T5') await page.getByRole('list', { name: 'Points' }).getByRole('button', { name: /^P1/ }).click();
        if (path === '/t/T6') {
          await page.getByRole('button', { name: /^Record/ }).click();
          await page.getByRole('button', { name: /^Turn 1/ }).click();
          await page.getByText('expected 2, got 4').first().waitFor();
        }
        // Colors are judged once nothing is fading in any more.
        await page.waitForFunction(() => document.getAnimations().every((each) => each.effect?.getTiming().iterations === Infinity || each.playState !== 'running'));
        await page.waitForTimeout(250);
        await check(path);
      }
      await page.keyboard.press('ControlOrMeta+k');
      await page.getByRole('option').first().waitFor();
      await check('the palette');
      assert.deepEqual(wrong, []);
    }, { colorScheme, reducedMotion: 'reduce' }));
}

test('nothing is wider than a phone', () =>
  withPanel(async ({ page, origin }) => {
    for (const path of ['/', '/t/T2', '/t/T5', '/t/T9', '/t/T3', '/t/T6']) {
      await page.goto(`${origin}${path}`);
      await page.getByRole('main').getByRole('heading').first().waitFor();
      if (path !== '/' && path !== '/t/T2') await page.getByText('// Adds up.').waitFor();
      assert.ok((await page.evaluate(() => document.querySelector('#main')!.scrollWidth - innerWidth)) <= 0, path);
    }
  }, { viewport: { width: 375, height: 812 } }));
