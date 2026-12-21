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
import { saveChange } from '../../src/change.ts';
import { statePath } from '../../src/runtime.ts';
import { loadState, saveState } from '../../src/store.ts';
import { Trace } from '../../src/trace.ts';
import { CHECK, DIFF, everyCase } from '../cases.ts';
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
    await main.getByRole('tab', { name: 'Earlier' }).click();
    await main.getByRole('link', { name: 'task 8' }).waitFor();
    assert.equal(await main.getByRole('link', { name: 'task 5' }).count(), 0, 'and what waits is not among it');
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
    assert.deepEqual((await left.allTextContents()).map((text) => text.replace(/See the \w+$/, '')), caseOf(CHECK).toCheck.map((item, index) => `${index + 1}${item.replaceAll('`', '')}`));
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
    // In the queue, j and k move through its rows in their order, decisions first, and Enter opens the row they are on.
    const on = () => page.evaluate(() => document.activeElement?.textContent);
    await page.keyboard.press('j');
    assert.equal(await on(), 'task 5');
    await page.keyboard.press('j');
    assert.equal(await on(), 'task 9');
    await page.keyboard.press('k');
    assert.equal(await on(), 'task 5');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: 'task 5' }).waitFor();
    // On a case, they go to the next case and the one before, and u goes back to the queue.
    await page.keyboard.press('j');
    await page.getByRole('heading', { level: 1, name: 'task 9' }).waitFor();
    await page.keyboard.press('j');
    await page.getByRole('heading', { level: 1, name: 'task 1' }).waitFor();
    await page.keyboard.press('k');
    await page.getByRole('heading', { level: 1, name: 'task 9' }).waitFor();
    await page.keyboard.press('u');
    await page.getByRole('heading', { level: 1, name: 'Queue' }).waitFor();
    // The keys are listed for whoever asks, and mean nothing while the list is open.
    await page.keyboard.press('?');
    await page.getByRole('dialog', { name: 'Keys' }).getByText('Next thing to check').waitFor();
    await page.keyboard.press('j');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('heading', { level: 1, name: 'Queue' }).waitFor();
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

    await page.getByRole('button', { name: 'Settings' }).click();
    const notify = page.getByRole('switch', { name: 'Notify me when a decision waits' });
    assert.equal(await notify.isChecked(), false, 'off until asked for');
    await notify.click();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[role=switch]')?.checked === true);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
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

for (const [colorScheme, theme] of [['light', 'system'], ['dark', 'system'], ['light', 'dimmed']] as const) {
  test(`every screen can be read by everyone, in ${theme === 'system' ? colorScheme : theme}`, () =>
    withPanel(async ({ page, panel, origin, wrong }) => {
      // A theme a person chose holds whatever their system says.
      if (theme !== 'system') await fetch(`${origin}/api/settings/theme/${theme}`, { method: 'POST', headers: { authorization: `Bearer ${new URL(panel.url).hash.slice(1)}` } });
      const check = async (what: string) => {
        const { violations } = await new AxeBuilder({ page }).analyze();
        assert.deepEqual(violations.map((each) => `${what}: ${each.id} at ${each.nodes[0]?.target}: ${each.nodes[0]?.failureSummary}`), []);
      };
      for (const [path, shown] of [['/', 'Which one?'], ['/t/T5', '// Adds up.'], ['/t/T9', '// Adds up.'], ['/t/T3', '// Adds up.'], ['/t/T6', '// Adds up.'], ['/t/T2', 'Which one?'], ['/t/T8', 'Stopped before there was a result.']] as const) {
        await page.goto(`${origin}${path}`);
        await page.getByRole('main').getByText(shown).first().waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
        if (path === '/') {
          await check('the queue');
          await page.getByRole('tab', { name: 'Earlier' }).click();
          await page.getByRole('main').getByRole('link', { name: 'task 8' }).waitFor();
        }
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
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Settings' }).click();
      await page.getByRole('radiogroup', { name: 'Theme' }).waitFor();
      await page.waitForTimeout(250);
      await check('the settings');
      await page.keyboard.press('Escape');
      await page.keyboard.press('?');
      await page.getByRole('dialog', { name: 'Keys' }).waitFor();
      await page.waitForTimeout(250);
      await check('the keys');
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

const WIDE = { viewport: { width: 1600, height: 900 } };

test('the verdict and its buttons stay at hand down the page, and an outline says where you are', () =>
  withPanel(async ({ page, origin, wrong }) => {
    await page.goto(`${origin}/t/T9`);
    await page.getByText('// Adds up.').waitFor();
    const short = page.getByRole('group', { name: 'T9, in short' });
    assert.equal(await short.count(), 0, 'while the verdict is in view, nothing repeats it');
    const outline = page.getByRole('navigation', { name: 'On this page' });
    assert.deepEqual(await outline.getByRole('link').allTextContents(), ['What was asked2', `Check yourself${LEFT}`, 'Evidence', 'The change', 'Record1']);
    assert.equal(await outline.getByRole('link', { name: 'What was asked' }).getAttribute('aria-current'), 'true');

    await outline.getByRole('link', { name: 'The change' }).click();
    await short.getByText(`Check ${LEFT} things`).waitFor();
    await short.getByText('task 9').waitFor();
    await page.waitForFunction(() => document.querySelector('nav[aria-label="On this page"] a[href="#change"]')?.getAttribute('aria-current') === 'true');
    assert.equal(await outline.locator('[aria-current]').count(), 1, 'one part is the one being read');
    // The buttons in the bar are the same buttons: what one does shows in the other.
    await short.getByRole('button', { name: 'I have decided' }).click();
    await short.getByRole('button', { name: 'Put back in the queue' }).waitFor();
    await page.evaluate(() => document.getElementById('main')!.scrollTo(0, 0));
    await short.waitFor({ state: 'detached' });
    await page.getByRole('region', { name: /^Ready, with/ }).getByRole('button', { name: 'Put back in the queue' }).waitFor();
    assert.deepEqual(wrong, []);
  }, WIDE));

test('where there is no room for the outline, a menu jumps to each part', () =>
  withPanel(async ({ page, origin }) => {
    await page.goto(`${origin}/t/T9`);
    await page.getByText('// Adds up.').waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'On this page' }).count(), 0);
    await page.getByText('Jump to').click();
    await page.getByRole('group', { name: 'Jump to' }).getByRole('link', { name: 'Record' }).click();
    await page.waitForFunction(() => document.getElementById('record')!.getBoundingClientRect().top < innerHeight);
    assert.equal(await page.getByRole('group', { name: 'Jump to' }).isVisible(), false, 'the menu shuts on a choice');
  }, { viewport: { width: 900, height: 700 } }));

test('n and p walk what is left to check, and each leads to what it is about', () =>
  withPanel(async ({ page, origin }) => {
    await page.goto(`${origin}/t/T9`);
    await page.getByText('// Adds up.').waitFor();
    const left = page.getByRole('region', { name: 'Check these yourself' }).getByRole('listitem');
    const led = () => page.evaluate(() => document.querySelector('[data-shown]')?.id);
    const now = () => left.evaluateAll((items) => items.findIndex((item) => item.getAttribute('aria-current') === 'true'));
    assert.equal(await now(), -1);
    await page.keyboard.press('n');
    assert.deepEqual([await now(), await led()], [0, 'check-1'], 'the lint check that failed before the change');
    await page.keyboard.press('n');
    assert.deepEqual([await now(), await led()], [1, 'evidence-tests']);
    await page.keyboard.press('n');
    assert.deepEqual([await now(), await led()], [2, 'point-P2']);
    await page.keyboard.press('p');
    assert.deepEqual([await now(), await led()], [1, 'evidence-tests']);
    await left.nth(3).getByRole('button', { name: 'See the flag' }).click();
    assert.deepEqual([await now(), await led()], [3, 'flag-F1']);
    await left.nth(5).getByRole('button', { name: 'See the review' }).click();
    assert.deepEqual([await now(), await led()], [5, 'evidence-review']);
    // A key typed into a field is a letter, not a command.
    await page.getByRole('searchbox', { name: 'Filter files by path' }).fill('n');
    assert.equal(await now(), 5);
  }));

test('a change is read file by file: listed, colored, folded, and marked as looked at for good', () =>
  withPanel(async ({ page, origin, stateDir, wrong }) => {
    await page.goto(`${origin}/t/T9`);
    const files = page.getByRole('navigation', { name: 'Files changed' });
    await files.getByRole('button').first().waitFor();
    assert.deepEqual(await files.getByRole('button').evaluateAll((all) => all.map((each) => each.getAttribute('title'))), ['test/total.test.js', 'total.js', 'package.json'], 'tests first, then code, then what the checks rest on');
    const file = (path: string) => page.getByRole('region', { name: path, exact: true });
    const head = (path: string) => file(path).getByRole('button', { name: new RegExp(`^${path.replace('.', '\\.')}`) });

    // Code is colored once what colors it has arrived, and the words that changed in a line are marked.
    await file('total.js').locator('.token.keyword').first().waitFor();
    assert.deepEqual(await file('total.js').locator('.diff-code-delete .diff-code-edit').allTextContents(), ['*']);
    assert.notEqual(await file('total.js').locator('.token.keyword').first().evaluate((token) => getComputedStyle(token).color), await file('total.js').locator('.token.comment').first().evaluate((token) => getComputedStyle(token).color));

    // The list filters the page, and leads to a file.
    await files.getByRole('searchbox').fill('PACKAGE');
    await files.getByText('1 of 3 files').waitFor();
    assert.equal(await page.locator('[data-file]').count(), 1);
    await files.getByRole('searchbox').fill('nowhere');
    await page.getByText('No file has that in its path.').waitFor();
    await files.getByRole('searchbox').fill('');
    await files.getByRole('button', { name: /package\.json/ }).click();
    await page.waitForFunction(() => document.activeElement?.closest('[data-file]')?.getAttribute('data-file') === 'package.json');

    // ] and [ go from file to file, v marks the one in view, and a file that is looked at folds away.
    await page.evaluate(() => document.getElementById('main')!.scrollTo(0, 0));
    await page.keyboard.press(']');
    await page.waitForFunction(() => document.activeElement?.closest('[data-file]')?.getAttribute('data-file') === 'test/total.test.js');
    await page.keyboard.press(']');
    await page.waitForFunction(() => document.activeElement?.closest('[data-file]')?.getAttribute('data-file') === 'total.js');
    await page.keyboard.press('[');
    await page.waitForFunction(() => document.activeElement?.closest('[data-file]')?.getAttribute('data-file') === 'test/total.test.js');
    await page.getByText('0 of 3 files viewed').waitFor();
    await page.keyboard.press('v');
    await page.getByText('1 of 3 files viewed').waitFor();
    assert.equal(await head('test/total.test.js').getAttribute('aria-expanded'), 'false');
    assert.equal(await file('test/total.test.js').locator('table.diff').count(), 0);
    await files.getByRole('button', { name: /total\.test\.js.*viewed/ }).waitFor();
    const kept = () => JSON.parse(readFileSync(join(stateDir, 'panel.json'), 'utf8')).viewed?.T9 ?? [];
    await page.waitForTimeout(200);
    assert.equal(kept().length, 1);

    // The mark is the panel's own note, so a reload finds it.
    await page.reload();
    await page.getByText('1 of 3 files viewed').waitFor();
    assert.equal(await file('test/total.test.js').getByRole('checkbox', { name: 'Viewed' }).isChecked(), true);
    assert.equal(await head('test/total.test.js').getAttribute('aria-expanded'), 'false');
    // It can still be opened, and unmarked.
    await head('test/total.test.js').click();
    await file('test/total.test.js').locator('table.diff').waitFor();
    await file('test/total.test.js').getByRole('checkbox', { name: 'Viewed' }).uncheck();
    await page.getByText('0 of 3 files viewed').waitFor();

    // f goes to each thing found or flagged in turn, opening its file if it is shut.
    await head('test/total.test.js').click();
    await page.keyboard.press('f');
    await page.waitForFunction(() => document.querySelector('[data-shown]')?.id === 'flagged-F1');
    assert.equal(await head('test/total.test.js').getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('f');
    await page.waitForFunction(() => document.querySelector('[data-shown]')?.id === 'found-0');

    // A file that changes again has to be looked at again, and a long one waits to be asked for.
    await file('total.js').getByRole('checkbox', { name: 'Viewed' }).check();
    await page.getByText('1 of 3 files viewed').waitFor();
    const long = Array.from({ length: 450 }, (_, line) => `+export const n${line} = ${line};`).join('\n');
    saveChange(stateDir, 'T9', `${DIFF}diff --git a/long.js b/long.js\nnew file mode 100644\n--- /dev/null\n+++ b/long.js\n@@ -0,0 +1,450 @@\n${long}\n`.replace('a - b; // <b>bold</b>', 'b - a;'));
    await page.getByText('0 of 4 files viewed').waitFor({ timeout: 8000 });
    await file('long.js').getByText('This file has 450 changed lines').waitFor();
    assert.equal(await file('long.js').locator('table.diff').count(), 0);
    await file('long.js').getByRole('button', { name: 'Load diff' }).click();
    await file('long.js').getByText('export const n449 = 449;').waitFor();
    assert.deepEqual(wrong, []);
  }, WIDE));

test('the queue is filtered, grouped and sorted, stays so over a reload, and is cleared from the keyboard', () =>
  withPanel(async ({ page, origin, stateDir, wrong }) => {
    const main = page.getByRole('main');
    const rows = () => main.locator('[data-ticket]').evaluateAll((all) => all.map((each) => each.getAttribute('data-ticket')));
    assert.deepEqual(await rows(), ['T5', 'T9', 'T1', 'T2', 'T3', 'T4', 'T6', 'T7']);

    await page.keyboard.press('/');
    await page.keyboard.type('TASK 9');
    await page.waitForURL(`${origin}/?q=TASK+9`);
    assert.deepEqual(await rows(), ['T9']);
    assert.deepEqual(await main.getByRole('heading', { level: 2 }).allTextContents(), ['2 decisions wait for you'], 'a group with nothing in it is not shown');
    await page.reload();
    await main.locator('[data-ticket]').first().waitFor();
    assert.deepEqual([await rows(), await page.getByRole('searchbox', { name: 'Filter the queue' }).inputValue()], [['T9'], 'TASK 9']);
    await page.getByRole('searchbox', { name: 'Filter the queue' }).fill('nothing like it');
    await main.getByText('No ticket has those words').waitFor();
    await main.getByRole('button', { name: 'Clear the filter' }).last().click();
    await main.locator('[data-ticket="T5"]').waitFor();

    await main.getByRole('combobox', { name: 'Sort' }).selectOption('Most to check first');
    await page.waitForURL(`${origin}/?sort=most`);
    assert.deepEqual((await rows()).slice(0, 2), ['T9', 'T5'], 'within its group');
    await main.getByRole('radio', { name: 'By repository' }).click();
    await page.waitForURL((url) => url.searchParams.get('group') === 'repository' && url.searchParams.get('sort') === 'most');
    assert.deepEqual(await main.getByRole('heading', { level: 2 }).allTextContents(), ['This machine']);
    assert.equal((await rows())[0], 'T9');
    await page.reload();
    await main.getByRole('heading', { level: 2, name: 'This machine' }).waitFor();
    assert.equal(await main.getByRole('radio', { name: 'By repository' }).getAttribute('aria-checked'), 'true');
    // An address somebody wrote by hand is read as far as it makes sense.
    await page.goto(`${origin}/?group=nonsense&sort=%3Cscript%3E&tab=earlier`);
    await main.getByRole('link', { name: 'task 8' }).waitFor();
    assert.equal(await main.getByRole('tab', { name: 'Earlier' }).getAttribute('aria-selected'), 'true');

    // e says the decision on finished work with no pull request is taken, and it can be taken back.
    await page.goto(origin);
    await main.locator('[data-ticket="T9"]').waitFor();
    await page.keyboard.press('j');
    await page.keyboard.press('e');
    assert.equal(existsSync(join(stateDir, 'panel.json')), false, 'a pull request says for itself when it is decided');
    await page.keyboard.press('j');
    await page.keyboard.press('e');
    await main.getByText('T9 is out of the queue.').waitFor();
    await main.getByRole('heading', { name: '1 decision waits for you' }).waitFor();
    await main.getByRole('button', { name: 'Put it back' }).click();
    await main.getByRole('heading', { name: '2 decisions wait for you' }).waitFor();
    assert.deepEqual(wrong, []);
  }));

test('the theme, the density and how a change is laid out are chosen once and kept', () =>
  withPanel(async ({ page, origin, stateDir, wrong }) => {
    const look = () => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, density: document.documentElement.dataset.density, ground: getComputedStyle(document.body).backgroundColor }));
    const light = await look();
    assert.deepEqual([light.theme, light.density, light.ground], ['system', 'comfortable', 'rgb(255, 255, 255)']);
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const grounds = new Set([light.ground]);
    for (const theme of ['Dark', 'Dimmed']) {
      await settings.getByRole('radio', { name: theme, exact: true }).click();
      await page.waitForFunction((wanted) => document.documentElement.dataset.theme === wanted, theme.toLowerCase());
      grounds.add((await look()).ground);
    }
    assert.equal(grounds.size, 3, 'each theme is its own');
    const padding = () => page.locator('[data-ticket]').first().evaluate((row) => getComputedStyle(row).paddingTop);
    const roomy = await padding();
    await settings.getByRole('radio', { name: 'Compact' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.density === 'compact');
    assert.ok(parseFloat(await padding()) < parseFloat(roomy));
    await settings.getByRole('radio', { name: 'Side by side' }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.deepEqual(JSON.parse(readFileSync(join(stateDir, 'panel.json'), 'utf8')).settings, { theme: 'dimmed', density: 'compact', diff: 'split' });

    // The page is served already saying it, so it is never drawn light and then dark.
    assert.match(await (await fetch(origin)).text(), /<html data-theme="dimmed" data-density="compact" /);
    await page.goto(`${origin}/t/T9`);
    await page.locator('table.diff.diff-split').first().waitFor();
    assert.equal((await look()).theme, 'dimmed');
    await page.getByRole('radio', { name: 'Unified' }).click();
    await page.locator('table.diff.diff-unified').first().waitFor();
    assert.deepEqual(wrong, []);
  }, WIDE));

test('an empty panel says what to do next, and a slow one shows the shape of what is coming', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'stoxastic-browser-'));
  const panel = await openPanel({ stateDir, limits });
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    let hold = true;
    await page.route('**/api/overview', async (route) => {
      while (hold) await new Promise((resolve) => setTimeout(resolve, 50));
      await route.continue();
    });
    await page.goto(panel.url);
    await page.locator('#main [aria-busy]').waitFor();
    assert.equal(await page.getByText('No work yet').count(), 0, 'nothing is said about the work before it is known');
    hold = false;
    // Nothing runs: the first thing to do is to start it.
    await page.getByText('stoXastic is not running', { exact: true }).waitFor();
    await page.getByRole('main').getByText('make up').waitFor();
    writeFileSync(join(stateDir, 'runtime.pid'), String(process.pid));
    // It runs, and nothing was asked yet: the next thing is to ask.
    await page.getByText('No work yet').waitFor();
    await page.getByRole('main').getByText('stoxastic ask "fix the flaky login test"').waitFor();
    assert.equal(await page.locator('#main [aria-busy]').count(), 0);
  } finally {
    await context.close();
    await panel.close();
  }
});
