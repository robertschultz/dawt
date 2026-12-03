const eyeMaterials = new Set(['Dot | Graphite eye gasket PBR', 'Dot | Black optical glass PBR']);
const smooth = value => value*value*(3-2*value);
const idle = [0,0];

export function createDotExpressionMotion(random=Math.random) {
  const pose = [0,0];
  let time=0, blinkAt=0, winkAt=0, expression=null, started=false;
  const between = (low,high) => low+(high-low)*random();

  return (dt,enabled) => {
    if (!enabled) {
      time=0;
      started=false;
      expression=null;
      return idle;
    }
    if (!started) {
      blinkAt=between(1.2,2.8);
      winkAt=between(17,29);
      started=true;
    }
    time+=Number.isFinite(dt)?Math.max(0,Math.min(.05,dt)):0;
    if (!expression && time>=winkAt) {
      expression={start:time,close:.095,hold:.085,open:.17,side:random()<.5?0:1};
      winkAt=time+between(29,46);
      blinkAt=Math.max(blinkAt,time+1.4);
    } else if (!expression && time>=blinkAt) {
      expression={start:time,close:.065,hold:.025,open:.11,side:2};
      blinkAt=time+between(3.8,7.5);
    }
    if (!expression) return idle;
    const {start,close,hold,open,side}=expression;
    const age=time-start;
    const release=age-close-hold;
    if (release>=open) {
      expression=null;
      return idle;
    }
    const closure=release>0?1-smooth(release/open):smooth(Math.min(1,age/close));
    pose[0]=side===1?0:closure;
    pose[1]=side===0?0:closure;
    return pose;
  };
}

function eyeDeltas(geometry) {
  const position=geometry.getAttribute('position');
  if (!position?.count || Object.keys(geometry.morphAttributes).length) return null;
  geometry.computeBoundingBox();
  const half=(geometry.boundingBox.min.x+geometry.boundingBox.max.x)*.5;
  if (!Number.isFinite(half)) return null;
  const low=[Infinity,Infinity], high=[-Infinity,-Infinity];
  for (let i=0;i<position.count;i++) {
    const side=position.getX(i)<half?0:1;
    const height=position.getY(i);
    low[side]=Math.min(low[side],height);
    high[side]=Math.max(high[side],height);
  }
  if (!low.every((value,side)=>Number.isFinite(value)&&high[side]>value)) return null;
  const center=low.map((value,side)=>(value+high[side])*.5);
  const changes=[new Float32Array(position.count*3),new Float32Array(position.count*3)];
  for (let i=0;i<position.count;i++) {
    const side=position.getX(i)<half?0:1;
    changes[side][i*3+1]=center[side]-position.getY(i);
  }
  return changes;
}

export function bindDotEyes(THREE,body) {
  const meshes=[];
  body.traverse(mesh=>{
    if (mesh.isMesh && eyeMaterials.has(mesh.material?.name)) meshes.push(mesh);
  });
  if (new Set(meshes.map(mesh=>mesh.material.name)).size!==eyeMaterials.size || meshes.length!==2) return null;
  const geometry=meshes.map(mesh=>eyeDeltas(mesh.geometry));
  if (geometry.some(targets=>!targets)) return null;
  for (const [index,mesh] of meshes.entries()) {
    mesh.geometry.morphAttributes.position=geometry[index].map(delta=>new THREE.BufferAttribute(delta,3));
    mesh.geometry.morphTargetsRelative=true;
    mesh.updateMorphTargets();
  }
  return (left,right) => {
    for (const mesh of meshes) {
      mesh.morphTargetInfluences[0]=left;
      mesh.morphTargetInfluences[1]=right;
    }
  };
}
