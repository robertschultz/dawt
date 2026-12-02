import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderPixelRatio } from '../src/render-scale.mjs';

test('the render buffer keeps full quality at modest sizes', () => {
  assert.equal(renderPixelRatio(390,844,3),1.8);
  assert.equal(renderPixelRatio(1523,1470,1),1);
});

test('large high-density stages use fewer pixels at the same CSS size', () => {
  const scale=renderPixelRatio(1523,1470,2);
  assert(scale>1 && scale<1.8);
  assert(1523*1470*scale**2<=4_500_000);
});
