import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function lattice(x,y) {
  let bits=Math.imul(x,374761393)+Math.imul(y,668265263);
  bits=Math.imul(bits^(bits>>>13),1274126177);
  return ((bits^(bits>>>16))>>>0)/4294967295;
}

function noise(x,y) {
  const left=Math.floor(x), bottom=Math.floor(y);
  const u=x-left, v=y-bottom;
  const s=u*u*(3-2*u), t=v*v*(3-2*v);
  const near=lattice(left,bottom)*(1-s)+lattice(left+1,bottom)*s;
  const far=lattice(left,bottom+1)*(1-s)+lattice(left+1,bottom+1)*s;
  return near*(1-t)+far*t;
}

function woodVeneer(THREE) {
  const width=512, height=160;
  const pixels=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++){
      const u=x/(width-1), v=y/(height-1);
      // Long, irregular growth lines and finer pores give the veneer direction.
      const warped=v+.12*noise(2.7*u,3.5*v)+.033*noise(8*u,9*v);
      const growth=noise(2.1*u,42*warped);
      const fine=noise(11*u,113*warped);
      const pore=Math.pow(noise(58*u,92*warped),9);
      const stain=12*(noise(4*u,5*v)-.5)+20*(growth-.5)+12*(fine-.5)-18*pore;
      const i=(y*width+x)*4;
      pixels[i]=144+stain;
      pixels[i+1]=79+.86*stain;
      pixels[i+2]=49+.68*stain;
      pixels[i+3]=255;
    }
  }
  const texture=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=4;
  texture.needsUpdate=true;
  return texture;
}

function cabinetBack(THREE, width, height, x, y, z, lit) {
  const geometry=new THREE.PlaneGeometry(width,height);
  geometry.translate(x,y,z);
  const uv=geometry.getAttribute('uv');
  const low=new THREE.Color(0x1d100d);
  const high=new THREE.Color(lit?0xffa24b:0x3d251a);
  const colors=[];
  for(let i=0;i<uv.count;i++){
    const color=low.clone().lerp(high,uv.getY(i));
    colors.push(color.r,color.g,color.b);
  }
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return geometry;
}

function addShelfRecords(THREE,booth,bays,bayWidth,firstBay,shelves) {
  const palette=[0xbda68d,0xd0c2ad,0x998d7f,0x343339,0x69473e,0x454341,
    0xb4a689,0x272426,0x9c9d93,0x58615e,0xc0afa1,0x806f61];
  const records=[];
  for(const [row,shelf] of shelves.entries()){
    for(let bay=0;bay<bays;bay++){
      const side=(bay+row*3)%5===0?-1:1;
      const center=firstBay+(bay+.5)*bayWidth;
      const count=12+(bay*5+row*7)%7;
      const tilt=side*(.105+.22*lattice(bay,row+37));
      const base=center+side*(.055+.025*lattice(bay,row+19));
      for(let i=0;i<count;i++){
        const seed=bay*27+i;
        const thickness=.011+.013*lattice(seed,row+8);
        const height=.224+(row===0?.024:.047)*lattice(seed,row+17);
        const x=base+(i-(count-1)/2)*.020;
        const z=.787+.072*lattice(seed,row+23);
        const angle=tilt+(.5-lattice(seed,row+31))*.075;
        const bottom=Math.cos(angle)*height/2+Math.abs(Math.sin(angle))*thickness/2;
        records.push({x,y:shelf+bottom,z,angle,thickness,height,
          color:palette[Math.floor(lattice(seed,row+11)*palette.length)%palette.length]});
      }
    }
  }

  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),
    new THREE.MeshStandardMaterial({name:'Paper record jacket spines',roughness:.86}),records.length);
  const jacket=new THREE.Object3D();
  const tint=new THREE.Color();
  for(const [i,record] of records.entries()){
    jacket.position.set(record.x,record.y,record.z);
    jacket.rotation.z=record.angle;
    jacket.scale.set(record.thickness,record.height,.212);
    jacket.updateMatrix();
    mesh.setMatrixAt(i,jacket.matrix);
    mesh.setColorAt(i,tint.setHex(record.color));
  }
  mesh.name='Vinyl library';
  mesh.receiveShadow=true;
  booth.add(mesh);
}

export function createBoothFurniture(THREE) {
  const booth=new THREE.Group();
  booth.name='Wood record library and booth';
  const width=5.14, depth=1.37, centerX=-.01, centerZ=.280;
  const front=centerZ+depth/2;
  const bays=8, sideWall=.066;
  const firstBay=centerX-width/2+sideWall;
  const innerWidth=width-sideWall*2;
  const bayWidth=innerWidth/bays;
  const shelves=[.105,.398];
  const parts=new Map();
  const wood=new THREE.MeshStandardMaterial({
    name:'Satin wood veneer',map:woodVeneer(THREE),roughness:.52,
  });
  const graphite=new THREE.MeshStandardMaterial({
    name:'Recessed graphite',color:0x1c1b20,metalness:.25,roughness:.61,
  });
  const receiver=new THREE.MeshStandardMaterial({
    name:'Black receiver glass',color:0x131418,metalness:.17,roughness:.29,
  });
  const lamp=new THREE.MeshBasicMaterial({name:'Receiver indicator',color:0xb3d3f4});
  const backing=new THREE.MeshBasicMaterial({name:'Cabinet interior light',vertexColors:true});

  function keep(material,geometry,shadow=true) {
    if(geometry.index){
      const indexed=geometry;
      geometry=geometry.toNonIndexed();
      indexed.dispose();
    }
    if(!parts.has(material))parts.set(material,{geometries:[],shadow});
    parts.get(material).geometries.push(geometry);
  }

  function box(material,w,h,d,r,x,y,z) {
    const geometry=new RoundedBoxGeometry(w,h,d,2,r);
    keep(material,geometry.translate(x,y,z));
  }

  // The crate and camera layouts share the original .879 support height.
  box(wood,width,.051,depth,.008,centerX,.8535,centerZ);
  box(graphite,width-.088,.028,depth-.07,.004,centerX,.706,centerZ);
  box(graphite,width-.105,.066,depth-.115,.008,centerX,.033,centerZ);
  for(const side of [-1,1]){
    box(wood,sideWall,.762,depth,.006,centerX+side*(width-sideWall)/2,.448,centerZ);
    const cheekWidth=(width-1.16)/2;
    box(wood,cheekWidth,.118,depth,.006,centerX+side*(width-cheekWidth)/2,.776,centerZ);
  }

  box(graphite,1.16,.118,depth-.024,.005,centerX,.776,centerZ-.012);
  box(receiver,1.126,.093,.013,.004,centerX,.776,front-.022);
  for(const [x,r] of [[-.34,.014],[-.005,.029],[.29,.012],[.40,.012]]){
    const knob=new THREE.CylinderGeometry(r,r,.012,16);
    knob.rotateX(Math.PI/2);
    keep(graphite,knob.translate(centerX+x,.775,front-.012));
  }
  box(lamp,.009,.004,.002,.001,centerX+.33,.757,front-.014);

  for(const shelf of shelves){
    box(wood,innerWidth,.039,depth-.020,.004,centerX,shelf-.0195,centerZ-.01);
  }
  for(let i=1;i<bays;i++){
    box(wood,.031,.601,depth-.030,.004,firstBay+i*bayWidth,.402,centerZ-.015);
  }
  box(wood,innerWidth,.601,.045,.004,centerX,.402,centerZ-depth/2+.0225);
  // Bake the warm upper-bay lighting into the interior panels so the cabinet
  // reads the same in every venue without adding per-frame lights or shadows.
  keep(backing,cabinetBack(THREE,innerWidth,.268,centerX,.239,.490,false),false);
  keep(backing,cabinetBack(THREE,innerWidth,.303,centerX,.550,.490,true),false);
  addShelfRecords(THREE,booth,bays,bayWidth,firstBay,shelves);

  for(const [material,{geometries,shadow}] of parts){
    const mesh=new THREE.Mesh(mergeGeometries(geometries),material);
    mesh.castShadow=shadow;
    mesh.receiveShadow=shadow;
    booth.add(mesh);
    for(const geometry of geometries)geometry.dispose();
  }
  return booth;
}
