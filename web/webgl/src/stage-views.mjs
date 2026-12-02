import { createBoothCam } from './booth-cam.mjs';

const COVER_TEXTURE_SIZE = 512;

export function createStageViews(THREE,scene,venueRuntime,{fill,rim}) {
  const boothCam=createBoothCam(THREE);
  scene.add(boothCam.group);
  const fillColor=fill.color.clone(), rimColor=rim.color.clone();
  const fillIntensity=fill.intensity, rimIntensity=rim.intensity;
  const coverColor=new THREE.Color(), accentColor=new THREE.Color();
  let palette=null, strength=0, emphasis=0;
  let cover=null, coverCanvas=null, coverTexture=null, uploadedImage=null;
  let sleeveKey='', lift=0, travel=0;

  function attach(sleeve,bounds) {
    const extent=bounds.getSize(new THREE.Vector3()), center=bounds.getCenter(new THREE.Vector3());
    const size=Math.min(extent.x,extent.y)*.94;
    coverCanvas=document.createElement('canvas');
    coverCanvas.width=coverCanvas.height=COVER_TEXTURE_SIZE;
    coverTexture=new THREE.CanvasTexture(coverCanvas);
    coverTexture.colorSpace=THREE.SRGBColorSpace;
    const material=new THREE.MeshBasicMaterial({map:coverTexture,toneMapped:false});
    cover=new THREE.Mesh(new THREE.PlaneGeometry(size,size),material);
    cover.position.set(center.x,center.y,bounds.max.z+.006);
    cover.visible=false;
    sleeve.add(cover);
  }

  function frameCamera(perspective,frame,time,dt,reduced) {
    const overhead=frame.boothCam===true;
    boothCam.group.visible=overhead;
    venueRuntime.visible(!overhead);
    if(overhead)boothCam.update(perspective.aspect,frame.boothCamState,
      {showTable:frame.showTable,time,reducedMotion:reduced});
    const art=overhead?null:frame.sleeveShow;
    if(art?.palette && palette!==art.palette) {
      palette=art.palette;
      coverColor.set(palette[0]);
      accentColor.set(palette[1]);
    }
    const ease=overhead||reduced?1:1-Math.exp(-dt*13);
    strength=THREE.MathUtils.lerp(strength,art?.palette?art.strength:0,ease);
    emphasis=THREE.MathUtils.lerp(emphasis,art?.strength??0,ease);
    fill.color.copy(fillColor).lerp(coverColor,strength*.48);
    rim.color.copy(rimColor).lerp(accentColor,strength*.64);
    fill.intensity=fillIntensity+strength*.36;
    rim.intensity=rimIntensity+strength*.42;
    return overhead?boothCam.camera:perspective;
  }

  function presentSleeve(art) {
    if(!cover)return;
    const image=art?.textureSafe?art.image:null;
    cover.visible=false;
    if(!image)return;
    if(uploadedImage?.deref()!==image) {
      const context=coverCanvas.getContext('2d');
      if(!context || !image.naturalWidth || !image.naturalHeight)return;
      const aspect=image.naturalWidth/image.naturalHeight;
      // Three allocates immutable texture storage. Keep the square buffer the
      // same size across handoffs and restore the source aspect on the plane.
      context.clearRect(0,0,COVER_TEXTURE_SIZE,COVER_TEXTURE_SIZE);
      context.drawImage(image,0,0,COVER_TEXTURE_SIZE,COVER_TEXTURE_SIZE);
      cover.scale.set(Math.min(1,aspect),Math.min(1,1/aspect),1);
      coverTexture.needsUpdate=true;
      uploadedImage=new WeakRef(image);
    }
    cover.visible=true;
  }

  function poseSleeve(sleeve,state,crateX,baseY,overhead,table,dt,reduced) {
    const {incomingDeck}=state;
    const ease=sleeveKey===state.key?1-Math.exp(-dt*13):1;
    sleeveKey=state.key;
    lift=THREE.MathUtils.lerp(lift,state.lift,ease);
    travel=THREE.MathUtils.lerp(travel,state.travel,ease);
    const destination=incomingDeck%2===0?1.31:-1.31;
    const motionLift=reduced?0:lift;
    const motionTravel=reduced?0:travel;
    sleeve.position.set(
      THREE.MathUtils.lerp(crateX,destination,motionTravel),
      THREE.MathUtils.lerp(baseY+motionLift*.97,table?1.14:.35,motionTravel),
      THREE.MathUtils.lerp(.47+motionLift*.28,-.89,motionTravel));
    sleeve.rotation.x=overhead?-Math.PI/2:-.23-motionLift*.18-motionTravel*.88;
    sleeve.rotation.z=overhead?0:.12*motionLift*(1-motionTravel);
  }

  return {attach,frameCamera,poseSleeve,presentSleeve,coverStrength:()=>emphasis};
}
