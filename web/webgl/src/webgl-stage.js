import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSpinMotion, createTalkMotion, dampAngle } from './talk-motion.mjs';
import { createDanceClock } from './dance-clock.mjs';
import { createChoreography, DANCE_MOVES } from './choreography.mjs';
import { createSleeveClearance } from './sleeve-clearance.mjs';

const venues = [
  'warehouse','festival','nightclub','boiler-room','rooftop','desert','arcade','pier',
  'listening','observatory','end-up','tunnel','public-works','san-francisco','los-angeles',
  'rose-bowl',null,null,null,null,'alive-pyramid',
];
const colors = [0x191f29,0x76524e,0x22254a,0x25262c,0x595773,0x896052,0x343155,0x4c6878,
  0x4d3e36,0x111e33,0x314050,0x2a2943,0x423038,0x557586,0x5b5e7e,0x634f56,
  0x1c2533,0xf1e7d7,0xc4b2e2,0x9ac6b1,0x171b30];
const names = ['Dot'];
const workPoses={dig:'checking the crates',prepare:'checking the next cue',mix:'lining up the handoff'};
const feedbackMoves={spin:'turn',jump:'hop',glide:'two-step',nod:'bounce',roll:'dip'};
const smooth = t => t*t*(3-2*t);
const edge = THREE.MathUtils.clamp;
const modelUrl = name => `/models/${name}.glb`;

function staticMeshes(source) {
  source.updateMatrixWorld(true);
  const groups = new Map();
  source.traverse(mesh => {
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const key = [mesh.material.uuid,Boolean(geometry.index),...Object.keys(geometry.attributes).sort()].join('|');
    const group = groups.get(key) || {material:mesh.material,geometries:[]};
    group.geometries.push(geometry);
    groups.set(key,group);
  });
  const result = new THREE.Group();
  for (const {material,geometries} of groups.values()) {
    const combined = mergeGeometries(geometries);
    if (combined) {
      const mesh = new THREE.Mesh(combined,material);
      mesh.receiveShadow = true;
      result.add(mesh);
    }
    geometries.forEach(geometry => geometry.dispose());
  }
  return result.children.length ? result : source;
}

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
    return {update(){},cinematic(){}};
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1,1.8));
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

  scene.add(new THREE.HemisphereLight(0xf1f2ff,0x434251,1.45));
  const key=addLight(scene,0xfff0e3,2.35,[-4,7,5]);
  key.castShadow=true;
  key.shadow.mapSize.set(1536,1536);
  Object.assign(key.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.2,far:22});
  key.shadow.normalBias=.033;
  addLight(scene,0xbad0ff,.85,[6,4,1]);
  addLight(scene,0xd9eaff,1.45,[2,4,-5]);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(66,66),
    new THREE.MeshStandardMaterial({roughness:.84,color:0x333944}));
  floor.rotation.x=-Math.PI/2;floor.position.y=-.018;floor.receiveShadow=true;scene.add(floor);
  const set=new THREE.Group();scene.add(set);
  const booth=new THREE.Group(), crateRack=new THREE.Group();
  scene.add(booth,crateRack);
  const loader=new GLTFLoader();
  const load=async name => (await loader.loadAsync(modelUrl(name))).scene;

  const cast = object => object.traverse(item => { if(item.isMesh){item.castShadow=true;item.receiveShadow=true;} });
  let standardTable,pyramidTable,sleeve,sleeveBounds;
  load('booth').then(model=>{standardTable=model;booth.add(model);cast(model);}).catch(()=>{});
  load('pyramid-podium').then(model=>{pyramidTable=model;model.visible=false;booth.add(model);cast(model);}).catch(()=>{});
  load('crates').then(model=>{crateRack.add(model);cast(model);}).catch(()=>{});
  load('sleeve').then(model=>{
    sleeve=model;sleeveBounds=new THREE.Box3().setFromObject(model);
    cast(model);model.visible=false;scene.add(model);
  }).catch(()=>{});

  const talkMotion=createTalkMotion();
  const performers=names.map((name,index)=>{
    const pivot=new THREE.Group(), model=new THREE.Group();
    pivot.add(model);pivot.visible=false;scene.add(pivot);
    const character={name,index,pivot,model,loaded:false,available:true,phones:null,motion:'bounce',
      bounds:null,screenBounds:new THREE.Box2(),
      dance:createChoreography({index}),spin:createSpinMotion()};
    return character;
  });
  async function loadPerformer(character) {
    if(character.loaded || character.pending || !character.available)return;
    character.pending=true;
    try{
      const slug=character.name.toLowerCase();
      const body=await load(slug);
      const box=new THREE.Box3().setFromObject(body);
      const center=box.getCenter(new THREE.Vector3());
      const size=box.getSize(new THREE.Vector3());
      const scale=1.76/size.y;
      const rig=new THREE.Group();rig.position.copy(center).multiplyScalar(-scale);rig.scale.setScalar(scale);
      rig.updateMatrix();
      character.bounds=box.applyMatrix4(rig.matrix);
      rig.add(body);
      cast(body);
      character.model.add(rig);
      character.loaded=true;status.textContent='WebGL stage ready';status.classList.add('station-live');
      load(slug+'-headphones').then(phones=>{
        character.bounds.union(new THREE.Box3().setFromObject(phones).applyMatrix4(rig.matrix));
        cast(phones);rig.add(phones);character.phones=phones;
      }).catch(()=>{});
    }catch{
      character.available=false;
      if(character.index===0)status.textContent='The Dot model could not load';
    }finally{character.pending=false;}
  }

  let mode=-1, generation=0, currentVenue=null;
  function selectVenue(index) {
    status.textContent='WebGL stage ready';status.classList.add('station-live');
    mode=index;
    const request=++generation;
    scene.background=new THREE.Color(colors[index]??colors[0]);
    scene.fog=new THREE.FogExp2(colors[index]??colors[0],index===1?.026:.037);
    floor.material.color.setHex(colors[index]??colors[0]).multiplyScalar(index>=16&&index<=19?.9:.66);
    if(currentVenue){
      set.remove(currentVenue);
      currentVenue.traverse(mesh=>{if(mesh.isMesh)mesh.geometry.dispose();});
      currentVenue=null;
    }
    const venue=venues[index];
    if(!venue)return;
    load('venue-'+venue).then(source=>{
      if(request!==generation)return;
      currentVenue=staticMeshes(source);
      set.add(currentVenue);
    }).catch(()=>{
      if(request!==generation)return;
      status.textContent='Stage model unavailable. Using the studio background';
      status.classList.remove('station-live');
    });
  }

  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const position=new THREE.Vector3(0,3.3,9.3);
  const focus=new THREE.Vector3(0,1.65,0);
  const look=new THREE.Vector3();
  let frame={venue:0,lineup:1,showCrates:true,showTable:true,headphones:true};
  const danceClock=createDanceClock();
  const fitSleeve=createSleeveClearance();
  let cinematic=false, launch=performance.now(), previous=launch, selectedAt=-Infinity, target='';
  let collected=0, sampleAt=null, longestFrameMs=0, longFrames=0, lastScan=launch;
  const animationTarget=new THREE.Vector3();
  let lost=false;
  let renderedStage=null;
  let musicLevel=0, feedbackId=0;
  const preferences=new Map();
  try {
    const saved=JSON.parse(localStorage.getItem('dot.webglDancePreferences')??'{}');
    for(const move of DANCE_MOVES)if(Number.isFinite(saved[move]))preferences.set(move,edge(saved[move],-1.5,1.5));
  } catch {}

  const resize=()=> {
    const width=Math.max(1,container.clientWidth);
    const height=Math.max(1,container.clientHeight);
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
    renderer.setSize(width,height,false);
  };
  new ResizeObserver(resize).observe(container);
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
    previous=now;
    if(lost||document.hidden)return;
    if(sampleAt===null)sampleAt=now;
    const seconds=(now-launch)/1000;
    if(frame.venue!==mode)selectVenue(frame.venue);
    const {playing,showCrates,showTable,talkPhase,talkLevel,talkEmotion,talkGesture}=frame;
    musicLevel=THREE.MathUtils.lerp(musicLevel,playing?edge(frame.level||0,0,1):0,1-Math.exp(-dt*7));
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
    if(standardTable)standardTable.visible=mode!==20 || !pyramidTable;
    if(pyramidTable)pyramidTable.visible=mode===20;
    crateRack.visible=showCrates;crateRack.position.y=showTable?0:-.88;
    const age=(now-selectedAt)/1000;
    const picking=showCrates&&age>=0&&age<2.15;
    const crateIndex=target?[...target].reduce((sum,char)=>(sum+char.charCodeAt(0))%4,0):0;
    const crateX=[-1.8,-.6,.6,1.8][crateIndex];
    const sleeveBaseY=showTable?1.02:.14;
    if(sleeve){
      sleeve.visible=picking;
      if(picking){
        const lift=Math.sin(Math.PI*smooth(edge(age/2.15,0,1)));
        sleeve.position.set(crateX,sleeveBaseY+lift*.81,.4+lift*.18);
        sleeve.rotation.x=-.32*lift;sleeve.rotation.z=.12*lift;
      }
    }

    const show=performers.filter(character=>Boolean(frame.lineup & 1<<character.index)&&character.available);
    performers.forEach(character=>{
      character.pivot.visible=show.includes(character)&&character.loaded;
      if(show.includes(character))void loadPerformer(character);
    });
    const energetic=playing&&!reduced;
    const semanticPose=talkMotion(dt,{phase:reduced||picking?null:talkPhase,gesture:talkGesture,
      level:talkLevel,emotion:talkEmotion,side:Math.sign(crateX)||-1});
    let dotPose='';
    let dotDancing=false;
    const castMoves=new Set(show.map(character=>character.motion));
    show.forEach((character,index)=>{
      const lead=character.index===0;
      const reacts=lead&&['hearing','working','speaking'].includes(talkPhase);
      const reaches=lead&&picking;
      castMoves.delete(character.motion);
      const pose=character.dance(beatClock,{
        playing:energetic,blocked:reacts||reaches,genre:frame.currentGenre,bpm:frame.bpm,
        energy:frame.energy,level:musicLevel,mixing:frame.mixing,transitionIn:frame.transitionIn,
        preferences:lead?preferences:null,avoid:castMoves,allowSpins:show.length===1,
        maxX:show.length>1?.12:showCrates?.43:.56,maxDown:showTable||showCrates?.10:.13,
        maxZ:show.length>1?.09:.18,
      });
      if(pose.move!=='idle'){
        character.motion=pose.move;
        castMoves.add(pose.move);
      }
      const spinning=pose.spinPhrase!==null;
      if(lead){
        dotDancing=pose.move!=='idle';
        dotPose=reaches?'lifting a record':reacts?({speaking:'speaking',working:workPoses[talkGesture]||'considering the request',hearing:'listening'}[talkPhase])
          : dotDancing?`doing a ${pose.move.replaceAll('-',' ')} move`:'hovering';
      }
      const gap=show.length>1?1.92:0;
      const breath=Math.sin(seconds*2+character.index*.63);
      const lane=(index-(show.length-1)*.5)*gap;
      let x=lane+pose.x;
      let y=(showCrates?2.63:showTable?1.99:1.17)+.043*breath+pose.y;
      let roll=.025*breath+pose.roll, yaw=(spinning?0:.08*breath)+pose.yaw, pitch=pose.pitch;
      if(character.index===0&&!picking&&!reduced){
        x+=semanticPose.x;
        y+=semanticPose.y;
        pitch+=semanticPose.pitch;
        if(!spinning)yaw+=semanticPose.yaw;
        roll+=semanticPose.roll;
      }
      if(character.index===0&&picking){
        const reach=Math.sin(Math.PI*age/2.15);
        const side=Math.sign(crateX);
        x=THREE.MathUtils.lerp(x,crateX*.74,.62*reach);
        y+=.31*reach;
        pitch+=.18*reach;
        yaw+=side*.26*reach;
        roll-=side*.18*reach;
      }
      if(show.length>1)x=edge(x,lane-.15,lane+.15);
      const pivot=character.pivot;
      pivot.position.lerp(animationTarget.set(x,y,reaches?-.4:-.28+pose.z),Math.min(1,dt*7));
      pivot.rotation.set(dampAngle(pivot.rotation.x,pitch,dt),
        character.spin(pivot.rotation.y,yaw,dt,pose.spinPhrase),dampAngle(pivot.rotation.z,roll,dt));
      pivot.scale.setScalar(show.length>1?.81:1);
      if(character.phones)character.phones.visible=frame.headphones!==false;
    });

    const widthNeed=show.length>1?6.5:showCrates||showTable?6.2:4.7;
    let distance=Math.max(8.2,widthNeed/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*camera.aspect));
    let cameraX=0, cameraY=3.18, focusX=0, focusY=showCrates?1.85:showTable?1.5:1.2;
    if(cinematic&&!reduced){
      const cycle=(seconds%25)/25;
      cameraX=Math.sin(cycle*Math.PI*2)*1.4;
      distance*=.87+.09*Math.cos(cycle*Math.PI*2);
      cameraY=2.85+.35*Math.sin(cycle*Math.PI*2);
      if(picking){cameraX=crateX*.65;distance*=.85;focusX=crateX*.7;focusY=showTable?1.65:1.18;}
      else if(talkPhase||show.length===1&&!showCrates){distance*=.85;focusY+=.19;}
    }
    if(mode===20)distance*=1.15;
    position.lerp(animationTarget.set(cameraX,cameraY,distance),Math.min(1,dt*2.75));
    focus.lerp(animationTarget.set(focusX,focusY,0),Math.min(1,dt*3.2));
    camera.position.copy(position);look.copy(focus);camera.lookAt(look);
    if(sleeve?.visible){
      camera.updateMatrixWorld();
      sleeve.visible=fitSleeve(sleeve,sleeveBounds,sleeveBaseY,camera,
        show.filter(character=>character.pivot.visible&&character.bounds));
    }
    if(picking&&!sleeve?.visible&&dotPose==='lifting a record')dotPose='checking the crates';
    renderer.render(scene,camera);
    renderedStage={venueIndex:mode,pose:dotPose,dancing:dotDancing,
      lineup:show.filter(character=>character.pivot.visible).reduce((mask,character)=>mask|(1<<character.index),0),
      headphones:Boolean(performers[0].phones?.visible),crates:crateRack.visible,table:booth.visible,cinematic};
    if(now>sampleAt){
      collected++;
      longestFrameMs=Math.max(longestFrameMs,frameMs);
      if(frameMs>=50)longFrames++;
    }
    if(now-sampleAt>=2000){
      container.dataset.frameSample=JSON.stringify({sampledAt:now,fps:collected*1000/(now-sampleAt),
        longestFrameMs,longFrames,width:renderer.domElement.width,height:renderer.domElement.height});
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
    update(next){frame=next;},
    cinematic(enabled){cinematic=enabled;},
    stageState(){return lost||document.hidden ? null : renderedStage;},
  };
}
