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

function walnutVeneer(THREE) {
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
      const stain=18*(noise(4*u,5*v)-.5)+29*(growth-.5)+19*(fine-.5)-24*pore;
      const i=(y*width+x)*4;
      pixels[i]=124+stain;
      pixels[i+1]=75+.86*stain;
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

export function createBoothFurniture(THREE) {
  const booth=new THREE.Group();
  booth.name='Walnut and graphite record booth';
  const parts=new Map();
  const walnut=new THREE.MeshPhysicalMaterial({
    name:'Satin walnut veneer',map:walnutVeneer(THREE),roughness:.49,clearcoat:.12,clearcoatRoughness:.52,
  });
  const powdercoat=new THREE.MeshStandardMaterial({
    name:'Graphite powdercoat',color:0x29292a,metalness:.34,roughness:.64,
  });
  const champagne=new THREE.MeshPhysicalMaterial({
    name:'Brushed champagne alloy',color:0xa28767,metalness:.81,roughness:.43,anisotropy:.35,
  });
  const shadow=new THREE.MeshStandardMaterial({name:'Recess',color:0x0e0d0d,roughness:.89});
  const face=new THREE.MeshStandardMaterial({name:'Inset graphite',color:0x232227,roughness:.59,metalness:.30});
  const pad=new THREE.MeshStandardMaterial({name:'Foot pads',color:0x191717,roughness:.97});

  function keep(material,geometry) {
    if(geometry.index){
      const indexed=geometry;
      geometry=geometry.toNonIndexed();
      indexed.dispose();
    }
    if(!parts.has(material))parts.set(material,[]);
    parts.get(material).push(geometry);
  }

  function box(material,width,height,depth,radius,x,y,z) {
    const geometry=new RoundedBoxGeometry(width,height,depth,3,radius);
    keep(material,geometry.translate(x,y,z));
  }

  function pin(material,radius,length,x,y,z,turnToFace=false) {
    const geometry=new THREE.CylinderGeometry(radius,radius,length,16);
    if(turnToFace)geometry.rotateX(Math.PI/2);
    keep(material,geometry.translate(x,y,z));
  }

  // The work surface preserves the previous Y=.879 support plane and crate footprint.
  box(walnut,5.14,.106,1.37,.050,-.01,.826,.280);
  box(shadow,4.99,.027,1.288,.013,-.01,.769,.275);
  box(champagne,4.93,.014,1.254,.007,-.01,.754,.271);
  box(powdercoat,4.75,.465,1.105,.096,0,.519,.261);
  box(powdercoat,4.57,.035,1.02,.015,0,.291,.245);

  // An inset face and a single recessed pull keep the silhouette clean.
  box(shadow,4.51,.327,.042,.021,0,.527,.808);
  box(face,4.45,.285,.029,.014,0,.518,.825);
  box(shadow,3.65,.040,.017,.0085,0,.592,.842);
  box(champagne,3.60,.011,.014,.0055,0,.576,.849);
  for(const side of [-1,1]){
    const x=side*2.075;
    pin(shadow,.032,.014,x,.511,.843,true);
    pin(champagne,.022,.015,x,.511,.851,true);
    box(shadow,.024,.005,.004,.002,x,.511,.860);
  }

  // The rear cable bay and tapered legs are visible from the orbiting camera.
  box(face,3.93,.216,.027,.013,0,.510,-.295);
  box(shadow,1.11,.073,.023,.011,0,.569,-.309);
  const up=new THREE.Vector3(0,1,0);
  for(const side of [-1,1]){
    for(const front of [false,true]){
      const foot=new THREE.Vector3(side*1.973,.062,front?.704:-.217);
      const mount=new THREE.Vector3(side*1.790,.320,front?.622:-.138);
      const delta=mount.clone().sub(foot);
      const geometry=new THREE.CylinderGeometry(.064,.043,delta.length(),10);
      geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up,delta.normalize()));
      const center=foot.clone().lerp(mount,.5);
      keep(powdercoat,geometry.translate(center.x,center.y,center.z));
      pin(champagne,.047,.030,foot.x,.047,foot.z);
      pin(pad,.058,.033,foot.x,.018,foot.z);
    }
  }

  for(const [material,geometries] of parts){
    const mesh=new THREE.Mesh(mergeGeometries(geometries),material);
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    booth.add(mesh);
    for(const geometry of geometries)geometry.dispose();
  }
  return booth;
}
