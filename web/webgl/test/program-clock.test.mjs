import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { PROGRAM_MAX_AGE_MS, programSample, programTransport } from '../../src/program-clock.mjs';
import { resolveActivity } from '../../src/dj-activity.js';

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
async function rendererFrames(renderer, updates) {
  const source=readFileSync(new URL(renderer,import.meta.url),'utf8');
  const entry=source.slice(source.indexOf('async function pollNative()'),source.indexOf("activityPanel.addEventListener('toggle'"));
  let now=4000;
  const gestures=[];
  const context={Date:{now:()=>now+100000},performance:{now:()=>now},PROGRAM_MAX_AGE_MS,programSample,programTransport,
    liveBusy:false,busy:false,mutationRevision:0,nativeState:{phase:'playing'},followKey:track.id,
    follow:{program:{playing:true,current:track.id},receivedAt:3900},nativeError:'',nativeKey:'',liveLibrary:[track],
    renderLibrary:()=>{},notice:()=>{},updateButtons:()=>{},mark:event=>gestures.push(event),
    activityHistory:{native:()=>{}},renderActivityHistory:()=>{},
    clamp:(value,lo,hi)=>Math.max(lo,Math.min(value,hi)),
    updateCount:updates.length, gestures,
    fetch:async()=>{
      const {phase,playing,clockAge,connected=true,wait=0,missing=false,offset=0,knownPaused=!playing}
        = updates.shift();
      now+=wait;
      const sample=now+100000-clockAge;
      const state={phase,connected,order:[track],candidates:[],queuedIds:[]};
      const program={connected,playing,current:track.id,sessionPhase:phase,positionSeconds:60,durationSeconds:240,
        clock:{beatPosition:124,bpm:124,sampledAtUnixMs:sample}};
      const telemetry=missing?null:{sampledAt:sample/1000+offset,crossfader:0,allDecksPaused:knownPaused,
        decks:[{id:track.id,title:track.title,playing},{playing:false}]};
      return {ok:true,json:async()=>({state,telemetry,program})};
    }};
  return runInNewContext(`(async()=>{${entry}
    const snapshots = [];
    for(let i=0;i<updateCount;i++){
      const start=gestures.length;
      await pollNative();
      snapshots.push({frame:liveFrame(),gestures:gestures.slice(start),state:nativeState});
    }
    return snapshots;
  })()`,context);
}

async function rendererFrame(renderer, update) {
  return (await rendererFrames(renderer,[update]))[0];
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

  test(`${name} does not revive a past Stop on stale manual playback`,async()=>{
    const snapshots=await rendererFrames(source,[
      {phase:'stopped',playing:false,clockAge:40},
      {phase:'stopped',playing:true,clockAge:20,wait:300},
      {phase:'stopped',playing:false,clockAge:3020,wait:3000,connected:false,knownPaused:false},
      {phase:'stopped',playing:false,clockAge:10,wait:300,missing:true},
      {phase:'stopped',playing:false,clockAge:10,wait:300,offset:.2},
      {phase:'stopped',playing:false,clockAge:10,wait:300,knownPaused:false},
      {phase:'stopped',playing:false,clockAge:10,wait:300}
    ]);
    const voiceStop={status:'confirmed',message:'VirtualDJ confirmed the decks are paused.'};
    const titles=Array.from(snapshots,({frame,state})=>resolveActivity({
      isNative:true,frame,state,agent:{voiceStop},recent:true,gesture:'pause'
    }).title);
    assert.deepEqual(titles,['Playback paused','','','','','','Playback paused']);
    assert.deepEqual(Array.from(snapshots,({frame})=>frame.transportPaused),[true,false,false,false,false,false,true]);
    assert.equal(snapshots[1].frame.recordingPlaying,true);
    assert.equal(snapshots[2].frame.recordingPlaying,false);
  });
}
