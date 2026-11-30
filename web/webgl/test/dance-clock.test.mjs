import assert from 'node:assert/strict';
import test from 'node:test';
import { createDanceClock } from '../src/dance-clock.mjs';

test('a beat-synced track switch continues the same dance phrase', () => {
  const clock = createDanceClock();
  const frame = { playing: true, bpm: 120, currentRecord: 'outgoing' };
  const before = clock(.02, { ...frame, beat: 77.3 });
  const after = clock(.02, { ...frame, currentRecord: 'incoming', beat: 5.34 });
  assert.equal(Math.floor(before / 8), Math.floor(after / 8));
  assert.ok(Math.abs(after - 77.34) < .000001);
});

test('loop wraps and native clock corrections keep dance motion moving forward', () => {
  const clock = createDanceClock();
  const frame = { playing: true, bpm: 120, currentRecord: 'sample' };
  const values = [63.97, 56.01, 56.04, 55.6, 56.13].map(beat => clock(.02, { ...frame, beat }));
  assert.ok(values.slice(1).every((beat, index) => beat > values[index] && beat - values[index] < .061));
  assert.equal(clock(.02, { ...frame, playing: false, beat: 56.13 }), null);
  assert.equal(clock(.02, { ...frame, beat: 16 }), 16);
});
