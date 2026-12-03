import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createSpinMotion, createTalkMotion, dampAngle } from './talk-motion.mjs';
import { createDanceClock } from './dance-clock.mjs';
import { createChoreography, createDanceCast, DANCE_MOVES } from './choreography.mjs';
import { createSleeveClearance } from './sleeve-clearance.mjs';
import { createVenueRuntime } from './venue-runtime.mjs';
import { createBoothFurniture } from './booth-furniture.mjs';
import { createStageViews } from './stage-views.mjs';
import { createStageSleeve } from './stage-sleeve.mjs';
import { renderPixelRatio } from './render-scale.mjs';
import { createBackToBack, createPartyCamera, performersOnStage } from './party-camera.mjs';
import { bindDotEyes, createDotExpressionMotion } from './dot-expressions.mjs';
import { createPerformerClearance, ensembleSpacing, performerScale, performerViewWidth, takeoverSpacing } from './performer-layout.mjs';
const workPoses={dig:'checking the crates',prepare:'checking the next cue',mix:'lining up the handoff'};
const feedbackMoves={spin:'turn',jump:'hop',glide:'two-step',nod:'bounce',roll:'dip'};
const smooth = t => t*t*(3-2*t);
const edge = THREE.MathUtils.clamp;
const modelUrl = name => `/models/${name}.glb`;

function addLight(scene,color,intensity,position) {
  const light=new THREE.DirectionalLight(color,intensity);
  light.position.set(...position);
  scene.add(light);
  return light;
}

export function createWebGLStage(container,status) {
  let renderer;
  try {
    renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  } catch {
    status.textContent='WebGL 2 is unavailable in this browser';
    return {update(){},stageState(){return null;},async configurePerformers(){return [];}};
  }
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.12;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  renderer.domElement.setAttribute('aria-label','Browser-rendered Hyphy Stage');
  container.append(renderer.domElement);

  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(34,1,.06,100);
  const envGenerator=new THREE.PMREMGenerator(renderer);
  const room=new RoomEnvironment();
  scene.environment=envGenerator.fromScene(room,.038).texture;
  scene.environmentIntensity=.65;
  room.dispose();envGenerator.dispose();

  const ambient=new THREE.HemisphereLight(0xf1f2ff,0x434251,1.45);
  scene.add(ambient);
  const key=addLight(scene,0xfff0e3,2.35,[-4,7,5]);
  key.castShadow=true;
  key.shadow.mapSize.set(1536,1536);
  Object.assign(key.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.2,far:22});
  key.shadow.normalBias=.033;
  const fill=addLight(scene,0xbad0ff,.85,[6,4,1]);
  const rim=addLight(scene,0xd9eaff,1.45,[2,4,-5]);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(66,66),
    new THREE.MeshStandardMaterial({roughness:.84,color:0x333944}));
  floor.rotation.x=-Math.PI/2;floor.position.y=-.018;floor.receiveShadow=true;scene.add(floor);
  const booth=new THREE.Group(), crateRack=new THREE.Group();
  scene.add(booth,crateRack);
  const loader=new GLTFLoader();
  const load=async name => (await loader.loadAsync(modelUrl(name))).scene;
  const venueRuntime=createVenueRuntime({scene,floor,load,status});
  const stageViews=createStageViews(THREE,scene,venueRuntime,{fill,rim,key,ambient});
  const partyCamera=createPartyCamera();
  const backToBack=createBackToBack();

  const cast = object => object.traverse(item => { if(item.isMesh){item.castShadow=true;item.receiveShadow=true;} });
  booth.add(createBoothFurniture(THREE));
  const boothBounds=new THREE.Box3().setFromObject(booth);
  const keepClear=createPerformerClearance();
  let crateBounds=null;
  load('crates').then(model=>{
    crateBounds=new THREE.Box3().setFromObject(model);
    crateRack.add(model);cast(model);
  }).catch(()=>{});
  const {sleeve,jacket}=createStageSleeve(THREE);
  const sleeveBounds=new THREE.Box3().setFromObject(sleeve);
  stageViews.attach(sleeve,new THREE.Box3().setFromObject(jacket));
  scene.add(sleeve);

  const talkMotion=createTalkMotion();
  const dotExpressions=createDotExpressionMotion();
  const performers=performersOnStage.map((slug,index)=>{
    const pivot=new THREE.Group(), model=new THREE.Group();
    pivot.add(model);pivot.visible=false;scene.add(pivot);
    const name=slug[0].toUpperCase()+slug.slice(1);
    const character={slug,name,index,pivot,model,loaded:false,available:index===0,phones:null,motion:'bounce',
      bounds:null,screenBounds:new THREE.Box2(),
      dance:createChoreography({index}),spin:createSpinMotion()};
    return character;
  });
  async function loadCharacter(character) {
    try{
      const {slug}=character;
      const body=await load(slug);
      const box=new THREE.Box3().setFromObject(body);
      const center=box.getCenter(new THREE.Vector3());
      const scale=performerScale(slug,box.max.y-box.min.y);
      const rig=new THREE.Group();rig.position.copy(center).multiplyScalar(-scale);rig.scale.setScalar(scale);
      rig.updateMatrix();
      character.bounds=box.applyMatrix4(rig.matrix);
      rig.add(body);
      cast(body);
      if (character.index===0) character.eyeBody=body;
      character.model.add(rig);
      character.loaded=true;
      if(character.index===0){status.textContent='WebGL stage ready';status.classList.add('station-live');}
      load(slug+'-headphones').then(phones=>{
        character.bounds.union(new THREE.Box3().setFromObject(phones).applyMatrix4(rig.matrix));
        cast(phones);rig.add(phones);character.phones=phones;
      }).catch(()=>{});
    }catch{
      character.available=false;
      if(character.index===0)status.textContent='The Dot model could not load';
    }
  }

  function loadPerformer(character) {
    if(character.loaded||!character.available)return;
    return character.pending??=loadCharacter(character);
  }

  async function configurePerformers(slugs) {
    for(const character of performers.slice(1))character.available=slugs.includes(character.slug);
    await Promise.all(performers.map(loadPerformer));
    return performers.filter(character=>character.available&&character.loaded).map(character=>character.slug);
  }

  let mode=-1;

  const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
  let reduced=motionPreference.matches;
  motionPreference.addEventListener('change',event=>{reduced=event.matches;});
  const position=new THREE.Vector3(0,3.3,9.3);
  const focus=new THREE.Vector3(0,1.65,0);
  const look=new THREE.Vector3();
  let frame={venue:0,lineup:1,showCrates:true,showTable:true,headphones:true};
  const danceClock=createDanceClock();
  const danceCast=createDanceCast();
  const fitSleeve=createSleeveClearance();
  let launch=performance.now(), previous=launch, selectedAt=-Infinity, target='';
  let collected=0, sampleAt=null, longestFrameMs=0, longFrames=0, lastScan=launch;
  const animationTarget=new THREE.Vector3();
  let lost=false;
  let previousOverhead=false;
  let renderedStage=null;
  const takeoverCast=[];
  let musicLevel=0, feedbackId=0;
  const preferences=new Map();
  try {
    const saved=JSON.parse(localStorage.getItem('dot.webglDancePreferences')??'{}');
    for(const move of DANCE_MOVES)if(Number.isFinite(saved[move]))preferences.set(move,edge(saved[move],-1.5,1.5));
  } catch {}

  let renderWidth=0, renderHeight=0, renderScale=0;
  const resize=()=> {
    const width=Math.max(1,container.clientWidth);
    const height=Math.max(1,container.clientHeight);
    const scale=renderPixelRatio(width,height,devicePixelRatio);
    if(width===renderWidth&&height===renderHeight&&scale===renderScale)return;
    renderWidth=width;renderHeight=height;renderScale=scale;
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
    renderer.setDrawingBufferSize(width,height,scale);
  };
  new ResizeObserver(resize).observe(container);
  window.addEventListener('resize',resize);
  resize();
  function resetFrameSample(){
    sampleAt=null;
    collected=0;
    longestFrameMs=0;
    longFrames=0;
    delete container.dataset.frameSample;
  }
  document.addEventListener('visibilitychange',resetFrameSample);
  renderer.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();lost=true;resetFrameSample();
    status.textContent='Reconnecting the 3D stage';status.classList.remove('station-live');
  });
  renderer.domElement.addEventListener('webglcontextrestored',()=>{
    lost=false;status.textContent='WebGL stage ready';status.classList.add('station-live');
  });

  function draw(now) {
    requestAnimationFrame(draw);
    const frameMs=now-previous;
    const dt=edge(frameMs/1000,0,.05);
    const cameraDt=edge(frameMs/1000,0,.20);
    previous=now;
    if(lost||document.hidden)return;
    if(sampleAt===null)sampleAt=now;
    const seconds=(now-launch)/1000;
    if(frame.venue!==mode)mode=venueRuntime.show(frame.venue).id;
    const {playing,showCrates,showTable,talkPhase,talkLevel,talkEmotion,talkGesture,cinematic,boothCam}=frame;
    const cameraCut=Boolean(boothCam)!==previousOverhead;
    previousOverhead=Boolean(boothCam);
    musicLevel=THREE.MathUtils.lerp(musicLevel,playing?edge(frame.level||0,0,1):0,1-Math.exp(-dt*7));
    const renderCamera=stageViews.frameCamera(camera,frame,seconds,dt,reduced,musicLevel,cameraDt);
    venueRuntime.update(reduced?0:seconds,reduced?0:musicLevel,stageViews.venueDarkness());
    if(frame.moveFeedbackId&&frame.moveFeedbackId!==feedbackId){
      feedbackId=frame.moveFeedbackId;
      const name=feedbackMoves[frame.moveFeedbackName]??frame.moveFeedbackName;
      const move=DANCE_MOVES.includes(name)?name:performers[0].motion;
      const direction=Math.sign(frame.moveFeedbackDirection||0);
      preferences.set(move,edge((preferences.get(move)??0)+direction*.5,-1.5,1.5));
      try {localStorage.setItem('dot.webglDancePreferences',JSON.stringify(Object.fromEntries(preferences)));} catch {}
    } else if(!talkPhase)feedbackId=0;
    const beatClock=danceClock(dt,frame);
    if(frame.recordTarget && frame.recordTarget!==target){target=frame.recordTarget;selectedAt=now;}
    if(!frame.recordTarget && now-selectedAt>2400)target='';
    booth.visible=showTable;
    crateRack.visible=showCrates;crateRack.position.y=showTable?0:-.88;
    const age=(now-selectedAt)/1000;
    const sleeveShow=frame.sleeveShow;
    const wantsTakeover=frame.cameraView==='back-to-back';
    takeoverCast.length=0;
    if(wantsTakeover)for(const person of performers){
      if(person.available&&person.loaded)takeoverCast.push(person.index);
    }
    const takeover=backToBack(wantsTakeover,takeoverCast,frame,cameraDt,reduced);
    const sleevePicking=Boolean(sleeveShow&&(takeover||(frame.lineup&1)));
    const picking=showCrates&&(sleevePicking||age>=0&&age<2.15);
    const selection=sleevePicking?sleeveShow.track.id:target;
    const crateIndex=selection?[...selection].reduce((sum,char)=>(sum+char.charCodeAt(0))%4,0):0;
    const crateX=[-1.8,-.6,.6,1.8][crateIndex];
    const sleeveBaseY=showTable?1.02:.14;
    if(sleeve){
      sleeve.visible=picking;
      if(picking&&sleevePicking){
        stageViews.poseSleeve(sleeve,sleeveShow,crateX,sleeveBaseY,boothCam,showTable,dt,reduced);
      }else if(picking){
        const lift=Math.sin(Math.PI*smooth(edge(age/2.15,0,1)));
        sleeve.position.set(crateX,sleeveBaseY+lift*.81,.4+lift*.18);
        sleeve.rotation.x=boothCam?-Math.PI/2:-.32*lift;sleeve.rotation.z=boothCam?0:.12*lift;
      }
    }

    const show=performers.filter(character=>character.available&&(takeover
      ? character.index===takeover.current||character.index===takeover.previous
      : Boolean(frame.lineup & 1<<character.index)));
    performers.forEach(character=>{
      character.pivot.visible=show.includes(character)&&character.loaded;
      if(show.includes(character))void loadPerformer(character);
    });
    const dot=performers[0];
    const expressions=frame.dotExpressions===true&&dot.pivot.visible&&!boothCam&&!motionPreference.matches;
    if (expressions && dot.eyeBody && dot.setEyes===undefined) dot.setEyes=bindDotEyes(THREE,dot.eyeBody);
    const eyes=dotExpressions(dt,expressions&&Boolean(dot.setEyes));
    if (dot.setEyes) dot.setEyes(...eyes);
    const energetic=playing&&!reduced;
    const semanticPose=talkMotion(dt,{phase:reduced||picking?null:talkPhase,gesture:talkGesture,
      level:talkLevel,emotion:talkEmotion,side:Math.sign(crateX)||-1});
    let dotPose='';
    let dotDancing=false;
    danceCast(show,(character,index,avoid,rejoining)=>{
      const lead=character.index===(takeover?.current??0);
      const reacts=character.index===0&&['hearing','working','speaking'].includes(talkPhase);
      const reaches=lead&&picking;
      const pose=character.dance(beatClock,{
        playing:energetic,blocked:reacts||reaches,rejoining,genre:frame.currentGenre,bpm:frame.bpm,
        energy:frame.energy,level:musicLevel,mixing:frame.mixing,transitionIn:frame.transitionIn,
        preferences:lead?preferences:null,avoid,allowSpins:show.length===1,
        maxX:show.length>1?.12:showCrates?.43:.56,maxDown:showTable||showCrates?.10:.13,
        maxZ:show.length>1?.09:.18,
      });
      if(pose.move!=='idle')character.motion=pose.move;
      const spinning=pose.spinPhrase!==null;
      if(character.index===0){
        dotDancing=pose.move!=='idle';
        dotPose=reaches?'lifting a record':reacts?({speaking:'speaking',working:workPoses[talkGesture]||'considering the request',hearing:'listening'}[talkPhase])
          : dotDancing?`doing a ${pose.move.replaceAll('-',' ')} move`:'hovering';
      }
      const breath=Math.sin(seconds*2+character.index*.63);
      const swapProgress=takeover?smooth(takeover.travel):1;
      const lane=takeover?(lead?takeoverSpacing*(1-swapProgress):-takeoverSpacing*swapProgress)
        :(index-(show.length-1)*.5)*ensembleSpacing;
      let x=lane+pose.x;
      let y=(showCrates?2.63:showTable?1.99:1.17)+.043*breath+pose.y;
      // Fox's longer scarf can hang behind the crates with the face at the cast's eye line.
      const fox=character.slug==='fox';
      if(fox)y-=.11;
      let roll=.025*breath+pose.roll, yaw=(spinning?0:.08*breath)+pose.yaw, pitch=pose.pitch;
      if(character.index===0&&!picking&&!reduced){
        x+=semanticPose.x;
        y+=semanticPose.y;
        pitch+=semanticPose.pitch;
        if(!spinning)yaw+=semanticPose.yaw;
        roll+=semanticPose.roll;
      }
      if(lead&&picking&&takeover?.previous==null){
        const reach=reduced?0:sleevePicking?sleeveShow.lift:Math.sin(Math.PI*age/2.15);
        const side=Math.sign(crateX);
        const reachX=sleevePicking?sleeve?.position.x??crateX:crateX;
        x=THREE.MathUtils.lerp(x,reachX*.75,(boothCam ? .8 : .62)*reach);
        y+=(sleevePicking ? .53 : .31)*reach;
        pitch+=.18*reach;
        yaw+=side*.26*reach;
        roll-=side*.18*reach;
      }
      if(show.length>1)x=edge(x,lane-.15,lane+.15);
      const pivot=character.pivot;
      const z=boothCam ? -2.61+(reaches ? .08 : 0)+pose.z*.45
        : (reaches ? -.4 : -.28+pose.z)-(fox&&showCrates ? .55 : 0);
      pivot.position.lerp(animationTarget.set(x,y,z),cameraCut||rejoining&&takeover?.previous!=null ? 1 : Math.min(1,dt*7));
      pivot.rotation.set(dampAngle(pivot.rotation.x,pitch,dt),
        character.spin(pivot.rotation.y,yaw,dt,pose.spinPhrase),dampAngle(pivot.rotation.z,roll,dt));
      pivot.scale.setScalar(takeover ? .95 : show.length>1 ? .81 : 1);
      if(character.phones)character.phones.visible=frame.headphones!==false;
      if(character.bounds)keepClear(character.bounds,pivot,showTable?boothBounds:null,
        showCrates?crateBounds:null,crateRack.position.y);
      return pose.move;
    });

    const widthNeed=performerViewWidth(show.length,takeover,showCrates||showTable);
    let distance=Math.max(8.2,widthNeed/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*camera.aspect));
    let cameraX=0, cameraY=3.18, focusX=0, focusY=showCrates?1.85:showTable?1.5:1.2;
    const party=partyCamera(frame.cameraView,frame,camera.aspect,cameraDt,reduced);
    if(party){
      cameraX=party.x;cameraY=party.y;focusX=party.aimX;focusY=party.aimY;
      distance*=party.distance;
      if(party.shot==='front-row'&&show.length===1&&show[0].bounds?.max.y>1.15)focusY+=.14;
    } else if(showTable&&!cinematic&&!boothCam){
      // Let the front of the cabinet clear the persistent HUD in wide views.
      const cabinetRoom=THREE.MathUtils.clamp((camera.aspect-1.10)/.42,0,1);
      distance*=1+.17*cabinetRoom;
      focusY-=.55*cabinetRoom;
    }
    if(cinematic&&!reduced){
      const cycle=(seconds%25)/25;
      cameraX=Math.sin(cycle*Math.PI*2)*1.4;
      distance*=.87+.09*Math.cos(cycle*Math.PI*2);
      cameraY=2.85+.35*Math.sin(cycle*Math.PI*2);
      if(picking){cameraX=crateX*.65;distance*=.85;focusX=crateX*.7;focusY=showTable?1.65:1.18;}
      else if(talkPhase||show.length===1&&!showCrates){distance*=.85;focusY+=.19;}
    }
    if(sleevePicking&&!boothCam&&!reduced){
      const emphasis=stageViews.coverStrength();
      if(camera.aspect>=1){
        cameraX=THREE.MathUtils.lerp(cameraX,-.37,emphasis);
        focusX=THREE.MathUtils.lerp(focusX,crateX*.40+.9,emphasis);
      }
      focusY+=(camera.aspect>=1 ? .12 : .54)*emphasis;
    }
    if(mode===20)distance*=1.15;
    const moveDt=party?cameraDt:dt;
    position.lerp(animationTarget.set(cameraX,cameraY,distance),Math.min(1,moveDt*2.75));
    focus.lerp(animationTarget.set(focusX,focusY,0),Math.min(1,moveDt*3.2));
    camera.position.copy(position);look.copy(focus);camera.lookAt(look);
    if(sleeve?.visible&&!boothCam){
      camera.updateMatrixWorld();
      sleeve.visible=fitSleeve(sleeve,sleeveBounds,sleeveBaseY,camera,
        show.filter(character=>character.pivot.visible&&character.bounds));
    }
    if(picking&&!sleeve?.visible&&dotPose==='lifting a record')dotPose='checking the crates';
    stageViews.presentSleeve(sleeve?.visible && sleevePicking ? sleeveShow : null);
    renderer.render(scene,renderCamera);
    renderedStage={venueIndex:mode,pose:dotPose,dancing:dotDancing,
      lineup:show.filter(character=>character.pivot.visible).reduce((mask,character)=>mask|(1<<character.index),0),
      headphones:Boolean(performers[0].phones?.visible),crates:crateRack.visible,table:booth.visible,cinematic:Boolean(cinematic),
      cameraShot:party?.shot??frame.cameraView??'wide',performer:takeover?performers[takeover.current].name:null};
    if(now>sampleAt){
      collected++;
      longestFrameMs=Math.max(longestFrameMs,frameMs);
      if(frameMs>=50)longFrames++;
    }
    if(now-sampleAt>=2000){
      container.dataset.frameSample=JSON.stringify({sampledAt:now,fps:collected*1000/(now-sampleAt),
        longestFrameMs,longFrames,width:renderer.domElement.width,height:renderer.domElement.height,
        pixelRatio:renderScale,drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles});
      sampleAt=now;collected=0;longestFrameMs=0;longFrames=0;
    }
    if(now-lastScan>1500){
      lastScan=now;container.dataset.venue=String(mode);
      container.dataset.lineup=show.filter(item=>item.loaded).map(item=>item.name).join(',');
    }
  }
  void loadPerformer(performers[0]);
  requestAnimationFrame(draw);
  return {
    configurePerformers,
    update(next){frame=next;},
    stageState(){return lost||document.hidden ? null : renderedStage;},
  };
}
