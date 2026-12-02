import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { boothCamFrame, createBoothCam } from '../src/booth-cam.mjs';

const now = 14_000;
const deck = (number,id,playing,extra={}) => ({
  deck:number, id, title:'Record '+id, playing, loaded:true, ...extra,
});
const empty = number => ({deck:number, loaded:false, playing:false});
const session = (phase, handoff) => ({
  id:'set', active:true, startedAt:10, phase, handoff, index:2,
  order:[{id:'a'},{id:'b'},{id:'c'},{id:'d'}],
});
const program = (current='c') => ({
  session:'set', current, playing:true, clock:{sampledAtUnixMs:13_800},
});

test('Booth Cam shows the actual C/D handoff on their crossfader sides',()=>{
  const snapshot = session('mixing',{from:'c',to:'d'});
  const rows=[empty(1), empty(2), deck(3,'c',true,{level:.6}), deck(4,'d',true,{level:.2})];
  const project = crossfader => boothCamFrame({now,session:snapshot,program:program(),telemetry:{
    sessionId:'set', sampledAt:13.8, crossfader, boothDecks:rows,
  }});
  assert.deepEqual(project(.34),{
    fresh:true, mixing:true, fader:.34,
    left:{deck:3,label:'Deck C',title:'Record c',status:'On air',playing:true,level:.6},
    right:{deck:4,label:'Deck D',title:'Record d',status:'Mixing in',playing:true,level:.2},
  });
  assert.equal(project(.72).left.status,'Fading out');
  assert.equal(project(.72).right.status,'On air');
  assert.equal(project(Infinity).fader,null);
});

test('a right-to-left handoff uses observed fader direction',()=>{
  const view=boothCamFrame({now,session:session('mixing',{from:'b',to:'c'}),program:program('b'),telemetry:{
    sampledAt:13.8, crossfader:.25,
    boothDecks:[empty(1),deck(2,'b',true),deck(3,'c',true),empty(4)],
  }});
  assert.equal(view.left.status,'On air');
  assert.equal(view.right.status,'Fading out');
  assert.equal(view.fader,.25);
});

test('a queued title only appears as cued on a matching paused native deck',()=>{
  const project = (incoming,overrides={}) => boothCamFrame({
    now,session:{...session('playing'),...overrides},program:program(),telemetry:{
      sampledAt:13.8, crossfader:0, boothDecks:[empty(1),empty(2),deck(3,'c',true),incoming],
    },
  });
  assert.equal(project(deck(4,'d',false)).right.status,'Cued');
  assert.equal(project(deck(4,'d',false)).fader,null);
  assert.equal(project(deck(4,'different',false)).right.title,'');
  assert.equal(project(deck(4,'d',false,{standby:true})).right.status,'Empty');
  assert.notEqual(project(deck(4,'d',false),{handoffHeld:true}).right.status,'Cued');
  const noCue=project(empty(4),{deckRotation:[1,2,3,4]});
  assert.equal(noCue.right.label,'Deck D');
  assert.equal(noCue.right.status,'Empty');
});

test('stale and mismatched snapshots cannot assert live labels or a blend',()=>{
  const snapshot = session('mixing',{from:'c',to:'d'});
  const sample={sessionId:'set',sampledAt:13.8,crossfader:.61,
    boothDecks:[deck(3,'c',true),deck(4,'d',true)]};
  const project = (telemetry,active=snapshot) => boothCamFrame({now,session:active,program:program(),telemetry});
  const stale = project({...sample,sampledAt:11});
  assert.equal(stale.fresh,false);
  assert.equal(stale.fader,null);
  assert.equal(stale.left.title,'');
  assert.equal(project({...sample,sessionId:'earlier'}).fresh,false);
  assert.equal(project(sample,{...snapshot,startedAt:13.9}).fresh,false);
  assert.equal(project({...sample,boothDecks:[deck(3,'c',true),deck(4,'d',false)]}).mixing,false);
  assert.equal(project({...sample,boothDecks:[deck(3,'c',true),deck(3,'c',true),deck(4,'d',true)]}).fader,null);
  assert.equal(project(sample,{...snapshot,handoff:{from:'x',to:'d'}}).fader,null);
});

test('the camera stays directly above the booth and frames both decks in portrait and landscape',()=>{
  const view=createBoothCam(THREE);
  assert.equal(view.group.visible,false);
  assert.ok(view.group.children.length>=10);
  for (const aspect of [.44,1,2.1]){
    view.update(aspect,{left:{playing:true},right:{status:'Cued'},fader:.23},{time:1});
    const direction=view.camera.getWorldDirection(new THREE.Vector3());
    assert.ok(direction.distanceTo(new THREE.Vector3(0,-1,0))<.00001);
    assert.ok(view.camera.right>=3.18-1e-5);
    assert.ok(view.camera.top>=1.9-1e-5);
  }
});
