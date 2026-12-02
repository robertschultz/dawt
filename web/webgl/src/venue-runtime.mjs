import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { resolveVenue } from './venue-catalog.mjs';

function disposeVenue(group, materials = true) {
  const geometries = new Set(), surfaceMaterials = new Set(), textures = new Set();
  group.traverse(mesh => {
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.isInstancedMesh) mesh.dispose();
    if (materials && mesh.material) {
      for (const surface of [].concat(mesh.material)) surfaceMaterials.add(surface);
    }
  });
  for (const surface of surfaceMaterials) {
    for (const value of Object.values(surface)) {
      if (value?.isTexture) textures.add(value);
    }
    for (const {value} of Object.values(surface.uniforms ?? {})) {
      if (value?.isTexture) textures.add(value);
    }
    surface.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
}

function staticMeshes(source) {
  source.updateMatrixWorld(true);
  const groups = new Map();
  let mergeable = true;
  source.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material) || mesh.isSkinnedMesh || mesh.isInstancedMesh) {
      mergeable = false;
      return;
    }
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const key = [mesh.material.uuid,Boolean(geometry.index),...Object.keys(geometry.attributes).sort()].join('|');
    const group = groups.get(key) ?? {material:mesh.material,geometries:[]};
    group.geometries.push(geometry);
    groups.set(key,group);
  });
  const result = new THREE.Group();
  for (const {material,geometries} of groups.values()) {
    const combined = mergeable && mergeGeometries(geometries);
    if (combined) {
      const mesh = new THREE.Mesh(combined,material);
      mesh.receiveShadow = true;
      result.add(mesh);
    } else mergeable = false;
    for (const geometry of geometries) geometry.dispose();
  }
  if (!mergeable || !result.children.length) {
    disposeVenue(result,false);
    return source;
  }
  disposeVenue(source,false);
  return result;
}

export function createVenueRuntime({scene,floor,load,status}) {
  let current = null, generation = 0, visible = true;

  function show(id) {
    const venue = resolveVenue(id);
    const request = ++generation;
    status.textContent = 'WebGL stage ready';
    status.classList.add('station-live');
    scene.background = new THREE.Color(venue.color);
    scene.fog = new THREE.FogExp2(venue.color,venue.density);
    floor.material.color.setHex(venue.floor ?? venue.color).multiplyScalar(venue.floorTint ?? 1);
    if (current) {
      scene.remove(current.group);
      disposeVenue(current.group);
      current = null;
    }
    const install = next => {
      current = next;
      current.group.visible = visible;
      scene.add(current.group);
    };
    const unavailable = () => {
      if (request !== generation) return;
      status.textContent = 'Stage model unavailable. Using the studio background';
      status.classList.remove('station-live');
    };
    if (venue.build) {
      try { install(venue.build(THREE)); }
      catch { unavailable(); }
    } else if (venue.asset) {
      load(venue.asset).then(source => {
        if (request !== generation) disposeVenue(source);
        else install({group:staticMeshes(source)});
      }).catch(unavailable);
    }
    return venue;
  }

  return {show, visible(value) { visible=value; if(current)current.group.visible=value; },
    update(seconds,level) { if(visible)current?.update?.(seconds,level); }};
}
