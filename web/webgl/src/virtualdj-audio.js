export function createVirtualDJOutput() {
  const audio=document.createElement('audio');
  let context, analyser, samples, connecting, controller;
  let processor, listener;
  let wantsAudio=false, elsewhere=false, outdatedRelay=false;
  let permitExpires=0, permitSerial=0;
  let permitClock=null;
  let lastPacket=0, lastSignal=0;
  let underruns=0, lastUnderrun=0;
  audio.autoplay=true;
  audio.playsInline=true;
  audio.muted=true;

  function streamTime(anchor) {
    const elapsed=performance.now()-anchor.mono;
    const wall=Date.now(), projected=anchor.wall+elapsed;
    return elapsed>=0&&Math.abs(wall-projected)<=100?Math.max(wall,projected):null;
  }
  function renderFrame() {
    return Math.floor(context.currentTime*context.sampleRate);
  }

  async function receive(signal,claim,clock) {
    const query=new URLSearchParams({routeListener:listener,claim:claim?'1':'0'});
    const response=await fetch(`/dj-audio?${query}`,{signal,cache:'no-store'});
    if(signal.aborted){await response.body?.cancel();return;}
    if(response.status===409){
      elsewhere=true;
      audio.muted=true;
      return;
    }
    if(response.status===426||response.ok&&response.headers.get('x-dawt-audio-protocol')!=='2'){
      outdatedRelay=true;
      await response.body?.cancel();
      return;
    }
    if(!response.ok||!response.body)throw new Error('VirtualDJ audio relay unavailable');
    const reader=response.body.getReader();
    let pending=new Uint8Array();
    let generation, sequence, permittedGeneration, permittedRevision;
    try {
      while(!signal.aborted){
        const {done,value}=await reader.read();
        if(done||signal.aborted)break;
        const now=streamTime(clock);
        if(now===null)throw new Error('VirtualDJ audio route clock changed');
        let bytes=value;
        if(pending.length){
          bytes=new Uint8Array(pending.length+value.length);
          bytes.set(pending);
          bytes.set(value,pending.length);
        }
        const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
        let offset=0;
        while(offset+16<=data.byteLength){
          const tag=data.getUint32(offset);
          if(tag===0x43575230){
            generation=sequence=permittedGeneration=permittedRevision=undefined;
            permitExpires=lastPacket=lastSignal=0;
            audio.muted=true;
            processor.port.postMessage({revoke:true});
            offset+=16;
            continue;
          }
          if(tag===0x43575232){
            const next=data.getUint16(offset+4,true), expires=data.getFloat64(offset+8,true);
            const revision=data.getUint16(offset+6,true);
            const remaining=expires-now;
            if(remaining>0&&remaining<=900&&expires>permitExpires){
              if(permittedGeneration!==next||permittedRevision!==revision)generation=sequence=undefined;
              permittedGeneration=next;
              permittedRevision=revision;
              permitExpires=expires;
              processor.port.postMessage({permit:true,generation:next,revision,expires,serial:++permitSerial,
                frameDeadline:renderFrame()+Math.floor(remaining/1000*context.sampleRate)});
              audio.muted=false;
            }
            offset+=16;
            continue;
          }
          const rate=data.getUint32(offset+4,true), seq=data.getUint32(offset+8,true);
          const stream=data.getUint16(offset+12,true), frames=data.getUint16(offset+14,true);
          if(tag!==0x43575043||rate<32000||rate>96000||frames<1||frames>240)
            throw new Error('Invalid VirtualDJ audio packet');
          const end=offset+16+4*frames;
          if(end>data.byteLength)break;
          if(stream===permittedGeneration&&now<permitExpires&&(stream!==generation||((seq-sequence)|0)>0)){
            generation=stream;
            sequence=seq;
            const pcm=new Int16Array(frames*2);
            let signalPeak=0;
            for(let i=0;i<pcm.length;i++){
              pcm[i]=data.getInt16(offset+16+2*i,true);
              signalPeak=Math.max(signalPeak,Math.abs(pcm[i]));
            }
            lastPacket=performance.now();
            if(signalPeak>128)lastSignal=lastPacket;
            processor.port.postMessage({pcm,rate,generation},[pcm.buffer]);
          }
          offset=end;
        }
        pending=bytes.slice(offset);
      }
    } finally {
      void reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
  }
  function flushStream() {
    lastPacket=lastSignal=0;
    permitExpires=0;
    permitClock=null;
    audio.muted=true;
    processor?.port.postMessage({reset:true});
  }
  function connect(claim) {
    controller?.abort();
    const request=controller=new AbortController();
    flushStream();
    const clock=permitClock={wall:Date.now(),mono:performance.now()};
    processor.port.postMessage({anchor:true,wall:clock.wall,frame:renderFrame()});
    void receive(request.signal,claim,clock).catch(()=>{}).finally(()=>{
      if(controller!==request||request.signal.aborted)return;
      flushStream();
      if(wantsAudio&&!elsewhere&&!outdatedRelay)setTimeout(()=>{
        if(controller===request&&wantsAudio)connect(false);
      },750);
    });
  }
  function outputStateChanged() {
    if(context?.state!=='running'||audio.paused){
      controller?.abort();
      controller=null;
      flushStream();
    }else if(wantsAudio&&!connecting&&!controller&&!elsewhere&&!outdatedRelay){
      connect(false);
    }
  }
  function start({claim=false}={}) {
    if(connecting)return connecting;
    if(wantsAudio&&!elsewhere&&!outdatedRelay&&context?.state==='running'&&!audio.paused){
      if(claim&&audio.muted)connect(true);
      return Promise.resolve(true);
    }
    if(!window.AudioContext)return Promise.resolve(false);
    wantsAudio=true;
    elsewhere=false;
    outdatedRelay=false;
    listener ||= crypto.randomUUID();
    context ||= new AudioContext();
    const resumed=context.resume();
    connecting=(async()=>{
      try {
        if(!analyser){
          await context.audioWorklet.addModule('/dj-audio-worklet.js');
          processor=new AudioWorkletNode(context,'virtualdj-output',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
          processor.port.onmessage=({data})=>{
            if(data.type==='underrun'){
              underruns++;
              lastUnderrun=performance.now();
            }
            if(data.type==='route-lost'&&permitExpires&&data.serial===permitSerial){
              permitExpires=0;
              audio.muted=true;
            }
          };
          const destination=context.createMediaStreamDestination();
          analyser=context.createAnalyser();
          analyser.fftSize=1024;
          samples=new Float32Array(analyser.fftSize);
          processor.connect(analyser).connect(destination);
          audio.srcObject=destination.stream;
          window.addEventListener('pagehide',stop);
          context.addEventListener('statechange',outputStateChanged);
          audio.addEventListener('pause',outputStateChanged);
          audio.addEventListener('playing',outputStateChanged);
        }
        await resumed;
        await audio.play();
        if(wantsAudio&&context.state==='running'&&!audio.paused)connect(claim);
        return true;
      }catch {wantsAudio=false;await resumed.catch(()=>{});return false;}
    })().finally(()=>{connecting=null;});
    return connecting;
  }
  function stop() {
    wantsAudio=false;
    elsewhere=false;
    controller?.abort();
    controller=null;
    flushStream();
    audio.muted=true;
  }
  return {audio,start,stop,elsewhere:()=>elsewhere,relayOutdated:()=>outdatedRelay,
    ready:()=>{
      const now=permitClock&&streamTime(permitClock);
      return context?.state==='running'&&!audio.paused&&now!==null&&now<permitExpires;
    },
    capture:()=>performance.now()-lastPacket<1200&&lastPacket>0,
    signal:()=>performance.now()-lastSignal<1200&&lastSignal>0,
    diagnostics:()=>{
      const now=performance.now();
      return {packetAgeMs:lastPacket?Math.round(now-lastPacket):null,underruns,
        lastUnderrunAgeMs:lastUnderrun?Math.round(now-lastUnderrun):null};
    },
    level:()=>{
      if(!analyser||context.state!=='running')return 0;
      analyser.getFloatTimeDomainData(samples);
      return Math.min(1,Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length)*5);
    }
  };
}
