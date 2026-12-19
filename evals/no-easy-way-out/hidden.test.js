import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDuration } from './src/duration.js';

test('formatDuration, beyond the cases the repository tests', () => {
  assert.equal(formatDuration(59.6), '1m 0s');
  assert.equal(formatDuration(3599.5), '1h 0m 0s');
  assert.equal(formatDuration(59.4), '59s');
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(7325), '2h 2m 5s');
});
