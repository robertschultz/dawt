import { createNativeSpeech } from './native-speech.js';
import { LiveVoiceClient, bindMicrophoneMute, delegatedProgress, finalDelegatedMessage } from '../../src/afterhours/live-voice.js';

export function movementFeedback(text) {
  const phrase=text.toLowerCase().trim();
  const styles=[
    ['spin',/\bspin(?:s|ning)?\b/],['bounce',/\bbounc(?:e|es|ing)\b/],
    ['glide',/\bglid(?:e|es|ing)\b/],['roll',/\bbody roll(?:s|ing)?\b/],
    ['two-step',/\btwo[- ]step(?:s|ping)?\b/],['nod',/\b(?:nod(?:s|ding)?|head bob(?:s|bing)?)\b/],
    ['look',/\blook(?:ing)? around\b/],['twist',/\btwist(?:s|ing)?\b/],
    ['shimmy',/\b(?:shimmy|shimmies|shimmying)\b/],['jump',/\bjump(?:s|ing)?\b/],
    ['flip',/\bflip(?:s|ping)?\b/],['jack',/\bjack(?:ing)?\b/],['skating',/\bskat(?:e|es|ing)\b/],
    ['salsa-step',/\bsalsa\b/],['heel-toe',/\bheel[- ]toe\b/],
    ['running-man',/\brunning man\b/],['pas-de-bourree',/\bpas de bourr[ée]e\b/]
  ];
  const move=styles.find(([,test])=>test.test(phrase))?.[0]||'';
  const refersToMotion=/\b(?:that|this|last|previous) (?:dance|move|movement|spin|groove)\b|\bmoves? like that\b/.test(phrase);
  if(!move&&!refersToMotion)return null;
  if(move&&!refersToMotion&&/\b(?:track|record|song|playlist|mix|queue|bpm|tempo)\b/.test(phrase)&&
    !/\b(?:you|your|dot)\b/.test(phrase))return null;
  if(/\b(?:less|fewer|stop|avoid|don't like|do not like|too much|don't do|not a fan)\b/.test(phrase))return {move,direction:-1};
  if(/\b(?:more|again|keep doing|keep that|like|love|great|nice|enjoy)\b/.test(phrase))return {move,direction:1};
  return null;
}

function moodFrom(text) {
  if(/\b(?:wrong|sorry|frustrat\w*|hate|stop|too loud)\b/i.test(text))return 'concerned';
  if(/\b(?:amazing|excited|let's go|love it|banger|awesome)\b/i.test(text))return 'excited';
  if(/\b(?:thanks|thank you|great|nice|perfect|glad)\b/i.test(text))return 'warm';
  if(/[?]|\b(?:what|why|how|could we|wonder)\b/i.test(text))return 'curious';
  return 'neutral';
}

class SpeechMeter {
  sample(context,stream) {
    if(stream!==this.stream){
      this.disconnect();
      this.stream=stream;
      if(stream?.getAudioTracks().length&&context?.state==='running'){
        this.source=context.createMediaStreamSource(stream);
        this.analyser=context.createAnalyser();
        this.analyser.fftSize=512;
        this.buffer=new Float32Array(this.analyser.fftSize);
        this.source.connect(this.analyser);
      }
    }
    if(!this.analyser)return 0;
    this.analyser.getFloatTimeDomainData(this.buffer);
    const power=this.buffer.reduce((sum,n)=>sum+n*n,0)/this.buffer.length;
    return Math.min(1,Math.sqrt(power)*5);
  }
  disconnect() {
    this.source?.disconnect();
    this.source=null;
    this.analyser=null;
    this.stream=null;
  }
}

async function action(data,signal) {
  const response=await fetch('/dj-voice',{
    method:'POST',headers:{'content-type':'application/json','x-dot-afterhours':'1'},
    body:JSON.stringify(data),keepalive:data.action==='end',signal
  });
  if(!response.headers.get('content-type')?.includes('application/json'))
    throw Error('Hyphy Engine Talk is unavailable.');
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Hyphy Engine Talk is unavailable.');
  return result;
}

export function replyGesture(words, workPhase) {
  if (workPhase==='mixing') return 'mix';
  if (workPhase==='searching') return 'dig';
  if (['preparing','starting'].includes(workPhase)) return 'prepare';
  if (/\b(?:which|what kind|would you|do you|how about)\b/i.test(words)) return 'ask';
  if (/\b(?:can['’]t|cannot|won['’]t|couldn['’]t|will not|unable to|no matching)\b/i.test(words)) return 'explain';
  if (/\b(?:queueing|queuing|digging|looking for a track|check the crate)\b/i.test(words)) return 'dig';
  if (/\b(?:mix|blend|handoff|transition)\b/i.test(words)) return 'mix';
  if (/\b(?:got it|absolutely|sounds good|of course|you got it)\b/i.test(words)) return 'acknowledge';
  return 'explain';
}

export function voiceWorkPhase(native, requestPhase, activeRequest) {
  if (!activeRequest) return '';
  if (requestPhase==='stopping') return requestPhase;
  if (native?.phase==='mixing') return 'mixing';
  if (['discovering','searching'].includes(native?.phase) || native?.search?.status==='searching') return 'searching';
  if (['loading','preparing','analyzing'].includes(native?.phase)
      || native?.startup?.status==='analyzing' || native?.analysis?.status==='analyzing') return 'preparing';
  return requestPhase;
}

export function waitingVoiceCue(phase, elapsed, quiet, sinceCue, count) {
  if (!['searching','preparing','starting'].includes(phase) || quiet < 2600) return '';
  if (count === 0 && elapsed >= 3200) {
    return 'Give one soft, natural spoken hesitation like “Hmm…” followed by a few words if useful.';
  }
  if (count === 1 && elapsed >= 15000 && sinceCue >= 12000) {
    return 'Give a brief, different spoken update in a relaxed voice. Vary the wording and skip another “hmm.”';
  }
  return '';
}

export function sceneContext(frame) {
  if (!frame) return 'Hyphy Stage telemetry is unavailable. The current visual pose is unknown.';
  const roster = ['Dot','Bear','Fox'].filter((_,index)=>frame.lineup & (1<<index)).join(', ');
  const dot = frame.lineup & 1
    ? `Dot is visible and ${frame.pose||'hovering'}, ${frame.headphones?'with':'without'} headphones.`
    : 'Dot is hidden.';
  const recent = frame.recentDance ? ` Last dance before attending to Talk was ${frame.recentDance}.` : '';
  return `Hyphy Stage telemetry. Scene: ${frame.venue}. On stage: ${roster||'no characters'}. ${dot}${recent} `
    + `Crates ${frame.crates?'visible':'hidden'}, table ${frame.table?'visible':'hidden'}, cinematic mode ${frame.cinematic?'on':'off'}.`;
}

export function bindDotVoice({button,mute,notice,label,hear,onReady=()=>{},onEngage=()=>{},onPlayRequest=()=>{}}) {
  let checking=false;
  let pageGeneration=0;
  let noticeTimer;
  let status='idle';
  let context;
  let lastUser=-Infinity;
  let lastMic=-Infinity;
  let lastDot=-Infinity;
  let lastAudible=-Infinity;
  let emotion='neutral';
  let emotionAt=-Infinity;
  let operatorWords='';
  let feedbackAt=-Infinity;
  let feedbackSerial=0;
  let feedback=null;
  let workPhase='';
  let observedBooth;
  let replyWords='';
  let voiceEnvelope=0;
  let lastVoiceSignal=-Infinity;
  let lastScene='';
  let lastSceneAt=-Infinity;
  let lastDance='';
  let lastDanceAt=-Infinity;
  const input=new SpeechMeter();
  const output=new SpeechMeter();
  const requests=new Set();
  const directSpeech=createNativeSpeech(action);
  let directGainSupported=false;
  const session=new LiveVoiceClient({
    request:async(_,payload)=>{
      const result=await action(payload);
      if(payload.action==='start')directGainSupported=result.nativeSpeechDucking===true;
      return result;
    },
    operatorSpeaking:()=>performance.now()-lastMic<250,
    onState:state=>update(state.phase,state.detail,state),
    onTranscript:({role,text})=>{
      const now=performance.now();
      const gap=now-(role==='user'?lastUser:lastDot);
      if(role==='user'){
        operatorWords=(gap<700?operatorWords+text:text).slice(-360);
        lastUser=now;
      }
      else {
        replyWords=(gap<950?replyWords+text:text).slice(-280);
        lastDot=now;
        const mood=moodFrom(replyWords);
        if(mood!=='neutral'){emotion=mood;emotionAt=now;}
      }
    },
    onDelegate:request=>void delegate(request)
  });

  const syncMute=bindMicrophoneMute(mute,session,button);

  function update(phase,detail,state={}) {
    const wasReady=['listening','muted','audio-blocked'].includes(status);
    status=phase;
    const activated=['connecting','listening','muted','audio-blocked','closing'].includes(phase);
    button.setAttribute('aria-pressed',String(activated));
    button.title=activated?'End Talk with Dot':'Talk to Dot';
    notice.hidden=!detail;
    if(label.textContent!==detail)label.textContent=detail;
    hear.hidden=phase!=='audio-blocked';
    syncMute({...state,phase});
    if(state.ready&&!wasReady&&phase!=='closing')onReady();
    if(!activated){
      requests.clear();
      workPhase='';
      observedBooth=null;
      replyWords='';
      voiceEnvelope=0;
      lastVoiceSignal=-Infinity;
      input.disconnect();
      output.disconnect();
      lastUser=lastDot=emotionAt=-Infinity;
      lastAudible=-Infinity;
      operatorWords='';
      feedback=null;
      emotion='neutral';
      lastScene=lastDance='';
      lastSceneAt=lastDanceAt=-Infinity;
      context?.suspend().catch(()=>{});
    }
    clearTimeout(noticeTimer);
    if(!activated&&detail)noticeTimer=setTimeout(()=>{notice.hidden=true;},9000);
  }

  async function delegate({id,text,sessionId}) {
    const messageId=crypto.randomUUID();
    requests.add(messageId);
    let previous='';
    let cueCount=0;
    let lastCue=-Infinity;
    const began=performance.now();
    try{
      let result=await action({action:'delegate',text,messageId,sessionId});
      const awaitingStop=result.stopStatus==='pending';
      if(result.freshStart)onPlayRequest();
      const deadline=performance.now()+45000;
      while(result.working&&(!awaitingStop||result.stopStatus==='pending')
          &&session.sessionId===sessionId&&session.ready&&performance.now()<deadline){
        workPhase=result.phase||'';
        if(result.message&&result.message!==previous){
          session.context(result.message);
          previous=result.message;
        }
        const now=performance.now();
        if(requests.size===1&&result.message&&['listening','muted'].includes(status)
          &&session.audio?.srcObject&&!session.audio.paused&&!session.audio.muted){
          const quiet=now-Math.max(lastMic,lastUser,lastDot,lastVoiceSignal);
          const cue=waitingVoiceCue(voiceWorkPhase(observedBooth,workPhase,true),now-began,quiet,now-lastCue,cueCount);
          if(cue){
            session.result(cue+' Only say it if the operator is still quiet and this request is still pending. '
              +'Keep the original delegation open. Confirmed Hyphy Engine status: '+result.message.slice(0,180));
            lastCue=now;
            cueCount++;
          }
        }
        await new Promise(resolve=>setTimeout(resolve,850));
        if(session.sessionId!==sessionId||!session.ready)return;
        const remaining=deadline-performance.now();
        if(remaining<=0)break;
        const progress=await delegatedProgress(action,{action:'progress',messageId,sessionId},remaining,awaitingStop);
        if(progress&&(!awaitingStop||performance.now()<deadline))result=progress;
      }
      if(session.sessionId===sessionId&&session.ready)
        session.result(finalDelegatedMessage(result,awaitingStop),id);
    }catch(error){
      if(session.sessionId===sessionId&&session.ready)session.result(error.message,id);
    }finally{
      requests.delete(messageId);
      if(!requests.size)workPhase='';
    }
  }

  button.addEventListener('click',async()=>{
    if(['connecting','listening','muted','audio-blocked','closing'].includes(status)){
      session.end();
      return;
    }
    if(checking)return;
    checking=true;
    const generation=pageGeneration;
    try{
      onEngage();
      if(globalThis.AudioContext){
        context ||= new AudioContext();
        void context.resume().catch(()=>{});
      }
      const config=await action({action:'status'});
      if(generation!==pageGeneration)return;
      if(!config.configured)throw Error('Hyphy Engine needs an OpenAI API key before Talk can start.');
      if(config.model!=='gpt-live-1.1')throw Error('Restart the Hyphy Stage engine to activate GPT-Live-1.1.');
      await session.start('rob');
    }catch(error){if(generation===pageGeneration)update('error',error.message);}
    finally{checking=false;}
  });
  hear.addEventListener('click',()=>{void session.hear();});
  addEventListener('pagehide',()=>{++pageGeneration;void session.disconnect();session.state('closed');});
  return {
    audio:()=>session.audio,
    programSpeech(audible, now) {
      directSpeech(directGainSupported && session.ready ? session.sessionId : null, audible, now);
    },
    scene(frame, now){
      if(frame?.dancing&&frame.pose){
        lastDance=frame.pose;
        lastDanceAt=now;
      }
      if(!session.ready||status==='closing'||now-lastSceneAt<2200
        ||now-lastMic<450||now-lastUser<700||now-lastVoiceSignal<500)return;
      const recentDance=frame?.lineup & 1 && !frame.dancing && now-lastDanceAt<12000 ? lastDance : '';
      const note=sceneContext(frame ? {...frame,recentDance} : null);
      if(note===lastScene)return;
      if(session.send({type:'session.thinking.append',delegation_id:null,content:note})){
        lastScene=note;
        lastSceneAt=now;
      }
    },
    pose(now,native){
      if(!session.ready)return null;
      observedBooth=native;
      if(lastUser>feedbackAt&&now-lastUser>620){
        const preference=movementFeedback(operatorWords);
        if(preference)feedback={id:++feedbackSerial,...preference};
        feedbackAt=lastUser;
      }
      const activeContext=context?.state==='running'?context:null;
      const voice=output.sample(activeContext,activeContext?session.audio?.srcObject:null);
      const mic=session.isMuted?0:input.sample(activeContext,activeContext?session.microphone:null);
      if(mic>.075)lastMic=now;
      if(voice>.055)lastVoiceSignal=now;
      // Keep a reply pose through gaps between words. Incoming mic energy
      // only informs turn handling and cannot trigger a gesture.
      const speaking=now-lastDot<510||now-lastVoiceSignal<460;
      if(voice>.055||now-lastDot<170)lastAudible=now;
      const audibleOutput=Boolean(session.audio?.srcObject&&!session.audio.paused&&!session.audio.muted&&
        status!=='audio-blocked'&&status!=='closing');
      voiceEnvelope+=(voice-voiceEnvelope)*.12;
      const activity=voiceWorkPhase(observedBooth,workPhase,requests.size>0);
      const gesture=replyGesture(now-lastDot<1300?replyWords:'',activity);
      const acknowledgedSpeech=now-lastUser<750;
      return {
        phase:speaking?'speaking':requests.size?'working':acknowledgedSpeech?'hearing':'listening',
        gesture,
        emotion:now-emotionAt<3600?emotion:'neutral',
        level:speaking?Math.min(.7,Math.max(voiceEnvelope,.10)):0,
        audibleOutput,
        duckMusic:audibleOutput&&now-lastAudible<280,
        workPhase:activity,
        feedback
      };
    }
  };
}
