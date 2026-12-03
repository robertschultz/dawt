import { crateRecords, crateSelectionTarget } from './crate-records.mjs';
import { createWebGLStage } from './webgl-stage.js';
import { resolveActivity, searchCounts } from '../../src/dj-activity.js';
import { createActivityHistory } from './activity-history.mjs';
import { bindDotVoice } from './dj-voice.js';
import { bindDawtChat } from './dj-chat.js';
import { createNowRecord } from '../../src/now-record.js';
import { createVirtualDJOutput } from './virtualdj-audio.js';
import { createTalkMix } from '../../src/talk-mix.js';
import { displayTrackTitle } from './display-track-title.mjs';
import { nowPlayingMode, upNext } from './up-next.mjs';
import { PROGRAM_MAX_AGE_MS, programSample, programTransport } from '../../src/program-clock.mjs';
import { installVenueOptions } from './venue-catalog.mjs';
import { bindStageCameraControls } from './stage-camera-controls.mjs';
import { performersOnStage } from './party-camera.mjs';
import { createSceneCycle } from './scene-cycle.mjs';
const clamp = (value,min,max) => Math.max(min,Math.min(value,max));
function clockText(seconds) {
  const whole=Math.floor(seconds);
  return `${Math.floor(whole/60)}:${String(whole%60).padStart(2,'0')}`;
}

function setText(element,text) {
  if(element.textContent!==text)element.textContent=text;
}
function setHidden(element,hidden) {
  if(element.hidden!==hidden)element.hidden=hidden;
}

const by = id => document.getElementById(id);
const talkVoice=bindDotVoice({
  button:by('talk-to-dot'),mute:by('talk-mute'),notice:by('voice-notice'),label:by('voice-status'),hear:by('voice-hear'),
  onEngage:()=>{if(soundPreference!==false)streamAudio(true);},
  onPlayRequest:()=>{if(soundPreference!==false)streamAudio(true);}
});
const chatPanel=by('dawt-chat');
bindDawtChat({
  panel:chatPanel,form:by('dawt-chat-form'),input:by('dawt-chat-input'),send:by('dawt-chat-send'),
  status:by('dawt-chat-status'),log:by('dawt-chat-log'),
  onPlayback:()=>{if(soundPreference!==false)streamAudio(true);},
});
const recordStage=by('record-stage');
const recordDisplay=createNowRecord(recordStage);
const nowTitle=by('now-title');
function fitNowTitle() {
  if(!nowTitle.clientWidth)return;
  nowTitle.removeAttribute('data-wrap');
  if(nowTitle.scrollWidth>nowTitle.clientWidth)nowTitle.setAttribute('data-wrap','');
}
let nowCopyWidth;
new ResizeObserver(([entry])=>{
  const width=entry.contentRect.width;
  if(width===nowCopyWidth)return;
  nowCopyWidth=width;
  fitNowTitle();
}).observe(by('now-copy'));
const nativeOutput=createVirtualDJOutput();
let usingNativeOutput=false;
const talkMix=createTalkMix(()=>[nativeOutput.audio],talkVoice.audio);
const stage = by('stage');
const studio = by('studio');
const boothPanel = by('booth-panel');
const activityPanel = by('dj-activity');
const stagePanels = [boothPanel, activityPanel, chatPanel, by('camera-panel')];
const panelsOpen = () => stagePanels.some(panel=>panel.matches(':popover-open'));
for (const panel of stagePanels) {
  const trigger = studio.querySelector(`button[popovertarget="${panel.id}"]:not([popovertargetaction])`);
  panel.addEventListener('toggle',event=>{
    // An action that disables its focused button can leave focus on the page when the panel closes.
    if(event.newState==='closed'&&document.activeElement===document.body&&!panelsOpen())
      trigger.focus({preventScroll:true});
  });
}
const cameraControls = bindStageCameraControls(stage,()=>!panelsOpen()&&!document.fullscreenElement);
const activityStatus = by('activity-status');
const activityDetail = by('activity-detail');
const activityHistoryList = by('activity-history-list');
const activityHistoryEmpty = by('activity-history-empty');
const activityHistory = createActivityHistory();
const expand = by('expand');
const transport = by('transport');
const mix = by('mix');
const freshSet=by('fresh-set');
const playlistPanel=by('playlist-panel');
const playlistPath=by('playlist-path');
const playlistOrder=by('playlist-order');
const playlistOrderOption=by('playlist-order-option');
const playlistLoad=by('playlist-load-button');
const playlistStart=by('playlist-start');
const playlistSelection=by('playlist-selection');
const playlistStatus=by('playlist-status');
const pacing=by('set-pacing');
const cadenceHelp=by('mix-cadence-help');
const cadenceDescription=cadenceHelp.textContent;
const message = by('message');
const status = by('stream-state');
let liveLibrary = [];
let nativeState = null;
let nativeError = '';
let playlistActionError='';
let lastPlaylistPreviewId;
let nativeErrorAt = -Infinity;
let nativeKey = '';
let soundPreference=null;
try{
  const saved=localStorage.getItem('dot.hearStream');
  if(saved!==null)soundPreference=saved==='true';
}catch{}
let hearStream=soundPreference===true;
let operation = null;
let activityKey = '';
let renderedActivityHistory;
let agentActivity = null;
let agentActivityAt = -Infinity;
let activityPolling;
let trackKey = '';
const crateVisibility = by('show-crates');
const tableVisibility = by('show-table');
const virtualDJIdeas = by('virtualdj-ideas');
const venue = by('venue');
installVenueOptions(venue);
const venueNames = new Map(Array.from(venue.options,option=>[Number(option.value),option.textContent]));
const sceneOptions=by('cycle-scenes');
const sceneCycle=createSceneCycle(Array.from(venue.options,option=>option.value));
const reduceSceneMotion=matchMedia('(prefers-reduced-motion: reduce)');
let sceneFadeTimer=null;
const headphones = by('headphones');
const expressions = by('dot-expressions');
const lineup = performersOnStage.map(slug=>by('lineup-'+slug));
let availableLineup=1, savedLineup=1;
const lineupMask = () => lineup.reduce((mask,button,index)=>mask|(button.checked&&!button.disabled?1<<index:0),0);
try {
  const saved = localStorage.getItem('dot.lineup');
  if (/^(?:[0-9]|1[0-5])$/.test(saved ?? ''))savedLineup=Number(saved);
} catch {}
lineup[0].checked=Boolean(savedLineup);
for (const button of lineup) button.addEventListener('change',()=>{
  savedLineup=(savedLineup&~availableLineup)|lineupMask();
  try { localStorage.setItem('dot.lineup',String(savedLineup)); } catch {}
});
try { crateVisibility.checked=localStorage.getItem('dot.showCrates')!=='false'; } catch {}
try { tableVisibility.checked=localStorage.getItem('dot.showTable')!=='false'; } catch {}
try { headphones.checked=localStorage.getItem('dot.headphones')!=='false'; } catch {}
try { expressions.checked=localStorage.getItem('dot.expressions')==='true'; } catch {}
try {
  const saved=localStorage.getItem('dot.venue');
  if([...venue.options].some(option=>option.value===saved))venue.value=saved;
  sceneOptions.checked=localStorage.getItem('dot.cycleScenes')==='true';
} catch {}
function resetSceneCycle(){
  if(sceneFadeTimer!==null){
    clearTimeout(sceneFadeTimer);
    sceneFadeTimer=null;
    delete stage.dataset.sceneFade;
  }
  sceneCycle.schedule(performance.now(),sceneOptions.checked&&!document.hidden);
}
sceneOptions.addEventListener('change',()=>{
  try {localStorage.setItem('dot.cycleScenes',String(sceneOptions.checked));} catch {}
  resetSceneCycle();
});
document.addEventListener('visibilitychange',resetSceneCycle);
resetSceneCycle();
let queueRenderKey = '';
let busy = false;
let mutationRevision = 0;
let gestureId = 0;
let gesture = '';
let gestureAt = -Infinity;
let follow = null;
let followKey = '';
let liveBusy = false;
let nextPollAt = 0;


const world=createWebGLStage(by('world'),status);
void fetch('/health',{signal:AbortSignal.timeout(5000)}).then(response=>response.ok?response.json():null).then(async health=>{
  const slugs=Array.isArray(health?.performers)?performersOnStage.filter(slug=>health.performers.includes(slug)):['dot'];
  const ready=await world.configurePerformers(slugs);
  availableLineup=performersOnStage.reduce((mask,slug,index)=>mask|(ready.includes(slug)?1<<index:0),1);
  const visible=(savedLineup&availableLineup)||(savedLineup?1:0);
  lineup.forEach((button,index)=>{
    button.checked=Boolean(visible&(1<<index));
    button.disabled=!(availableLineup&(1<<index));
    button.closest('label').hidden=button.disabled;
  });
  cameraControls.setBackToBackAvailable(ready.length>1);
}).catch(()=>{});
function streamAudio(audible,{claim=false}={}) {
  hearStream=audible;
  if(audible)nativeOutput.start({claim}).then(available=>{
    usingNativeOutput=available;
    syncStreamAudioControls();
  });
  else nativeOutput.stop();
  syncStreamAudioControls();
}
function syncStreamAudioControls() {
  const label=nativeOutput.elsewhere()?'Hear music here':hearStream?'Mute music':'Hear music';
  const icon=by('stream-sound');
  icon.setAttribute('aria-pressed',String(hearStream));
  icon.setAttribute('aria-label',label);
  const diagnostic=hearStream&&usingNativeOutput&&!nativeOutput.elsewhere() ?
    nativeOutput.relayOutdated()?'Update the local browser audio relay':
    !nativeOutput.ready()?'Waiting for exclusive browser audio':
    nativeOutput.signal()?'VirtualDJ master connected':nativeOutput.capture()?'VirtualDJ master is silent':'Waiting for the VirtualDJ master' : '';
  icon.title=diagnostic ? `${label} · ${diagnostic}` : label;
  by('native-listen').setAttribute('aria-pressed',String(hearStream));
  by('native-listen').textContent=label;
}
function toggleStreamAudio(){
  soundPreference=nativeOutput.elsewhere()||!hearStream;
  try{localStorage.setItem('dot.hearStream',String(soundPreference));}catch{}
  streamAudio(soundPreference,{claim:soundPreference});
}
function getNativeLevel() {
  return hearStream&&usingNativeOutput&&nativeOutput.ready()&&nativeOutput.capture() ? nativeOutput.level() : 0;
}
crateVisibility.addEventListener('change',()=>{
  try { localStorage.setItem('dot.showCrates',String(crateVisibility.checked)); } catch {}
});
tableVisibility.addEventListener('change',()=>{
  try { localStorage.setItem('dot.showTable',String(tableVisibility.checked)); } catch {}
});
venue.addEventListener('change',()=>{
  resetSceneCycle();
  try { localStorage.setItem('dot.venue',venue.value); } catch {}
});
function upcomingRecords() {
  const order=nativeState?.order || [];
  return nativeState?.active ? order.slice(Math.max(0,(nativeState.index??-1)+1)) : order;
}
function renderQueue(){
  const upcoming=upcomingRecords();
  const total=nativeState?.queueTotal??upcoming.length;
  const editable=!nativeState?.playlistOwnsQueue&&!nativeState?.active&&!follow?.program?.playing&&!busy&&
    upcoming.length>1&&total===upcoming.length;
  const key=JSON.stringify([editable,total,upcoming.map(track=>[track.id,track.title])]);
  if(key===queueRenderKey)return;
  queueRenderKey=key;
  by('queue-count').textContent=upcoming.length ? (!nativeState?.active&&total>upcoming.length ? `${upcoming.length} of ${total} tracks` : `${upcoming.length} track${upcoming.length===1?'':'s'}`) : '';
  by('queue-empty').hidden=upcoming.length>0;
  const list=by('queue-list');
  list.replaceChildren();
  for(const [index,track] of upcoming.entries()){
    const row=document.createElement('li');
    const position=document.createElement('span');position.className='position';position.textContent=index+1;
    const name=document.createElement('span');name.className='queued-title';name.textContent=track.title;name.title=track.title;
    row.append(position,name);
    if(editable){
      const controls=document.createElement('span');controls.className='queue-controls';
      for(const [label,offset] of [['Earlier',-1],['Later',1]]){
        const button=document.createElement('button');button.type='button';button.textContent=label;
        button.setAttribute('aria-label',`${label}: ${track.title}`);
        button.disabled=index+offset<0||index+offset>=upcoming.length;
        button.addEventListener('click',()=>{
          const ids=upcoming.map(record=>record.id);
          [ids[index],ids[index+offset]]=[ids[index+offset],ids[index]];
          void nativeAction({action:'reorder',ids});
        });
        controls.appendChild(button);
      }
      row.appendChild(controls);
    }
    list.appendChild(row);
  }
}
by('native-listen').addEventListener('click',toggleStreamAudio);
by('stream-sound').addEventListener('click',toggleStreamAudio);
syncStreamAudioControls();
by('native-search').addEventListener('submit',event=>{
  event.preventDefault();
  void nativeAction({action:'search',query:by('catalog-query').value});
});
freshSet.addEventListener('click',()=>{
  if(!nativeState)return;
  const {id:sessionId,startedAt=null,planId,queueTotal}=nativeState;
  void nativeAction({action:'new-set',expected:{sessionId,startedAt,planId,queueTotal}});
});
by('playlist-load').addEventListener('submit',event=>{
  event.preventDefault();
  if(!nativeState||playlistLoad.disabled||!playlistPath.value.trim())return;
  const {id:sessionId,startedAt=null,planId,queueTotal}=nativeState;
  const order=playlistOrderOption.hidden?{}:{orderMode:playlistOrder.value};
  void nativeAction({action:'playlist-load',path:playlistPath.value.trim(),
    expected:{sessionId,startedAt,planId,queueTotal},...order});
});
playlistPath.addEventListener('input',()=>{
  if(playlistActionError){
    playlistActionError='';
    updateButtons();
  }
});
playlistOrder.addEventListener('change',()=>{playlistActionError='';updateButtons();});
playlistStart.addEventListener('click',()=>{
  if(!nativeState?.playlist||playlistStart.disabled)return;
  if(soundPreference===true)streamAudio(true);
  void nativeAction({action:'playlist-start',expected:{sessionId:nativeState.id,playlistId:nativeState.playlist.id}},'cue');
});
virtualDJIdeas.addEventListener('change',()=>void nativeAction({
  action:'virtualdj-ideas',enabled:virtualDJIdeas.checked
}));
pacing.addEventListener('change',()=>{
  if(nativeState?.mixCadence)void nativeAction({action:'mix-cadence',mode:pacing.value,previous:nativeState.mixCadence});
});
async function nativeAction(payload, reaction) {
  if (busy) return;
  const playlistAction=payload.action==='playlist-load'||payload.action==='playlist-start';
  if(playlistAction||payload.action==='new-set')playlistActionError='';
  mutationRevision++;
  busy=true; nativeError='';
  operation={name:payload.action,detail:payload.query||''};
  updateButtons();
  try {
    const response=await fetch('/dj-native',{method:'POST',headers:{
      'Content-Type':'application/json','X-Dot-Afterhours':'1'
    },body:JSON.stringify(payload)});
    const state=await response.json();
    if(!response.ok) throw Error(state.error||'Hyphy Engine declined the action');
    if(reaction)mark(reaction);
    nativeState=state;
    if(payload.action==='new-set'){
      by('catalog-query').value='';
      liveLibrary=nativeState.candidates;
      follow=null;
      followKey=nativeKey='';
    }
    if(payload.action==='virtualdj-ideas')notice(state.virtualDJIdeas?.enabled ? 'VirtualDJ Ideas enabled' : 'VirtualDJ Ideas disabled');
    else notice(state.mixCadenceMessage || state.message || 'Hyphy Engine accepted the action');
    renderLibrary();
  } catch(error){
    nativeError=error.message;
    nativeErrorAt=performance.now();
    notice(nativeError);
    if(playlistAction)playlistActionError=nativeError;
  } finally {
    busy=false; operation=null; updateButtons();
    void pollNative();
  }
}
headphones.addEventListener('change',() => {
  try { localStorage.setItem('dot.headphones',String(headphones.checked)); } catch {}
});
expressions.addEventListener('change',() => {
  try { localStorage.setItem('dot.expressions',String(expressions.checked)); } catch {}
});
expand.hidden=!document.fullscreenEnabled;
expand.addEventListener('click',() => {
  if (document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  else studio.requestFullscreen().catch(()=>{});
});
document.addEventListener('fullscreenchange',()=>{
  const label=document.fullscreenElement?'Exit full screen':'Full screen';
  expand.title=label;
  expand.setAttribute('aria-label',label);
});

function notice(text) {
  message.textContent = text;
}
function mark(event) {
  gesture = event;
  gestureId++;
  gestureAt = performance.now();
}
function renderLibrary() {
  const list=by('tracks');
  list.replaceChildren();
  const planned=[...(nativeState?.queuedIds??[]),...(nativeState?.order??[]).map(track=>track.id)];
  for(const track of crateRecords(liveLibrary,planned,follow?.program?.current)){
    const row=document.createElement('div');
    row.className='record';
    row.dataset.trackId=track.id;
    const copy=document.createElement('span');
    copy.className='record-copy';
    const title=document.createElement('span');
    title.textContent=track.title||'Untitled';
    const details=document.createElement('span');
    details.className='record-details';
    details.textContent=track.details;
    copy.append(title,details);
    const bpm=document.createElement('span');
    bpm.className='muted';
    bpm.textContent=Number.isFinite(track.bpm)?`${Number(track.bpm.toFixed(1))} BPM`:'—';
    const add=document.createElement('button');
    add.type='button';
    const queued=nativeState?.queuedIds?.includes(track.id)||nativeState?.order?.some(record=>record.id===track.id);
    add.textContent=queued?'Queued':'Queue';
    add.setAttribute('aria-label', [`${queued?'Queued':'Queue'} ${track.title}`,track.details].filter(Boolean).join(', '));
    add.disabled=busy||nativeState?.playlistOwnsQueue===true||queued||!/^virtualdj:[a-f0-9]{64}$/.test(track.id||'');
    add.addEventListener('click',()=>void nativeAction({action:'queue',id:track.id},'cue'));
    row.append(copy,bpm,add);
    list.appendChild(row);
  }
}
function updateButtons() {
  const ideas=nativeState?.virtualDJIdeas;
  setHidden(by('virtualdj-ideas-option'),!ideas);
  virtualDJIdeas.disabled=busy||!ideas;
  if(!busy&&ideas)virtualDJIdeas.checked=ideas.enabled;
  const livePlay=Boolean(follow?.program?.playing);
  const running=livePlay||Boolean(nativeState?.active&&!['discovering','catalog-ready'].includes(nativeState.phase));
  const size=nativeState?.queueTotal??nativeState?.order?.length??0;
  transport.disabled=busy||(!running&&(!nativeState?.connected||size<2||size>12||nativeState?.playlistOwnsQueue===true));
  transport.title=!running&&size>12?'Use New set to start a fresh queue.':'';
  freshSet.disabled=!nativeState||busy||livePlay||nativeState.active;
  transport.textContent=running?'Stop set':'Start set';
  const mode=nativeState?.mixCadence;
  pacing.disabled=busy||!mode;
  if(!busy&&mode)pacing.value=mode;
  const intervals=nativeState?.activeEntryCadence;
  const cadenceText=!mode&&nativeState?'Update Hyphy Engine to change mix cadence.':running&&intervals
    ? `${cadenceDescription} This set uses ${intervals.length?`${intervals.join(' / ')} s entry targets`:'measured phrase timing'}.`
    : cadenceDescription;
  if(cadenceHelp.textContent!==cadenceText)cadenceHelp.textContent=cadenceText;
  mix.disabled=busy||!livePlay||!nativeState?.canMixNow;
  mix.title=mix.disabled?'Hyphy Engine enables early mixing when the next deck is cued.':'Mix into the next record';
  const playlist=nativeState?.playlist;
  const loading=playlist?.status==='loading'||operation?.name==='playlist-load';
  const supportsShuffle=nativeState?.playlistOrderModes?.includes('smart-shuffle')===true;
  const orderMode=playlist?.orderMode??'saved';
  if(playlist?.status==='ready'&&lastPlaylistPreviewId!==playlist.id){
    lastPlaylistPreviewId=playlist.id;
    playlistOrder.value=orderMode;
  }
  const orderChanged=supportsShuffle&&playlist?.status==='ready'&&orderMode!==playlistOrder.value;
  setHidden(playlistOrderOption,!supportsShuffle);
  playlistOrder.disabled=busy||running||loading||!nativeState?.connected;
  setHidden(playlistPanel,nativeState?.playlistAvailable!==true);
  setHidden(playlistSelection,!playlist?.name);
  playlistLoad.disabled=busy||running||loading||!nativeState?.connected;
  playlistLoad.textContent=loading?'Loading…':'Load playlist';
  playlistStart.disabled=busy||running||loading||!nativeState?.connected||playlist?.status!=='ready'||orderChanged;
  setText(by('playlist-name'),playlist?.name||'');
  setText(by('playlist-position'),playlist?.count>0 ? (playlist.position>0 ?
    `Track ${playlist.position} of ${playlist.count}` : `${playlist.count} tracks · ${orderMode==='smart-shuffle'?'Smart Shuffle':'Saved order'}`) : '');
  const detail=loading?'Reading the saved playlist…':operation?.name==='playlist-start'?'Preparing Deck A…':
    playlistActionError||(orderChanged?'Load the playlist to apply the new order.':playlist?.message);
  setText(playlistStatus,detail||'');
  setHidden(playlistStatus,!detail);
  renderQueue();
}
transport.addEventListener('click',()=>{
  const stopping=transport.textContent==='Stop set';
  if(!stopping&&soundPreference===true)streamAudio(true);
  void nativeAction({action:stopping?'stop':'start'},stopping?null:'cue');
});
mix.addEventListener('click',()=>void nativeAction({action:'mix'},'mix'));

async function pollNative() {
  if (liveBusy||busy) return;
  liveBusy = true;
  const revision=mutationRevision;
  try {
    const response=await fetch('/dj-native',{cache:'no-store'});
    const data=await response.json();
    if(revision!==mutationRevision)return;
    const current=data.program;
    if(!response.ok||!data.state)throw Error('Hyphy Engine is offline. Start the local engine to use music and Talk.');
    nativeState=data.state;
    activityHistory.native(nativeState.events);
    renderActivityHistory();
    const receivedAt=performance.now();
    const sample=programSample(current,follow?.sample,receivedAt,Date.now());
    const nextFollow={program:current,telemetry:data.telemetry,booth:data.booth,receivedAt,sample};
    const {playing,paused}=programTransport(nextFollow,receivedAt,nativeState.phase);
    if(playing&&!follow?.program?.playing)mark('play');
    else if(paused&&follow?.program?.playing)mark('pause');
    else if(followKey&&current?.current&&followKey!==current.current){
      nativeError='';
      mark('handoff');
    }
    else if(current?.sessionPhase==='mixing'&&follow?.program?.sessionPhase!=='mixing')mark('mix');
    else if(current?.playing&&Math.abs(current.clock?.bpm-(follow?.program?.clock?.bpm||current.clock?.bpm))>=.65)mark('tempo');
    followKey=current?.current||'';
    follow=nextFollow;
    const crate=new Map((current?.library||[]).map(track=>[track.id,track]));
    for(const track of [...nativeState.order,...nativeState.candidates]){
      const existing=crate.get(track.id);
      crate.set(track.id,{...track,artworkPath:track.artworkPath||existing?.artworkPath,
        artworkUrl:track.artworkUrl||existing?.artworkUrl});
    }
    liveLibrary=[...crate.values()];
    const key=JSON.stringify([liveLibrary.map(t=>[t.id,t.title,t.artist,t.bpm,t.duration,t.remix,t.album,t.engineChecked]),nativeState.order.map(t=>t.id),nativeState.queuedIds,nativeState.active,nativeState.connected,nativeState.playlistOwnsQueue,current?.current]);
    if(key!==nativeKey){nativeKey=key;renderLibrary();}
    if(!busy&&!nativeError){
      const searching=['queued','searching','reading','done','error'].includes(nativeState.search?.status) &&
        (nativeState.phase==='discovering'||nativeState.search.status==='error');
      notice(searching?nativeState.search.message:nativeState.connected?
        nativeState.message||'Hyphy Engine connected • search the music catalog':
        'Hyphy Engine is running • waiting for VirtualDJ readings');
    }
    updateButtons();
  } catch(error) {
    if(revision!==mutationRevision)return;
    nextPollAt=performance.now()+2000;
    if(follow&&performance.now()-follow.receivedAt>=PROGRAM_MAX_AGE_MS){follow=null;nativeState=null;}
    if(!nativeError)notice(error.message);
    updateButtons();
  } finally {liveBusy=false;}
}

function liveFrame() {
  const p=follow?.program,t=follow?.telemetry;
  const {valid,playing:transportPlaying,paused,age,recordFinished}=programTransport(follow,performance.now(),nativeState?.phase);
  const clock = p?.clock;
  const bpm = Number.isFinite(clock?.bpm) ? clock.bpm : 120;
  const playing = transportPlaying&&Number.isFinite(clock?.beatPosition);
  const recordingPlaying = Boolean(transportPlaying&&p.current);
  const deck = p?.current && t?.decks?.[1]?.id === p.current ? 1 : 0;
  const beat = Math.max(0,(clock?.beatPosition||0)+(playing?bpm*age/60:0));
  const current = liveLibrary.find(track=>track.id===p?.current);
  const fader = Number.isFinite(t?.crossfader) ? t.crossfader : deck;
  const trackTitle=valid ? current?.title || (p.current && t?.decks?.[deck]?.id===p.current ? t.decks[deck].title : '') : '';
  const trackDuration=valid&&Number.isFinite(p.durationSeconds)&&p.durationSeconds>0 ? p.durationSeconds : null;
  const trackElapsed=valid&&Number.isFinite(p.positionSeconds)
    ? clamp(p.positionSeconds+(playing?age:0),0,trackDuration??Infinity) : null;
  const trackProgress=trackDuration!==null&&trackElapsed!==null ? trackElapsed/trackDuration : -1;
  const transitionIn=valid&&playing&&Number.isFinite(p.transitionInSeconds)
    ? Math.max(0,p.transitionInSeconds-age) : null;
  const trackPaused=Boolean(paused&&trackTitle&&trackProgress>.001&&nativeState?.phase!=='completed');
  return {trackTitle:trackTitle||'',trackArtist:valid?current?.artist||'':'',
    artworkUrl:valid?current?.artworkPath||current?.artworkUrl||'':'',
    artworkFallback:valid&&current?.artworkPath?current.artworkUrl:'',
    trackProgress,trackDuration,trackElapsed,transitionIn,trackPaused,recordingPlaying,transportPaused:paused,
    currentRecord:valid?p.current||'':'',currentGenre:valid?current?.genre||'':'',
    recordFinished,
    beat,bpm,playing,energy:playing?(Number.isFinite(current?.energy)?current.energy:.45):0,bass:0,level:0,deck,fader,
    incoming:1-deck,progress:0,mixing:p?.sessionPhase==='mixing',
    deckA:t?.decks?.[0]?.playing?1:0,deckB:t?.decks?.[1]?.playing?1:0,
    titles:[t?.decks?.[0]?.title||(!deck?current?.title:null),t?.decks?.[1]?.title||(deck?current?.title:null)]};
}

activityPanel.addEventListener('toggle',()=>{
  activityPolling?.abort();
  activityPolling=null;
  agentActivity=null;
  agentActivityAt=-Infinity;
  if(!activityPanel.matches(':popover-open'))return;
  renderActivityHistory();
  const poll=activityPolling=new AbortController();
  void pollNative();
  void pollAgentActivity(poll.signal);
});

async function pollAgentActivity(signal) {
  try {
    const response=await fetch('/dj-activity',{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(3500)])});
    if(!response.ok)return;
    const current=await response.json();
    if(!signal.aborted){
      agentActivity=current;
      agentActivityAt=performance.now();
      activityHistory.planner(current.rounds);
      renderActivityHistory();
    }
  }catch{}finally{
    if(!signal.aborted)setTimeout(()=>{if(!signal.aborted)void pollAgentActivity(signal);},850);
  }
}

function renderActivityHistory() {
  if(!activityPanel.matches(':popover-open'))return;
  const rows=activityHistory.read();
  if(rows===renderedActivityHistory)return;
  renderedActivityHistory=rows;
  activityHistoryEmpty.hidden=Boolean(rows.length);
  activityHistoryList.hidden=!rows.length;
  const existing=new Map(Array.from(activityHistoryList.children, node=>[node.dataset.activityKey,node]));
  const nodes=rows.map(({key,title,detail})=>{
    if(existing.has(key))return existing.get(key);
    const row=document.createElement('li');
    row.dataset.activityKey=key;
    const label=document.createElement('strong');
    const description=document.createElement('p');
    label.textContent=title;
    description.textContent=detail;
    row.append(label,description);
    return row;
  });
  nodes.forEach((node,index)=>{
    const current=activityHistoryList.children[index];
    if(current!==node)activityHistoryList.insertBefore(node,current??null);
  });
  while(activityHistoryList.children.length>nodes.length)activityHistoryList.lastElementChild.remove();
}

function sceneCycleBlocked(frame) {
  return document.hidden||frame.mixing||(frame.playing&&frame.transitionIn!==null&&frame.transitionIn<7)||
    panelsOpen();
}

function cycleScene(clock,frame) {
  if(!sceneOptions.checked)return;
  const next=sceneCycle.next(clock,venue.value,sceneCycleBlocked(frame));
  if(next===null)return;
  const switchScene=()=>{
    if(sceneOptions.checked&&!sceneCycleBlocked(liveFrame()))venue.value=next;
    resetSceneCycle();
  };
  if(reduceSceneMotion.matches){switchScene();return;}
  stage.dataset.sceneFade='';
  sceneFadeTimer=setTimeout(switchScene,180);
}

function tick() {
  const clock=performance.now();
  if(clock>=nextPollAt){nextPollAt=clock+400;void pollNative();}
  const frame=liveFrame();
  cycleScene(clock,frame);
  frame.level=getNativeLevel();
  if(hearStream&&usingNativeOutput)syncStreamAudioControls();
  const nextDisplay=upNext({currentId:frame.currentRecord,program:follow?.program,
    queue:nativeState,booth:follow?.booth,playing:frame.recordingPlaying,paused:frame.transportPaused});
  const queued=nextDisplay.upcoming;
  const next=queued ? liveLibrary.find(item=>item.id===queued.id&&(item.artworkPath||item.artworkUrl))||queued : null;
  const camera=cameraControls.update({session:nativeState,program:follow?.program,next,telemetry:follow?.booth});
  const talk=talkVoice.pose(clock,nativeState);
  talkMix(Boolean(talk?.duckMusic),Boolean(talk?.audibleOutput));
  const recordTarget=crateSelectionTarget(next,{
    mixing:frame.mixing||nativeState?.phase==='mixing',
    transitionIn:nextDisplay.timingMatches?frame.transitionIn:null, gesture:talk?.gesture,
  });
  const payload={...frame,venue:Number(venue.value),lineup:lineupMask(),showCrates:crateVisibility.checked,showTable:tableVisibility.checked,headphones:headphones.checked,
    dotExpressions:expressions.checked,
    talkPhase:talk?.phase||'',talkGesture:talk?.gesture||'',talkEmotion:talk?.emotion||'',talkLevel:talk?.level||0,
    moveFeedbackId:talk?.feedback?.id??0,moveFeedbackName:talk?.feedback?.move||'',
    moveFeedbackDirection:talk?.feedback?.direction??0,
    recordTarget,targetGenre:next?.genre||''};
  world.update({...payload,...camera,gestureId,gesture});
  const scene=world.stageState();
  talkVoice.scene(scene ? {...scene,venue:venueNames.get(scene.venueIndex)||'Unknown'} : null,clock);
  stage.dataset.renderedStage=JSON.stringify(scene);
  stage.dataset.music=JSON.stringify({source:'native',...payload,gesture,gestureId,musicGain:nativeOutput.audio.volume,
    audio:hearStream&&usingNativeOutput?nativeOutput.diagnostics():null});
  const nowPlaying=by('now-playing');
  const nowMode=nowPlayingMode({next:nextDisplay,hasTitle:Boolean(frame.trackTitle),finished:frame.recordFinished,
    recordingPlaying:frame.recordingPlaying,boothCam:camera.boothCam,hudEnabled:camera.cinematic||by('native-hud').checked});
  setHidden(nowPlaying,nowMode==='hidden');
  if(nowPlaying.dataset.mode!==nowMode)nowPlaying.dataset.mode=nowMode;
  const recordKey=frame.recordFinished||nowMode==='status'?'':frame.currentRecord;
  const recordMotion=frame.recordFinished||frame.transportPaused?false:frame.recordingPlaying||null;
  recordDisplay.warm(next?.artworkPath||next?.artworkUrl);
  recordDisplay.present(recordKey,recordKey?frame.artworkUrl:'',recordMotion,frame.artworkFallback);
  const trackDisplay=[frame.trackTitle,frame.trackArtist,frame.trackPaused].join('\u001f');
  if(trackDisplay!==trackKey){
    trackKey=trackDisplay;
    const title=displayTrackTitle(frame.trackTitle);
    if(nowTitle.textContent!==title){
      nowTitle.textContent=title;
      nowTitle.title=title;
      fitNowTitle();
    }
    setText(by('now-artist'),[frame.trackArtist,frame.trackPaused?'Paused':''].filter(Boolean).join(' · '));
  }
  setHidden(by('now-timing'),frame.trackElapsed===null&&frame.trackDuration===null);
  const progress=by('now-progress');
  setHidden(progress,frame.trackProgress<0);
  const progressValue=Math.max(0,frame.trackProgress);
  if(progress.value!==progressValue)progress.value=progressValue;
  setText(by('now-time'),[frame.trackElapsed,frame.trackDuration].map(value=>value===null?'—':clockText(value)).join(' / '));
  const nextLine=by('now-next');
  setHidden(nextLine,!nextDisplay.visible);
  setHidden(by('now-next-label'),nowMode==='status'||['held','finding-opening','loading-opening'].includes(nextDisplay.state));
  if(nextLine.dataset.state!==nextDisplay.state)nextLine.dataset.state=nextDisplay.state;
  if(nextLine.dataset.recordingId!==nextDisplay.recordingId)nextLine.dataset.recordingId=nextDisplay.recordingId;
  setText(by('now-next-track'),nextDisplay.label);
  const transition=!nextDisplay.timingMatches||frame.transitionIn===null?'':frame.mixing?'Mixing now':
    frame.transitionIn>0?`Mix in ${clockText(Math.ceil(frame.transitionIn))}`:'Mix due';
  setHidden(by('now-transition'),!transition);
  setText(by('now-transition'),transition);
  setText(by('bpm'),Number.isFinite(follow?.program?.clock?.bpm)?`${frame.bpm.toFixed(1)} BPM`:'—');
  if(activityPanel.matches(':popover-open')){
    const agent=clock-agentActivityAt<5000?agentActivity:null;
    const activity=resolveActivity({isNative:true,state:nativeState,agent,operation,frame,next,
      nativeError:clock-nativeErrorAt<6000?nativeError:'',gesture,recent:clock-gestureAt<1600,
      voiceWork:talk?.workPhase,talkPhase:talk?.phase});
    const title=activity.title||(frame.playing?'Playing':nativeState?'Waiting for playback':'Connecting to Hyphy Engine');
    const from=nativeState?.blendFrom, to=nativeState?.blendTitle;
    const detail=title==='Mixing tracks'&&from&&to?`${from} → ${to}`:activity.detail||(title==='Playing'?frame.trackTitle:'');
    const searching=['Searching the crate','Crate search queued','Finding a replacement track'].includes(title);
    const text=[detail,searching?searchCounts(nativeState?.search):''].filter(Boolean).join('\n');
    const key=JSON.stringify([title,text]);
    if(key!==activityKey){
      activityKey=key;
      setText(activityStatus,title);
      setText(activityDetail,text);
      activityDetail.hidden=!text;
    }
  }else{
    activityKey='';
  }
}
updateButtons();
setInterval(tick,62);
