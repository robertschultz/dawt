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
}

test('Now Playing recovers delayed artwork and ignores earlier track callbacks',t=>{
  globalThis.document={createElement:()=>new Element()};
  t.after(()=>delete globalThis.document);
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
