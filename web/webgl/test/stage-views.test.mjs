import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createStageViews } from '../src/stage-views.mjs';
import { createVenueRuntime } from '../src/venue-runtime.mjs';

test('After Dark relights the same stage and restores the selected venue on exit',()=>{
  const scene=new THREE.Scene();
  const fill=new THREE.DirectionalLight(0xbad0ff,.85),rim=new THREE.DirectionalLight(0xd9eaff,1.45);
  const key=new THREE.DirectionalLight(0xfff0e3,2.35),ambient=new THREE.HemisphereLight(0xf1f2ff,0x434251,1.45);
  const camera=new THREE.PerspectiveCamera();
  scene.background=new THREE.Color(0xcccccc);
  scene.fog=new THREE.FogExp2(0xcccccc,.03);
  const views=createStageViews(THREE,scene,{visible(){}},{fill,rim,key,ambient});
  const count=scene.children.length;
  assert.equal(views.frameCamera(camera,{cameraView:'after-dark'},0,.05,true),camera);
  assert.ok(key.intensity<1);
  assert.ok(scene.background.r<.07);
  assert.equal(scene.children.length,count);
  scene.background=new THREE.Color(0x652f18);
  scene.fog=new THREE.FogExp2(0x652f18,.05);
  views.frameCamera(camera,{cameraView:'after-dark'},0,.05,true);
  views.frameCamera(camera,{cameraView:'wide'},0,.05,true);
  assert.equal(scene.background.getHex(),0x652f18);
  assert.equal(scene.fog.color.getHex(),0x652f18);
  assert.equal(key.intensity,2.35);
  assert.equal(rim.color.getHex(),0xd9eaff);
});

test('After Dark dims existing venue emissives and restores their authored power',async()=>{
  const scene=new THREE.Scene(),room=new THREE.Group();
  const windowLight=new THREE.MeshStandardMaterial({emissive:0xbfd3ff,emissiveIntensity:2.4});
  room.add(new THREE.Mesh(new THREE.PlaneGeometry(),windowLight));
  const status={classList:{add(){},remove(){}}};
  const fixture=Promise.withResolvers();
  const runtime=createVenueRuntime({scene,floor:{material:new THREE.MeshStandardMaterial()},status,load:()=>fixture.promise});
  runtime.show(0);
  fixture.resolve(room);
  await fixture.promise;
  runtime.update(30,0,1);
  assert.ok(windowLight.emissiveIntensity<.25);
  runtime.update(31,0,0);
  assert.equal(windowLight.emissiveIntensity,2.4);
});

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
