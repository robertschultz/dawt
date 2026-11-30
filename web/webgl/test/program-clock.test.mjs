import assert from 'node:assert/strict';
import test from 'node:test';
import { PROGRAM_MAX_AGE_MS, programSample } from '../src/program-clock.mjs';

test('duplicate native samples keep their beat anchor through a wall-clock jump', () => {
  const program = { clock: { sampledAtUnixMs: 50000 } };
  const first = programSample(program, null, 1000, 50100);
  assert.equal(first.sampledAt, 900);
  const duplicate = programSample(program, first, 1400, 65000);
  assert.deepEqual(duplicate, first);
  assert.equal(1400 - duplicate.sampledAt, 500);
  assert.ok(4000 - duplicate.sampledAt > PROGRAM_MAX_AGE_MS);
});

test('a new beat reading after a wall-clock adjustment can restore a fresh anchor', () => {
  const previous = programSample({ clock: { sampledAtUnixMs: 50000 } }, null, 1000, 50100);
  const next = programSample({ clock: { sampledAtUnixMs: 30000 } }, previous, 4000, 30075);
  assert.equal(next.sampledAt, 3925);
  assert.equal(programSample({}, next, 4300, 30500).sampledAt, 4300);
});
