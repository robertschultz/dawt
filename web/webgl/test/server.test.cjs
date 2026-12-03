const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {mkdtemp,rm,symlink,writeFile}=require('node:fs/promises');
const {createServer}=require('node:http');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {test}=require('node:test');
const {createWebGLServer,loopbackRelay}=require('../server.cjs');
const models=require('../public-models.json');

async function listen(t,server) {
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  t.after(()=>server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

function post(origin,path,object,extra={}) {
  return fetch(origin+path,{method:'POST',headers:{
    origin,'x-dot-afterhours':'1','content-type':'application/json',...extra,
  },body:JSON.stringify(object)});
}

function canonicalEngine(t,origin) {
  const filename=require.resolve('../../src/hyphy-engine.cjs');
  const previous=process.env.HYPHY_STAGE_ENGINE_PORT;
  process.env.HYPHY_STAGE_ENGINE_PORT=new URL(origin).port;
  delete require.cache[filename];
  t.after(()=>{
    delete require.cache[filename];
    if(previous===undefined)delete process.env.HYPHY_STAGE_ENGINE_PORT;
    else process.env.HYPHY_STAGE_ENGINE_PORT=previous;
  });
  return require(filename);
}

test('public model manifest contains actual sources and covers the venue catalog',async()=>{
  const {venueCatalog,resolveVenue,DEFAULT_VENUE}=await import('../src/venue-catalog.mjs');
  const dir=join(__dirname,'..');
  const stageModels=venueCatalog.flatMap(venue=>venue.asset?[venue.asset]:[]);
  assert.deepEqual(new Set(Object.keys(models)),new Set([
    ...stageModels,'dot','dot-headphones','crates','sleeve',
  ]));
  assert.equal(new Set(venueCatalog.map(venue=>venue.id)).size,venueCatalog.length);
  for(const retired of [2,6,10,15,20]){
    assert.equal(resolveVenue(retired).id,DEFAULT_VENUE);
    assert.equal(venueCatalog.some(venue=>venue.id===retired),false);
  }
  for(const source of Object.values(models)){
    assert.match(source,/^assets\/[a-z0-9/-]+\.fbx$/);
    assert.ok(readFileSync(join(dir,'../..',source)).length);
  }
});

test('switching venues disposes old procedural and late-loaded scene resources',async()=>{
  const THREE=await import('three');
  const {createVenueRuntime}=await import('../src/venue-runtime.mjs');
  const scene=new THREE.Scene();
  const floor={material:new THREE.MeshStandardMaterial()};
  const status={classList:{add(){},remove(){}}};
  const delayed=Promise.withResolvers();
  const runtime=createVenueRuntime({scene,floor,status,load:()=>delayed.promise});
  assert.equal(runtime.show(0).title,'Warehouse');
  assert.equal(runtime.show(24).title,'Red Rocks Amphitheatre');
  assert.equal(scene.children.length,1);
  assert.equal(floor.material.color.getHex(),0x65463d);
  const oldMesh=scene.children[0].getObjectByProperty('isMesh',true);
  assert.ok(oldMesh?.geometry);
  let oldDisposed=false;
  oldMesh.geometry.addEventListener('dispose',()=>{oldDisposed=true;});
  let sourceDisposed=false;
  const source=new THREE.Group();
  const staleGeometry=new THREE.BoxGeometry();
  staleGeometry.addEventListener('dispose',()=>{sourceDisposed=true;});
  source.add(new THREE.Mesh(staleGeometry,new THREE.MeshStandardMaterial()));
  delayed.resolve(source);
  await delayed.promise;
  assert.equal(scene.children.length,1);
  assert.equal(sourceDisposed,true);
  assert.equal(runtime.show(16).title,'Studio · Charcoal');
  assert.equal(scene.children.length,0);
  assert.equal(oldDisposed,true);
});

test('local renderer serves files and reports disconnected Engine and audio',async t=>{
  const origin=await listen(t,createWebGLServer({engine:{getState:async()=>{throw Error('Engine offline');}}}));
  const row=await (await fetch(origin+'/health')).json();
  assert.equal(row.renderer,'webgl');
  assert.equal(typeof row.modelsReady,'boolean');
  assert.equal(row.audio,null);
  const style=await fetch(origin+'/dj.css',{method:'HEAD'});
  assert.equal(style.status,200);
  assert.match(style.headers.get('content-type'),/^text\/css/);
  assert.match(style.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal((await fetch(origin+'/models/unknown.glb')).status,404);
  assert.equal((await fetch(origin+'/public-models.json')).status,404);
  assert.equal((await fetch(origin+'/dj-native')).status,503);
  assert.equal((await fetch(origin+'/dj-audio')).status,403);
  assert.equal((await fetch(origin+'/dj-audio',{headers:{'sec-fetch-site':'same-origin'}})).status,503);
});

test('the private cast is opt-in, requires both local files, and rejects symbolic links',async t=>{
  const modelDirectory=await mkdtemp(join(tmpdir(),'dawt-local-cast-'));
  t.after(()=>rm(modelDirectory,{recursive:true,force:true}));
  const fixture='glTF fixture';
  await Promise.all(['bear.glb','bear-headphones.glb','fox.glb'].map(name=>writeFile(join(modelDirectory,name),fixture)));
  await symlink(join(modelDirectory,'bear-headphones.glb'),join(modelDirectory,'fox-headphones.glb'));
  const standard=await listen(t,createWebGLServer({modelDirectory}));
  const enabled=await listen(t,createWebGLServer({modelDirectory,localPerformers:true}));
  const performers=async origin=>(await (await fetch(origin+'/health')).json()).performers;
  assert.deepEqual(await performers(standard),['dot']);
  assert.equal((await fetch(standard+'/models/bear.glb')).status,404);
  assert.deepEqual(await performers(enabled),['dot','bear']);
  assert.equal(await (await fetch(enabled+'/models/bear.glb')).text(),fixture);
  const headphones=await fetch(enabled+'/models/bear-headphones.glb',{method:'HEAD'});
  assert.equal(headphones.status,200);
  assert.equal(headphones.headers.get('content-type'),'model/gltf-binary');
  assert.equal((await fetch(enabled+'/models/fox.glb')).status,404);
  assert.equal((await fetch(enabled+'/models/fox-headphones.glb')).status,404);
  assert.equal((await fetch(enabled+'/models/other-private.glb')).status,404);
});

test('canonical Engine adapter serves compact queue, Talk and artwork through WebGL',async t=>{
  const selected='virtualdj:'+'a'.repeat(64);
  const added='virtualdj:'+'b'.repeat(64);
  const next='virtualdj:'+String(1).padStart(64,'0');
  const coverPath='/api/track-artwork/'+'a'.repeat(64);
  const session={
    id:'fixture-set',index:0,active:true,phase:'playing',startedAt:123,
    order:[{id:selected,title:'Fixture track',artworkPath:coverPath},...
      Array.from({length:20},(_,i)=>({id:'virtualdj:'+String(i+1).padStart(64,'0'),title:'Future '+i}))],
    deckRotation:[1,2,3,4],
    telemetry:{sampledAt:Date.now()/1000,crossfader:.35,decks:[
      {deck:1,loaded:false,playing:false},
      {deck:2,loaded:false,playing:false},
      {deck:3,id:selected,title:'Fixture track',loaded:true,playing:true,level:.7,controls:{volume:1}},
      {deck:4,id:next,title:'Future 0',loaded:true,playing:true,level:.2},
    ]},
  };
  const calls=[];
  const engine=createServer(async(request,response)=>{
    const chunks=[];
    for await(const chunk of request)chunks.push(chunk);
    const body=chunks.length?JSON.parse(Buffer.concat(chunks)):null;
    calls.push({url:request.url,method:request.method,body,token:request.headers['x-dj-token']});
    if(request.url===coverPath){
      response.writeHead(200,{'content-type':'image/png'}).end(Buffer.from([137,80,78,71]));
      return;
    }
    const outputs={
      '/api/config':{service:'hyphy-engine-music',token:'fixture-token'},
      '/api/control-state?program=summary':{program:{connected:true,current:selected}},
      '/api/set-session?view=live':session,
      '/api/set-session':session,
      '/api/dj-agent':{status:'playing'},
      '/api/voice':{configured:true,model:'gpt-live-1.1',voice:'gleam',status:'closed'},
    };
    const value=outputs[request.url];
    response.writeHead(value?200:404,{'content-type':'application/json'}).end(JSON.stringify(value??{}));
  });
  const engineOrigin=await listen(t,engine);
  const origin=await listen(t,createWebGLServer({engine:canonicalEngine(t,engineOrigin)}));
  const snapshot=await (await fetch(origin+'/dj-native')).json();
  assert.equal(snapshot.state.queueTotal,21);
  assert.equal(snapshot.state.order.length,12);
  assert.equal(snapshot.state.order[0].artworkPath,coverPath);
  assert.deepEqual(snapshot.state.deckRotation,[1,2,3,4]);
  assert.deepEqual(snapshot.booth.boothDecks[2],{deck:3,id:selected,title:'Fixture track',loaded:true,playing:true,
    unavailable:false,standby:false,level:.7});
  assert.equal(snapshot.booth.crossfader,.35);
  assert.equal(snapshot.booth.sessionId,session.id);
  assert.equal(snapshot.state.handoff,null);
  session.phase='mixing';
  session.activeHandoff={from:selected,to:next,observedStartBeat:8};
  const mixing=await (await fetch(origin+'/dj-native')).json();
  assert.deepEqual(mixing.state.handoff,{from:selected,to:next});
  session.phase='playing';
  const activity=await (await fetch(origin+'/dj-activity')).json();
  assert.equal(activity.status,'playing');
  const art=await fetch(origin+coverPath);
  assert.equal(art.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await art.arrayBuffer()),Buffer.from([137,80,78,71]));
  assert.equal((await post(origin,'/dj-voice',{action:'status'},{origin:'http://example.test'})).status,403);
  assert.equal((await post(origin,'/dj-native',{action:'stop'},{'sec-fetch-site':'cross-site'})).status,403);
  const voice=await (await post(origin,'/dj-voice',{action:'status'})).json();
  assert.deepEqual(voice,{configured:true,status:'closed',voice:'gleam',model:'gpt-live-1.1'});
  assert.equal(calls.find(call=>call.url==='/api/voice').token,'fixture-token');
  assert.equal(calls.some(call=>call.method==='POST'),false);
  const insertion=await post(origin,'/dj-native',{action:'queue',id:added});
  assert.equal(insertion.status,200);
  assert.deepEqual(calls.filter(call=>call.method==='POST'),[{
    url:'/api/set-session',method:'POST',token:'fixture-token',body:{action:'insert-track',trackId:added},
  }]);
});

test('New set uses the standard fresh reset once and preserves guarded queues',async t=>{
  const records=Array.from({length:17},
    (_,i)=>({id:'virtualdj:'+String(i+1).padStart(64,'0'),title:'Track '+i}));
  let current={id:'old-set',active:false,phase:'stopped',startedAt:123,
    executionPlan:{id:'old-plan'},order:records,candidates:records,telemetry:{decks:[{playing:false}]}};
  let talk=false;
  const entering=Promise.withResolvers();
  const releasing=Promise.withResolvers();
  const requests=[];
  const engine=await listen(t,createServer(async(request,response)=>{
    const reply=(value,status=200)=>response.writeHead(status,{'content-type':'application/json'})
      .end(JSON.stringify(value));
    if(request.url==='/api/config')return reply({service:'hyphy-engine-music',token:'fixture-token'});
    if(request.url==='/api/control-state?program=summary')return reply({program:{playing:false}});
    if(request.url==='/api/set-session?view=live'&&request.method==='GET')return reply(current);
    const chunks=[];
    for await(const chunk of request)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    requests.push({url:request.url,body,credential:request.headers['x-dj-token']});
    if(request.url!=='/api/dj-agent'||body.action!=='fresh')return reply({error:'Unexpected write'},500);
    if(talk)return reply({error:'Stop Talk before starting a fresh set.'},409);
    entering.resolve();
    await releasing.promise;
    current={id:'fresh-set',active:false,phase:'idle',order:[],candidates:records,message:'Fresh set.'};
    return reply({status:'idle'});
  }));
  const origin=await listen(t,createWebGLServer({engine:canonicalEngine(t,engine)}));
  const expected={sessionId:current.id,startedAt:current.startedAt,planId:current.executionPlan.id,queueTotal:17};
  const reset=(context=expected)=>post(origin,'/dj-native',{action:'new-set',expected:context});
  const stale=await reset({...expected,queueTotal:16});
  assert.equal(stale.status,409);
  assert.match((await stale.json()).error,/set changed/);
  current.active=true;
  assert.equal((await reset()).status,409);
  current.active=false;
  current.telemetry.decks[0].playing=true;
  const playing=await reset();
  assert.equal(playing.status,409);
  assert.match((await playing.json()).error,/Pause playback/);
  current.telemetry.decks[0].playing=false;
  assert.deepEqual(requests,[]);
  talk=true;
  const voiceBlocked=await reset();
  assert.equal(voiceBlocked.status,409);
  assert.match((await voiceBlocked.json()).error,/Stop Talk/);
  assert.equal(current.order.length,17);
  talk=false;
  requests.length=0;
  const pending=reset();
  await entering.promise;
  try{
    const overlap=await post(origin,'/dj-native',{action:'search',query:'Fixture artist'});
    assert.equal(overlap.status,409);
    assert.match((await overlap.json()).error,/current Hyphy Engine request/);
  }finally{releasing.resolve();}
  const fresh=await pending;
  assert.equal(fresh.status,200);
  const receipt=await fresh.json();
  assert.equal(receipt.id,'fresh-set');
  assert.equal(receipt.queueTotal,0);
  assert.deepEqual(receipt.order,[]);
  assert.equal(receipt.candidates.length,17);
  assert.deepEqual(requests,[{url:'/api/dj-agent',body:{action:'fresh'},credential:'fixture-token'}]);
  assert.equal((await reset()).status,409);
  assert.equal(requests.length,1);
});

test('canonical queue projects bounded preparation and hold for the WebGL countdown',async t=>{
  const {upNext}=await import('../src/up-next.mjs');
  const first={id:'virtualdj:'+'a'.repeat(64),title:'Fixture current'};
  const second={id:'virtualdj:'+'b'.repeat(64),title:'Fixture successor'};
  const session={id:'queue-fixture',startedAt:1,index:0,active:true,phase:'playing',order:[first],
    copilot:{mode:'leading'},queuedUpdate:{status:'needs-analysis',tracks:[first,second],privateFixture:'unprojected'}};
  const {id}=session;
  const program={session:id,current:first.id,playing:true,sessionPhase:'playing',
    clock:{sampledAtUnixMs:2000,bpm:120},nextTrack:second};
  const engine=await listen(t,createServer((request,response)=>{
    const value=request.url==='/api/set-session?view=live'?session:{program};
    response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(value));
  }));
  const adapter=canonicalEngine(t,engine);
  const frame=({state:queue,program})=>upNext({currentId:first.id,queue,program,playing:true});
  assert.equal(frame(await adapter.getState()).state,'preparing');
  session.queuedUpdate.status='blocked';
  const blocked=await adapter.getState();
  assert.equal(frame(blocked).state,'stalled');
  assert.equal(blocked.state.stagedStatus,'blocked');
  assert.deepEqual(blocked.state.staged,[]);
  assert.doesNotMatch(JSON.stringify(blocked),/unprojected/);
  session.queuedUpdate=null;
  session.order=[first,second];
  assert.equal(frame(await adapter.getState()).timingMatches,true);
  for(const copilot of [{mode:'leading',held:true},{mode:'off'}]){
    session.copilot=copilot;
    const held=await adapter.getState();
    assert.equal(held.state.handoffHeld,true);
    assert.equal(frame(held).recordingId,second.id);
    assert.equal(frame(held).timingMatches,false);
  }
});

test('Type to DAWT sends only one bounded operator turn and returns exact receipts',async t=>{
  const messageId='abc00000-0000-4000-8000-000000000001';
  const voiceId='abc00000-0000-4000-8000-000000000002';
  const playId='abc00000-0000-4000-8000-000000000003';
  const calls=[];
  const state={messages:[],status:'pending',message:'Checking your direction.',privateFixture:'not public'};
  const engine=await listen(t,createServer(async(request,response)=>{
    const reply=(value,status=200)=>response.writeHead(status,{'content-type':'application/json'})
      .end(JSON.stringify(value));
    if(request.url==='/api/config')return reply({service:'hyphy-engine-music',token:'fixture-token'});
    assert.equal(request.url,'/api/dj-agent');
    assert.equal(request.headers['x-dj-token'],'fixture-token');
    if(request.method==='POST'){
      const chunks=[];
      for await(const chunk of request)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks));
      calls.push(body);
      state.messages.push({id:body.messageId,role:'user',source:body.source,text:body.text});
    }
    return reply(state);
  }));
  const origin=await listen(t,createWebGLServer({engine:canonicalEngine(t,engine)}));
  const send=(body,headers)=>post(origin,'/dj-chat',{action:'send',messageId,text:'  What comes next?  ',...body},headers);
  const progress=id=>post(origin,'/dj-chat',{action:'progress',messageId:id});
  assert.equal((await send({},{origin:'http://outside.test'})).status,403);
  assert.equal((await send({},{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await send({messageId:'missing'})).status,400);
  assert.equal((await send({text:'a'.repeat(1601)})).status,400);
  assert.equal(calls.length,0);
  const accepted=await send({source:'voice',token:'ignore me',approveSessionCuration:true});
  assert.equal(accepted.status,200);
  assert.deepEqual(await accepted.json(),{working:true,message:'Checking your direction.',playbackStarted:false});
  assert.deepEqual(calls,[{
    action:'message',source:'typed',messageId,text:'What comes next?',queueMode:'steer',
    approveRequest:true,approvePreparation:true,
  }]);
  state.status='ready';
  state.message='Must never reach the requester.';
  state.messages.push({id:'planner-reply',role:'assistant',text:'A slower house track.'},
    {id:voiceId,role:'user',source:'voice',text:'Unrelated Talk transcript.'});
  state.conversation={turns:[{requestId:messageId,messageId:'planner-reply'}]};
  assert.deepEqual(await (await progress(messageId)).json(),
    {working:false,message:'A slower house track.',playbackStarted:false});
  assert.equal((await progress(voiceId)).status,404);
  assert.equal(calls.length,1);
  state.playbackRequest={id:playId,status:'preparing',message:'Verifying the opening.'};
  assert.deepEqual(await (await send({messageId:playId,text:'Play some disco'})).json(),
    {working:true,message:'Verifying the opening.',playbackStarted:false});
  state.playbackRequest={id:playId,status:'playing',message:'The opening track is playing.'};
  assert.deepEqual(await (await progress(playId)).json(),
    {working:false,message:'The opening track is playing.',playbackStarted:true});
  assert.equal(calls.length,2);
  state.playbackRequest=null;
  assert.deepEqual(await (await progress(playId)).json(),
    {working:false,message:'DAWT received your message.',playbackStarted:false});
  const stopId='abc00000-0000-4000-8000-000000000004';
  state.messages.push({id:stopId,role:'user',source:'typed'},
    {id:stopId+'-reply',role:'assistant',source:'engine',text:'Stopping the music. Waiting for deck confirmation.'});
  assert.deepEqual(await (await progress(stopId)).json(),
    {working:false,message:'Stop request sent. Check Playback in Booth controls for the deck status.',playbackStarted:false});
});

test('audio relay accepts an exact loopback origin only',()=>{
  assert.equal(loopbackRelay('http://127.0.0.1:44281').port,'44281');
  for(const url of ['https://127.0.0.1','http://localhost:44281','http://127.0.0.1/path',
    'http://example.test','http://user@127.0.0.1:44123']){
    assert.throws(()=>loopbackRelay(url),/loopback HTTP origin/);
  }
});

test('local audio relay passes exclusive ownership and rejects bare or legacy streams',async t=>{
  const seen=[];
  const listener='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const upstream=await listen(t,createServer((request,response)=>{
    seen.push([request.url,request.headers['sec-fetch-site']]);
    const query=new URL(request.url,'http://127.0.0.1').searchParams;
    const owned=query.get('claim')==='1';
    const protocol=query.get('routeListener')===listener?{'x-dawt-audio-protocol':'2'}:{};
    response.writeHead(owned?200:409,protocol).end(owned?'fixture PCM':'another listener');
  }));
  const origin=await listen(t,createWebGLServer({engine:{},relay:loopbackRelay(upstream)}));
  const url=origin+'/dj-audio';
  const headers={'sec-fetch-site':'same-origin'};
  assert.equal((await fetch(url,{headers})).status,426);
  assert.equal((await fetch(url+'?listener='+listener,{headers})).status,426);
  assert.equal((await fetch(url+'?routeListener='+listener+'&claim=0',{headers})).status,409);
  assert.equal((await fetch(url+'?routeListener=bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb&claim=1',{headers})).status,426);
  const claimed=await fetch(url+'?routeListener='+listener+'&claim=1',{headers});
  assert.equal(claimed.headers.get('content-type'),'application/octet-stream');
  assert.equal(claimed.headers.get('x-dawt-audio-protocol'),'2');
  assert.equal(await claimed.text(),'fixture PCM');
  assert.deepEqual(seen,[['/dj-audio?routeListener='+listener+'&claim=0','same-origin'],
    ['/dj-audio?routeListener=bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb&claim=1','same-origin'],
    ['/dj-audio?routeListener='+listener+'&claim=1','same-origin']]);
});
