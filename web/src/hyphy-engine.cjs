const {randomUUID}=require('node:crypto');
const {request:httpRequest}=require('node:http');
const port=Number(process.env.HYPHY_STAGE_ENGINE_PORT||process.env.DOT_AFTERHOURS_PORT||8765);
if (!Number.isInteger(port)||port<1024||port>65535) throw Error('Invalid Hyphy Engine port');
const MAX_RESPONSE=3_000_000;
const LIVE_SESSION='/api/set-session?view=live';
const MIX_CADENCES=['measured','test-30','test-60'];
const PLAYLIST_STATUSES=['loading','ready','playing','completed','stopped','error'];
const PLAYLIST_ORDER_MODES=['saved','smart-shuffle'];
let statusRequest;
let activityRequest;
let mutation=false;

function engineResponse(path,body,token,timeout) {
  const payload=body?Buffer.from(JSON.stringify(body)):null;
  const headers={
    ...(token?{'X-DJ-Token':token}:{}),
    ...(payload?{'Content-Type':'application/json','Content-Length':payload.length}:{})
  };
  // Keep loopback traffic off the Undici DSCP socket path on macOS.
  return new Promise((resolve,reject)=>{
    const outgoing=httpRequest({hostname:'127.0.0.1',port,path,headers,method:payload?'POST':'GET',
      signal:AbortSignal.timeout(timeout)},resolve);
    outgoing.once('error',reject);
    outgoing.end(payload);
  });
}

async function readResponse(response,limit,accepted) {
  const chunks=[];
  let length=0;
  for await (const chunk of response) {
    length+=chunk.length;
    if(length>limit) {
      const message=accepted?'Hyphy Engine accepted the request without a compact receipt.'
        :'Hyphy Engine returned an oversized response.';
      throw Object.assign(Error(message),{accepted});
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,length);
}

async function request(path,body,token,timeout=body?6500:1800) {
  let response;
  try {
    response=await engineResponse(path,body,token,timeout);
    if(response.statusCode>=300&&response.statusCode<400) {
      response.destroy();
      throw Error('Hyphy Engine returned an unexpected redirect.');
    }
  } catch {
    throw Object.assign(Error('Hyphy Engine did not respond.'),{status:503});
  }
  const accepted=Boolean(body&&response.statusCode>=200&&response.statusCode<300);
  const result=JSON.parse((await readResponse(response,MAX_RESPONSE,accepted)).toString());
  if(response.statusCode>=400)throw Object.assign(Error(result.error||'Hyphy Engine declined the request.'),{status:response.statusCode});
  return result;
}
const trackId=id=>typeof id==='string'&&/^virtualdj:[a-f0-9]{64}$/.test(id);
function artworkUrl(value){
  if(typeof value!=='string'||value.length>2048)return undefined;
  try{
    const url=new URL(value);
    if(url.protocol==='https:'&&['geo-media.beatport.com','media.beatport.com'].includes(url.hostname)&&
      !url.port&&!url.username&&!url.password&&!url.search&&!url.hash&&
      /^\/image_size\/\d{1,4}x\d{1,4}\/[a-f0-9-]+\.(?:jpg|jpeg|png|webp)$/i.test(url.pathname))return url.href;
  }catch{}
}
const coverPath=/^\/api\/track-artwork\/[a-f0-9]{64}$/;
const record=({id,title,artist,bpm,energy,genre,provider,source,artworkUrl:art,artworkPath})=>
  ({id,title,artist,bpm,energy,genre:typeof genre==='string'?genre.slice(0,80):'',provider,source,
    artworkUrl:artworkUrl(art),artworkPath:typeof artworkPath==='string'&&coverPath.test(artworkPath)?artworkPath:undefined});

async function artwork(path) {
  if(!coverPath.test(path))return null;
  const response=await engineResponse(path,undefined,undefined,4000);
  const type=response.headers['content-type'];
  if(response.statusCode!==200||!['image/jpeg','image/png','image/webp'].includes(type)){
    response.destroy();
    return null;
  }
  const data=await readResponse(response,2_000_000,false);
  return data.length?{type,data}:null;
}
const deckRecord=({id,title,playing,bpm,controls})=>({id,title,playing,bpm,originalBpm:controls?.originalBpm,pitch:controls?.pitch});
const activityText=(value,max=240)=>typeof value==='string'?value.slice(0,max):'';
function boothTelemetry(session) {
  const sample=session.telemetry;
  if(!Array.isArray(sample?.decks)||!Number.isFinite(sample.sampledAt))return null;
  return {sessionId:session.id,sampledAt:sample.sampledAt,crossfader:sample.crossfader,
    boothDecks:sample.decks.slice(0,4).filter(row=>[1,2,3,4].includes(row?.deck)).map(row=>({
      deck:row.deck,id:trackId(row.id)?row.id:null,title:activityText(row.title,160),
      loaded:row.loaded,playing:row.playing,unavailable:row.unavailable===true,standby:row.standby===true,
      level:Number.isFinite(row.level)&&row.level>=0&&row.level<=1?row.level:null,
    }))};
}
const STOP_MESSAGES=Object.freeze({
  pending:'Waiting for VirtualDJ to confirm the deck pause.',
  confirmed:'VirtualDJ confirmed the decks are paused.',
  unconfirmed:'VirtualDJ did not confirm the pause. Check the decks in VirtualDJ.',
  superseded:'A newer playback request replaced this Stop.'
});
function stopActivity(receipt){
  if(receipt?.current!==true||!Object.hasOwn(STOP_MESSAGES,receipt.status)||receipt.status==='superseded')return null;
  return {status:receipt.status,message:STOP_MESSAGES[receipt.status]};
}
function publicScan(scan){
  return scan&&{status:activityText(scan.status,30),message:activityText(scan.message),
    ...(typeof scan.openingNonce==='string'&&/^[a-f0-9]{32}$/.test(scan.openingNonce)?{opening:true}:{}),
    term:activityText(scan.term||scan.query,120),updated:scan.updated,
    examined:scan.examined,added:scan.added,termExamined:scan.termExamined,termAdded:scan.termAdded,
    latest:scan.latest&&{title:activityText(scan.latest.title,120),artist:activityText(scan.latest.artist,100)}};
}
function playbackBlock(session){
  if(session.resumeBlocked!==true||session.active!==false)return null;
  const title=session.phase==='stopped'?'Playback paused for deck check':'Restart blocked for deck check';
  const pending=session.cleanupPending;
  const rows=pending?.analysis;
  if(pending?.unknown||pending?.ramps?.length||pending?.loops?.length||!Array.isArray(rows)||!rows.length||
    !rows.every(row=>row?.identityChanged===true&&row.identityUnconfirmed!==true&&(row.deck===3||row.deck===4))){
    return {title,detail:'Afterhours needs to verify the deck controls. Check the decks in VirtualDJ before restarting.'};
  }
  const decks=[3,4].filter(deck=>rows.some(row=>row.deck===deck)).map(deck=>deck===3?'C':'D');
  if(decks.length===1)return {title,detail:`Afterhours found a different recording on spare deck ${decks[0]}. Check that deck in VirtualDJ before restarting.`};
  return {title,detail:'Afterhours found different recordings on spare decks C and D. Check those decks in VirtualDJ before restarting.'};
}
function playlistOrderModes(session){
  return session.playlistAvailable===true&&Array.isArray(session.playlistOrderModes)
    ? PLAYLIST_ORDER_MODES.filter(mode=>session.playlistOrderModes.includes(mode)) : [];
}
function publicPlaylist(value){
  if(!value||typeof value.id!=='string'||!value.id||value.id.length>80||
    !PLAYLIST_STATUSES.includes(value.status))return null;
  const count=Number.isSafeInteger(value.count)&&value.count>=0?value.count:0;
  const position=Number.isSafeInteger(value.position)&&value.position>0&&value.position<=count?value.position:0;
  return {id:value.id,name:activityText(value.name,150),status:value.status,count,position,ownsQueue:value.ownsQueue===true,
    orderMode:value.orderMode==='smart-shuffle'?'smart-shuffle':'saved',
    message:activityText(value.message,240)};
}
function queueExpectation(session){
  return {sessionId:session.id,startedAt:session.startedAt??null,planId:session.executionPlan?.id??null,
    queueTotal:session.order?.length??0};
}
function publicState(session){
  const block=playbackBlock(session);
  const startup=session.startup;
  const heldOpening=block&&session.phase==='takeover'&&startup?.status==='playback-held'&&
    trackId(startup.openingId)&&session.order?.[0]?.id===startup.openingId&&Number.isFinite(startup.requestedAt);
  const rolling=session.rollingQueue;
  const control=session.copilot;
  const pendingCurator=session.active&&session.phase==='playing'&&session.resumeBlocked!==true&&
    control?.mode==='leading'&&control.held!==true&&control.command?.status!=='pending'&&
    rolling?.status==='searching'&&rolling.reason==='curator-pending';
  const verifiedExit=!block&&session.phase==='takeover'&&rolling?.status==='held'&&rolling.reason==='verified-exit';
  const holdEvent=verifiedExit&&(session.events||[]).findLast(event=>
    event.kind==='queue'&&event.reason==='verified-exit'&&event.text===session.message);
  const holdDetail=activityText(holdEvent?.text,320).trim();
  const index=session.index;
  const handoff=session.activeHandoff;
  const validHandoffPair=trackId(handoff?.from)&&trackId(handoff?.to)&&handoff.from!==handoff.to;
  const heldHandoff=session.active===false&&session.phase==='takeover'&&control?.mode==='off'&&
    handoff?.bandFade?.status==='held'&&validHandoffPair&&Number.isInteger(index)&&index>=0&&
    session.order?.[index]?.id===handoff.from&&session.order?.[index+1]?.id===handoff.to
      ? {from:handoff.from,to:handoff.to} : null;
  const offset=session.active&&Number.isInteger(index) ? Math.max(0,index-2) : 0;
  const staged=session.queuedUpdate;
  const transition=session.active&&Number.isInteger(index)&&index>=0
    ? session.mixPlans?.[index] : null;
  const nextId=session.active&&Number.isInteger(index)&&index>=0?session.order?.[index+1]?.id:null;
  return {id:session.id,phase:session.phase,active:session.active,index:Number.isInteger(index)?index-offset:index,
    message:block?.detail??session.message,playbackBlock:block,queueTotal:session.order?.length??0,startedAt:session.startedAt,planId:session.executionPlan?.id||null,
    deckRotation:session.deckRotation,
    mixCadence:MIX_CADENCES.includes(session.mixCadence)?session.mixCadence:null,
    activeEntryCadence:session.active&&session.startedAt!=null&&session.mixStyle==='phrase'
      ? (session.entryCadence||[]) : null,
    virtualDJIdeas:session.virtualDJIdeasAvailable===true ? {enabled:session.useVirtualDJIdeas===true} : null,
    playlistAvailable:session.playlistAvailable===true,
    playlistOrderModes:playlistOrderModes(session),
    playlistOwnsQueue:session.playlistOwnsQueue===true||session.playlist?.ownsQueue===true,
    playlist:session.playlistAvailable===true?publicPlaylist(session.playlist):null,
    handoff:session.phase==='mixing'&&trackId(session.activeHandoff?.from)&&trackId(session.activeHandoff?.to)
      ? {from:session.activeHandoff.from,to:session.activeHandoff.to} : null,
    heldHandoff,
    blendFrom:session.phase==='mixing' ? activityText(session.order?.[index]?.title,120) : '',
    blendTitle:session.phase==='mixing' ? activityText(session.order?.find(t=>t.id===session.activeHandoff?.to)?.title ||
      session.order?.[index+1]?.title,120) : '',
    canMixNow:Boolean(session.active&&session.phase==='playing'&&nextId&&(session.executionPlan?.applied||session.mixStyle==='quick'&&session.timing?.basis==='native-beat-grid')&&
      ['leading','mix'].includes(session.copilot?.mode)&&session.copilot?.command?.status!=='pending'),
    connected:typeof session.telemetry?.sampledAt==='number'&&Math.abs(Date.now()/1000-session.telemetry.sampledAt)<3,
    tempo:session.tempoControl&&{status:session.tempoControl.status,targetBpm:session.tempoControl.targetBpm},
    nextBlend:nextId&&typeof transition?.label==='string'&&typeof transition.reason==='string'
      ? {nextId,label:transition.label.slice(0,60),reason:transition.reason.slice(0,145)} : null,
    search:block?null:publicScan(session.catalogSearch),
    dig:block?null:publicScan(session.crateDig),
    events:(block?[]:(session.events||[]).slice(-14)).map(row=>({at:row.at,kind:activityText(row.kind,30),text:activityText(row.text)})),
    analysis:block?null:session.backgroundAnalysis&&{status:session.backgroundAnalysis.status,message:session.backgroundAnalysis.message},
    startup:startup&&{status:startup.status,
      ...(heldOpening?{openingId:startup.openingId,requestedAt:startup.requestedAt}:{})},
    rolling:verifiedExit?{status:'held',reason:'verified-exit',currentId:session.order?.[index]?.id||null,
      ...(holdDetail?{detail:holdDetail}:{})}:
      session.active&&rolling&&{status:rolling.status,...(pendingCurator?{reason:'curator-pending'}:{})},
    stagedStatus:['needs-analysis','analyzing','ready','blocked'].includes(staged?.status)?staged.status:null,
    handoffHeld:session.copilot?.held===true||session.copilot?.mode==='off',
    staged:staged&&['needs-analysis','analyzing','ready'].includes(staged.status)
      ? staged.tracks.slice(offset,offset+12).map(record) : [],
    queuedIds:(staged?.tracks||session.order||[]).slice(offset,offset+12).map(track=>track.id),
    order:(session.order||[]).slice(offset,offset+12).map(record),
    candidates:(session.candidates||[]).slice(0,120).map(record)};
}
function getActivity(){
  activityRequest||=(async()=>{
    const config=await request('/api/config');
    if(!['hyphy-engine-music','afterhours-music'].includes(config.service)||typeof config.token!=='string')throw Error('Hyphy Engine is unavailable.');
    const agent=await request('/api/dj-agent',undefined,config.token);
    return {status:activityText(agent.status,30),message:activityText(agent.message),at:agent.statusAt,
      evaluating:agent.evaluating===true,voiceStop:stopActivity(agent.voiceStopRequest),
      rounds:(agent.reasoning?.rounds||[]).slice(-4).map(round=>{
        const changed=round.selectedIds?.find((id,index)=>round.before?.orderIds?.[index]!==id);
        return {id:activityText(round.id,80),status:activityText(round.status,30),at:round.updatedAt,reason:activityText(round.reason),
          winner:activityText(round.titles?.[round.comparison?.winnerId||changed],120),
          steps:(round.steps||[]).slice(-10).map(step=>({at:step.at,text:activityText(step.text,180),result:activityText(step.result)}))};
      })};
  })().finally(()=>activityRequest=null);
  return activityRequest;
}
function nativeRotationPaused(control, session){
  const rotation=session.deckRotation;
  const decks=control.telemetry?.decks;
  if(typeof session.id!=='string'||control.sessionId!==session.id||control.program?.session!==session.id
    ||!Array.isArray(rotation)||![2,4].includes(rotation.length)||!rotation.every((id,index)=>id===index+1)
    ||!Array.isArray(decks)||decks.length!==rotation.length)return false;
  const observed=new Set(decks.map(deck=>deck?.deck));
  return rotation.every(id=>observed.has(id))&&decks.every(deck=>deck.playing===false);
}
function getState(){
  statusRequest||=(async()=>{
    const own=await request('/api/control-state?program=summary');
    const session=await request(LIVE_SESSION);
    const safe=publicState(session);
    const p=own.program;
    const t=own.telemetry;
    return {state:safe,booth:boothTelemetry(session),
      program:p&&{connected:p.connected,playing:p.playing,current:p.current,session:p.session,
        sessionPhase:p.sessionPhase,transitionInSeconds:p.transitionInSeconds,clock:p.clock,
        positionSeconds:p.positionSeconds,durationSeconds:p.durationSeconds,
        nextTrack:p.nextTrack&&record(p.nextTrack),
        library:(p.library||[]).filter((track,index)=>index<100||track.id===p.current).map(record)},
      telemetry:{sampledAt:t?.sampledAt,crossfader:t?.crossfader,
        decks:Array.isArray(t?.decks)?t.decks.slice(0,2).map(deck=>deck?deckRecord(deck):null):undefined,
        allDecksPaused:nativeRotationPaused(own,session)}};
  })().finally(()=>statusRequest=null);
  return statusRequest;
}
async function run(input) {
  if(mutation)throw Object.assign(Error('Wait for the current Hyphy Engine request to finish.'),{status:409});
  mutation=true;
  try{
    const cfg=await request('/api/config');
    if(!['hyphy-engine-music','afterhours-music'].includes(cfg.service)||typeof cfg.token!=='string')throw Error('Expected a local Hyphy Engine service.');
    const post=async(route,body)=>{
      try{return await request(route,body,cfg.token);}
      catch(error){
        if(!error.accepted)throw error;
        return request(LIVE_SESSION);
      }
    };
    if(input.action==='virtualdj-ideas'){
      if(typeof input.enabled!=='boolean')throw Error('Choose whether to use VirtualDJ Ideas.');
      return publicState(await post('/api/set-session',{action:input.action,enabled:input.enabled}));
    }
    if(input.action==='mix-cadence'){
      if(!MIX_CADENCES.includes(input.mode)||!MIX_CADENCES.includes(input.previous))
        throw Error('Choose a supported mix cadence.');
      const {settings}=await request('/api/dj-agent',undefined,cfg.token);
      if(!settings?.capabilities?.includes('mixCadence'))
        throw Object.assign(Error('Update Hyphy Engine to change mix cadence.'),{status:409});
      if(settings.mixCadence!==input.previous)
        throw Object.assign(Error('Mix cadence changed. Check the current setting and try again.'),{status:409});
      const requestId=randomUUID();
      const reply=await request('/api/dj-agent',{action:'settings',requestId,expected:settings.expected,
        change:{kind:'mixCadence',value:input.mode}},cfg.token);
      const receipt=reply.settings?.receipt;
      if(receipt?.id!==requestId||receipt.status!=='confirmed')
        throw Object.assign(Error('Hyphy Engine could not confirm the mix cadence.'),{status:409});
      return {...publicState(await request(LIVE_SESSION)),mixCadenceMessage:activityText(receipt.message,180)};
    }
    if(input.action==='search'){
      if(typeof input.query!=='string'||!input.query.trim()||input.query.length>120)throw Error('Enter a track, artist or crate search under 120 characters.');
      return publicState(await post('/api/library',{action:'search',query:input.query.trim(),bpmMin:40,bpmMax:300}));
    }
    const current=await request(LIVE_SESSION);
    const refused=message=>Object.assign(Error(message),{status:409});
    if(input.action==='playlist-load'||input.action==='playlist-start'){
      if(current.playlistAvailable!==true)throw refused('Saved playlists are unavailable in this Afterhours connection.');
      if(current.active||current.telemetry?.decks?.some(deck=>deck.playing===true))
        throw refused('Pause the current set before changing playlists.');
      if(input.action==='playlist-load'){
        const path=typeof input.path==='string'?input.path.trim():'';
        if(!path||path.length>512||/[\u0000-\u001f\u007f]/.test(path))throw Error('Enter a saved playlist path.');
        const expected=queueExpectation(current);
        if(!input.expected||Object.keys(expected).some(key=>input.expected[key]!==expected[key]))
          throw refused('The queue changed. Check the booth before loading this playlist.');
        const orderMode=input.orderMode??'saved';
        if(!PLAYLIST_ORDER_MODES.includes(orderMode))throw Error('Choose saved order or Smart Shuffle.');
        if(orderMode==='smart-shuffle'&&!playlistOrderModes(current).includes(orderMode))
          throw refused('Update Afterhours to use Smart Shuffle.');
        const order=orderMode==='smart-shuffle'?{orderMode}:{};
        return publicState(await post('/api/set-session',{action:'playlist-load',path,expected,...order}));
      }
      const playlist=publicPlaylist(current.playlist);
      if(playlist?.status!=='ready'||input.expected?.sessionId!==current.id||input.expected?.playlistId!==playlist.id)
        throw refused('The loaded playlist changed. Check the playlist before playing it.');
      const expected={sessionId:current.id,playlistId:playlist.id};
      return publicState(await post('/api/set-session',{action:'playlist-start',expected}));
    }
    if(input.action==='new-set'){
      const expected=queueExpectation(current);
      if(!input.expected||Object.keys(expected).some(key=>input.expected[key]!==expected[key]))
        throw refused('The set changed. Check the queue before starting a new set.');
      if(current.active||current.telemetry?.decks?.some(deck=>deck.playing===true))
        throw refused('Pause playback and finish preparation before starting a fresh set.');
      try{await request('/api/dj-agent',{action:'fresh'},cfg.token);}
      catch(error){if(!error.accepted)throw error;}
      const fresh=await request(LIVE_SESSION);
      if(fresh.id===current.id||fresh.active||fresh.order?.length)
        throw refused('A fresh set could not be confirmed. Check the queue before continuing.');
      return publicState(fresh);
    }
    if(input.action==='start'){
      if(current.active)throw Error('An Hyphy Engine set is already active.');
      if(input.ids!==undefined&&(!Array.isArray(input.ids)||input.ids.length<2||input.ids.length>12||
        new Set(input.ids).size!==input.ids.length||!input.ids.every(trackId)))throw Error('Choose two to twelve unique recordings from the live crate.');
      const {seconds=null,blendSeconds=null}=input;
      const supported=[15,20,30];
      if((seconds!==null&&!supported.includes(seconds))||
        (blendSeconds!==null&&!supported.includes(blendSeconds))||
        (seconds!==null&&blendSeconds!==null))throw Error('Choose a supported set pacing option.');
      const currentIds=current.order?.map(track=>track.id)||[];
      const ids=input.ids||currentIds;
      if(ids.length<2)throw Error('Queue at least two tracks to start a set.');
      const measured=seconds===null&&blendSeconds===null;
      const plan=current.executionPlan;
      if(measured&&current.mixStyle==='phrase'&&plan?.applied&&plan.id&&
        ids.length===currentIds.length&&ids.every((id,index)=>id===currentIds[index])){
        if(current.phase!=='ready')
          throw Object.assign(Error('Reapply the saved mix plan in Hyphy Engine, or choose New set to start a fresh queue.'),{status:409});
        const expected={sessionId:current.id,planId:plan.id,trackIds:currentIds};
        return publicState(await post('/api/set-session',{action:'start',rollingQueue:true,
          startRequestId:randomUUID().replaceAll('-',''),expected}));
      }
      const cadence=measured&&MIX_CADENCES.includes(current.mixCadence)
        ? {useMixCadence:true} : {seconds:seconds??(measured?30:60)};
      await post('/api/set-session',{action:'plan',ids,...cadence,excerptBars:0,
        maxTempoShift:current.maxTempoShift??8,mixStyle:measured?'phrase':'quick',quickBlendSeconds:blendSeconds});
      return publicState(await post('/api/set-session',{action:'start',prepareWhilePlaying:measured,rollingQueue:true}));
    }
    if(input.action==='stop'||input.action==='takeover'){
      return publicState(await post('/api/set-session',{action:input.action}));
    }
    if(input.action==='mix'){
      const index=Number.isInteger(current.index)?current.index:-1;
      const expected={sessionId:current.id,startedAt:current.startedAt??null,planId:current.executionPlan?.id??null,
        index,trackIds:(current.order||[]).slice(Math.max(0,index),Math.max(0,index)+2).map(x=>x.id)};
      return publicState(await post('/api/set-session',{action:'copilot',command:'go',commandId:randomUUID(),expected}));
    }
    if(input.action==='queue'){
      if(!trackId(input.id))throw Error('Choose a recognized Hyphy Engine recording.');
      if(current.active)return publicState(await post('/api/set-session',{action:'insert-track',trackId:input.id}));
      return publicState(await post('/api/library',{action:'queue',trackId:input.id}));
    }
    if(input.action==='reorder'){
      if(!Array.isArray(input.ids)||input.ids.length>12||!input.ids.every(trackId))throw Error('Choose a valid set order.');
      return publicState(await post('/api/set-session',{action:'setlist',operation:'reorder',ids:input.ids}));
    }
    throw Error('Unknown Hyphy Engine action.');
  }finally{mutation=false;}
}
async function voice(input) {
  const config=await request('/api/config');
  if(!['hyphy-engine-music','afterhours-music'].includes(config.service)||typeof config.token!=='string')throw Error('The local Hyphy Engine is unavailable.');
  const token=config.token;
  const {action}=input;
  if(action==='status'){
    const state=await request('/api/voice',undefined,token);
    return {configured:state.configured,model:state.model,voice:state.voice,status:state.status};
  }
  if(action==='start'){
    const state=await voice({action:'status'});
    if(!state.configured)throw Error('Set up an OpenAI API key for Hyphy Engine to talk to Dot.');
    if(state.model!=='gpt-live-1.1')throw Error('Restart the Hyphy Stage engine to activate GPT-Live-1.1.');
    if(input.approveRequest!==true)throw Error('Start Talk from the booth.');
    return request('/api/voice',{action,sdp:input.sdp,requestId:input.requestId,
      approveRequest:true,maxSeconds:1800,voice:'gleam',clientLease:input.clientLease===true},token,34000);
  }
  if(action==='end'||action==='usage'||action==='heartbeat'){
    await request('/api/voice',{action,sessionId:input.sessionId,seconds:input.seconds,finalized:input.finalized===true,transportClosed:input.transportClosed===true},token,12000);
    return {ok:true};
  }
  if(action==='delegate'||action==='progress'){
    if(typeof input.messageId!=='string'||!/^[a-zA-Z0-9_-]{8,80}$/.test(input.messageId))throw Error('Invalid Hyphy Engine request ID.');
    if(action==='delegate'&&(typeof input.text!=='string'||!input.text.trim()||input.text.length>1800))throw Error('The voice request was empty or too long.');
    const state=action==='delegate'
      ? await request('/api/dj-agent',{action:'message',source:'voice',text:input.text,
          messageId:input.messageId,sessionId:input.sessionId,queueMode:'steer',approveRequest:true},token,15000)
      : await request(`/api/dj-agent?voiceStopRequestId=${encodeURIComponent(input.messageId)}`,undefined,token);
    const stop=state.voiceStopRequest;
    if(stop?.id===input.messageId&&typeof stop.current==='boolean'&&Object.hasOwn(STOP_MESSAGES,stop.status)){
      const status=stop.current?stop.status:'superseded';
      const working=status==='pending';
      const message=status===stop.status?activityText(stop.message,400)||STOP_MESSAGES[status]:STOP_MESSAGES[status];
      return {message,working,phase:working?'stopping':state.status,freshStart:false,stopStatus:status};
    }
    const reply=state.messages?.find(m=>m.id===input.messageId+'-reply');
    const playback=state.playbackRequest?.id===input.messageId?state.playbackRequest:null;
    const control=state.copilotControl?.id===input.messageId?state.copilotControl:null;
    const blocked=reply?.playbackStatus==='blocked'||['failed','blocked','cancelled','expired','manual'].includes(playback?.status);
    const settled=['failed','blocked','cancelled','expired','ended','playing','stopped','completed','manual',
      'clarifying'].includes(playback?.status);
    const working=control?control.status==='pending':!settled&&!blocked&&Boolean(state.evaluating||state.preparation||
      ['choosing','preparing','starting'].includes(playback?.status)||
      ['pending','evaluating','searching','preparing','starting'].includes(state.status));
    return {message:String(control?.message||playback?.message||(!working&&reply?.text)||state.message||'').slice(0,400),
      working,phase:state.status,freshStart:playback?.freshQueue===true,...(blocked?{blocked:true}:{})};
  }
  throw Error('Unknown Talk action.');
}
function chatReceipt(state,messageId) {
  const messages=Array.isArray(state.messages)?state.messages:[];
  const turn=messages.find(row=>row.id===messageId&&row.role==='user'&&row.source==='typed');
  if(!turn)throw Object.assign(Error('DAWT has not received this message yet.'),{status:404});
  const turns=state.conversation?.turns;
  const planner=Array.isArray(turns)?turns.findLast(row=>row.requestId===messageId&&row.messageId):null;
  const reply=messages.findLast(row=>row.role==='assistant'&&
    (row.id===messageId+'-reply'||row.id===planner?.messageId));
  const playback=state.playbackRequest?.id===messageId?state.playbackRequest:null;
  const control=state.copilotControl?.id===messageId?state.copilotControl:null;
  const latest=messages.findLast(row=>row.role==='user')===turn;
  const progress=Boolean(latest&&['pending','evaluating','searching','preparing','starting'].includes(state.status));
  const working=control?control.status==='pending':playback
    ?['choosing','preparing','starting'].includes(playback.status):!reply&&progress;
  const replyText=reply?.text||planner?.text;
  const stopPending=reply?.id===messageId+'-reply'&&reply.source==='engine'&&
    replyText==='Stopping the music. Waiting for deck confirmation.';
  const message=control?.message||playback?.message||(working?state.message:
    stopPending?'Stop request sent. Check Playback in Booth controls for the deck status.':replyText);
  return {
    working,
    message:activityText(message,1600)||
      (working?'Working on your request…':latest?'DAWT received your message.':'A newer message replaced this request.'),
    playbackStarted:latest&&playback?.status==='playing',
  };
}

async function chat(input) {
  const {action,messageId}=input;
  if(typeof messageId!=='string'||!(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i).test(messageId))
    throw Error('Invalid DAWT message ID.');
  if(action!=='send'&&action!=='progress')throw Error('Unknown DAWT chat action.');
  const message=action==='send'&&typeof input.text==='string'?input.text.trim():'';
  if(action==='send'&&(!message||message.length>1600))throw Error('Enter 1–1600 characters.');
  const config=await request('/api/config');
  if(!['hyphy-engine-music','afterhours-music'].includes(config.service)||typeof config.token!=='string')
    throw Object.assign(Error('The local Hyphy Engine is unavailable.'),{status:503});
  const payload=action==='send'?{action:'message',source:'typed',text:message,messageId,queueMode:'steer',
    approveRequest:true,approvePreparation:true}:undefined;
  return chatReceipt(await request('/api/dj-agent',payload,config.token,action==='send'?15000:1800),messageId);
}
module.exports={artwork,getState,getActivity,run,voice,chat};
