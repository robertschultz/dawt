import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function scenery(THREE, name) {
  const group = new THREE.Group();
  group.name = name;
  const materials = new Map();
  const instances = new Map();
  const strokes = new Map();
  const shapes = {
    box: new THREE.BoxGeometry(1, 1, 1),
    pebble: new THREE.SphereGeometry(1, 10, 7),
    leaf: new THREE.SphereGeometry(1, 8, 6),
    column: new THREE.CylinderGeometry(1, 1, 1, 12),
  };
  const foliage = shapes.leaf.attributes.position;
  for (let index=0; index<foliage.count; index++) {
    const x = foliage.getX(index);
    foliage.setY(index, foliage.getY(index)*(1-.62*Math.max(0,x)));
    foliage.setZ(index, foliage.getZ(index)*.68 + x*x*.29);
  }
  shapes.leaf.computeVertexNormals();
  const transform = new THREE.Object3D();

  function surface(name, color, options = {}) {
    if (!materials.has(name)) {
      materials.set(name, new THREE.MeshStandardMaterial({color, roughness:.8, ...options}));
    }
    return materials.get(name);
  }
  function glow(name, color, intensity = .85) {
    return surface(name, color, {emissive:color, emissiveIntensity:intensity});
  }
  function place(shape, material, position, scale, rotation = [0, 0, 0]) {
    const key = shape + material.uuid;
    if (!instances.has(key)) instances.set(key, {shape, material, transforms:[]});
    transform.position.set(...position);
    transform.scale.set(...scale);
    transform.rotation.set(...rotation);
    transform.updateMatrix();
    instances.get(key).transforms.push(transform.matrix.clone());
  }
  function stroke(material, points, radius, segments = 24) {
    const path = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)));
    const body = new THREE.TubeGeometry(path, segments, Array.isArray(radius) ? radius[0] : radius, 7, false);
    if (Array.isArray(radius)) {
      const positions = body.attributes.position, center = new THREE.Vector3();
      for (let ring=0; ring<=segments; ring++) {
        const along = ring / segments;
        path.getPointAt(along, center);
        const factor = THREE.MathUtils.lerp(1, radius[1] / radius[0], along);
        for (let side=0; side<=7; side++) {
          const index = ring*8 + side;
          positions.setXYZ(index, center.x+(positions.getX(index)-center.x)*factor,
            center.y+(positions.getY(index)-center.y)*factor, center.z+(positions.getZ(index)-center.z)*factor);
        }
      }
      body.computeVertexNormals();
    }
    if (!strokes.has(material)) strokes.set(material, []);
    strokes.get(material).push(body);
  }
  function finish() {
    const used = new Set();
    for (const {shape, material, transforms} of instances.values()) {
      const geometry = shapes[shape];
      used.add(geometry);
      const batch = new THREE.InstancedMesh(geometry, material, transforms.length);
      transforms.forEach((matrix, index) => batch.setMatrixAt(index, matrix));
      batch.computeBoundingSphere();
      group.add(batch);
    }
    for (const geometry of Object.values(shapes)) if (!used.has(geometry)) geometry.dispose();
    for (const [material, parts] of strokes) {
      const mesh = new THREE.Mesh(mergeGeometries(parts), material);
      group.add(mesh);
      parts.forEach(geometry => geometry.dispose());
    }
    return group;
  }
  return {group, surface, glow, place, stroke, finish};
}

function fogMaterial(THREE, vertexShader, fragmentShader, uniforms) {
  return new THREE.ShaderMaterial({
    fog:true,
    uniforms:THREE.UniformsUtils.merge([THREE.UniformsLib.fog, uniforms]),
    vertexShader,
    fragmentShader,
  });
}

const uvVertex = `
  varying vec2 vUv;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const ledVertex = `
  varying vec3 vPoint;
  varying vec2 vUv;
  #include <fog_pars_vertex>
  void main() {
    vPoint = normalize(position);
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const ledFragment = `
  uniform float time;
  uniform float brightness;
  varying vec3 vPoint;
  varying vec2 vUv;
  #include <fog_pars_fragment>
  void main() {
    vec3 p = normalize(vPoint);
    float curl = .52 * p.x + .20 * sin(p.x * 5. + p.z * 1.5 + time * .31);
    float fold = p.y - curl + .13 * p.z;
    float teal = exp(-16. * abs(fold + .10 * cos(p.x * 8. - time * .28)));
    float violet = exp(-8. * abs(fold - .24 + .08 * sin(p.x * 10. + p.z * 3.)));
    float pink = exp(-22. * abs(fold + .30)) * smoothstep(-.18, .8, -p.x);
    float wave = .72 + .28 * sin(p.x * 17. + p.z * 7. + time * .5);
    vec3 image = vec3(.017, .029, .087) + violet * vec3(.30, .071, .52)
      + teal * mix(vec3(.083, .82, .76), vec3(.24, .42, 1.07), wave)
      + pink * vec3(.63, .067, .23);
    // Stagger adjacent rows of emitter pucks. Blend to the average when the
    // pucks fall below one pixel so the pattern stays stable during orbiting.
    vec2 led = vUv * vec2(248., 116.);
    led.x += mod(floor(led.y), 2.) * .5;
    vec2 within = fract(led) - .5;
    float footprint = max(fwidth(led.x), fwidth(led.y));
    float edge = min(.18, footprint * .30 + .03);
    float puck = 1. - smoothstep(.28 - edge, .38 + edge, length(within));
    puck = mix(puck, .53, smoothstep(.45, 1.3, footprint));
    float fascia = smoothstep(-.98, -.64, p.y);
    vec3 pixel = image * (.22 + puck * 1.37) * brightness * fascia + vec3(.009, .015, .029);
    gl_FragColor = vec4(pixel, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function terracedHotel(set, center, width, height, rows, seed) {
  const {place, surface, glow} = set;
  const [x, z] = center;
  const wall = surface('Hotel stone',0x292839);
  const trim = surface('Hotel fascia',0x454055, {metalness:.35});
  const glass = surface('Smoked glass',0x1d3044, {metalness:.3,roughness:.30});
  const lit = [
    glow('Occupied hotel room',0xd8a97e,.62),
    glow('Warm hotel room',0xf3d9a6,.48),
    glow('Blue hotel room',0x6f93b8,.42),
  ];
  const rng = randomFrom(seed);
  place('box',wall,[x,height/2,z],[width,height,2.3]);
  place('box',trim,[x,height+.14,z],[width+.22,.28,2.5]);
  place('box',wall,[x+.28,height+.40,z-.24],[width*.67,.32,1.21]);
  const columns = Math.ceil(width * 2.1);
  for (let row=0; row<rows; row++) {
    const y = (row + .51) * height / rows;
    place('box',trim,[x,y-.19,z+1.16],[width+.06,.035,.09]);
    for (let col=0; col<columns; col++) {
      const xx = x + width * ((col+.5)/columns - .5);
      const choice = rng(), material = choice>.64 ? lit[Math.floor(rng()*lit.length)] : glass;
      place('box',material,[xx,y,z+1.157],[width/columns*.60,.17,.028]);
    }
  }
}

export function buildSphere(THREE) {
  const set = scenery(THREE, 'Sphere Las Vegas');
  const {place, surface, glow, stroke, group} = set;
  const concrete = surface('Forecourt concrete',0x444755);
  const asphalt = surface('Strip asphalt',0x1b2230, {roughness:.92});
  const bronze = surface('Canopy metal',0x575363, {metalness:.60,roughness:.35});
  const plinth = surface('Sphere base',0x323440, {metalness:.45,roughness:.45});
  const glass = surface('Dark curtain wall',0x153147, {metalness:.50,roughness:.18});
  const window = glow('Atrium illumination',0xa5bfd4,.40);
  const ribs = glow('Canopy light',0xf2be8c,.62);
  const markings = surface('Road paint',0x747170);
  const hedge = surface('Planter foliage',0x3a4542);
  const shadow = surface('Distant city',0x161e2f);
  const marker = glow('Rooftop marker',0xca5e52,.35);
  const walkJoint = surface('Pavement joints',0x333849);
  const strip = glow('Pedestrian approach lighting',0xab82ba,.48);
  const rng = randomFrom(108);

  // The shell meets an oval podium and a continuous low glass concourse.
  // The asymmetric hotel skyline keeps the screen outline legible.
  const cx = 2.15, z = -19.7, radius = 3.65;
  place('column',plinth,[cx,.30,z],[5.15,.48,4.72]);
  place('column',concrete,[cx,.57,z],[4.85,.24,4.54]);
  place('column',bronze,[cx,.76,z],[4.72,.13,4.35]);
  place('box',plinth,[cx,.42,-15.05],[8.8,.83,1.03]);
  place('box',glass,[cx,.49,-14.48],[8.31,.56,.09]);
  place('box',bronze,[cx,.86,-14.37],[9.03,.14,.95]);
  place('box',ribs,[cx,.81,-13.87],[8.78,.044,.03]);
  for (let i=0;i<=22;i++) {
    const x = cx - 4.14 + 8.28*i/22;
    place('box',bronze,[x,.49,-14.41],[.04,.59,.10]);
    if ((i%4)!==1) place('box',window,[x+.13,.49,-14.425],[.18,.42,.02]);
  }

  const led = fogMaterial(THREE, ledVertex, ledFragment, {time:{value:0}, brightness:{value:1}});
  const display = new THREE.Mesh(new THREE.SphereGeometry(radius,104,72),led);
  display.position.set(cx,3.47,z);
  // The real screen resolves as a slightly flattened globe over its plaza.
  display.scale.set(1, .94, .97);
  group.add(display);

  terracedHotel(set,[-11.7,-26.8],7.1,4.0,9,18);
  terracedHotel(set,[-6.0,-28.7],5.0,5.05,11,32);
  terracedHotel(set,[12.8,-27.2],6.3,4.64,10,51);
  terracedHotel(set,[18.4,-32.5],4.4,6.93,14,81);
  const towerZ=-31, towerX=-8.15;
  place('box',glass,[towerX,3.49,towerZ],[1.15,6.98,1.28],[0,.23,0]);
  place('box',bronze,[towerX,7.00,towerZ],[1.48,.19,1.45],[0,.23,0]);
  place('box',window,[towerX-.4,3.57,towerZ+.71],[.03,6.60,.018]);
  place('box',strip,[towerX+.40,3.57,towerZ+.71],[.027,6.60,.019]);
  for(let i=0;i<17;i++) place('box',bronze,[towerX,1.15+i*.33,towerZ+.69],[.82,.027,.03]);
  for(let i=0;i<36;i++){
    const x = -30 + i*1.72, z = -33 - rng()*12, height=.75 + rng()*3.6;
    place('box',shadow,[x,height*.5,z],[.8+rng()*1.6,height,1.8+rng()*3.8]);
    if(i%5===0) place('box',marker,[x,height+.12,z],[.079,.08,.06]);
  }

  // Street, approach lights and the pedestrian connector on the east side.
  place('box',asphalt,[.3,-.033,-19.3],[44,.04,31]);
  place('box',concrete,[1.3,.025,-12.33],[21,.06,2.0]);
  place('box',concrete,[1.3,.027,-10.96],[21,.105,.16]);
  place('box',concrete,[1.3,.027,-16.1],[22,.095,.18]);
  place('box',bronze,[12.2,1.49,-15.7],[8.3,.34,.98]);
  place('box',glass,[12.2,1.84,-15.23],[8.3,.44,.065]);
  place('box',ribs,[12.2,1.63,-15.18],[8.3,.026,.039]);
  for(let row=0;row<3;row++){
    const za=-11.82-row*.5;
    for(let tile=0;tile<35;tile++) {
      const x=-8.74+tile*.59+(row%2)*.29;
      place('box',walkJoint,[x,.056,za],[.014,.004,.5]);
    }
    place('box',walkJoint,[1.3,.056,za+.25],[20.99,.004,.016]);
  }
  for(const side of [-1,1]) for(let step=0;step<5;step++){
    const x=side*(4.3+step*.46);
    place('box',markings,[x,-.007,-7.3],[.26,.006,1.08]);
  }
  for(let i=0;i<13;i++) {
    const x = -11 + i*1.95;
    place('box',markings,[x,0,-8.6],[.68,.008,.032]);
    if(i<8) {
      const xx = -7.5 + i*2.95;
      place('column',bronze,[xx,.21,-11.4],[.040,.4,.04]);
      place('column',ribs,[xx,.42,-11.4],[.045,.055,.045]);
    }
    if(i%3===0) {
      place('box',concrete,[x,.09,-10.41],[1.36,.2,.66]);
      for(let j=0;j<5;j++)
        place('pebble',hedge,[x-.54+j*.25,.20+rng()*.04,-10.42],[.26,.18,.24]);
    }
  }
  for(const side of [-1,1]) {
    const x = side*8.9;
    stroke(bronze,[[x,0,-9.6],[x,1.9,-9.6],[x-side*.28,2.13,-9.6],[x-side*.61,2.13,-9.6]],.026,14);
    place('box',ribs,[x-side*.60,2.095,-9.6],[.28,.045,.14]);
  }
  return {
    group:set.finish(),
    update(seconds,level) {
      led.uniforms.time.value = (Number(seconds) || 0) % 2048;
      led.uniforms.brightness.value = 1 + THREE.MathUtils.clamp(Number(level)||0,0,1)*.12;
    },
  };
}

const waterFragment = `
  uniform float time;
  varying vec2 vUv;
  #include <fog_pars_fragment>
  void main() {
    float u = vUv.x;
    float v = vUv.y;
    float grooves = .63 + .21*sin(u*116. + v*7.) + .13*sin(u*191. - v*24. + time*3.);
    float flow = pow(max(0.,sin(v*24. + time*2.4 + sin(u*18.)*1.8)), 7.);
    float rim = smoothstep(0.,.23,u)*smoothstep(0.,.23,1.-u);
    float splash = exp(-v*20.) * (.67 + sin(u*54. + time*2.)*.21);
    vec3 water = vec3(.045,.14,.18) + vec3(.16,.52,.57) * rim * grooves
      + vec3(.21,.38,.40) * (flow*.23+splash*.73);
    gl_FragColor = vec4(water,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function bloom(set, colors, x, y, z, radius, tilt=0) {
  const {place} = set;
  const [petal, underside, core] = colors;
  for (let ring=0;ring<2;ring++) {
    const count = ring ? 7 : 10, span = ring ? .37 : .63;
    for(let p=0;p<count;p++) {
      const angle = p*TAU/count + tilt + ring*.33;
      place('leaf',ring?petal:underside,
        [x+Math.cos(angle)*radius*span,y+Math.sin(angle)*radius*span,z+ring*.061*radius],
        [radius*(ring?.37:.47),radius*(ring?.16:.225),radius*(ring?.087:.12)],
        [Math.sin(angle)*-.31,Math.cos(angle)*.31,angle]);
    }
  }
  place('pebble',core,[x,y,z+radius*.17],[radius*.25,radius*.25,radius*.13]);
  for(let i=0;i<8;i++){
    const angle=TAU*i/8;
    place('box',core,[x+Math.sin(angle)*radius*.28,y+Math.cos(angle)*radius*.28,z+radius*.235],
      [radius*.049,radius*.049,radius*.05],[angle,angle*.25,angle]);
  }
}

function pavilion(set, x, y, width, height, side, palette) {
  const {place, stroke} = set;
  const {stone, trim, inset, leaf, lights} = palette;
  const z = -15.4 - .16*Math.abs(x);
  const arch = (w,h,zz) => [[x-w,y,zz],[x-w*.97,y+h*.53,zz],
    [x-w*.67,y+h*.86,zz],[x,y+h,zz],[x+w*.69,y+h*.85,zz],
    [x+w*.97,y+h*.48,zz],[x+w,y,zz]];
  place('box',stone,[x,y-.17,z],[width*2.35,.35,1.5]);
  place('box',inset,[x,y+height*.40,z-.14],[width*1.76,height*.79,.30]);
  place('pebble',inset,[x,y+height*.72,z-.14],[width*.86,height*.24,.24]);
  stroke(stone,arch(width,height,z),.24,24);
  stroke(trim,arch(width*.91,height*.97,z+.15),.066,24);
  stroke(lights,arch(width*.77,height*.90,z+.11),.022,24);
  stroke(leaf,arch(width*1.16,height*1.04,z-.08),[.12,.07],22);
  for (let i=0;i<11;i++){
    const phase = (i+1)*Math.PI/12;
    const xx = x + Math.cos(phase)*width*.76;
    const h = height*(.54+.33*Math.sin(phase));
    place('box',trim,[xx,y+h*.50,z+.10],[.022,h,.043]);
    place('pebble',lights,[x + Math.cos(phase)*width*.91,y+height*(.48 + .47*Math.sin(phase)),z+.22],
      [.038,.039,.036]);
  }
  for (const sign of [-1,1]) {
    const column = x + sign*width;
    place('column',stone,[column,y+height*.25,z],[.18,height*.50,.18]);
    place('column',trim,[column,y+height*.09,z],[.24,.12,.25]);
    place('column',trim,[column,y+height*.48,z],[.25,.10,.23]);
  }
  stroke(leaf,[[x-side*width,y+.13,z+.45],[x-side*width*.62,y+height*.61,z+.42],
    [x+side*width*.04,y+height*.71,z+.42],[x+side*width*.38,y+height*.63,z+.49]],.063,20);
}

export function buildTomorrowland(THREE) {
  const set = scenery(THREE, 'Tomorrowland LIFE');
  const {place, stroke, surface, glow, group} = set;
  const bark = surface('Old oak bark',0x4d352d,{roughness:.95});
  const ridges = surface('Carved bark ridges',0x81564a,{roughness:.96});
  const barkDark = surface('Root crevices',0x37272d);
  const stone = surface('Violet foundation',0x5e5164);
  const trim = surface('Antique carved bronze',0xa77f57,{metalness:.37,roughness:.53});
  const inset = surface('Backlit arch glazing',0x242936,{roughness:.36,metalness:.22});
  const moss = surface('Dense moss',0x324e40);
  const leaf = surface('Oak green leaves',0x50745e);
  const newLeaf = surface('Back-lit crown foliage',0x758a67);
  const pinkLeaf = surface('Lavender wisteria',0x9e6687);
  const shadowLeaf = surface('Shadow foliage',0x273e38);
  const blooms = [
    [surface('Plum petal',0xc36c92), surface('Petal shadow',0x794a76), glow('Golden flower core',0xf6c07d,.47)],
    [surface('Lilac petal',0xa291ce), surface('Lilac shadow',0x565480), glow('Pearl pollen',0xe6c5e5,.47)],
  ];
  const lights = glow('Inset amber lamps',0xe9ae73,.65);
  const edge = glow('Lagoon reflections',0x668f9b,.38);
  const water = surface('Deep lagoon',0x315760,{roughness:.28,metalness:.45});
  const gravel = surface('Garden path',0x413f43);
  const backTrees = surface('Distant forest',0x263342);
  const forestDetail = surface('Forest silhouettes',0x334946);
  const moon = glow('Pale moon',0xffe3be,.25);
  const moonBlue = glow('Lilac moon',0x9d9bd3,.21);
  const rng = randomFrom(2024);

  place('pebble',moon,[7.9,8.0,-36],[.81,.81,.1]);
  place('pebble',moonBlue,[5.72,7.11,-38],[.38,.38,.10]);
  for(let i=0;i<29;i++) {
    const x = -23+i*1.65, y=.8+rng()*1.42, z=-29-rng()*6;
    place('pebble',backTrees,[x,y,z],[1.12+rng()*1.35,y+.57,1.3+rng()]);
    place('leaf',forestDetail,[x+.30,y*.86,z+.6],[.53+rng()*.37,y*.84,.86],[0,0,rng()*.29]);
  }
  place('box',gravel,[0,.012,-11.8],[34,.062,10.9]);
  for (let tier=0;tier<4;tier++) {
    const z=-12.5-tier*.68;
    place('box',stone,[0,.11*tier,z],[19.8-tier*.26,.23+tier*.10,1.03]);
    place('box',trim,[0,.14+tier*.16,z+.53],[19.5-tier*.26,.026,.075]);
  }

  // Set wings spread below the organic crown. Each arch has solid columns,
  // inset windows and an etched, light-catching perimeter instead of a card.
  for (const side of [-1,1]) {
    const palette = {stone,trim,inset,leaf,lights};
    pavilion(set,side*4.0,.45,1.22,2.72,side,palette);
    pavilion(set,side*6.36,.33,1.04,3.05,side,palette);
    pavilion(set,side*8.45,.23,1.03,2.54,side,palette);
    place('pebble',water,[side*5.45,.13,-13.32],[4.2,.085,1.24]);
    for(let i=0;i<12;i++) {
      const x=side*(2.4+i*.47), z=-12.77-rng()*.46;
      place('box',edge,[x,.226,z],[.20+rng()*.48,.008,.014],[0,rng()*.17,0]);
      place('pebble',stone,[x,.28,-12.27-rng()*.53],[.26+rng()*.12,.09+rng()*.12,.20],
        [rng()*.28,rng()*TAU,rng()*.36]);
    }
  }

  const tz = -17.45;
  const wood = (material,points,radius,segments) => stroke(material,
    points.map(([x,y,z])=>[x,.45+(y-.45)*.89,z]),radius,segments);
  wood(bark,[[.1,.45,tz],[.27,1.65,tz+.05],[.02,3.06,tz],[.37,4.32,tz-.07],
    [-.05,5.62,tz-.4],[-.1,6.87,tz-.9]],[1.38,.37],38);
  for (let i=0;i<22;i++) {
    const angle=TAU*i/22;
    const sx=Math.sin(angle), cz=Math.cos(angle);
    wood(i%3===0?barkDark:ridges,[[.16+sx*1.33,.42,tz+cz*1.33],
      [.25+sx*1.07,1.60,tz+cz*1.02],[sx*.85,3.13,tz+cz*.76],
      [.34+sx*.64,4.38,tz+cz*.49],[-.03+sx*.42,5.78,tz-.38+cz*.38]],
      [.074,.025],23);
  }
  for(const side of [-1,1]) {
    for(let limb=0; limb<4; limb++) {
      const spread=2.7+limb*1.46, rise=5.2+limb*.22+side*.13;
      wood(bark,[[side*.35,3.64+limb*.4,tz],[side*1.63,4.54+limb*.19,tz-.21],
        [side*spread*.70,rise-.37,tz-.65-.22*limb],
        [side*spread,rise,tz-.6-limb*.45]],[.58-limb*.065,.063],29);
      for(let fork=0;fork<3;fork++) {
        const x = side*spread*(.54+fork*.18);
        wood(fork%2?bark:ridges,[[x,rise-.22,tz-.72-limb*.44],
          [x+side*.44,rise+.49,tz-.85-limb*.44],[x+side*.6,rise+.78,tz-.97-limb*.50]],
          [.083,.018],13);
      }
    }
    for(let root=0;root<5;root++) {
      const stride = 1.9+root*.84, ahead = .45 + (root%3)*.25;
      stroke(root%2?bark:ridges,[[side*.34,.72+root*.036,tz],
        [side*stride*.48,.64+root*.045,tz+ahead],
        [side*stride*.77,.45,tz+ahead*1.8],[side*stride,.35,tz+ahead*2.55]],
        [.44-root*.037,.075],19);
    }
  }
  for(let i=0;i<119;i++) {
    const x=(rng()-.5)*16.9, crown=1-Math.pow(Math.abs(x)/8.75,1.7);
    const y=4.23+crown*1.34+(rng()-.42)*1.57,z=tz-2.22+rng()*3.8;
    const size=.24+rng()*.44;
    const palette=[moss,leaf,newLeaf,shadowLeaf];
    place('leaf',palette[i%palette.length],[x,y,z],[size*(1.27+rng()),size*(.57+rng()*.41),size*.78],
      [rng()*.69,rng()*TAU,(rng()-.5)*.89]);
    for(let j=0;j<3;j++) {
      const scatter=(rng()-.5)*1.17;
      const tilt=(rng()-.5)*1.65;
      place('leaf',palette[(i+j+1)%palette.length],[x+scatter,y+(rng()-.6)*.37,z+.36],
        [.245+rng()*.14,.09+rng()*.06,.19],[rng()*.32,rng()*TAU,tilt]);
    }
    if(i%8===0){
      for(let j=0;j<6;j++)
        place('leaf',pinkLeaf,[x+(rng()-.5)*.29,y-.19-j*.112,z+.54],
          [.12-j*.008,.115,.095],[0,rng()*.60,(rng()-.5)*1.55]);
    }
  }

  for(const side of [-1,1]) {
    for(let i=0;i<6;i++){
      const x = side*(3.0+i*1.07), y = 1.0 + (i%2)*1.66 + .22*Math.sin(i);
      const z=-13.85-.20*i, size=.4+(i%3)*.118;
      stroke(moss,[[x-side*.55,.54,z-.30],[x+side*.15,y*.65,z-.19],[x,y,z-.01]],[.061,.031],14);
      bloom(set,blooms[(i+(side<0?1:0))%2],x,y,z,size,rng());
      for(let k=0;k<4;k++){
        const sign=k%2?1:-1;
        place('pebble',leaf,[x+sign*(.30+.10*k),y-.69+.12*k,z-.06],
          [.35,.13,.084],[0,.22*sign,.54*sign]);
      }
    }
  }

  const waterfall = fogMaterial(THREE,uvVertex,waterFragment,{time:{value:0}});
  for(const side of [-1,1]) for(const [span, height] of [[4.57,1.21],[7.57,1.77]]) {
    const x=side*span, z=-14.16-.16*(span-4.57);
    const cascade=new THREE.Mesh(new THREE.PlaneGeometry(.62,height),waterfall);
    cascade.rotation.x=-.09;cascade.position.set(x,height/2+.26,z+.11);group.add(cascade);
    place('box',stone,[x,height+.3,z],[1.05,.18,.7]);
    place('box',edge,[x,height+.39,z+.26],[.66,.023,.12]);
    for(let i=0;i<7;i++) {
      const xx=x+(rng()-.5)*.57, yy=.25+rng()*.10;
      place('pebble',edge,[xx,yy,z+.22+rng()*.21],[.06+rng()*.058,.023,.05+rng()*.03]);
    }
  }
  return {
    group:set.finish(),
    update(seconds,level) {
      waterfall.uniforms.time.value = (Number(seconds)||0)%2048;
      lights.emissiveIntensity = .65 + THREE.MathUtils.clamp(Number(level)||0,0,1)*.24;
    },
  };
}
