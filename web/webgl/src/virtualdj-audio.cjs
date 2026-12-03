const {randomBytes}=require('node:crypto');
const {createSocket}=require('node:dgram');
const {createMasterMeter}=require('./master-meter.cjs');

const AUDIO_PROTOCOL_HEADER='x-dawt-audio-protocol';
const AUDIO_PROTOCOL_VERSION='2';
const ROUTE_PORT=18777;
const PROBE_MS=350;
// The helper holds the native mute for 1600 ms from receipt. A shorter
// browser lease starting at probe dispatch leaves room for output buffering.
const PERMIT_MS=850;
const NATIVE_LEASE_MS=1600;
const AUDIO_TAIL_MS=100;
const PACKET_MAX_AGE_MS=350;
const ROUTE_STATUS_MAX_AGE_MS=900;
const TOKEN=/^[a-f0-9]{32}$/;
const LISTENER=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const REVOKE=Buffer.alloc(16);
REVOKE.write('CWR0');

function listenerRequest(query) {
  if(query.has('listener')||!query.has('routeListener'))return {status:426};
  const listener=query.get('routeListener');
  if(!LISTENER.test(listener)||query.getAll('routeListener').length!==1)return {status:400};
  const claim=query.get('claim');
  if((claim!==null&&claim!=='0'&&claim!=='1')||query.getAll('claim').length>1)return {status:400};
  return {listener,claim:claim==='1'};
}

function packetSource(generation,port) {
  if(!/^\d{1,5}$/.test(generation||'')||!/^\d{1,5}$/.test(port||'')
    ||Number(generation)>65535||Number(port)<1||Number(port)>65535)return null;
  return {generation:Number(generation),port:Number(port)};
}

const sameSource=(left,right)=>left?.generation===right?.generation&&left?.port===right?.port;

function createVirtualDJAudio(port,{input,clock=()=>performance.now(),wallClock=Date.now,
  repeat=setInterval,cancel=clearInterval,onMasterWindow}={}) {
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid VirtualDJ audio input port');
  input??=createSocket('udp4');
  const meter=onMasterWindow?createMasterMeter(onMasterWindow):null;
  let owner=null;
  let packets=[];
  let capture=null;
  let captureRevision=0;
  let lastPacket=-Infinity;
  let lastSignal=-Infinity;
  let previousPermitEnd=-Infinity;
  let physicalRoute=null;
  let statusReadback=null;
  let statusProbe=null;
  let probeNumber=0;
  let awaitingMute=null;
  let retryFence=null;

  function write(response,bytes) {
    if(response.writableNeedDrain||response.writableLength>=32_768)response.destroy();
    else response.write(bytes);
  }

  function abandonMute() {
    if(!awaitingMute)return;
    const {capture,number,replyBy}=awaitingMute;
    retryFence={capture,number,replyBy};
    awaitingMute=null;
  }

  function revoke(now,through=Infinity) {
    packets=[];
    if(awaitingMute&&awaitingMute.number<=through)abandonMute();
    if(!owner)return;
    const notify=owner.permitEnd>now;
    owner.permitEnd=-Infinity;
    if(!awaitingMute)owner.nextProbe=now;
    if(notify)write(owner.response,REVOKE);
  }

  function captureWasReplaced() {
    return capture&&physicalRoute&&physicalRoute.number>capture.observedAfter
      &&!sameSource(capture,physicalRoute.source);
  }

  function witness(mode,source,probe,now,readOnly=false) {
    if(physicalRoute&&probe.number<physicalRoute.number)return;
    physicalRoute={mode,source,number:probe.number,readAt:now,expires:now+ROUTE_STATUS_MAX_AGE_MS};
    // A mute acknowledgement can confirm a permit but cannot refresh independent meter evidence.
    if(readOnly)statusReadback=physicalRoute;
    else if(statusReadback?.mode!==mode||!sameSource(statusReadback.source,source))statusReadback=null;
    if(owner?.permitEnd>now&&probe.number>owner.permitNumber&&(mode==='device'||!sameSource(source,capture)))
      revoke(now,probe.number);
  }

  function confirm(packet,now) {
    const [magic,action,token,...fields]=packet.toString('ascii').split(' ');
    if(magic!=='DAWT2'||!TOKEN.test(token||''))return;
    if(action==='route'){
      const [mode,generation,port]=fields;
      const source=packetSource(generation,port);
      if(fields.length!==3||!source||!['device','browser'].includes(mode)
        ||token!==statusProbe?.token||now>=statusProbe.expires)return;
      witness(mode,source,statusProbe,now,true);
      statusProbe=null;
      return;
    }
    const [generation,port]=fields;
    const source=packetSource(generation,port);
    if(action!=='muted'||fields.length!==2||!source)return;
    const current=owner;
    const probe=awaitingMute;
    if(!current||probe?.owner!==current||token!==probe.token||capture!==probe.capture
      ||!sameSource(source,capture)||now>=probe.replyBy||probe.expires<=current.permitEnd
      ||now-lastPacket>=PACKET_MAX_AGE_MS)return;
    if(physicalRoute?.number>probe.number&&(physicalRoute.mode==='device'
      ||!sameSource(physicalRoute.source,capture)))return;
    awaitingMute=null;
    if(now>=current.permitEnd)packets=[];
    current.permitEnd=probe.expires;
    current.permitNumber=probe.number;
    previousPermitEnd=probe.expires;
    witness('browser',capture,probe,now);
    const permit=Buffer.alloc(16);
    permit.write('CWR2');
    permit.writeUInt16LE(capture.generation,4);
    permit.writeUInt16LE(captureRevision,6);
    permit.writeDoubleLE(probe.wallExpires,8);
    write(current.response,permit);
  }

  function probe(now) {
    if(awaitingMute&&now>=awaitingMute.replyBy)abandonMute();
    if(!owner||awaitingMute||now<owner.nextProbe||now<owner.handoffAt
      ||now-lastPacket>=PACKET_MAX_AGE_MS||captureWasReplaced())return;
    if(retryFence){
      // The helper may have muted even though its acknowledgement was lost.
      // Wait for that possible lease to end and a new device readback. A
      // same-capture retry needs an explicit claim after the failed attempt.
      if(now<retryFence.replyBy+NATIVE_LEASE_MS||physicalRoute?.mode!=='device'
        ||physicalRoute.expires<=now||physicalRoute.number<=retryFence.number
        ||!sameSource(physicalRoute.source,capture)
        ||(sameSource(retryFence.capture,capture)&&owner.claimNumber<=retryFence.number))return;
      retryFence=null;
    }
    const token=randomBytes(16).toString('hex');
    const sentAt=wallClock();
    awaitingMute={owner,token,capture,expires:now+PERMIT_MS,replyBy:now+PROBE_MS,
      wallExpires:sentAt+PERMIT_MS,number:++probeNumber};
    owner.nextProbe=now+PROBE_MS;
    input.send(`DAWT2 mute ${token} ${sentAt} ${capture.generation} ${capture.port}`,ROUTE_PORT,'127.0.0.1',()=>{});
  }

  function meterRoute(now) {
    const route=statusReadback;
    if(!route||route.expires<=now||route.number<=capture.observedAfter||!sameSource(capture,route.source))return null;
    const muteUnresolved=retryFence&&(now<retryFence.replyBy+NATIVE_LEASE_MS||route.number<=retryFence.number);
    if(route.mode==='device'&&(owner||awaitingMute||muteUnresolved))return null;
    return route;
  }

  input.on('error',error=>console.error('DOT_AUDIO_RELAY',error.message));
  input.on('message',(packet,peer)=>{
    if(peer.address!=='127.0.0.1')return;
    const now=clock();
    if(peer.port===ROUTE_PORT){
      confirm(packet,now);
      return;
    }
    if(packet.length<20||packet.toString('ascii',0,4)!=='CWPC')return;
    const rate=packet.readUInt32LE(4),frames=packet.readUInt16LE(14);
    if(rate<32000||rate>96000||frames<1||frames>240||packet.length!==16+4*frames)return;
    const source={generation:packet.readUInt16LE(12),port:peer.port};
    if(!sameSource(source,capture)){
      capture={...source,observedAfter:probeNumber};
      captureRevision=(captureRevision+1)&0xffff;
      lastSignal=-Infinity;
      revoke(now);
    }
    lastPacket=now;
    if(now-lastSignal>150){
      for(let offset=16;offset<packet.length;offset+=2){
        if(Math.abs(packet.readInt16LE(offset))>128){lastSignal=now;break;}
      }
    }
    if(meter)meter(packet,{rate,frames,capture,revision:captureRevision,wall:wallClock(),mono:now,
      route:meterRoute(now),routeNumber:probeNumber});
    if(owner&&now<owner.permitEnd&&packets.length<32)packets.push(packet);
    probe(now);
  });
  input.bind(port,'127.0.0.1');

  const routeTimer=repeat(()=>{
    const now=clock();
    const token=randomBytes(16).toString('hex');
    statusProbe={token,expires:now+PROBE_MS,number:++probeNumber};
    input.send(`DAWT2 status ${token}`,ROUTE_PORT,'127.0.0.1',()=>{});
    probe(now);
  },PROBE_MS).unref();
  const publishTimer=repeat(()=>{
    if(!packets.length)return;
    const batch=Buffer.concat(packets);
    packets=[];
    if(owner&&clock()<owner.permitEnd)write(owner.response,batch);
  },20).unref();

  return {
    close(){
      cancel(routeTimer);
      cancel(publishTimer);
      owner?.response.destroy();
      input.close();
    },
    listen(response,headers,query=new URLSearchParams()) {
      const request=listenerRequest(query);
      if(request.status)return response.writeHead(request.status,headers).end();
      if(owner&&owner.id!==request.listener&&!request.claim)return response.writeHead(409,headers).end();
      const previous=owner;
      abandonMute();
      owner={id:request.listener,response,nextProbe:-Infinity,permitEnd:-Infinity,permitNumber:-Infinity,
        claimNumber:request.claim?++probeNumber:-Infinity,handoffAt:previousPermitEnd+AUDIO_TAIL_MS};
      packets=[];
      previous?.response.destroy();
      response.writeHead(200,{...headers,'content-type':'application/octet-stream',
        [AUDIO_PROTOCOL_HEADER]:AUDIO_PROTOCOL_VERSION});
      response.flushHeaders();
      response.on('close',()=>{
        if(owner?.response===response){
          abandonMute();
          owner=null;
          packets=[];
          // The helper returns to device output when its own lease expires.
        }
      });
      probe(clock());
    },
    status:()=>{
      const now=clock();
      const current=physicalRoute?.expires>now&&(!capture||sameSource(capture,physicalRoute.source)||captureWasReplaced());
      const mode=current?physicalRoute.mode:'unknown';
      return {capture:now-lastPacket<1600,signal:now-lastSignal<1600,
        browserOutput:Boolean(owner),browserReady:Boolean(owner&&owner.permitEnd>now),
        routeReady:mode!=='unknown',physicalRoute:mode,deviceMuted:mode==='unknown'?null:mode==='browser'};
    },
  };
}

module.exports={createVirtualDJAudio,listenerRequest,AUDIO_PROTOCOL_HEADER,AUDIO_PROTOCOL_VERSION};
