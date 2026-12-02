import { createBoothCam } from './booth-cam.mjs';

export function createStageViews(THREE,scene,venueRuntime) {
  const boothCam=createBoothCam(THREE);
  scene.add(boothCam.group);
  const coverLight=new THREE.PointLight(0xffffff,0,13,1.8);
  coverLight.position.set(-3,3.5,2.4);
  const rimLight=new THREE.PointLight(0xffffff,0,12,1.9);
  rimLight.position.set(3.6,3.3,-1.2);
  scene.add(coverLight,rimLight);
  let cover=null, texture=null, image=null;
  let sleeveKey='', lift=0, travel=0;

  function attach(sleeve,bounds) {
    const extent=bounds.getSize(new THREE.Vector3()), center=bounds.getCenter(new THREE.Vector3());
    const size=Math.min(extent.x,extent.y)*.94;
    const material=new THREE.MeshBasicMaterial({toneMapped:false});
    cover=new THREE.Mesh(new THREE.PlaneGeometry(size,size),material);
    cover.position.set(center.x,center.y,bounds.max.z+.006);
    cover.visible=false;
    sleeve.add(cover);
  }

  function frameCamera(perspective,frame,time,reduced) {
    const overhead=frame.boothCam===true;
    boothCam.group.visible=overhead;
    venueRuntime.visible(!overhead);
    if(overhead)boothCam.update(perspective.aspect,frame.boothCamState,
      {showTable:frame.showTable,time,reducedMotion:reduced});
    const art=frame.sleeveShow;
    const palette=overhead?null:art?.palette;
    if(palette) {
      coverLight.color.set(palette[0]);
      rimLight.color.set(palette[1]);
    }
    const strength=palette?art.strength:0;
    coverLight.intensity=strength*34;
    rimLight.intensity=strength*24;
    if(cover) {
      const next=art?.textureSafe&&art.image||null;
      if(image!==next) {
        texture?.dispose();
        image=next;
        texture=image?new THREE.Texture(image):null;
        if(texture) {
          texture.colorSpace=THREE.SRGBColorSpace;
          texture.needsUpdate=true;
          const aspect=image.naturalWidth/image.naturalHeight||1;
          cover.scale.set(Math.min(1,aspect),Math.min(1,1/aspect),1);
        }
        cover.material.map=texture;
        cover.material.needsUpdate=true;
      }
      cover.visible=Boolean(texture);
    }
    return overhead?boothCam.camera:perspective;
  }

  function poseSleeve(sleeve,state,crateX,baseY,overhead,table,dt) {
    const {incomingDeck}=state;
    const ease=sleeveKey===state.key?1-Math.exp(-dt*13):1;
    sleeveKey=state.key;
    lift=THREE.MathUtils.lerp(lift,state.lift,ease);
    travel=THREE.MathUtils.lerp(travel,state.travel,ease);
    const destination=incomingDeck%2===0?1.31:-1.31;
    sleeve.position.set(
      THREE.MathUtils.lerp(crateX,destination,travel),
      THREE.MathUtils.lerp(baseY+lift*.97,table?1.14:.35,travel),
      THREE.MathUtils.lerp(.47+lift*.28,-.89,travel));
    sleeve.rotation.x=overhead?-Math.PI/2:-.23-lift*.18-travel*.88;
    sleeve.rotation.z=overhead?0:.12*lift*(1-travel);
  }

  return {attach,frameCamera,poseSleeve};
}
