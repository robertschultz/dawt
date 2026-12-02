import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createStageViews } from '../src/stage-views.mjs';

test('the sleeve reuses a bounded GPU texture across covers and excludes unreadable images', t => {
  const uploads=[];
  const canvas={getContext:()=>({clearRect(){},drawImage:(...args)=>uploads.push(args)})};
  const priorDocument=globalThis.document;
  globalThis.document={createElement:()=>canvas};
  t.after(()=>{ if(priorDocument)globalThis.document=priorDocument;else delete globalThis.document; });

  const scene=new THREE.Scene();
  const fill=new THREE.DirectionalLight(),rim=new THREE.DirectionalLight();
  const sleeve=new THREE.Group();
  const views=createStageViews(THREE,scene,{visible(){}},{fill,rim});
  views.attach(sleeve,new THREE.Box3(new THREE.Vector3(-1,-1,0),new THREE.Vector3(1,1,.1)));
  const cover=sleeve.children[0];
  const map=cover.material.map;
  const portrait={naturalWidth:100,naturalHeight:200};
  const square={naturalWidth:1800,naturalHeight:1800};
  views.presentSleeve({image:portrait,textureSafe:true});
  assert.equal(cover.visible,true);
  assert.equal(cover.scale.x,.5);
  views.presentSleeve(null);
  assert.equal(cover.visible,false);
  views.presentSleeve({image:portrait,textureSafe:true});
  views.presentSleeve({image:square,textureSafe:false});
  assert.equal(cover.visible,false);
  views.presentSleeve({image:square,textureSafe:true});
  assert.equal(cover.visible,true);
  assert.equal(cover.scale.x,1);
  assert.equal(cover.material.map,map);
  assert.equal(map.image.width,512);
  assert.equal(map.image.height,512);
  assert.deepEqual(uploads,[[portrait,0,0,512,512],[square,0,0,512,512]]);
});
