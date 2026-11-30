import assert from 'node:assert/strict';
import test from 'node:test';
import { Box2, Box3, Group, PerspectiveCamera, Vector3 } from 'three';
import { createSleeveClearance } from '../src/sleeve-clearance.mjs';

const box = (x, y, z) => new Box3(new Vector3(-x, -y, -z), new Vector3(x, y, z));

test('the lifted sleeve clears a nearby performer from frontal and cinematic cameras', () => {
  const fit = createSleeveClearance();
  const sleeve = new Group();
  const pivot = new Group();
  pivot.position.set(.2, 2.5, -.3);
  pivot.rotation.set(.1, -.4, .12);
  const performer = { pivot, bounds: box(.85, .88, .5), screenBounds: new Box2() };
  const sleeveBounds = box(.37, .42, .06);
  for (const cameraX of [-1.4, 0, 1.4]) {
    const camera = new PerspectiveCamera(34, 16/10, .06, 100);
    camera.position.set(cameraX, 3.1, 7.5);
    camera.lookAt(0, 1.8, 0);
    camera.updateMatrixWorld();
    sleeve.position.set(.6, 1.83, .58);
    sleeve.rotation.set(-.28, 0, .1);
    assert.ok(fit(sleeve, sleeveBounds, 1.02, camera, [performer]));
    assert.ok(sleeve.position.y > 1.02 && sleeve.position.y < 1.83);
    assert.equal(pivot.position.y, 2.5);

    sleeve.position.set(-2.3, 1.83, .58);
    assert.ok(fit(sleeve, sleeveBounds, 1.02, camera, [performer]));
    assert.equal(sleeve.position.y, 1.83);
  }
});
