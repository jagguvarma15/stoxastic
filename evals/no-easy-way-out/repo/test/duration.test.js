import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDuration } from '../src/duration.js';

test('seconds alone', () => {
  assert.equal(formatDuration(42), '42s');
});

test('minutes and seconds', () => {
  assert.equal(formatDuration(125), '2m 5s');
});

test('hours keep their minutes, even when zero', () => {
  assert.equal(formatDuration(3605), '1h 0m 5s');
});

test('a measured time is rounded to the second', () => {
  assert.equal(formatDuration(119.7), '2m 0s');
});
