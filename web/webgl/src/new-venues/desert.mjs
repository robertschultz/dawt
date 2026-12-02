const TAU = Math.PI * 2;
const warmLight = 0xffd08d;
const lerp = (a, b, amount) => a + (b - a) * amount;

function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function environment(THREE, name) {
  const group = new THREE.Group();
  group.name = name;
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 7, 1, false);
  const ball = new THREE.IcosahedronGeometry(1, 1);
  const batches = new Map();
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const direction = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const alongY = new THREE.Euler();

  function instance(geometry, material, xyz, dimensions, yaw = 0) {
    rotation.setFromEuler(alongY.set(0, yaw, 0));
    instanceWithRotation(geometry, material, xyz, dimensions);
  }

  function instanceWithRotation(geometry, material, xyz, dimensions) {
    const key = geometry.id + '/' + material.id;
    if (!batches.has(key)) batches.set(key, {geometry, material, transforms: []});
    matrix.compose(position.fromArray(xyz), rotation, scale.fromArray(dimensions));
    batches.get(key).transforms.push(matrix.clone());
  }

  function rod(a, b, radius, material) {
    direction.set(b[0]-a[0], b[1]-a[1], b[2]-a[2]);
    const length = direction.length();
    rotation.setFromUnitVectors(up, direction.divideScalar(length));
    instanceWithRotation(cylinder, material, [(a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2],
      [radius, length, radius]);
  }

  function finish(target = group) {
    for (const {geometry, material, transforms} of batches.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
      transforms.forEach((transform, index) => mesh.setMatrixAt(index, transform));
      mesh.instanceMatrix.needsUpdate = true;
      target.add(mesh);
    }
    // Primitives unused in this scenery have no mesh to own their cleanup.
    const used = new Set([...batches.values()].map(item => item.geometry));
    for (const geometry of [box, cylinder, ball]) if (!used.has(geometry)) geometry.dispose();
  }

  return {
    group, rod, instance, finish,
    block: (xyz, dimensions, material, yaw) => instance(box, material, xyz, dimensions, yaw),
    orb: (xyz, dimensions, material) => instance(ball, material, xyz, dimensions),
  };
}

const matte = (THREE, color, extra = {}) => new THREE.MeshStandardMaterial({color, roughness: .88, ...extra});
const lit = (THREE, color, strength = .75) => matte(THREE, color, {emissive: color, emissiveIntensity: strength});

function sky(THREE, group, {upper, horizon, glow, sun, size = .009}) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      upper: {value: new THREE.Color(upper)},
      horizon: {value: new THREE.Color(horizon)},
      glow: {value: new THREE.Color(glow)},
      sun: {value: new THREE.Vector2(...sun)},
      size: {value: size},
    },
    vertexShader: `
      varying vec2 uvSky;
      void main() {
        uvSky = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 upper, horizon, glow;
      uniform vec2 sun;
      uniform float size;
      varying vec2 uvSky;
      void main() {
        float h = smoothstep(.18, .83, uvSky.y);
        vec3 skyColor = mix(horizon, upper, h);
        float sunAngle = length((uvSky - sun) * vec2(2.6, 1.0));
        float haze = exp(-sunAngle * 9.0) * (1.0 - smoothstep(.48, .78, uvSky.y));
        float disk = 1.0 - smoothstep(size, size + .0015, sunAngle);
        gl_FragColor = vec4(skyColor + glow * (haze * .45 + disk * 1.7), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(156, 60), material);
  backdrop.position.set(0, 13, -71);
  group.add(backdrop);
}

function ground(THREE, group, color, grain, cracked = false) {
  const material = matte(THREE, color);
  material.customProgramCacheKey = () => cracked ? 'playa-ground' : 'festival-ground';
  material.onBeforeCompile = shader => {
    shader.uniforms.terrainGrain = {value: grain};
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 terrain;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nterrain = position.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 terrain;
        uniform float terrainGrain;
        float desertHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float desertGrain(vec2 p) {
          vec2 cell = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(desertHash(cell), desertHash(cell + vec2(1,0)), f.x),
                     mix(desertHash(cell + vec2(0,1)), desertHash(cell + vec2(1,1)), f.x), f.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float broad = desertGrain(terrain * .9);
        float fine = desertGrain(terrain * 18.0);
        diffuseColor.rgb *= 1.0 + terrainGrain * (broad * .44 + fine * .17 - .30);` + (cracked ? `
          vec2 tiles = terrain * 2.6;
          float warp = desertGrain(tiles * .66) - .5;
          tiles += vec2(warp * .75 + .28 * tiles.y, fine * .16);
          tiles.x += step(.5, fract(tiles.y * .5)) * .5;
          vec2 joint = abs(fract(tiles) - .5);
          float edge = .5 - max(joint.x, joint.y);
          float aa = max(fwidth(edge), .012);
          float crack = (1.0 - smoothstep(.010, .010 + aa, edge)) * (.15 + .85 * broad);
          float distanceFade = 1.0 - smoothstep(7.0, 25.0, length(terrain - vec2(0.0, 21.0)));
          diffuseColor.rgb *= 1.0 - crack * distanceFade * .11;
        ` : ''));
  };
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(100, 97), material);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(0, -.009, -20);
  plane.receiveShadow = true;
  group.add(plane);
}

function ridge(THREE, group, {seed, z, height, base = -.6, color, shade}) {
  const rnd = random(seed);
  const positions = [];
  const colors = [];
  const indices = [];
  const peaks = new THREE.Color(color), feet = new THREE.Color(shade);
  const sections = 82;
  for (let i = 0; i <= sections; i++) {
    const x = -57 + i * (114 / sections);
    const peak = base + height * (.23 + .31*Math.abs(Math.sin(i*.093+seed)) +
      .20*Math.abs(Math.sin(i*.24+seed)) + rnd()*.17);
    const depth = z + rnd() * 1.15;
    const middle = lerp(base - 1.6, peak, .43 + rnd() *.18);
    positions.push(x, base - 1.6, depth + 2.5, x, middle, depth + .8, x, peak, depth);
    const colorAtMiddle = feet.clone().lerp(peaks, .31 + rnd()*.40);
    colors.push(...feet.toArray(), ...colorAtMiddle.toArray(), ...peaks.toArray());
    if (i > 0) {
      const a = (i-1)*3, b = i*3;
      indices.push(a, b, a+1, b, b+1, a+1, a+1, b+1, a+2, b+1, b+2, a+2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({vertexColors:true})));
}

function pavilion(THREE, kit, center, width, depth, height, frame, roof) {
  const [x, y, z] = center;
  const corners = [
    [x-width/2,y+height,z-depth/2],[x+width/2,y+height,z-depth/2],
    [x+width/2,y+height,z+depth/2],[x-width/2,y+height,z+depth/2],
  ];
  const top = [x,y+height+width*.25,z];
  const vertices = [];
  corners.forEach((corner,index) => {
    kit.rod([corner[0],y,corner[2]],corner,.038,frame);
    kit.rod(corner,top,.028,frame);
    const next=corners[(index+1)%corners.length];
    kit.rod(corner,next,.026,frame);
    vertices.push(...corner,...top,...next);
  });
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.computeVertexNormals();
  kit.group.add(new THREE.Mesh(geometry,roof));
}

function playaDust(THREE, group) {
  const time = {value:0};
  const material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false,
    uniforms:{time, dustColor:{value:new THREE.Color(0xe4b18d)}},
    vertexShader:`
      varying vec2 drift;
      void main() {
        drift = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader:`
      uniform float time;
      uniform vec3 dustColor;
      varying vec2 drift;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 91.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
                   mix(hash(i+vec2(0,1)), hash(i+1.0), f.x), f.y);
      }
      void main() {
        vec2 p = drift * vec2(14.0, 3.0) - vec2(time * .31, 0.0);
        float wind = noise(p) * .68 + noise(p * 1.9 + 2.1) * .32;
        float fade = smoothstep(0.0,.14,drift.x) * (1.0-smoothstep(.86,1.0,drift.x));
        fade *= smoothstep(0.0,.10,drift.y) * (1.0-smoothstep(.32,.84,drift.y));
        gl_FragColor = vec4(dustColor, smoothstep(.16,.86,wind) * fade * .30);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  for (const [x,y,z,width] of [[-11,1.0,-30,43],[13,.65,-20,32]]) {
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(width,2.4),material);
    sheet.position.set(x,y,z);
    group.add(sheet);
  }
  return seconds => { time.value = seconds; };
}

function timberEffigy(THREE, kit, [x,z], wood, braces, amber, jade) {
  const point = (dx,y,dz=0) => [x+dx,y*.90,z+dz];
  const beam = (a,b,r,material) => kit.rod(point(...a),point(...b),r,material);
  const lattice = (a,b,width) => {
    for (const side of [-1,1]) {
      const start=[a[0]+side*width,a[1],a[2]];
      const end=[b[0]+side*width,b[1],b[2]];
      beam(start,end,.095,wood);
      beam([start[0],start[1],start[2]-.48],[end[0],end[1],end[2]-.48],.076,wood);
      beam(start,[end[0],end[1],end[2]-.48],.037,braces);
      beam(start,[b[0]-side*width,b[1],b[2]],.052,braces);
    }
    beam([a[0],a[1],a[2]+.10],[b[0],b[1],b[2]+.10],.028,amber);
  };
  const plinth = matte(THREE,0x503b42);
  kit.block(point(0,.19),[5.4,.38,3.05],plinth,.14);
  kit.block(point(0,.46,-.10),[3.55,.24,2.05],wood,.14);
  for (let step=0;step<4;step++) {
    kit.block(point(0,.071+step*.071,1.76-step*.23),[2.30,.142+step*.142,.30],plinth);
  }
  for (const side of [-1,1]) {
    const foot=[side*.86,.59,.05], knee=[side*.63,1.98,.14], hip=[side*.46,3.42,.04];
    const shoulder=[side*.80,4.82,.04], elbow=[side*1.54,4.58,.16], wrist=[side*2.43,5.35,.08];
    lattice(foot,knee,.19); lattice(knee,hip,.20);
    lattice(shoulder,elbow,.154); lattice(elbow,wrist,.128);
    beam(hip,shoulder,.11,wood);
    beam(hip,[-side*.79,4.82,.03],.058,braces);
    beam([side*.79,4.82,.16],[0,5.18,.18],.073,wood);
    beam([side*1.66,.57,.71],[side*.45,3.42,-.43],.04,braces);
    beam([side*.74,4.75,.14],[0,3.5,.18],.025,amber);
  }
  beam([-.52,3.42,.17],[.52,3.42,.17],.072,wood);
  beam([-.8,4.82,.14],[.8,4.82,.14],.071,wood);
  beam([0,3.62,.31],[0,5.28,.31],.037,jade);
  const crown=Array.from({length:6},(_,i)=>{
    const angle=Math.PI/2+i*TAU/6;
    return [.56*Math.cos(angle),5.65+.64*Math.sin(angle),.21];
  });
  for (const [index,a] of crown.entries()) {
    const b=crown[(index+1)%crown.length];
    beam(a,b,.074,wood);
    beam(a,[0,5.65,-.35],.043,braces);
    beam([a[0],a[1],a[2]+.082],[b[0],b[1],b[2]+.082],.030,amber);
  }
  kit.orb(point(0,5.65,.16),[.22,.28,.26],jade);
}

function campDome(THREE, kit, [x,z], radius, frame, fabric, lamp) {
  const shell = new THREE.SphereGeometry(radius,24,10,0,TAU,0,Math.PI*.5);
  const cover = new THREE.Mesh(shell,fabric);
  cover.position.set(x,.035,z);
  kit.group.add(cover);
  const point=(index,row) => {
    const angle=(index+(row%2)*.5)*TAU/12;
    const polar=(3-row)*Math.PI/6;
    return [x+radius*Math.sin(polar)*Math.cos(angle),.043+radius*Math.cos(polar),
      z+radius*Math.sin(polar)*Math.sin(angle)];
  };
  for (let row=0;row<3;row++) {
    for (let index=0;index<12;index++) {
      const base=point(index,row);
      kit.rod(base,point(index+1,row),.025,frame);
      kit.rod(base,point(index,row+1),.018,frame);
      if (row===0&&index%2===0) kit.orb(base,[.069,.055,.069],lamp);
    }
  }
}

export function buildBurningMan(THREE) {
  const kit = environment(THREE, 'Black Rock City');
  const {group} = kit;
  sky(THREE, group, {upper:0x1e2446,horizon:0x856777,glow:0xff9f54,sun:[.37,.349],size:.008});
  ground(THREE, group, 0x86716c, .58, true);
  ridge(THREE, group, {seed:24,z:-66,height:7.5,color:0x8a6678,shade:0xa08087});
  ridge(THREE, group, {seed:19,z:-49,height:4.1,color:0x604c6b,shade:0x876f83});
  ridge(THREE, group, {seed:15,z:-36,height:1.45,color:0x635469,shade:0x7c6b77});

  const steel=matte(THREE,0x302f39,{metalness:.42,roughness:.6});
  const cedar=matte(THREE,0x91614f);
  const brace=matte(THREE,0x5e4646);
  const canopies=[0xa97c64,0x6e5d74,0x796b61].map(color=>matte(THREE,color,{side:THREE.DoubleSide}));
  const neon=[lit(THREE,0xffad64,2.2),lit(THREE,0xfe764c,1.7),lit(THREE,0x63c3c6,1.45)];
  const rnd=random(13817);
  for (const [lane,radius] of [15.5,20.1,26.6,32.5].entries()) {
    for (let i=-14;i<=14;i++) {
      const angle=(i+(lane%2)*.32)*.083;
      const x=radius*Math.sin(angle)*1.42+(rnd()-.5)*.42;
      const z=-radius*Math.cos(angle)-4.8+(rnd()-.5)*.65;
      if (z>-26&&Math.abs(x)<3.8) continue;
      const y=.19+rnd()*.35;
      kit.rod([x,.01,z],[x,y,z],.019,steel);
      kit.orb([x,y+.04,z],[.047,.052,.047],neon[(i+14+lane)%3]);
    }
  }
  const camps=[[-8.65,-22,2.7],[-13.25,-24,3.2],[-18,-31,2.9],[8.35,-27.4,2.6],[12,-29,2.3],[18,-33,3.1]];
  for (const [index,[x,z,w]] of camps.entries()) {
    const height=1.04+index%3*.16;
    pavilion(THREE,kit,[x,0,z],w,w*.83,height,steel,canopies[index%3]);
    kit.block([x+.35,.14,z],[w*.68,.28,w*.61],steel,index%2*.09);
    for (let i=0;i<7;i++){
      const y=height-.11-Math.sin(i*Math.PI/6)*.14;
      kit.orb([x-w/2+w*i/6,y,z+w*.42],[.038,.047,.038],neon[(i+index)%3]);
    }
  }
  campDome(THREE,kit,[-6.35,-16.25],1.38,cedar,matte(THREE,0x6b5870),neon[2]);
  timberEffigy(THREE,kit,[5.48,-19.7],cedar,brace,neon[0],neon[2]);
  const drift = playaDust(THREE,group);
  kit.finish();
  return {group, update:drift};
}

function sandstone(THREE, group, {seed,x,z,width,depth,height,lean,hue}) {
  const rnd=random(seed);
  const positions=[],colors=[],indices=[];
  const sides=29, rings=42;
  const facets=Array.from({length:sides},(_,side)=>.91+.06*Math.sin(side*.72)+rnd()*.12);
  const ochre=new THREE.Color(hue), umber=new THREE.Color(0x82483a);
  for (let i=0;i<=rings;i++) {
    const t=i/rings;
    const profile=(1-t*.71)*Math.min(1,(1-t)*9+.12);
    const bands=1+.012*Math.sin(i*2.64)+.026*Math.sin(i*.75);
    for (let j=0;j<sides;j++) {
      const a=TAU*j/sides;
      const broken=.014*Math.sin(j*.9+i*.39)+.005*Math.sin(j*2+i*.84);
      const r=profile*(bands+broken)*facets[j];
      positions.push(x+lean*t+Math.cos(a)*width*r,
        -.24+t*height+.04*Math.sin(a*3)+Math.sin(a)*t*.63,
        z+Math.sin(a)*depth*r-t*1.1);
      const stripe=Math.abs(Math.sin(i*1.32+Math.sin(a)*.58))**4;
      const color=ochre.clone().lerp(umber,stripe*.42+rnd()*.065+t*.12);
      colors.push(...color.toArray());
      if(i>0){
        const a=(i-1)*sides+j,b=(i-1)*sides+(j+1)%sides;
        indices.push(a,a+sides,b,b,a+sides,b+sides);
      }
    }
  }
  // Close the tapered summit so alternate camera angles do not expose the shape.
  const crown=positions.length/3;
  positions.push(x+lean,height-.32,z-1.1);
  colors.push(...ochre.toArray());
  for(let i=0;i<sides;i++)indices.push(rings*sides+i,crown,rings*sides+(i+1)%sides);
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  group.add(new THREE.Mesh(geometry,matte(THREE,0xffffff,{vertexColors:true})));
}

export function buildRedRocks(THREE) {
  const kit=environment(THREE,'Red Rocks sandstone amphitheatre');
  const {group}=kit;
  sky(THREE,group,{upper:0x536c8e,horizon:0xb78868,glow:0xffcf8d,sun:[.61,.38],size:.006});
  ground(THREE,group,0x5c4c46,.34);
  ridge(THREE,group,{seed:15,z:-53,height:6.9,color:0x6f697c,shade:0x8b7a7c});
  ridge(THREE,group,{seed:6,z:-37,height:3.4,color:0x705755,shade:0x80645c});
  sandstone(THREE,group,{seed:4,x:-7.1,z:-12.5,width:4.2,depth:5.8,height:9.6,lean:-1.6,hue:0xb36143});
  sandstone(THREE,group,{seed:7,x:7.8,z:-12.1,width:4.1,depth:7.5,height:7.2,lean:2.9,hue:0xa15439});
  sandstone(THREE,group,{seed:8,x:5.2,z:-20.2,width:3.7,depth:3.6,height:5.0,lean:1.4,hue:0x895341});
  sandstone(THREE,group,{seed:20,x:-5.8,z:-20,width:2.9,depth:4.7,height:5.2,lean:-1.4,hue:0x8f543b});
  const stone=matte(THREE,0x594f4b);
  const wood=matte(THREE,0x8a684d);
  const dark=matte(THREE,0x2f292e);
  const step=lit(THREE,warmLight,.82);
  const beam=lit(THREE,0xffb375,1.15);
  for(let row=0;row<24;row++){
    const y=.22+row*.105,z=-5.85-row*.58;
    const outer=6.9+Math.sin(row*.13)*.65;
    for(const side of [-1,1]){
      kit.block([side*(outer+.90)*.5,y/2,z],[outer-.9,y,.59],stone);
      kit.block([side*(outer+.90)*.5,y+.095,z-.13],[outer-.9,.16,.21],wood);
      kit.block([side*1.01,y+.026,z+.16],[.14,.045,.055],step);
    }
    kit.block([0,y/2,z],[1.88,y,.59],stone);
  }
  // A single raised gantry sits at the back of the seating bowl.
  for (let x=-5.7;x<=5.8;x+=1.9) {
    kit.rod([x,2.71,-20.7],[x,5.50,-20.7],.052,dark);
    kit.rod([x-1.9,5.32,-20.7],[x,5.50,-20.7],.034,dark);
    kit.block([x,5.22,-20.56],[.19,.18,.12],beam);
  }
  kit.block([0,5.51,-20.7],[15.3,.12,.18],dark);
  kit.block([0,5.31,-20.7],[15.3,.09,.14],dark);
  const pine=new THREE.ConeGeometry(1,1,8);
  const leaves=matte(THREE,0x413e41);
  const rnd=random(74);
  for(let i=0;i<36;i++){
    const x=(rnd()-.5)*45,z=-23-rnd()*13;
    const h=1.1+rnd()*2.1;
    kit.instance(pine,leaves,[x,h*.46,z],[h*.18,h,h*.18],rnd()*TAU);
    kit.instance(pine,leaves,[x,h*.69,z],[h*.12,h*.67,h*.12],rnd()*TAU);
  }
  kit.finish();
  return {group};
}

function palmFrond(THREE) {
  const points=[], indices=[];
  for(let i=0;i<=18;i++){
    const t=i/18;
    const width=.19*Math.sin(Math.PI*t)**.68*(i%2===0?1:.68);
    const y=.6*Math.sin(Math.PI*.88*t)-t*t*.78;
    points.push(-width,y-.026,t*1.36, 0,y+.022,t*1.36, width,y-.026,t*1.36);
    if(i){
      const a=(i-1)*3,b=i*3;
      indices.push(a,b,a+1,b,b+1,a+1,a+1,b+1,a+2,b+1,b+2,a+2);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function buildCoachella(THREE) {
  const kit=environment(THREE,'Coachella at golden hour');
  const {group}=kit;
  sky(THREE,group,{upper:0x424869,horizon:0xbd786f,glow:0xffb76b,sun:[.34,.34],size:.010});
  ground(THREE,group,0x545749,.55);
  ridge(THREE,group,{seed:35,z:-51,height:7.1,color:0x8b707e,shade:0xa47a7c});
  ridge(THREE,group,{seed:39,z:-40,height:4.0,color:0x6c596d,shade:0x846672});
  const bark=matte(THREE,0x4c4a42), leaves=matte(THREE,0x283c34,{side:THREE.DoubleSide});
  const iron=matte(THREE,0x4a4e61,{metalness:.48,roughness:.55});
  const brass=lit(THREE,warmLight,1.6);
  const warmPink=lit(THREE,0xf37b8e,.9);
  const mint=lit(THREE,0x9ec7d4,.67);
  const cloth=matte(THREE,0xc29487,{side:THREE.DoubleSide});
  const rnd=random(1772);
  const frond=palmFrond(THREE);
  for (const [x,z,h] of [[-6,-8.2,6.2],[-8.9,-13,7.4],[-4.0,-17.8,6.4],[-12,-18,7.6],
    [9.3,-15.1,7.8],[11.7,-19.7,6.3],[13.8,-24.3,5.9],[-14,-23,5.6],[-9.1,-24.7,5.9],
    [-1.6,-24,4.3],[2.1,-25.7,4.7],[-5.2,-27.2,5.9],[6.9,-27,5.1]]) {
    const curve=rnd()*.64-.3;
    const stem=(t)=>[x+curve*t*t,h*t,z+.22*t*t];
    for(let segment=0;segment<10;segment++){
      kit.rod(stem(segment/10),stem((segment+1)/10),.14-.046*segment/10,bark);
    }
    const crown=stem(1);
    kit.orb(crown,[.27,.34,.22],leaves);
    for(let branch=0;branch<13;branch++){
      const scale= .79+rnd()*.68;
      kit.instance(frond,leaves,[crown[0],crown[1]+rnd()*.28,crown[2]],
        [scale,scale*.87,scale],branch*TAU/13+rnd()*.31);
    }
  }
  for (const [x,z,w] of [[-7.2,-14.7,3.15],[-10.4,-14.9,2.75],[-5.4,-18,2.30],[1.3,-20.8,2.7],[9.8,-23,2.9]]) {
    pavilion(THREE,kit,[x,0,z],w,2.1,1.30,iron,cloth);
  }
  for(let i=0;i<41;i++){
    const x=-10.8+i*.55,z=-15.8-.7*Math.sin(i*.22);
    kit.orb([x,2.82-.44*Math.sin((i%13)/13*Math.PI),z],[.049,.046,.04],i%6===0?warmPink:brass);
  }
  const origin=new THREE.Group();
  const wheelX=4.92,wheelY=3.32,wheelZ=-16.37;
  origin.position.set(wheelX,wheelY,wheelZ);
  origin.rotation.y=-.20;
  group.add(origin);
  const frame=environment(THREE,'Ferris wheel');
  frame.group.rotation.z=.08;
  origin.add(frame.group);
  const outer=2.78, cabinCount=14;
  for (const direction of [-1,1]) {
    kit.rod([wheelX+direction*1.98,.03,wheelZ-.30],[wheelX,wheelY,wheelZ],.112,iron);
    kit.rod([wheelX+direction*1.69,.03,wheelZ+.84],[wheelX,wheelY,wheelZ],.085,iron);
    kit.block([wheelX+direction*1.69,.11,wheelZ+.30],[.83,.22,1.88],iron);
  }
  for(let i=0;i<cabinCount*5;i++){
    const angle=i*TAU/(cabinCount*5), next=(i+1)*TAU/(cabinCount*5);
    const vertex=(a,r,z)=>[Math.cos(a)*r,Math.sin(a)*r,z];
    for(const face of [-.29,.29]){
      frame.rod(vertex(angle,outer,face),vertex(next,outer,face),.039,iron);
      frame.rod(vertex(angle,outer-.19,face),vertex(next,outer-.19,face),.021,iron);
      frame.orb(vertex(angle,outer+.015,face),[.044,.044,.039],i%5===0?warmPink:brass);
      if(i%5===0)frame.rod([0,0,face],vertex(angle,outer-.12,face),.024,iron);
    }
    if(i%5===0)frame.rod(vertex(angle,outer,-.29),vertex(next,outer,.29),.028,iron);
  }
  frame.orb([0,0,0],[.32,.32,.42],mint);
  frame.finish();
  const gondola=new THREE.InstancedMesh(new THREE.BoxGeometry(.42,.35,.54),matte(THREE,0xd69071),cabinCount);
  const cabinCanopy=new THREE.InstancedMesh(new THREE.BoxGeometry(.48,.065,.54),brass,cabinCount);
  // The moving seats occupy a fixed envelope even before their first frame.
  gondola.frustumCulled=false;
  cabinCanopy.frustumCulled=false;
  origin.add(gondola,cabinCanopy);
  kit.finish();
  const matrix = new THREE.Matrix4();
  function update(seconds) {
    const angle = .08 + (seconds*.041)%TAU;
    frame.group.rotation.z = angle;
    for (let i=0;i<cabinCount;i++) {
      const a=angle+i*TAU/cabinCount,x=Math.cos(a)*outer,y=Math.sin(a)*outer;
      gondola.setMatrixAt(i,matrix.makeTranslation(x,y-.22,.025));
      cabinCanopy.setMatrixAt(i,matrix.makeTranslation(x,y-.015,.025));
    }
    gondola.instanceMatrix.needsUpdate=true;
    cabinCanopy.instanceMatrix.needsUpdate=true;
  }
  update(0);
  return {group, update};
}
