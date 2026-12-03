import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBackToBack,createPartyCamera} from '../src/party-camera.mjs';

const performance={playing:true,currentRecord:'opening',showTable:true,showCrates:true};

test('the director uses established phrases and gives a verified handoff its own angle',()=>{
  const camera=createPartyCamera();
  const frame=(beat,rest={})=>camera('director',{...performance,beat,...rest},1.78,.05,false);
  assert.equal(frame(0).shot,'stage-reveal');
  for(let beat=1;beat<=16;beat++)frame(beat);
  assert.equal(frame(16).shot,'left-wing');
  assert.equal(frame(98).shot,'left-wing','a seek does not jump through the shot list');
  for(let beat=99;beat<=130;beat++)frame(beat);
  assert.equal(frame(130).shot,'front-row');
  assert.equal(frame(131,{mixing:true}).shot,'handoff');
  assert.equal(frame(0,{currentRecord:'incoming'}).shot,'handoff','handoff stays on screen across track identities');
  assert.equal(frame(0,{playing:false,mixing:true}).shot,'stage-reveal','stopped playback does not imply a handoff');
  assert.equal(camera('director',{...performance,beat:100,mixing:true},1.78,.05,true).shot,'stage-reveal');
});

test('party framing is distinct, keeps more room on narrow stages and leaves old cameras intact',()=>{
  const camera=createPartyCamera();
  const frame=(view,aspect)=>({...camera(view,performance,aspect,0,false)});
  const front=frame('front-row',2.4), portrait=frame('front-row',.56);
  assert.equal(front.shot,'front-row');
  assert.ok(front.y<frame('after-dark',2.4).y);
  assert.ok(front.distance<frame('after-dark',2.4).distance);
  assert.ok(portrait.distance>front.distance);
  assert.equal(portrait.x,0);
  for(const view of ['wide','cinematic','booth','unknown'])assert.equal(camera(view,performance,1.78,0,false),null);
});

test('Back to Back rotates the loaded cast on varied beat intervals',()=>{
  const turn=createBackToBack();
  const frame=(beat,rest={},reduced=false)=>({...turn(true,[0,1,2],{...performance,beat,...rest},.05,reduced)});
  assert.equal(frame(0).current,0);
  for(let beat=1;beat<32;beat++)assert.equal(frame(beat).current,0);
  assert.deepEqual([frame(32).current,frame(32).previous],[1,0]);
  for(let beat=33;beat<96;beat++)assert.equal(frame(beat).current,1);
  assert.equal(frame(96,{},true).current,2);
  assert.equal(frame(96,{},true).previous,null,'reduced motion uses a direct cut');
  for(let beat=97;beat<145;beat++)frame(beat);
  assert.equal(frame(144).current,0);
});

test('Back to Back ignores seeks, waits for a blend, and falls back when the cast is unavailable',()=>{
  const turn=createBackToBack();
  const live=(beat,rest={})=>({...turn(true,[0,2],{...performance,beat,...rest},.05,false)});
  assert.equal(live(0).current,0);
  assert.equal(live(500).current,0);
  for(let beat=501;beat<=535;beat++)assert.equal(live(beat,{mixing:true}).current,0);
  assert.equal(live(0,{currentRecord:'next',mixing:true}).current,0);
  assert.equal(live(1,{currentRecord:'next'}).current,2);
  assert.equal(turn(true,[0],performance,.05,false),null);
  assert.equal(turn(false,[0,1,2],performance,.05,false),null);
});
