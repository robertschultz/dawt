import { Box2, Vector3 } from 'three';

export function createSleeveClearance() {
  const sleeveScreen = new Box2();
  const corner = new Vector3();

  function project(bounds, object, camera, output) {
    object.updateWorldMatrix(true, false);
    output.makeEmpty();
    for (let index = 0; index < 8; index++) {
      corner.set(index & 1 ? bounds.max.x : bounds.min.x,
        index & 2 ? bounds.max.y : bounds.min.y,
        index & 4 ? bounds.max.z : bounds.min.z);
      corner.applyMatrix4(object.matrixWorld).project(camera);
      output.expandByPoint(corner);
    }
  }

  return (sleeve, bounds, baseY, camera, visiblePerformers) => {
    for (const performer of visiblePerformers) {
      project(performer.bounds, performer.pivot, camera, performer.screenBounds);
    }
    function hasClearance(height) {
      sleeve.position.y = height;
      project(bounds, sleeve, camera, sleeveScreen);
      return visiblePerformers.every(({screenBounds}) =>
        sleeveScreen.max.x < screenBounds.min.x - .02 ||
        sleeveScreen.min.x > screenBounds.max.x + .02 ||
        sleeveScreen.max.y <= screenBounds.min.y - .02);
    }

    let upper = sleeve.position.y;
    if (hasClearance(upper)) return true;
    let lower = baseY;
    if (!hasClearance(lower)) return false;
    // Find the highest clear lift while keeping the performer in place.
    for (let step = 0; step < 6; step++) {
      const height = (upper + lower) / 2;
      if (hasClearance(height)) lower = height;
      else upper = height;
    }
    sleeve.position.y = lower;
    return true;
  };
}
