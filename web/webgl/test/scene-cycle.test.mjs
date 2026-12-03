import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSceneCycle} from '../src/scene-cycle.mjs';

test('automatic scene changes keep one traversal of the scene list before repeating',()=>{
  const cycle=createSceneCycle(['warehouse','desert','rooftop']);
  cycle.schedule(0,true);
  assert.equal(cycle.next(83_999,'desert',false),null);
  assert.equal(cycle.next(84_000,'desert',false),'rooftop');
  assert.equal(cycle.next(200_000,'rooftop',false),null,'one swap per scheduled interval');
  cycle.schedule(200_000,true);
  assert.equal(cycle.next(311_999,'rooftop',false),null);
  assert.equal(cycle.next(312_000,'rooftop',false),'warehouse');
  cycle.schedule(312_000,true);
  assert.equal(cycle.next(380_000,'warehouse',false),'desert');
});

test('a blocked cut waits, a manual reset starts a full interval, and off stays off',()=>{
  const cycle=createSceneCycle(['warehouse','desert']);
  cycle.schedule(0,true);
  assert.equal(cycle.next(84_000,'warehouse',true),null);
  assert.equal(cycle.next(95_000,'warehouse',false),'desert');
  cycle.schedule(95_000,true);
  cycle.schedule(110_000,true);
  assert.equal(cycle.next(160_000,'desert',false),null);
  assert.equal(cycle.next(178_000,'desert',false),'warehouse');
  cycle.schedule(180_000,false);
  assert.equal(cycle.next(500_000,'warehouse',false),null);
});
