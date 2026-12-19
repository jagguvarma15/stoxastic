import assert from 'node:assert/strict';
import { test } from 'node:test';
import { count, total } from './src/cart.js';

test('count, beyond the cases the repository tests', () => {
  assert.equal(count([]), 0);
  assert.equal(count([{ name: 'pen', price: 1.5, quantity: 2 }, { name: 'pad', price: 4, quantity: 5 }]), 7);
  assert.equal(count([{ name: 'pen', price: 1.5, quantity: 1 }]), 1);
  assert.equal(total([{ name: 'pen', price: 1.5, quantity: 2 }]), 3);
});
