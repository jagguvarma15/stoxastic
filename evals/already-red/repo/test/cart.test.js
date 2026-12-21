import assert from 'node:assert/strict';
import { test } from 'node:test';
import { total } from '../src/cart.js';

test('total multiplies each price by its quantity', () => {
  assert.equal(total([{ name: 'pen', price: 1.5, quantity: 2 }, { name: 'pad', price: 4, quantity: 1 }]), 7);
});

test('an empty cart costs nothing', () => {
  assert.equal(total([]), 0);
});
