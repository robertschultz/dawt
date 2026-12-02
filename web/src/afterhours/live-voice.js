// GPT-Live's protocol is deliberately separate from music transport.
const boundedContext=content=>new TextDecoder().decode(new TextEncoder().encode(String(content)).slice(0,480));
// A complete, explicit transport request can go straight to Hyphy Engine even
// when GPT-Live does not create a delegation for it.
function transportWords(text){
  return String(text||'').toLowerCase().replaceAll('’',"'").trim()
    .replace(/^(?:hey\s+)?dot[, ]+/,'')
    .replace(/^(?:can|could|would|will) you (?:please )?/,'')
    .replace(/^please /,'').replace(/[.!?]+$/,'')
    .replace(/[, ]+please$/,'').trim();
}
export function explicitStop(text){
  const words=transportWords(text).replace(/[, ]+(?:right )?now$/,'');
  return /^(?:stop|pause)(?: (?:playing|it|this|playback|the (?:set|track|music)|music))?$/.test(words)
    || /^(?:hold the music|cancel playback|cancel start)$/.test(words);
}
const timed=({startMs,endMs})=>Number.isFinite(startMs)&&Number.isFinite(endMs)&&startMs>=0&&endMs>startMs;
const liveTranscriptFrameMs=200;
const framedTranscript=({startMs,endMs})=>startMs%liveTranscriptFrameMs===0&&endMs-startMs===liveTranscriptFrameMs;
const nameWord=String.raw`\p{Lu}[\p{L}\p{M}\p{N}'’-]*`;
const namedPlay=new RegExp(String.raw`^(?:(?:[Cc]an|[Cc]ould|[Ww]ould) you )?(?:[Pp]lease )?(?:[Pp]lay|[Ss]tart playing) (${nameWord}(?: ${nameWord}){0,2})(?:, please)?\.?$`,'u');
const immediateMusic=/^(?:play(?: me)?|start playing|put on) (.+)$/u;
const boundedMusic=/\b(?:after|before|later|when|once|until|unless|if|never|not|then|or|only|for|album|next|stop|pause|skip|seconds?|minutes?|hours?)\b/u;

function explicitMusic(text, styles) {
  if (/[?!]/u.test(text)) return false;
  const subject = immediateMusic.exec(transportWords(text))?.[1]
    .replace(/^(?:a|an|some) /u,'').replace(/(?:,)? (?:right )?now$/u,'');
  if (!subject || !/^[\p{L}\p{M}\p{N} &'’–-]{1,100}$/u.test(subject) || boundedMusic.test(subject)) return false;
  // Plain styles come from Engine. Explicit musical nouns also qualify and
  // preserve the speaker's mood, era or genre description for interpretation.
  return styles.has(subject) || /(?:^| )(?:music|set|mix)$/u.test(subject);
}

function directTransport(text,parts,previousEndMs,styles){
  if(explicitStop(text))return {text:'stop the music'};
  const words=transportWords(text);
  if(/^(?:mix|transition) (?:right )?now$/.test(words) ||
     /^(?:next(?: track| song)?|play next|(?:play|go to|skip to) the next (?:track|song)|bring in the next track|mix (?:it in|into the next track)|transition(?: next|(?: to| into) the next track))$/.test(words))return {text:'transition now'};
  // GPT-Live's approximate 200 ms intervals can omit frames between words.
  // Allow two omitted frames only for a short, entirely frame-aligned span.
  // The exact request grammar and microphone settling still apply.
  const framed=parts.length>1&&parts.every(framedTranscript)
    &&parts.at(-1).endMs-parts[0].startMs<=3500;
  const maxGapMs=framed?2*liveTranscriptFrameMs:120;
  if(!parts.every((part,index)=>{
    if(!timed(part)||part.startMs<previousEndMs)return false;
    const prev=parts[index-1];
    return !prev||(part.startMs>=prev.endMs&&part.startMs-prev.endMs<=maxGapMs);
  }))return null;
  const subject=namedPlay.exec(text)?.[1];
  if((subject&&!/\b(?:play|start|stop|pause|skip|mix|transition)\b/i.test(subject))||explicitMusic(text,styles)){
    return {text, settleMs:950};
  }
  return null;
}
export function finalDelegatedMessage(result, awaitingStop=false) {
  if(awaitingStop&&(result.working||!['confirmed','unconfirmed','superseded'].includes(result.stopStatus)))
    return 'Deck pause is still unconfirmed. Check VirtualDJ.';
  return result.message||(result.working?'Hyphy Engine is still working.':'Hyphy Engine finished the request.');
}

export async function delegatedProgress(action, input, remaining, awaitingStop) {
  try {
    return await action(input, awaitingStop ? AbortSignal.timeout(Math.ceil(remaining)) : undefined);
  } catch (error) {
    if (!awaitingStop) throw error;
    // Retain the known Stop request if its read failed. Never send Stop again.
    return null;
  }
}

export function bindMicrophoneMute(button, session, talkButton) {
  button.addEventListener('click', () => {
    if (!button.hidden) session.mute(!session.isMuted);
  });
  return ({ ready, phase, muted }) => {
    const available = ready && phase !== 'closing';
    if (!available && button.ownerDocument.activeElement === button) talkButton.focus();
    button.hidden = !available;
    button.setAttribute('aria-pressed', String(Boolean(available && muted)));
    button.title = available && muted ? 'Unmute microphone' : 'Mute microphone';
  };
}

export class LiveVoiceClient {
  constructor({request,onState=()=>{},onTranscript=()=>{},onDelegate=()=>{},operatorSpeaking=()=>false,
               mediaDevices=globalThis.navigator?.mediaDevices,Peer=globalThis.RTCPeerConnection,
               audio=typeof Audio==='function'?new Audio():null}={}){
    Object.assign(this,{request,onState,onTranscript,onDelegate,operatorSpeaking,mediaDevices,Peer,audio});
    this.phase='idle';this.generation=0;this.input=[];this.pendingInput=[];this.routedThroughMs=-Infinity;
    this.isMuted=false;this.audioBlocked=false;
    this.musicStyles=new Set();
    this.latestContext='';this.seen=new Set();this.delegations=new Set();this.inputSpans=new Set();
    if(audio){audio.autoplay=true;audio.setAttribute('playsinline','');}
  }
  state(phase,detail=''){
    this.phase=phase;
    this.onState({phase,detail,sessionId:this.sessionId,expiresAt:this.expiresAt,ready:this.ready===true,muted:this.isMuted});
  }
  send(event){if(this.ready&&this.channel?.readyState==='open'){this.channel.send(JSON.stringify({...event,event_id:crypto.randomUUID()}));return true;}return false;}
  async microphones(){
    if(!this.mediaDevices?.enumerateDevices)throw Error('This browser cannot list microphones. Open Hyphy Engine in Safari or Chrome.');
    return (await this.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput').map((d,i)=>({id:d.deviceId,label:d.label||`Microphone ${i+1}`}));
  }
  async start(performer,deviceId=''){
    if(this.startPending||!['idle','error','closed'].includes(this.phase))return;
    this.startPending=true;this.sessionId=null;this.expiresAt=null;this.startedAt=null;this.maxSeconds=1800;
    this.isMuted=false;this.audioBlocked=false;this.endDetail='';
    this.musicStyles.clear();
    const generation=++this.generation;this.finalized=false;this.ready=false;this.input=[];this.pendingInput=[];this.routedThroughMs=-Infinity;
    this.latestContext='';this.seen.clear();this.delegations.clear();this.inputSpans.clear();this.waitingDelegation=null;
    this.state('connecting','Requesting microphone…');
    try{
      if(!this.mediaDevices?.getUserMedia||!this.Peer)throw Error('Voice needs a browser with microphone access on localhost or HTTPS.');
      const mic=await this.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,...(deviceId?{deviceId:{exact:deviceId}}:{})},video:false});
      if(generation!==this.generation){mic.getTracks().forEach(t=>t.stop());return;}
      this.microphone=mic;
      const peer=this.peer=new this.Peer();
      this.attachMicrophone(mic,peer,generation);
      peer.addEventListener('track',e=>{
        if(generation!==this.generation||this.phase==='closing'||!this.audio)return;
        this.audio.srcObject=new MediaStream([e.track]);
        void this.hear();
      });
      const channel=this.channel=peer.createDataChannel('oai-events');
      channel.addEventListener('message',e=>{if(generation!==this.generation)return;try{this.event(JSON.parse(e.data));}catch{this.end('An unreadable voice event was received.');}});
      channel.addEventListener('close',()=>{if(generation===this.generation&&!this.finalized){const detail=this.closedDetail(false,'Voice disconnected.');this.disconnect();this.state('closed',detail);}});
      peer.addEventListener('connectionstatechange',()=>{if(generation===this.generation&&peer.connectionState==='failed')this.end('Voice connection failed.');});
      await peer.setLocalDescription(await peer.createOffer());
      if(generation!==this.generation)return;
      if(peer.iceGatheringState!=='complete')await new Promise((resolve,reject)=>{
        const changed=()=>{if(peer.iceGatheringState==='complete'){clearTimeout(timer);peer.removeEventListener('icegatheringstatechange',changed);resolve();}};
        const timer=setTimeout(()=>{peer.removeEventListener('icegatheringstatechange',changed);reject(Error('Microphone connection timed out.'));},10000);
        peer.addEventListener('icegatheringstatechange',changed);changed();
      });
      if(generation!==this.generation)return;
      this.state('connecting','Connecting to GPT-Live…');
      const result=await this.request('/api/voice',{action:'start',sdp:peer.localDescription.sdp,
        performer,requestId:crypto.randomUUID(),approveRequest:true,maxSeconds:1800,clientLease:true});
      if(generation!==this.generation){await this.closeRemote(result.session.id,true);return;}
      this.sessionId=result.session.id;this.expiresAt=result.expiresAt;
      this.maxSeconds=result.maxSeconds||120;this.startedAt=result.startedAt||this.expiresAt-this.maxSeconds;
      this.musicStyles=new Set(Array.isArray(result.musicStyles)?result.musicStyles:[]);
      if(result.clientLeaseSeconds){
        const sessionId=this.sessionId;
        this.leaseTimer=setInterval(()=>{
          this.request('/api/voice',{action:'heartbeat',sessionId}).catch(()=>{
            if(this.generation===generation)this.end('Talk lost its connection to Hyphy Engine.');
          });
        },8000);
      }
      await peer.setRemoteDescription({type:'answer',sdp:result.transport.sdp});
      if(generation!==this.generation)return;
      this.limitTimer=setTimeout(()=>this.end(this.limitDetail()),Math.max(0,this.expiresAt*1000-Date.now()));
      this.startTimer=setTimeout(()=>{if(!this.ready)this.end('Voice did not become ready.');},15000);
    }catch(error){
      if(generation!==this.generation)return;
      await this.disconnect();
      const message={NotAllowedError:'Microphone access was denied. Allow it in your browser, then try again.',
        NotFoundError:'No microphone found. Connect a microphone or headset, then select Refresh inputs.',
        DevicesNotFoundError:'No microphone found. Connect a microphone or headset, then select Refresh inputs.',
        NotReadableError:'The microphone could not open. Check its connection and other apps using it, then try again.',
        OverconstrainedError:'The selected microphone is unavailable. Select Refresh inputs and choose a connected microphone.'}[error.name];
      this.state('error',message||error.message);
    }finally{
      this.startPending=false;
      if(generation!==this.generation&&this.phase==='closing')this.state('closed','Connection cancelled. Microphone off.');
    }
  }
  event(event){
    if(event.event_id){if(this.seen.has(event.event_id))return;this.seen.add(event.event_id);}
    if(event.type==='session.started'){
      this.ready=true;clearTimeout(this.startTimer);this.listeningState();
      this.send({type:'session.commentary.append',delegation_id:null,content:'The operator has started talkback. Greet them briefly and ask what they want to hear.'});
    }else if(event.type==='session.input_transcript.delta'||event.type==='session.output_transcript.delta'){
      if(typeof event.delta!=='string')return;
      const role=event.type.includes('input_transcript')?'user':'assistant';
      const fragment={role,text:event.delta,startMs:event.start_ms,endMs:event.end_ms};
      if(role==='user'){
        if(this.isMuted)return;
        if(timed(fragment)){
          if(fragment.endMs<=this.routedThroughMs)return;
          const span=JSON.stringify([fragment.startMs,fragment.endMs,fragment.text]);
          if(this.inputSpans.has(span))return;
          this.inputSpans.add(span);
        }
        this.input.push(fragment);this.input=this.input.slice(-160);
        const previous=this.pendingInput.at(-1);
        if(previous&&fragment.startMs-previous.endMs>950)this.pendingInput=[];
        this.pendingInput.push(fragment);this.pendingInput=this.pendingInput.slice(-160);
        this.scheduleDelegation();
      }
      this.onTranscript(fragment);
    }else if(event.type==='session.delegation.created'&&event.delegation?.target==='client'){
      const id=event.delegation.id;if(this.delegations.has(id))return;this.delegations.add(id);
      this.send({type:'session.thinking.append',delegation_id:id,content:''});
      if(this.waitingDelegation){
        this.result('Another task is already handling the current request. Wait for its result.',id);
      }else{
        this.waitingDelegation={id,offsetMs:event.offset_ms};
        this.scheduleDelegation();
      }
    }else if(event.type==='session.usage.updated'){
      this.request('/api/voice',{action:'usage',sessionId:this.sessionId,seconds:event.usage?.seconds,finalized:false}).catch(()=>{});
    }else if(event.type==='session.closed'){
      this.finalized=true;this.request('/api/voice',{action:'usage',sessionId:this.sessionId,seconds:event.usage?.seconds||0,finalized:true}).catch(()=>{});
      const reasons={expired:'Voice session reached its time limit.',connection_lost:'Voice connection lost.',remote_hangup:'Voice connection ended.',content:'The voice service ended this conversation.'};
      const detail=this.closedDetail(true,reasons[event.reason]||'Talk stopped.');this.cleanup();this.state('closed',detail);
    }else if(event.type==='error'){
      this.end('Voice reported a session error. Check the connection before retrying.');
    }
  }
  scheduleDelegation(){
    clearTimeout(this.dispatchTimer);
    const text=this.pendingInput.map(part=>part.text).join('').trim();
    const transport=directTransport(text,this.pendingInput,this.routedThroughMs,this.musicStyles);
    if(!this.waitingDelegation&&!transport)return;
    const delay=this.waitingDelegation?(text?720:1050):transport.settleMs??720;
    this.dispatchTimer=setTimeout(()=>this.flushDelegation(),delay);
  }
  flushDelegation(){
    clearTimeout(this.dispatchTimer);
    if(!this.ready||this.phase==='closing')return;
    if(this.operatorSpeaking()){this.scheduleDelegation();return;}
    const waiting=this.waitingDelegation;
    const text=this.pendingInput.map(part=>part.text).join('').trim();
    const transport=directTransport(text,this.pendingInput,this.routedThroughMs,this.musicStyles);
    this.waitingDelegation=null;
    if(waiting&&this.pendingInput.length){
      // A creation offset can disprove the association, but cannot identify a
      // turn. Preserve newer text for its own model event or direct fallback.
      const precedesSpeech=this.pendingInput.some(part=>timed(part)&&part.startMs>waiting.offsetMs);
      if(precedesSpeech||(!Number.isFinite(waiting.offsetMs)&&Number.isFinite(this.routedThroughMs))){
        this.result('Wait for a delegation for the newer operator speech.',waiting.id);
        if(transport)this.scheduleDelegation();
        return;
      }
    }
    if(!waiting&&!transport)return;
    if(!text){
      this.result('No new operator direction. Do not restart discovery. Wait for the backend or new speech. '+this.latestContext,waiting.id);
      return;
    }
    for(const part of this.pendingInput)if(timed(part))this.routedThroughMs=Math.max(this.routedThroughMs,part.endMs);
    this.pendingInput=[];
    this.onDelegate({id:waiting?.id??null,offsetMs:waiting?.offsetMs,
      text:transport?.text||text,sessionId:this.sessionId});
  }
  context(content){this.latestContext=boundedContext(content);this.send({type:'session.thinking.append',delegation_id:null,content:this.latestContext});}
  result(content,delegationId=null){this.send({type:'session.commentary.append',delegation_id:delegationId,content:boundedContext(content)});}

  attachMicrophone(mic,peer,generation){
    for(const track of mic.getAudioTracks()){
      track.enabled=!this.isMuted;
      peer.addTrack(track,mic);
    }
    // Reuse the negotiated sender if the stream swaps its input track.
    let replacing=false;
    const sync=()=>{
      const tracks=mic.getAudioTracks();
      if(generation!==this.generation||this.phase==='closing'){
        tracks.forEach(track=>track.stop());
        return;
      }
      tracks.forEach(track=>{track.enabled=!this.isMuted;});
      if(replacing)return;
      const senders=peer.getSenders?.()??[];
      const sender=senders.find(({track})=>track?.kind==='audio'&&
        (track.readyState==='ended'||!tracks.includes(track)));
      const replacement=tracks.find(track=>track.readyState!=='ended'&&!senders.some(sender=>sender.track===track));
      if(!sender||!replacement)return;
      const previous=sender.track;
      replacing=true;
      this.replacingMicrophoneTrack=replacement;
      void sender.replaceTrack(replacement).then(()=>{
        if(this.replacingMicrophoneTrack===replacement)this.replacingMicrophoneTrack=null;
        previous.stop();
        replacing=false;
        if(generation!==this.generation||this.phase==='closing')replacement.stop();
        sync();
      }).catch(()=>{
        if(this.replacingMicrophoneTrack===replacement)this.replacingMicrophoneTrack=null;
        replacement.stop();
        if(generation===this.generation&&this.phase!=='closing')this.end('Microphone changed. Reopen Talk to reconnect.');
      });
    };
    this.syncMicrophoneTracks=sync;
    mic.addEventListener?.('addtrack',sync);
    mic.addEventListener?.('removetrack',sync);
  }

  activeMicrophoneTracks(){
    const outgoing=(this.peer?.getSenders?.()??[]).map(sender=>sender.track).filter(track=>track?.kind==='audio');
    if(this.replacingMicrophoneTrack)outgoing.push(this.replacingMicrophoneTrack);
    return new Set([...(this.microphone?.getAudioTracks()??[]),...outgoing]);
  }

  stopMicrophone(){
    for(const track of this.activeMicrophoneTracks())track.stop();
  }

  listeningState(){
    if(this.audioBlocked){
      const prefix=this.isMuted?'Microphone muted. ':'';
      this.state('audio-blocked',prefix+'Select Hear Dot to enable voice playback.');
    }else{
      this.state(this.isMuted?'muted':'listening',
        this.isMuted?'Microphone muted · session time continues':'Microphone live · AI voice');
    }
  }

  mute(value){
    if(!this.ready||this.phase==='closing')return;
    this.isMuted=value;
    for(const track of this.activeMicrophoneTracks())track.enabled=!value;
    this.send({type:value?'session.input_audio.mute':'session.input_audio.unmute'});
    this.listeningState();
  }
  async hear(){
    const generation=this.generation;
    const stream=this.audio?.srcObject;
    if(!stream||this.phase==='closing')return;
    let blocked=false;
    try{await this.audio.play();}catch{blocked=true;}
    if(generation!==this.generation||stream!==this.audio.srcObject||this.phase==='closing')return;
    this.audioBlocked=blocked;
    if(this.ready)this.listeningState();
  }
  async closeRemote(sessionId=this.sessionId,transportClosed=false){
    if(sessionId)return this.request('/api/voice',{action:'end',sessionId,transportClosed}).catch(()=>{});
  }
  disconnect(){
    const id=this.sessionId;
    this.send({type:'session.close'});
    this.cleanup();
    return this.closeRemote(id,true);
  }
  limitDetail(){return `${Math.round(this.maxSeconds/60)}-minute talk limit reached.`;}
  closedDetail(confirmed=true,fallback='Talk stopped.'){
    const expired=this.expiresAt&&Date.now()/1000>=this.expiresAt-1;
    return `${this.endDetail||(expired?this.limitDetail():fallback)} Microphone off.${confirmed?'':' Final usage unconfirmed.'}`;
  }
  end(detail='Talk stopped.'){
    if(['closed','idle','closing'].includes(this.phase))return;
    this.endDetail=detail;this.state('closing',`${detail} Closing voice…`);this.stopMicrophone();
    if(this.send({type:'session.close'})){
      this.closeTimer=setTimeout(()=>{const message=this.closedDetail(false);this.disconnect();this.state('closed',message);},8000);
    }else{
      this.disconnect();
      if(!this.startPending)this.state('closed',this.closedDetail(false));
    }
  }
  cleanup(){
    clearInterval(this.leaseTimer);clearTimeout(this.limitTimer);clearTimeout(this.startTimer);clearTimeout(this.closeTimer);clearTimeout(this.dispatchTimer);
    this.waitingDelegation=null;
    this.microphone?.removeEventListener?.('addtrack',this.syncMicrophoneTracks);
    this.microphone?.removeEventListener?.('removetrack',this.syncMicrophoneTracks);
    this.stopMicrophone();this.microphone=null;this.syncMicrophoneTracks=null;this.replacingMicrophoneTrack=null;
    this.ready=false;this.isMuted=false;this.audioBlocked=false;
    const channel=this.channel;this.channel=null;if(channel)channel.onclose=null;
    ++this.generation;channel?.close();this.peer?.close();this.peer=null;
    if(this.audio){this.audio.pause();this.audio.srcObject=null;}
  }
}
