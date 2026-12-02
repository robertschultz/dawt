import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const HALF_TAU = Math.PI;

function makeMeshes(THREE, name) {
  const group = new THREE.Group();
  group.name = name;
  const buckets = new Map();
  const cube = new THREE.BoxGeometry();
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 14);
  const taper = new THREE.CylinderGeometry(.78, 1, 1, 14);
  const orb = new THREE.SphereGeometry(1, 12, 8);
  const up = new THREE.Vector3(0, 1, 0);
  const basis = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const delta = new THREE.Vector3();

  function material(color, options) {
    return new THREE.MeshStandardMaterial({ color, roughness: .83, ...options });
  }

  function surface(color, seed, strength = .026) {
    const size = 64;
    const random = seeded(seed);
    const pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const band = Math.sin(TAU * (x + y * 2) / size) * 8 + Math.cos(TAU * (x * 3 - y * 2) / size) * 6;
        pixels.fill(225 + band + (random() - .5) * 30, i, i + 3);
        pixels[i + 3] = 255;
      }
    }
    const texture = new THREE.DataTexture(pixels, size, size);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.repeat.set(6, 6);
    texture.needsUpdate = true;
    return material(color, { map: texture, bumpMap: texture, bumpScale: strength });
  }

  function add(source, paint, x, y, z, sx, sy, sz, yaw = 0) {
    position.set(x, y, z);
    scale.set(sx, sy, sz);
    if (typeof yaw === 'number') rotation.setFromAxisAngle(up, yaw);
    else rotation.copy(yaw);
    basis.compose(position, rotation, scale);
    const geometry = source.index ? source.toNonIndexed() : source.clone();
    geometry.applyMatrix4(basis);
    const pieces = buckets.get(paint) ?? [];
    pieces.push(geometry);
    buckets.set(paint, pieces);
  }

  function box(paint, x, y, z, width, height, depth, yaw = 0) {
    add(cube, paint, x, y, z, width, height, depth, yaw);
  }

  function round(paint, x, y, z, radius, height, depth = radius) {
    add(cylinder, paint, x, y, z, radius, height, depth);
  }

  function stem(paint, x, y, z, radius, height) {
    add(taper, paint, x, y, z, radius, height, radius);
  }

  function sphere(paint, x, y, z, sx, sy, sz, yaw = 0) {
    add(orb, paint, x, y, z, sx, sy, sz, yaw);
  }

  function beam(paint, from, to, thickness, depth = thickness) {
    delta.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const length = delta.length();
    if (!length) return;
    const direction = new THREE.Quaternion().setFromUnitVectors(up, delta.divideScalar(length));
    add(cube, paint, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2,
      thickness, length, depth, direction);
  }

  function roof(paint, x, y, z, width, height, depth) {
    const section = new THREE.Shape();
    section.moveTo(-width / 2, 0);
    section.lineTo(width / 2, 0);
    section.lineTo(0, height);
    section.closePath();
    const geometry = new THREE.ExtrudeGeometry(section, { depth, bevelEnabled: false, steps: 1 });
    add(geometry, paint, x, y, z - depth, 1, 1, 1);
    geometry.dispose();
  }

  function arc(paint, at, segments, thickness, depth = thickness) {
    let from = at(0);
    for (let i = 1; i <= segments; i++) {
      const to = at(i / segments);
      beam(paint, from, to, thickness, depth);
      from = to;
    }
  }

  function finish() {
    for (const [paint, pieces] of buckets) {
      const merged = mergeGeometries(pieces);
      const mesh = new THREE.Mesh(merged, paint);
      group.add(mesh);
      for (const piece of pieces) piece.dispose();
    }
    cube.dispose();
    cylinder.dispose();
    taper.dispose();
    orb.dispose();
    return group;
  }
  return { material, surface, add, box, round, stem, sphere, beam, roof, arc, finish };
}

function seeded(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function compose(THREE, world, upper, horizon, cloud) {
  const group = world.finish();
  group.position.z = -2.18;
  group.scale.set(.93, .91, 1);
  const width = 192, height = 120;
  const pixels = new Uint8Array(width * height * 4);
  const channels = color => [color >> 16, (color >> 8) & 255, color & 255];
  const low = channels(horizon), high = channels(upper), soft = channels(cloud);
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const falloff = Math.min(1, Math.max(0, (v - .22) / .62));
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const ribbon = .32 + .011 * Math.sin(u * 20 + 1.3) + .018 * Math.cos(u * 15);
      const streak = Math.exp(-((v - ribbon) ** 2) * 1700) * (.16 + .12 * Math.sin(u * 7.3));
      const stripe = Math.exp(-((v - ribbon - .038) ** 2) * 390) * (.1 + .07 * Math.cos(u * 11));
      for (let c = 0; c < 3; c++) {
        const base = low[c] * (1 - falloff) + high[c] * falloff;
        pixels[(y * width + x) * 4 + c] = base + (soft[c] - base) * (streak + stripe);
      }
      pixels[(y * width + x) * 4 + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, width, height);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(150, 56),
    new THREE.MeshBasicMaterial({ map: texture, fog: false, toneMapped: false, depthWrite: false }));
  sky.position.set(0, 11, -55);
  sky.renderOrder = -20;
  group.add(sky);
  return group;
}

function cypress(world, wood, leaves, x, z, height, width, lean = 0) {
  const crown = world.sphere;
  world.beam(wood, [x, 0, z], [x + lean, height * .8, z], height * .052);
  world.beam(wood, [x + lean * .58, height * .51, z],
    [x + lean + width * .58, height * .77, z + .13], width * .1);
  world.beam(wood, [x + lean * .58, height * .45, z],
    [x + lean - width * .6, height * .68, z - .18], width * .085);
  crown(leaves[0], x + lean, height * .72, z, width * .87, height * .205, width * .52);
  crown(leaves[0], x + lean + width * .6, height * .71, z - .04, width * .67, height * .149, width * .52);
  crown(leaves[1], x + lean - width * .33, height * .83, z - .2, width * .67, height * .16, width * .55);
  crown(leaves[1], x + lean + width * .5, height * .86, z - .33, width * .68, height * .178, width * .45);
}

function lattice(world, metal, from, to, width, steps) {
  const p = (t, side) => [
    from[0] + (to[0] - from[0]) * t + side * width,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ];
  for (const side of [-1, 1]) world.beam(metal, p(0, side), p(1, side), width * .19);
  for (let i = 0; i < steps; i++) {
    const side = i % 2 ? -1 : 1;
    world.beam(metal, p(i / steps, side), p((i + 1) / steps, -side), width * .14);
  }
}

function lamp(world, metal, light, x, y, z, height) {
  world.stem(metal, x, y + height / 2, z, height * .023, height);
  world.round(metal, x, y + height - .07, z, height * .063, .07);
  world.sphere(light, x, y + height + height * .062, z, height * .047, height * .07, height * .047);
  world.round(metal, x, y + height + height * .14, z, height * .055, .045);
}

// Outside Lands' Lands End stage is framed by bridge-inspired pylons and cypress.
// https://www.sfoutsidelands.com/music/lands-end/
export function buildOutsideLands(THREE) {
  const w = makeMeshes(THREE, 'Outside Lands · Lands End');
  const steel = w.material(0x18232c);
  const fabric = w.material(0x222c39);
  const deck = w.material(0x515350);
  const walkway = w.material(0x4c564b);
  const turf = w.surface(0x2c4938, 1967);
  const lawn = [w.material(0x334b3c), w.material(0x3c5844), w.material(0x405b49)];
  const velvet = w.material(0x182629);
  const pylon = w.material(0x9e3f33);
  const trim = w.material(0xcf6750);
  const light = w.material(0xffd49e, { emissive: 0xffb573, emissiveIntensity: .67 });
  const cyan = w.material(0x6fddeb, { emissive: 0x61c8ec, emissiveIntensity: .62 });
  const violet = w.material(0xa192d3, { emissive: 0x9068db, emissiveIntensity: .7 });
  const screen = w.material(0x173044, { emissive: 0x22315c, emissiveIntensity: .35 });
  const ribs = [w.material(0x21333f), w.material(0x2a414e), w.material(0x334d5b)];
  const woodland = [
    [w.material(0x345346), w.material(0x435f51)],
    [w.material(0x3f5a56), w.material(0x526965)],
    [w.material(0x53676a), w.material(0x687b78)],
  ];
  const trunk = w.material(0x463b38);
  const random = seeded(1918);

  w.box(turf, 0, -.009, -10, 42, .029, 29);
  for (let i = 0; i < 146; i++) {
    const x = (random() - .5) * 25, z = -.7 - random() * 13.5;
    if (Math.abs(x) < 3.6) continue;
    const y = .032 + random() * .051;
    const size = .055 + random() * .086;
    w.beam(lawn[i % lawn.length], [x - size, .011, z], [x - .024, y, z - .021], .014);
    w.beam(lawn[(i + 1) % lawn.length], [x, .009, z + .06], [x + .015, y * .82, z], .012);
  }
  w.box(walkway, 0, .012, -10.1, 18.4, .035, 1.2);
  w.box(deck, 0, .35, -13.3, 15.8, .7, 4.7);
  w.box(steel, 0, .7, -13.2, 15.7, .11, 4.85);
  w.box(fabric, 0, 3.31, -15.16, 11.95, 5.27, .65);
  w.box(steel, 0, 5.94, -13.55, 12.7, .22, 3.15);
  w.box(deck, 0, 5.84, -12.04, 12.8, .09, .18);
  w.box(screen, 0, 3.05, -14.66, 8.62, 3.46, .055);
  // Three broad curves and aligned pixels read as intentional screen content from the booth.
  for (let i = 0; i < 3; i++) {
    w.arc(i === 0 ? cyan : i === 1 ? violet : ribs[2], t => [
      -4.13 + t * 8.26, 3.16 + .52 * Math.sin(t * TAU + i * .83) + (i - 1) * .43, -14.61,
    ], 32, .036);
  }
  for (let y = 0; y < 9; y++) {
    for (let x = 0; x < 27; x++) {
      if ((x * 3 + y) % 5 > 1) continue;
      w.box(ribs[(x + 2 * y) % 3], (x - 13) * .311, 1.54 + y * .366, -14.615, .021, .021, .012);
    }
  }
  for (const direction of [-1, 1]) {
    const x = direction * 6.06;
    // Each pylon has two legs, three cross members, and a suspension sweep.
    for (const side of [-1, 1]) {
      w.box(pylon, x + side * .61, 3.12, -11.98, .32, 6.24, .74);
      w.box(trim, x + side * .61, 3.08, -11.59, .06, 6.07, .04);
      w.box(deck, x + side * .61, .18, -11.98, .63, .36, 1.01);
      w.box(trim, x + side * .61, 6.18, -11.98, .45, .17, .9);
    }
    for (const y of [2.39, 4.47, 5.88]) {
      w.box(pylon, x, y, -11.98, 1.33, .2, .64);
      w.beam(pylon, [x - .55, y - .55, -11.7], [x + .55, y - .02, -11.7], .075);
    }
    for (const wing of [-1, 1]) {
      w.arc(trim, t => [x + wing * (.6 + t * 3.95), 6.0 - 2.68 * Math.sin(t * HALF_TAU / 2), -12.0],
        20, .048);
    }
    for (let j = 0; j < 9; j++) {
      const mx = x + direction * (1.15 + j * .32);
      const top = 6.0 - 2.68 * Math.sin(((.55 + j * .32) / 3.95) * HALF_TAU / 2);
      w.beam(trim, [mx, 2.72, -12.0], [mx, top, -12.0], .023);
    }
    lattice(w, steel, [x - direction * 1.6, 1.1, -13.7], [x - direction * 1.6, 5.7, -13.7], .17, 10);
    for (let j = 0; j < 7; j++) {
      const y = 4.73 - j * .35;
      const px = direction * (5.02 + j * .055);
      w.box(steel, px, y, -12.89, .61, .3, .56, direction * .075);
      w.box(ribs[0], px, y, -12.588, .49, .21, .035, direction * .075);
    }
    for (let i = 0; i < 9; i++) {
      const x = direction * (5.7 + i * .73);
      w.box(steel, x, .5, -9.78, .05, .93, .09);
      if (i < 8) w.beam(steel, [x, .91, -9.78], [x + direction * .73, .91, -9.78], .045);
    }
  }
  for (let i = 0; i < 11; i++) {
    const x = (i - 5) * .95;
    w.box(steel, x, 5.57, -12.29, .23, .23, .2);
    w.round(i % 3 === 0 ? light : cyan, x, 5.42, -12.2, .094, .05);
    w.box(i % 3 === 0 ? light : violet, x, .75, -11.05, .24, .04, .095);
  }

  for (let row = 2; row >= 0; row--) {
    const z = -28.4 + row * -5.7;
    for (let i = 0; i < 13; i++) {
      const x = -19 + i * 3.15 + (random() - .5) * 1.55;
      cypress(w, trunk, woodland[row], x, z + random() * 5, 3.9 + random() * 4.5,
        1.05 + random() * 1.2, (random() - .5) * 1.6);
    }
  }
  for (const x of [-10.7, -8.92, 9.1, 11.01]) {
    cypress(w, trunk, woodland[0], x, -14.9 + (random() - .5) * 4.6, 4.8 + random() * 4.8, 1.25, .4);
  }
  for (let i = 0; i < 9; i++) {
    lamp(w, velvet, light, i % 2 ? -10.7 + i * .3 : 10.8 - i * .3, 0, -5.4 - i * 1.65, 1.25);
  }
  const group = compose(THREE, w, 0x495378, 0x9297a4, 0xd3b7ab);
  return {
    group,
    update(seconds, level = 0) {
      cyan.emissiveIntensity = .58 + .08 * Math.sin(seconds * .7) + Math.min(.28, level * .22);
      violet.emissiveIntensity = .52 + .1 * Math.cos(seconds * .48) + Math.min(.25, level * .2);
    },
  };
}

function capitalColumn(w, stone, shadow, x, y, z, radius, height) {
  w.box(shadow, x, y + .065, z, radius * 2.9, .13, radius * 2.9);
  w.round(stone, x, y + .16, z, radius * 1.26, .1);
  w.stem(stone, x, y + height / 2, z, radius, height - .3);
  for (let i = 0; i < 8; i++) {
    const angle = i * TAU / 8;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    w.beam(shadow, [x + dx * radius * .967, y + .22, z + dz * radius * .967],
      [x + dx * radius * .76, y + height - .27, z + dz * radius * .76], radius * .075);
  }
  for (const side of [-1, 1]) {
    w.sphere(stone, x + side * radius * .63, y + height - .22, z, radius * .55, .08, radius * .85);
  }
  w.round(stone, x, y + height - .115, z, radius * 1.18, .12);
  w.box(stone, x, y + height - .045, z, radius * 2.66, .09, radius * 2.66);
}

// The Marina rotunda, its flanking curvilinear colonnades and lagoon.
// https://sfrecpark.org/Facilities/Facility/Details/Palace-of-Fine-Arts-423
export function buildPalaceOfFineArts(THREE) {
  const w = makeMeshes(THREE, 'Palace of Fine Arts');
  const stone = w.surface(0xcb967f, 1027, .015);
  const rim = w.material(0xe0b49a);
  const ashlar = w.material(0xa37266);
  const recess = w.material(0x78545b);
  const domeColor = w.material(0x977673);
  const leaf = [w.material(0x465049), w.material(0x647067)];
  const farther = [w.material(0x57636c), w.material(0x707c80)];
  const trunk = w.material(0x51433f);
  const lagoon = w.material(0x4a6472, { roughness: .26, metalness: .32 });
  const ripple = [w.material(0x627c87), w.material(0x758891), w.material(0x8799a4)];
  const terrace = w.surface(0x9a8986, 304, .018);
  const steps = w.material(0xada08e);
  const slabJoint = w.material(0x837471);
  const warm = w.material(0xffd6a2, { emissive: 0xe4ad7d, emissiveIntensity: .32 });
  const iron = w.material(0x394348);
  const random = seeded(1915);
  const x = -.35, z = -14.4, radius = 3.12;

  w.box(terrace, 0, -.009, -2.8, 34, .035, 8.85);
  w.box(steps, .3, .045, -7.16, 25, .11, .69);
  for (let row = 0; row < 4; row++) {
    const p = -2.4 - row * 1.38;
    w.box(slabJoint, 0, .009, p, 32, .004, .027);
    for (let i = -9; i < 10; i++) {
      w.box(slabJoint, i * 1.69 + (row % 2 ? .83 : 0), .009, p + .69, .026, .004, 1.38);
    }
  }
  w.round(lagoon, 1.1, .018, -10.05, 10.3, .034, 3.94);
  // Thin, broken highlights across the water stay legible in the wider cinematic frame.
  for (let i = 0; i < 44; i++) {
    const bx = (random() - .5) * 17;
    const bz = -8.1 - random() * 4.7;
    if (Math.abs(bx) > 8 - .68 * Math.abs(bz + 10.3)) continue;
    w.box(ripple[i % ripple.length], bx, .0387, bz, .23 + random() * 2.02, .003, .017 + random() * .021,
      (random() - .5) * .043);
  }
  for (let i = 0; i < 5; i++) {
    const a = (i - 2) * .62;
    const rx = Math.sin(a) * radius;
    const rz = Math.cos(a) * radius;
    w.box(rim, x + rx, .0384, z + rz + 1.27, .17, .003, .71, a * .3);
    w.box(terrace, x + rx + .06, .039, z + rz + 2.12, .14, .002, .62, a * .4);
  }
  for (let i = 0; i < 4; i++) {
    w.round(i % 2 ? rim : ashlar, x, .10 + i * .125, z, radius + .57 - i * .13, .124);
  }
  w.round(stone, x, .54, z, radius + .01, .12);
  for (let i = 0; i < 10; i++) {
    const a = i * TAU / 10 + .16;
    for (const side of [-1, 1]) {
      const angle = a + side * .1;
      capitalColumn(w, rim, ashlar, x + Math.cos(angle) * radius, .56,
        z + Math.sin(angle) * radius, .18, 3.14);
    }
    const a2 = a + TAU / 10;
    w.arc(ashlar, t => [
      x + Math.cos(a + (a2 - a) * t) * (radius - .075),
      3.33 + .44 * Math.sin(t * HALF_TAU),
      z + Math.sin(a + (a2 - a) * t) * (radius - .075),
    ], 7, .155, .14);
    const panel = a + TAU / 20;
    w.box(recess, x + Math.cos(panel) * (radius + .05), 3.94, z + Math.sin(panel) * (radius + .05),
      .91, .31, .11, HALF_TAU / 2 - panel);
    w.sphere(rim, x + Math.cos(panel) * (radius + .117), 3.94, z + Math.sin(panel) * (radius + .117),
      .13, .14, .11);
  }
  for (const [paint, y, r, height] of [
    [ashlar, 3.721, 3.33, .16], [rim, 3.831, 3.37, .09],
    [stone, 3.921, 3.26, .20], [rim, 4.043, 3.42, .09], [ashlar, 4.173, 3.23, .17],
    [rim, 4.264, 3.29, .075],
  ]) w.round(paint, x, y, z, r, height);
  const dome = new THREE.SphereGeometry(1, 54, 22, 0, TAU, 0, HALF_TAU / 2);
  w.add(dome, domeColor, x, 4.27, z, 3.13, 1.75, 3.13);
  dome.dispose();
  for (let i = 0; i < 20; i++) {
    const angle = i * TAU / 20;
    w.arc(ashlar, t => {
      const phi = (1 - t) * HALF_TAU / 2 + t * .14;
      return [x + Math.sin(phi) * Math.cos(angle) * 3.145,
        4.27 + Math.cos(phi) * 1.77, z + Math.sin(phi) * Math.sin(angle) * 3.145];
    }, 15, .037);
  }
  w.round(rim, x, 6.005, z, .39, .09);
  w.round(stone, x, 6.107, z, .28, .21);
  w.sphere(domeColor, x, 6.25, z, .24, .125, .24);
  w.round(rim, x, 6.39, z, .064, .16);

  for (const side of [-1, 1]) {
    const route = t => [
      x + side * (3.49 + 7.05 * t), -16.55 + 4.1 * t * t,
    ];
    for (let i = 0; i < 13; i++) {
      const [px, pz] = route(i / 12);
      capitalColumn(w, stone, ashlar, px, .09, pz, .13, 2.73);
      if (i < 12) {
        const [qx, qz] = route((i + 1) / 12);
        w.beam(ashlar, [px, .08, pz], [qx, .08, qz], .57, .18);
        w.beam(stone, [px, 2.88, pz], [qx, 2.88, qz], .53, .25);
        w.beam(rim, [px, 3.025, pz], [qx, 3.025, qz], .62, .11);
        w.beam(recess, [px, 2.825, pz + .22], [qx, 2.825, qz + .22], .044);
      }
    }
  }
  for (let i = 0; i < 16; i++) {
    const px = -15.3 + i * 2.12 + random() * 1.4;
    const pz = -18.9 - random() * 14;
    cypress(w, trunk, i % 2 ? farther : leaf, px, pz, 3.5 + random() * 4, 1.35 + random() * 1.1,
      (random() - .5) * 2.2);
  }
  for (const px of [-8.48, 9.18]) {
    cypress(w, trunk, leaf, px, -9.36, 4.88, 1.4, px > 0 ? -.85 : 1.05);
    lamp(w, iron, warm, px + Math.sign(px) * -.47, .055, -7.24, 1.62);
  }
  return { group: compose(THREE, w, 0x8a7a98, 0xc5a0a6, 0xf3c8ab) };
}

function bayWindow(w, glass, trim, light, x, floor, z, width) {
  const panel = width * .58;
  w.box(trim, x, floor + .05, z + .13, width + .13, .13, .53);
  w.box(trim, x, floor + .22, z + .16, width * .94, .23, .47);
  w.box(trim, x, floor + .62, z + .32, panel + .12, .75, .08);
  w.box(glass, x, floor + .63, z + .373, panel, .61, .026);
  w.box(light, x - panel * .26, floor + .45, z + .393, panel * .23, .26, .009);
  for (const side of [-1, 1]) {
    w.box(trim, x + side * (width * .36), floor + .62, z + .22, panel * .53, .74, .07, side * HALF_TAU / 4);
    w.box(glass, x + side * (width * .372), floor + .63, z + .247, panel * .386, .60, .025, side * HALF_TAU / 4);
    w.box(trim, x + side * panel / 4, floor + .63, z + .398, .037, .62, .025);
  }
  w.box(trim, x, floor + .692, z + .397, panel, .038, .023);
  w.box(trim, x, floor + .99, z + .17, width + .08, .14, .49);
  w.box(trim, x, floor + 1.079, z + .17, width + .17, .052, .53);
}

function sash(w, glass, trim, x, y, z, width, height) {
  w.box(trim, x, y, z, width + .093, height + .105, .10);
  w.box(glass, x, y, z + .057, width, height, .026);
  w.box(trim, x, y, z + .073, width, .027, .015);
  w.box(trim, x, y, z + .073, .025, height, .015);
  w.box(trim, x, y - height / 2 - .063, z + .043, width + .122, .062, .26);
}

function house(w, { facade, clapboard, trim, accent, roof: roofPaint, glass, amber, masonry },
  x, z, base, width, height, flip) {
  const face = z + 1.33;
  const body = 2.65;
  w.box(masonry, x, base - .1, z, width + .08, .38, body + .12);
  w.box(facade, x, base + height / 2, z, width, height, body);
  w.roof(roofPaint, x, base + height - .026, face + .16, width + .26, 1.23, body + .28);
  w.roof(facade, x, base + height - .016, face + .184, width - .1, 1.1, .065);
  // Fine facade joints read as clapboards in close shots and as a coherent color at a distance.
  for (let i = 1; i < Math.floor(height / .16); i++) {
    w.box(clapboard, x, base + i * .16, face + .012, width - .12, .014, .025);
  }
  for (const side of [-1, 1]) {
    const edge = x + side * (width / 2 - .045);
    w.box(trim, edge, base + height / 2, face + .05, .079, height, .092);
    w.beam(trim, [x + side * (width / 2 + .07), base + height, face + .236],
      [x, base + height + 1.19, face + .236], .105);
    w.beam(accent, [x + side * (width / 2 - .1), base + height + .068, face + .251],
      [x, base + height + 1.08, face + .251], .045);
    for (let i = 0; i < 8; i++) {
      const fraction = (i + 1) / 10;
      const px = x + side * (width / 2 + .035) * (1 - fraction);
      w.box(trim, px, base + height + 1.16 * fraction - .074, face + .235, .038, .079, .082);
    }
  }
  for (const y of [.38, 1.65, 2.98, height - .053]) {
    w.box(trim, x, base + y, face + .047, width + .11, .069, .13);
  }
  const bay = x + flip * width * .17;
  const door = x - flip * width * .29;
  const bayWidth = width * .52;
  for (const y of [.56, 1.9, 3.19]) {
    if (y < height - .75) bayWindow(w, glass, trim, amber, bay, base + y, face + .015, bayWidth);
  }
  sash(w, glass, trim, door, base + 2.47, face + .034, width * .185, .73);
  if (height > 3.6) sash(w, glass, trim, door, base + 3.66, face + .034, width * .185, .62);
  sash(w, glass, accent, x, base + height + .49, face + .205, width * .22, .48);
  w.box(trim, door, base + .93, face + .05, .72, 1.15, .12);
  w.box(accent, door, base + .9, face + .118, .53, 1.02, .062);
  w.box(glass, door, base + 1.25, face + .157, .42, .28, .016);
  w.box(trim, door + flip * .18, base + .89, face + .17, .052, .045, .043);
  for (let i = 0; i < 5; i++) {
    const grade = (i + 1) * .082;
    w.box(masonry, door, base + grade * .5, face + .93 - i * .13, .94, grade, .22);
    w.box(trim, door, base + grade + .009, face + .93 - i * .13, .98, .025, .24);
  }
  for (const side of [-1, 1]) {
    const dx = door + side * .42;
    w.beam(trim, [dx, base + .56, face + .3], [dx, base + .25, face + 1.05], .045);
    for (let i = 0; i < 6; i++) {
      w.box(trim, dx, base + .35 - i * .043, face + .34 + i * .131, .028, .37 - i * .036, .034);
    }
  }
}

// The staggered Victorian facades on Steiner Street with downtown beyond Alamo Square.
// https://www.sftravel.com/things-to-do/attractions/iconic-sf/painted-ladies
export function buildPaintedLadies(THREE) {
  const w = makeMeshes(THREE, 'Painted Ladies · Alamo Square');
  const random = seeded(1895);
  const blocks = [
    [0xb99b90, 0x9d7f77, 0x985e50], [0xc5aa83, 0xa98f70, 0x9b6e55],
    [0x91aba9, 0x778f90, 0x4e777a], [0xcf9b98, 0xaf7d81, 0x995f68],
    [0xa9a7ba, 0x8c899f, 0x655e85], [0xb9b4a2, 0x9b9784, 0x7f785e],
    [0x8da5ac, 0x758b99, 0x556d7e],
  ];
  const trim = w.material(0xe0d3c0);
  const slate = w.material(0x60636e);
  const glass = w.material(0x334655, { roughness: .43, metalness: .16 });
  const amber = w.material(0xc59a75, { emissive: 0xca8b67, emissiveIntensity: .25, roughness: .58 });
  const base = w.material(0x7b777b);
  const turf = w.surface(0x496556, 1856);
  const turfAccent = w.material(0x557363);
  const street = w.surface(0x535761, 501, .012);
  const path = w.material(0x9a9392);
  const paint = w.material(0xc7bcb0);
  const iron = w.material(0x272e35);
  const lampPaint = w.material(0xffd6a5, { emissive: 0xf5b877, emissiveIntensity: .45 });
  const trunk = w.material(0x544b42);
  const trees = [w.material(0x354b42), w.material(0x4d685e)];
  const distant = [w.material(0x78838f), w.material(0x738296), w.material(0x89909b), w.material(0x8795a2)];
  const downtownWindow = w.material(0x9aa3af);

  const grade = .137 / 2.88;
  const streetElevation = x => .46 + x * grade;
  const streetAngle = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan(grade));
  const road = new THREE.BoxGeometry();
  w.box(turf, 0, -.007, -3.48, 36, .055, 9.4);
  w.add(road, path, 0, .508, -8.1, 30, .099, 1.17, streetAngle);
  w.add(road, street, 0, .46, -9.86, 31, .051, 3.77, streetAngle);
  w.add(road, turfAccent, 0, .22, -7.48, 29.7, .47, .41, streetAngle);
  for (let i = 0; i < 10; i++) {
    const x = (i - 4.5) * 2.16;
    w.add(road, paint, x, streetElevation(x) + .031, -9.42, 1.02, .006, .048, streetAngle);
  }
  for (let i = 0; i < 90; i++) {
    const x = (random() - .5) * 25, z = -.5 - random() * 7;
    if (Math.abs(x) < 3.5) continue;
    w.beam(turfAccent, [x, .026, z], [x + .018, .07 + random() * .04, z], .015);
  }
  for (let i = 0; i < 7; i++) {
    const x = -9 + i * 2.88;
    const y = .18 + i * .137;
    const z = -13.71 - i * .09;
    const width = 2.7 + (i % 3) * .036;
    const [surface, siding, accent] = blocks[i];
    const housePaints = { facade: w.material(surface), clapboard: w.material(siding), trim,
      accent: w.material(accent), roof: slate, glass, amber, masonry: base };
    w.add(road, path, x, streetElevation(x) + .049, z + 2.77, width + .13, .112, 1.58, streetAngle);
    w.box(turfAccent, x, y - .085, z + 1.94, width + .08, y + .19, .64);
    w.box(base, x, y - .08, z + 3.83, width + .11, .095, .13);
    house(w, housePaints, x, z, y, width, 3.51 + (i % 3) * .4, i % 3 === 2 ? -1 : 1);
  }
  road.dispose();
  for (const x of [-10.1, -4.9, .95, 6.52, 11.15]) {
    lamp(w, iron, lampPaint, x, streetElevation(x) + .04, -8.55, 1.6);
  }
  for (const [x, z, h, sign] of [[-8.8, -6.2, 4.1, 1], [9.25, -6.78, 4.56, -1], [-12.5, -12, 4.8, -.6], [12.6, -12, 4.4, .9]]) {
    cypress(w, trunk, trees, x, z, h, 1.25, sign);
  }

  for (let i = 0; i < 45; i++) {
    const x = -25 + i * 1.1 + random() * .75;
    const y = 1 + random() * 6;
    const z = -24 - random() * 11.5;
    const width = .42 + random() * 1.28;
    w.box(distant[i % distant.length], x, y * .5, z, width, y, .7 + random() * 1.62);
    if (i % 3 < 1) {
      for (let k = 1; k < y * 2; k++) {
        w.box(downtownWindow, x, k * .5, z + .75, width * .65, .043, .01);
      }
    }
  }
  w.roof(distant[3], 5.9, 2.5, -28.1, 2.28, 7.55, 1.35);
  w.box(distant[1], 5.9, 1.3, -28.45, 2.26, 2.6, 1.5);
  for (let i = 0; i < 11; i++) {
    w.box(downtownWindow, 5.9, 3.45 + i * .44, -28.07, 1.66 - i * .138, .041, .02);
  }
  w.round(distant[2], -3.7, 4.6, -29.3, .94, 9.2, .78);
  w.sphere(distant[2], -3.7, 9.14, -29.3, .94, .66, .78);
  for (let i = 0; i < 13; i++) w.round(distant[0], -3.7, 2.5 + i * .48, -29.3, .962, .061, .795);
  return { group: compose(THREE, w, 0x6e88ac, 0xd6abb0, 0xf1c6b1) };
}
