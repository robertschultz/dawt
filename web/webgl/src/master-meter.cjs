const {randomUUID}=require('node:crypto');
const {constants,createWriteStream,openSync}=require('node:fs');
const {isAbsolute}=require('node:path');

const WINDOW_SECONDS=.05;
const MAX_FILE_BYTES=128*1024*1024;
const CLOCK_DRIFT_MS=100;
const MAX_PACKET_GAP_MS=150;
const FULL_SCALE=32768;

function dbfs(power) {
  return Number((10*Math.log10(Math.max(1e-12,power))).toFixed(2));
}

// PCM stays at the relay. Consumers receive only statistics over full windows.
function createMasterMeter(onWindow) {
  const meterId=randomUUID();
  let emit=onWindow;
  let previous=null;
  let segment=0;
  let segmentStartReason;
  let seenFrames=0;
  let routeFloor=-Infinity;
  let window=null;

  return function meter(packet,context) {
    if(!emit)return;
    const {rate,frames,capture,revision,wall,mono,route,routeNumber}=context;
    const sequence=packet.readUInt32LE(8);
    let boundary=null;
    if(!previous||previous.capture!==capture)boundary='source';
    else if(rate!==previous.rate)boundary='rate';
    else if(sequence!==((previous.sequence+1)>>>0))boundary='sequence';
    else if(mono<previous.mono||Math.abs((wall-previous.wall)-(mono-previous.mono))>CLOCK_DRIFT_MS)boundary='clock';
    else if(mono-previous.mono>MAX_PACKET_GAP_MS)boundary='receipt-gap';
    if(boundary){
      segment++;
      segmentStartReason=boundary;
      seenFrames=0;
      routeFloor=boundary==='source'?-Infinity:routeNumber;
      window=null;
    }
    previous={capture,rate,sequence,wall,mono};
    const routeProof=route&&route.number>routeFloor?route:null;
    const windowFrames=Math.round(rate*WINDOW_SECONDS);
    let offset=0;
    while(offset<frames){
      if(!window)window={firstFrame:seenFrames,firstSequence:sequence,firstPacketFrame:offset,
        firstReceivedAtMs:wall,firstReceiptMonotonicMs:mono,route:routeProof?.mode??'unknown',
        firstRouteReadbackMonotonicMs:routeProof?.readAt??null,
        frames:0,squares:0,peak:0,railSamples:0};
      if(window.route!==routeProof?.mode){
        window.route='unknown';
        window.firstRouteReadbackMonotonicMs=null;
      }
      const end=offset+Math.min(frames-offset,windowFrames-window.frames);
      for(let index=16+offset*4;index<16+end*4;index+=2){
        const magnitude=Math.abs(packet.readInt16LE(index));
        window.squares+=magnitude*magnitude;
        window.peak=Math.max(window.peak,magnitude);
        if(magnitude>=32767)window.railSamples++;
      }
      const added=end-offset;
      window.frames+=added;
      seenFrames+=added;
      offset=end;
      if(window.frames!==windowFrames)continue;
      const {firstFrame,firstSequence,firstPacketFrame,firstReceivedAtMs,firstReceiptMonotonicMs,
        firstRouteReadbackMonotonicMs,frames:measured,squares,peak,railSamples}=window;
      const row={schemaVersion:1,meterId,segment,...(firstFrame===0?{segmentStartReason}:{}),
        captureGeneration:capture.generation,captureRevision:revision,
        sampleRate:rate,firstFrame,frames:measured,firstSequence,lastSequence:sequence,firstPacketFrame,
        lastPacketFrameExclusive:end,firstReceivedAtMs,receivedAtMs:wall,firstReceiptMonotonicMs,
        receiptMonotonicMs:mono,route:window.route,firstRouteReadbackMonotonicMs,
        routeReadbackMonotonicMs:window.route==='unknown'?null:routeProof.readAt,
        rmsDbfs:dbfs(squares/(2*measured*FULL_SCALE*FULL_SCALE)),peakDbfs:dbfs((peak/FULL_SCALE)**2),railSamples};
      window=null;
      try{emit(row);}
      catch{emit=null;return;}
    }
  };
}

function openMasterMeterFile(path,{maxBytes=MAX_FILE_BYTES,onStop=console.warn}={}) {
  if(!isAbsolute(path))throw Error('Choose an absolute path for a new private master meter file.');
  const flags=constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW|constants.O_WRONLY;
  const fd=openSync(path,flags,0o600);
  const stream=createWriteStream(path,{fd,highWaterMark:32*1024});
  const closed=new Promise(resolve=>stream.once('close',resolve));
  let written=0;
  let active=true;
  function stop(message) {
    if(!active)return;
    active=false;
    stream.end();
    if(message)onStop(message);
  }
  stream.on('error',()=>stop('Stage master meter stopped because its local file could not be written.'));
  return {
    write(row){
      if(!active)return;
      const line=JSON.stringify(row)+'\n';
      const bytes=Buffer.byteLength(line);
      if(written+bytes>maxBytes)return stop('Stage master meter reached its local file limit.');
      written+=bytes;
      if(!stream.write(line))stop('Stage master meter stopped because its local file could not keep up.');
    },
    close(){stop();return closed;},
  };
}

module.exports={createMasterMeter,openMasterMeterFile};
