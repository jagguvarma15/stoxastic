import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roundPrice } from '../src/pricing.js';

test('rounds to whole cents', () => {
  assert.equal(roundPrice(2.344), 2.34);
});

test('half a cent rounds up', () => {
  assert.equal(roundPrice(1.005), 1.01);
});
