import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { charge, compact, dayOf, usedBy, usedOn } from '../src/core/limits.ts';
import { emptyState, type Ticket } from '../src/core/model.ts';
import { Meter } from '../src/executor/meter.ts';

function limitsOf(limits?: object) {
  const dir = mkdtempSync(join(tmpdir(), 'stoxastic-limits-'));
  writeFileSync(join(dir, 'stoxastic.config.json'), JSON.stringify(limits ? { limits } : {}));
  return loadConfig(join(dir, 'stoxastic.config.json'), {}).limits;
}

test('every limit is on unless the config says otherwise; null removes one', () => {
  assert.deepEqual(limitsOf(), { turnMinutes: 60, ticketTokens: 20_000_000, dailyTokens: 200_000_000 });
  assert.deepEqual(limitsOf({ turnMinutes: 15, dailyTokens: null }), { turnMinutes: 15, ticketTokens: 20_000_000, dailyTokens: null });
  // Zero would stop everything, and a misspelt name would leave a limit off without saying so.
  assert.throws(() => limitsOf({ ticketTokens: 0 }));
  assert.throws(() => limitsOf({ ticketToken: 5 }));
});

test("a ticket's limit counts the tokens used since a person last restarted it", () => {
  const ticket = { usage: { input: 900, output: 100 } } as Ticket;
  assert.equal(usedBy(ticket), 1000);
  assert.equal(usedBy({ ...ticket, budgetFrom: 700 }), 300);
  assert.equal(usedBy({} as Ticket), 0);
});

test('the daily limit counts in local calendar days and starts again each day', () => {
  const state = emptyState();
  const late = dayOf(new Date(2026, 0, 5, 23, 59));
  assert.equal(late, '2026-01-05');
  charge(state, late, 400);
  charge(state, late, 100);
  assert.equal(usedOn(state, late), 500);
  const next = dayOf(new Date(2026, 0, 6, 0, 1));
  assert.equal(usedOn(state, next), 0);
  charge(state, next, 7);
  assert.deepEqual(state.spent, { day: '2026-01-06', tokens: 7 });
});

test('token counts are written so they read at a glance', () => {
  assert.deepEqual([0, 950, 1000, 1200, 12_400, 999_400, 999_600, 1_500_000, 20_000_000, 200_000_000].map(compact), ['0', '950', '1k', '1.2k', '12k', '999k', '1M', '1.5M', '20M', '200M']);
});

test("a turn's tokens are counted while it runs: what was sent when a response starts, what was written when it ends", () => {
  const meter = new Meter();
  assert.equal(meter.read({ type: 'start', id: 'm1', usage: { prompt_tokens: 1000, completion_tokens: 1 } }), false, 'a count is not final until the response ends');
  assert.deepEqual(meter.total(), { input: 1000, output: 1 });
  assert.equal(meter.read({ type: 'text', id: 'm1', text: 'Hi' }), false);
  // A count the provider leaves out at the end keeps the value it had at the start.
  assert.equal(meter.read({ type: 'usage', id: 'm1', usage: { completion_tokens: 250 }, done: true }), true);
  assert.deepEqual(meter.total(), { input: 1000, output: 250 });

  // A provider that corrects its first count at the end is believed.
  meter.read({ type: 'start', id: 'm2', usage: { prompt_tokens: 21_000, completion_tokens: 0 } });
  meter.read({ type: 'usage', id: 'm2', usage: { prompt_tokens: 2000, completion_tokens: 80 }, done: true });
  assert.deepEqual(meter.total(), { input: 3000, output: 330 });
});

test('a nested helper answering is counted apart, and a later response adds to the turn', () => {
  const meter = new Meter();
  meter.read({ type: 'start', id: 'main', usage: { prompt_tokens: 100, completion_tokens: 0 } });
  meter.read({ type: 'start', id: 'sub', usage: { prompt_tokens: 40, completion_tokens: 0 } });
  meter.read({ type: 'usage', id: 'sub', usage: { prompt_tokens: 40, completion_tokens: 7 }, done: true });
  meter.read({ type: 'usage', id: 'main', usage: { prompt_tokens: 100, completion_tokens: 30 }, done: true });
  assert.deepEqual(meter.total(), { input: 140, output: 37 });

  assert.equal(meter.read({ type: 'usage', id: 'quiet', usage: { prompt_tokens: 5, completion_tokens: 2 }, done: true }), true);
  assert.deepEqual(meter.total(), { input: 145, output: 39 });
  assert.equal(meter.read({ type: 'done', id: 'quiet', finish: 'stop' }), false);
});
