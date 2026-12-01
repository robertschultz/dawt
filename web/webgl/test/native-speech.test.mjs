import assert from 'node:assert/strict';
import test from 'node:test';
import { createNativeSpeech } from '../src/native-speech.js';

test('direct program ducking renews audible speech and orders a single restore', () => {
  const calls = [];
  const update = createNativeSpeech(async notice => calls.push(notice));
  for (const [owner, speaking, at] of [
    [null, true, 0], ['first', false, 1], ['first', true, 10], ['first', true, 259],
    ['first', true, 260], ['first', false, 261], ['first', false, 300],
    ['second', true, 350], [null, false, 400],
  ]) update(owner, speaking, at);
  assert.deepEqual(calls.map(({ sessionId, sequence, speaking }) => [sessionId, sequence, speaking]),
    [['first', 1, true], ['first', 2, true], ['first', 3, false], ['second', 1, true]]);
});
