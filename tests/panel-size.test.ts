// What the panel's first screen costs to load, and that its tokens are the ones
// its styles name. Needs the app built: npm run build:panel

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { generate, OUTPUT } from '../scripts/primer-tokens.ts';

const dist = join(import.meta.dirname, '../panel/dist');
const built = existsSync(join(dist, 'index.html'));

/**
 * The most the queue may cost before it shows, compressed, in bytes. It is
 * what was measured when this was written, and a tenth more. A change that
 * goes over it either takes something out of the first load, or raises this
 * number and says why.
 */
const BUDGET = { script: 143_500, style: 13_400 };

const size = (file: string) => gzipSync(readFileSync(join(dist, file))).length;

test('the first screen loads within its budget, and what it does not need is fetched later', { skip: !built && 'the panel is not built' }, () => {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const first = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((match) => match[1]!);
  const script = first.filter((file) => file.endsWith('.js')).reduce((sum, file) => sum + size(file), 0);
  const style = first.filter((file) => file.endsWith('.css')).reduce((sum, file) => sum + size(file), 0);
  assert.ok(script <= BUDGET.script, `the first load is ${script} bytes of script, over its budget of ${BUDGET.script}`);
  assert.ok(style <= BUDGET.style, `the first load is ${style} bytes of styles, over its budget of ${BUDGET.style}`);

  // The case, the change viewer, what colors code, the dialogs and what makes things move each wait until they are wanted.
  const all = readdirSync(join(dist, 'assets'));
  for (const late of ['case', 'change', 'highlight', 'palette', 'dialogs', 'stop', 'motion']) {
    const file = all.find((name) => name.startsWith(`${late}-`) && name.endsWith('.js'));
    assert.ok(file, `${late} is a file of its own`);
    assert.ok(!first.includes(`assets/${file}`), `${late} is not part of the first load`);
  }
  assert.deepEqual(all.filter((name) => /\.(woff2?|ttf|otf)$/.test(name)), [], 'no font is shipped: the page uses the fonts of the system it is on');
});

test("the tokens kept from Primer are the ones the panel's styles name", () => {
  assert.equal(readFileSync(OUTPUT, 'utf8'), generate(), 'panel/src/styles/primer.css is out of date. Run: node scripts/primer-tokens.ts');
});
