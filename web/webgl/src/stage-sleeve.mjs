import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

function recordSurface(THREE) {
  const canvas=document.createElement('canvas');
  const size=256, center=size*.5;
  canvas.width=canvas.height=size;
  const ink=canvas.getContext('2d');
  ink.fillStyle='#24232a';
  ink.fillRect(0,0,size,size);
  ink.lineWidth=.8;
  for(let radius=49;radius<center;radius+=1.7) {
    ink.strokeStyle=Math.round(radius*10)%3===0?'#454550':'#15151c';
    ink.beginPath();
    ink.arc(center,center,radius,0,2*Math.PI);
    ink.stroke();
  }
  for(const [radius,color] of [[42,'#d6bd9d'],[34,'#bfa189'],[32,'#d6bd9d'],[4,'#15151c']]) {
    ink.fillStyle=color;
    ink.beginPath();
    ink.arc(center,center,radius,0,2*Math.PI);
    ink.fill();
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({map:texture,roughness:.49,side:THREE.DoubleSide});
}

export function createStageSleeve(THREE) {
  const sleeve=new THREE.Group();
  sleeve.name='Record and jacket';
  const jacket=new THREE.Mesh(new RoundedBoxGeometry(.68,.54,.027,1,.008),
    new THREE.MeshStandardMaterial({color:0x935c52,roughness:.75}));
  jacket.position.y=.27;
  jacket.castShadow=true;
  sleeve.add(jacket);

  const edge=new THREE.Mesh(new THREE.CylinderGeometry(.32,.32,.008,48),
    new THREE.MeshStandardMaterial({color:0x21212a,roughness:.4}));
  edge.rotation.x=Math.PI/2;
  edge.position.y=.349;
  sleeve.add(edge);
  const surface=new THREE.CircleGeometry(.319,48);
  const finish=recordSurface(THREE);
  for(const z of [-.0042,.0042]) {
    const face=new THREE.Mesh(surface,finish);
    face.position.set(0,.349,z);
    sleeve.add(face);
  }
  sleeve.visible=false;
  return {sleeve,jacket};
}
