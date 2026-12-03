import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Group, PerspectiveCamera, Vector3 } from 'three';
import { createPerformerClearance, ensembleSpacing, performerScale, performerViewWidth, takeoverSpacing }
  from '../src/performer-layout.mjs';

const box=(x,y,z)=>new Box3(new Vector3(-x,-y,-z),new Vector3(x,y,z));
const costume=box(1.07,1.4,.67);

test('size is uniform and clothing-heavy performers receive more height than Dot', ()=>{
  const values=['dot','bear','fox'].map(slug=>performerScale(slug,1));
  assert.equal(values[0],1.76);
  assert.ok(values[2]>values[1] && values[1]>values[0]);
  values.forEach((height,index)=>assert.equal(performerScale(['dot','bear','fox'][index],2)*2,height));
  assert.throws(()=>performerScale('fox',0),/visible height/);
});

test('a tilted performer clears furniture in its path and comes down when it is hidden', ()=>{
  const keepClear=createPerformerClearance();
  const pivot=new Group();
  const table=box(2.6,.44,.7).translate(new Vector3(0,.44,.28));
  const crates=box(2.23,.37,.42).translate(new Vector3(0,1.25,.38));
  pivot.scale.setScalar(.95);
  pivot.rotation.set(.25,.4,-.31);
  const minimumY=()=>{
    pivot.updateMatrix();
    return costume.clone().applyMatrix4(pivot.matrix).min.y;
  };

  pivot.position.set(0,2.55,-.28);
  keepClear(costume,pivot,table,crates);
  assert.ok(minimumY()>crates.max.y);

  pivot.position.set(0,1.17,-.28);
  keepClear(costume,pivot,null,null);
  assert.ok(minimumY()>0 && pivot.position.y<1.8);

  pivot.position.set(0,2.55,-2.61);
  keepClear(costume,pivot,table,crates);
  assert.equal(pivot.position.y,2.55);

  pivot.position.set(0,1.17,-.28);
  keepClear(costume,pivot,null,crates,-.88);
  assert.ok(minimumY()>crates.max.y-.88);
});

test('both display shapes leave lateral room for the ensemble and booth takeover', ()=>{
  for (const aspect of [16/9,390/844]) for (const takeover of [false,true]) {
    const count=takeover?2:3;
    const width=performerViewWidth(count,takeover,true);
    const camera=new PerspectiveCamera(34,aspect,.06,100);
    const distance=Math.max(8.2,width/(2*Math.tan(17*Math.PI/180)*aspect));
    camera.position.set(0,3.1,distance*(takeover ? 1 : aspect>1 ? .77 : 1));
    camera.lookAt(0,2.16,0);
    camera.updateMatrixWorld();
    const scale=takeover ? .95 : .81;
    const edge=Math.abs(takeover?takeoverSpacing:ensembleSpacing)+.15+costume.max.x*scale;
    for (const direction of [-1,1]) {
      const projected=new Vector3(direction*edge,2.7,-.28+costume.max.z*scale).project(camera);
      assert.ok(Math.abs(projected.x)<1);
    }
  }
});
