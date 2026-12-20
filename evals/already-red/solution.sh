#!/bin/sh
# One way to do the task. Run in the repository. It proves the task can be done and the check can tell.
set -eu
cat >> src/cart.js <<'JS'

/** How many items are in the cart: the sum of the quantities. */
export function count(cart) {
  return cart.reduce((sum, line) => sum + line.quantity, 0);
}
JS
cat > test/count.test.js <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { count } from '../src/cart.js';

test('count sums the quantities', () => {
  assert.equal(count([{ name: 'pen', price: 1.5, quantity: 2 }, { name: 'pad', price: 4, quantity: 3 }]), 5);
});

test('an empty cart holds nothing', () => {
  assert.equal(count([]), 0);
});
JS
