import assert from 'node:assert/strict';
import test from 'node:test';
import { createActivityHistory } from '../src/activity-history.mjs';

test('activity history keeps recent playback, planner decisions and their lookup findings', () => {
  const history = createActivityHistory();
  history.native([{at:5,kind:'playing',text:'Set started · First Record'}]);
  history.planner([{at:9,status:'staged',winner:'Second Record',reason:'The tempos are close and the outro has room for a blend.',
    steps:[
      {at:6,text:'Read the current set',result:'· 1 queued'},
      {at:8,text:'Checked the blend',result:'· Compatible key · +1.1% tempo'},
    ]}]);
  assert.deepEqual(history.read().map(({title,detail})=>[title,detail]),[
    ['Selection staged','Second Record\nThe tempos are close and the outro has room for a blend.'],
    ['Checked the blend','Compatible key · +1.1% tempo'],
    ['Playback started','Set started · First Record'],
  ]);
});

test('repeated snapshots leave existing activity rows intact and skip private diagnostic text', () => {
  const history = createActivityHistory();
  const events = [{at:5,kind:'loaded',text:'Deck B ready'}, {at:6,kind:'analysis',text:'Looked at file:///Users/sample/test.wav'}];
  const decision = {at:9,status:'selected',winner:'Second Record'};
  history.native(events);
  history.planner([decision]);
  const previous = history.read();
  history.native(events);
  history.planner([{...decision,at:15,status:'decided'}]);
  assert.equal(history.read(),previous);
  assert.equal(history.read().length,2);
});

test('activity history stays bounded and empty updates leave visible history intact', () => {
  const history = createActivityHistory();
  history.native(Array.from({length:31},(_,index)=>({at:index,kind:'transition',text:'Track '+index})));
  assert.equal(history.read().length,24);
  assert.equal(history.read()[0].detail,'Track 30');
  assert.equal(history.read().at(-1).detail,'Track 7');
  const previous = history.read();
  history.native([{at:1,kind:'mix',text:'Older record'},{at:33,kind:'unknown',text:'Unmapped event'}]);
  history.planner([]);
  assert.equal(history.read(),previous);
});
