import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNowRecord } from '../../src/now-record.js';

class Element extends EventTarget {
  children=[];
  style={setProperty(){}};
  classList={toggle(){}};
  child() { return this.children[0]; }
  append(child) {
    child.parent=this;
    this.children.push(child);
  }
  remove() { this.parent.children=this.parent.children.filter(child=>child!==this); }
  getContext() { return null; }
  animate(keyframes,options) {
    const calls=[];
    this.animation={keyframes,options,calls,play(){calls.push('play');},pause(){calls.push('pause');}};
    return this.animation;
  }
}

function motionPreference(t,reduced=false) {
  const media=Object.assign(new EventTarget(),{matches:reduced});
  globalThis.document={createElement:()=>new Element()};
  globalThis.matchMedia=()=>media;
  t.after(()=>{delete globalThis.document;delete globalThis.matchMedia;});
  return media;
}

test('Now Playing recovers delayed artwork and ignores earlier track callbacks',t=>{
  motionPreference(t);
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const stage=new Element();
  const record=createNowRecord(stage);
  const circle=stage.child().child().child();
  record.present('first','/first',true);
  const firstAttempt=circle.child();
  for (const wait of [750,1500,3000]) {
    const previous=circle.child();
    previous.dispatchEvent(new Event('error'));
    now+=wait;
    record.present('first','/first',true);
    assert.notEqual(circle.child(),previous);
    assert.equal(circle.child().src,'/first');
  }
  circle.child().dispatchEvent(new Event('error'));
  record.present('first','/first',true,'https://covers.example/first.jpg');
  circle.child().dispatchEvent(new Event('error'));
  const fallback=circle.child();
  assert.equal(fallback.src,'https://covers.example/first.jpg');

  record.present('second','/second',true);
  const incoming=circle.child();
  firstAttempt.dispatchEvent(new Event('error'));
  fallback.naturalWidth=500;
  fallback.dispatchEvent(new Event('load'));
  assert.equal(circle.child(),incoming);
  assert.equal(incoming.hidden,true);
  incoming.naturalWidth=500;
  incoming.dispatchEvent(new Event('load'));
  assert.equal(incoming.hidden,false);
});

test('record motion ignores brief unconfirmed transport gaps and keeps the same animation across a hide',t=>{
  motionPreference(t);
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const stage=new Element();
  const record=createNowRecord(stage);
  const face=stage.child().child();
  const spin=face.animation;
  assert.equal(spin.options.duration,3200);
  record.present('one','/one',true);
  const originalCover=face.child().child();
  now=150;
  record.present('one','/one',null);
  now=400;
  record.present('','',null);
  assert.equal(stage.hidden,true);
  now=800;
  record.present('one','/one',true);
  assert.equal(stage.hidden,false);
  assert.equal(face.animation,spin);
  assert.equal(face.child().child(),originalCover);
  assert.deepEqual(spin.calls,['pause','play']);

  now=1300;
  record.present('one','/one',null);
  now=3000;
  record.present('one','/one',null);
  record.present('one','/one',null);
  assert.deepEqual(spin.calls,['pause','play','pause']);
  record.present('one','/one',true);
  record.present('one','/one',false);
  record.present('one','/one',null);
  assert.deepEqual(spin.calls,['pause','play','pause','play','pause']);
});

test('record preserves reduced motion and a different record needs its own Play proof',t=>{
  const preference=motionPreference(t,true);
  const stage=new Element();
  const record=createNowRecord(stage);
  const spin=stage.child().child().animation;
  record.present('one','/one',true);
  assert.deepEqual(spin.calls,['pause']);
  preference.matches=false;
  preference.dispatchEvent(new Event('change'));
  assert.deepEqual(spin.calls,['pause','play']);
  record.present('two','/two',null);
  assert.deepEqual(spin.calls,['pause','play','pause']);
  record.present('two','/two',true);
  preference.matches=true;
  preference.dispatchEvent(new Event('change'));
  assert.deepEqual(spin.calls,['pause','play','pause','play','pause']);
  record.present('','',false);
  assert.deepEqual(spin.calls,['pause','play','pause','play','pause']);
});
