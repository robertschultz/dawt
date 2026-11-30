import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { PROGRAM_MAX_AGE_MS, programSample, programTransport } from '../../src/program-clock.mjs';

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

const track={id:'fixture-recording',title:'Fixture track',artist:'Fixture artist'};
const telemetry={crossfader:0,decks:[{id:track.id,title:track.title,playing:true},{playing:false}]};

async function rendererFrame(renderer,{phase,playing,clockAge,connected=true}) {
  const source=readFileSync(new URL(renderer,import.meta.url),'utf8');
  const entry=source.slice(source.indexOf('async function pollNative()'),source.indexOf("activityPanel.addEventListener('toggle'"));
  const now=4000, wall=104000;
  const state={phase,connected,order:[track],candidates:[],queuedIds:[]};
  const program={connected,playing,current:track.id,sessionPhase:phase,positionSeconds:60,durationSeconds:240,
    clock:{beatPosition:124,bpm:124,sampledAtUnixMs:wall-clockAge}};
  const gestures=[];
  const context={Date:{now:()=>wall},performance:{now:()=>now},PROGRAM_MAX_AGE_MS,programSample,programTransport,
    liveBusy:false,busy:false,mutationRevision:0,nativeState:{phase:'playing'},followKey:track.id,
    follow:{program:{playing:true,current:track.id},receivedAt:3900},nativeError:'',nativeKey:'',liveLibrary:[track],
    renderLibrary:()=>{},notice:()=>{},updateButtons:()=>{},mark:event=>gestures.push(event),
    clamp:(value,lo,hi)=>Math.max(lo,Math.min(value,hi)),fetch:async()=>({ok:true,json:async()=>({state,telemetry,program})})};
  const frame=await runInNewContext(`(async()=>{${entry}; await pollNative(); return liveFrame();})()`,context);
  return {frame,gestures};
}

for (const [name,source] of [['WebGL','../src/dj.js'],['Unreal','../../src/dj.js']]) {
  test(`${name} only treats fresh deck readings as playing or paused`,async()=>{
    const stale=await rendererFrame(source,{phase:'stopped',playing:false,clockAge:3200,connected:false});
    assert.deepEqual(stale.gestures,[]);
    assert.equal(stale.frame.trackTitle,track.title);
    assert.equal(stale.frame.trackElapsed,60);
    assert.equal(stale.frame.beat,124);
    assert.equal(stale.frame.trackPaused,false);
    assert.equal(stale.frame.recordingPlaying,false);
    assert.equal(stale.frame.recordFinished,false);
    const cachedPlaying=await rendererFrame(source,{phase:'playing',playing:true,clockAge:2600});
    assert.equal(cachedPlaying.frame.trackElapsed,60);
    assert.equal(cachedPlaying.frame.recordingPlaying,false);
    const paused=await rendererFrame(source,{phase:'stopped',playing:false,clockAge:200});
    assert.deepEqual(paused.gestures,['pause']);
    assert.equal(paused.frame.trackPaused,true);
    assert.equal(paused.frame.recordFinished,true);
    const ended=await rendererFrame(source,{phase:'completed',playing:false,clockAge:3200,connected:false});
    assert.equal(ended.frame.recordFinished,true);
    const live=await rendererFrame(source,{phase:'playing',playing:true,clockAge:200});
    assert.equal(live.frame.trackElapsed,60.2);
    assert.equal(live.frame.recordingPlaying,true);
    assert.equal(live.frame.recordFinished,false);
  });
}
