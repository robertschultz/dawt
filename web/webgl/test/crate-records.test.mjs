import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crateRecords, crateSelectionTarget } from '../src/crate-records.mjs';

test('compilation duplicates keep the queued ID and leave the remixes distinct', () => {
  const remode = { id:'a', title:'Teenage Crime', artist:'Adrian Lux', remix:'Remode', duration:423.75 };
  const compilation = { ...remode, id:'b', title:'teenage crime', duration:423.8, album:'Axtone Ten' };
  const edit = { ...remode, id:'c', remix:'Radio Edit', duration:211 };
  const differentArtist = { ...remode, id:'d', artist:'Another Artist' };
  const result = crateRecords([remode,compilation,edit,differentArtist], ['b']);
  assert.deepEqual(result.map(track => track.id), ['b','c','d']);
  assert.equal(result[1].details, 'Adrian Lux · Radio Edit · 3:31');
  assert.equal(crateRecords([remode,compilation], ['b'], 'a')[0].id, 'a');
});

test('uncertain durations and different cuts never hide an exact record', () => {
  const base = { id:'a', title:'Pinkerton', artist:'Jeremy Olander', remix:'Original Mix' };
  const rows = [base,{ ...base, id:'b', album:'Taiga' },{ ...base,id:'c',duration:449 },
    { ...base,id:'d',duration:429 }];
  assert.deepEqual(crateRecords(rows,[]).map(track => track.id), ['a','b','c','d']);
});

test('crate selection tracks the upcoming mix without retargeting mid-blend', () => {
  const incoming = {id:'incoming'};
  const following = {id:'following'};
  assert.equal(crateSelectionTarget(incoming, {transitionIn:12}), 'incoming');
  assert.equal(crateSelectionTarget(following, {transitionIn:0, mixing:true}), '');
  assert.equal(crateSelectionTarget(following, {transitionIn:0, mixing:true, gesture:'prepare'}), '');
  assert.equal(crateSelectionTarget(following, {transitionIn:30}), '');
  assert.equal(crateSelectionTarget(following, {transitionIn:12}), 'following');
  assert.equal(crateSelectionTarget(following, {transitionIn:null, gesture:'prepare'}), 'following');
  assert.equal(crateSelectionTarget(following, {transitionIn:null}), '');
});
