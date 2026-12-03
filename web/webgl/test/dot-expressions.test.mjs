import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bindDotEyes, createDotExpressionMotion } from '../src/dot-expressions.mjs';

function eyeMesh(name) {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([
    -.5,.1,.6, -.4,.3,.6, .4,.15,.6, .5,.35,.6,
  ],3));
  const material=new THREE.MeshStandardMaterial({color:0x090909,roughness:.42});
  material.name=name;
  return new THREE.Mesh(geometry,material);
}

test('Dot can close either sculpted eye independently with the existing meshes and materials', () => {
  const scene=new THREE.Group();
  const pearl=eyeMesh('Dot | Tinted pearl silicone PBR');
  const gasket=eyeMesh('Dot | Graphite eye gasket PBR');
  const glass=eyeMesh('Dot | Black optical glass PBR');
  scene.add(pearl,gasket,glass);
  const set=bindDotEyes(THREE,scene);
  assert.equal(typeof set,'function');
  assert.equal(scene.children.length,3);
  assert.deepEqual(pearl.geometry.morphAttributes,{});
  for (const mesh of [gasket,glass]) {
    const [left,right]=mesh.geometry.morphAttributes.position;
    const base=mesh.geometry.getAttribute('position');
    const moved=(target,index)=>base.getY(index)+target.getY(index);
    assert.ok(Math.abs(moved(left,0)-moved(left,1))<1e-6);
    assert.ok(Math.abs(moved(right,2)-moved(right,3))<1e-6);
    assert.equal(left.getY(2),0);
    assert.equal(right.getY(0),0);
    assert.equal(mesh.material.roughness,.42);
  }
  set(1,0);
  assert.deepEqual(gasket.morphTargetInfluences,[1,0]);
  assert.deepEqual(glass.morphTargetInfluences,[1,0]);
  set(0,1);
  assert.deepEqual(glass.morphTargetInfluences,[0,1]);
  set(1,1);
  assert.deepEqual(glass.morphTargetInfluences,[1,1]);
  set(0,0);
  assert.deepEqual(glass.morphTargetInfluences,[0,0]);
});

test('an unfamiliar body or existing eye morphs are left unchanged', () => {
  const scene=new THREE.Group(),glass=eyeMesh('Dot | Black optical glass PBR');
  scene.add(glass);
  assert.equal(bindDotEyes(THREE,scene),null);
  assert.deepEqual(glass.geometry.morphAttributes,{});
  const gasket=eyeMesh('Dot | Graphite eye gasket PBR');
  scene.add(gasket);
  gasket.geometry.morphAttributes.position=[gasket.geometry.getAttribute('position')];
  assert.equal(bindDotEyes(THREE,scene),null);
  assert.deepEqual(glass.geometry.morphAttributes,{});
});

test('enabled expressions blink frequently and wink occasionally on either eye', () => {
  for (const random of [0,.75]) {
    const expression=createDotExpressionMotion(()=>random);
    let previous='', firstWink=null, blinks=0, winks=0;
    for (let step=0;step<33*100;step++) {
      const [left,right]=expression(.01,true);
      const kind=left&&right?'blink':left?'left':right?'right':'';
      if (kind&&kind!==previous) {
        if (kind==='blink') blinks++;
        else {
          winks++;
          firstWink??=step/100;
          assert.equal(kind,random===0?'left':'right');
        }
      }
      previous=kind;
    }
    assert.ok(blinks>=4);
    assert.equal(winks,1);
    assert.ok(firstWink>=16.9&&firstWink<29.1);
  }
});

test('disabling expressions or suppressing them for reduced motion reopens both eyes and resets the timer', () => {
  const expression=createDotExpressionMotion(()=>0);
  for(let i=0;i<26;i++)expression(.05,true);
  assert.ok(expression(.01,true).every(value=>value>0));
  assert.deepEqual(expression(.01,false),[0,0]);
  assert.deepEqual(expression(30,false),[0,0]);
  assert.deepEqual(expression(.01,true),[0,0]);
});
