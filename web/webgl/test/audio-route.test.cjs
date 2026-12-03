const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {test}=require('node:test');
const {createVirtualDJAudio,AUDIO_PROTOCOL_HEADER}=require('../src/virtualdj-audio.cjs');

const first='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const second='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const origin=1_700_000_000_000;

class Response extends EventEmitter {
  chunks=[];
  writeHead(status,headers){this.status=status;this.headers=headers;return this;}
  flushHeaders(){}
  write(chunk){this.chunks.push(chunk);}
  end(){this.destroy();}
  destroy(){this.closed=true;this.emit('close');}
  tags(){return this.chunks.map(chunk=>chunk.toString('ascii',0,4));}
}

function fixture(onMasterWindow) {
  const input=Object.assign(new EventEmitter(),{bind(){},close(){}});
  const probes=[],statusProbes=[],timers=new Map();
  let now=0,wallOffset=0,sequence=0;
  input.send=(message,port,host)=>{
    assert.equal(port,18777);
    assert.equal(host,'127.0.0.1');
    const [,action,token,sentAt,generation,sender]=message.split(' ');
    assert.match(token,/^[a-f0-9]{32}$/);
    if(action==='status')statusProbes.push(token);
    else probes.push({token,sentAt:Number(sentAt),generation:Number(generation),sender:Number(sender)});
  };
  const relay=createVirtualDJAudio(8176,{input,clock:()=>now,wallClock:()=>origin+now+wallOffset,onMasterWindow,
    repeat(tick,ms){timers.set(ms,tick);return {unref(){}};},cancel(){}});
  function connect(query=`routeListener=${first}`){
    const response=new Response();
    relay.listen(response,{},new URLSearchParams(query));
    return response;
  }
  const route={address:'127.0.0.1',port:18777};
  const reply=(data,peer=route)=>input.emit('message',Buffer.from(data),peer);
  const ack=(probe,generation=probe.generation,sender=probe.sender,peer=route)=>
    reply(`DAWT2 muted ${probe.token} ${generation} ${sender}`,peer);
  const status=(mode,generation=1,port=4444)=>reply(`DAWT2 route ${statusProbes.at(-1)} ${mode} ${generation} ${port}`);
  function pcm(generation=1,port=4444,{rate=48_000,frames=1,seq=sequence,left=1024,right=0}={}){
    sequence=(seq+1)>>>0;
    const packet=Buffer.alloc(16+frames*4);
    packet.write('CWPC');
    packet.writeUInt32LE(rate,4);
    packet.writeUInt32LE(seq,8);
    packet.writeUInt16LE(generation,12);
    packet.writeUInt16LE(frames,14);
    for(let offset=16;offset<packet.length;offset+=4){
      packet.writeInt16LE(left,offset);
      packet.writeInt16LE(right,offset+2);
    }
    input.emit('message',packet,{address:'127.0.0.1',port});
  }
  return {relay,connect,reply,ack,status,pcm,probes,statusProbes,now:set=>{now=set;},wall:set=>{wallOffset=set;},
    flush:()=>timers.get(20)(),renew:()=>timers.get(350)()};
}

test('a PCM-only or stale legacy helper leaves the device route alone and never reaches the browser',()=>{
  const {connect,reply,pcm,relay,renew,now,flush,probes}=fixture();
  const owner=connect();
  assert.equal(owner.headers[AUDIO_PROTOCOL_HEADER],'2');
  pcm();
  reply('DAWT browser audio ready');
  flush();
  now(400);
  renew();
  pcm();
  flush();
  assert.deepEqual(owner.tags(),[]);
  assert.equal(relay.status().capture,true);
  assert.equal(relay.status().browserReady,false);
  assert.equal(relay.status().deviceMuted,null);
  assert.equal(probes.length,1);
  assert.equal(connect('').status,426);
  assert.equal(connect(`listener=${second}&claim=1`).status,426);
  assert.equal(connect(`routeListener=${second}&routeListener=${first}`).status,400);
});

test('a helper restart with the same generation needs a new challenge for its new PCM source',()=>{
  const {connect,ack,pcm,probes,now,flush,relay,renew,status}=fixture();
  const owner=connect();
  pcm();
  now(100);
  ack({...probes[0],token:'0'.repeat(32)});
  ack(probes[0],1,4444,{address:'127.0.0.2',port:18777});
  flush();
  assert.deepEqual(owner.tags(),[]);
  ack(probes[0]);
  pcm();
  flush();
  assert.deepEqual(owner.tags(),['CWR2','CWPC']);
  assert.equal(owner.chunks[0].readDoubleLE(8),origin+850);
  now(350);
  pcm();
  now(400);
  pcm(1,4555);
  ack(probes[1]);
  flush();
  assert.deepEqual(owner.tags(),['CWR2','CWPC','CWR0']);
  assert.equal(relay.status().physicalRoute,'unknown');
  assert.equal(relay.status().browserReady,false);
  assert.equal(probes.length,2);
  now(2299);
  pcm(1,4555);
  assert.equal(probes.length,2);
  now(2300);
  renew();
  status('device',1,4555);
  pcm(1,4555);
  assert.equal(probes[2].sender,4555);
  now(2420);
  ack(probes[2]);
  pcm(1,4555);
  flush();
  assert.deepEqual(owner.tags(),['CWR2','CWPC','CWR0','CWR2','CWPC']);
  assert.notEqual(owner.chunks[0].readUInt16LE(6),owner.chunks[3].readUInt16LE(6));
  now(2450);
  renew();
  status('device',1,4555);
  pcm(1,4555);
  flush();
  assert.equal(relay.status().deviceMuted,false);
  assert.equal(owner.tags().at(-1),'CWR0');
});

test('an automatic second browser cannot steal playback and a manual claim waits for the old route',()=>{
  const {connect,ack,pcm,probes,now,flush,renew,status,relay}=fixture();
  const owner=connect();
  pcm();
  now(100);
  ack(probes[0]);
  pcm();
  flush();
  now(350);
  pcm();
  assert.equal(connect(`routeListener=${second}&claim=0`).status,409);
  const replacement=connect(`routeListener=${second}&claim=1`);
  assert.equal(owner.closed,true);
  ack(probes[1]);
  now(2299);
  pcm();
  assert.equal(probes.length,2);
  assert.deepEqual(replacement.tags(),[]);
  now(2300);
  renew();
  status('device');
  pcm();
  assert.equal(probes.length,3);
  ack(probes[2]);
  pcm();
  flush();
  assert.deepEqual(replacement.tags(),['CWR2','CWPC']);
  replacement.destroy();
  now(4100);
  renew();
  status('device');
  assert.equal(relay.status().browserOutput,false);
  assert.equal(relay.status().deviceMuted,false);
});

test('an expired challenge or a newer different-helper status cannot open the old capture',()=>{
  const {connect,ack,pcm,probes,now,flush,renew,status}=fixture();
  const owner=connect();
  pcm();
  now(350);
  ack(probes[0]);
  pcm();
  now(400);
  renew();
  status('device',2,4555);
  ack(probes[0]);
  pcm();
  flush();
  assert.deepEqual(owner.tags(),[]);
  pcm(2,4555);
  assert.equal(probes.length,1);
  now(1950);
  pcm(2,4555);
  assert.equal(probes.length,1);
  renew();
  status('device',2,4555);
  pcm(2,4555);
  ack(probes[1]);
  pcm(2,4555);
  flush();
  assert.deepEqual(owner.tags(),['CWR2','CWPC']);
});

for(const firstAck of [false,true]){
  test(`${firstAck?'renewal':'initial'} acknowledgement loss lets the native lease expire without a mute loop`,()=>{
    const {connect,ack,pcm,probes,now,flush,renew,status,relay}=fixture();
    const owner=connect(`routeListener=${first}&claim=1`);
    pcm();
    if(firstAck){
      now(120);
      ack(probes[0]);
      pcm();
      flush();
      assert.deepEqual(owner.tags(),['CWR2','CWPC']);
    }
    let afterBrowserLease;
    for(let time=140;time<=6000;time+=20){
      now(time);
      pcm();
      if(time%100===0){
        renew();
        const lastMute=probes.at(-1).sentAt-origin;
        status(time<lastMute+1600?'browser':'device');
      }
      flush();
      if(time===900)afterBrowserLease=owner.chunks.length;
    }
    assert.equal(probes.length,firstAck?2:1);
    assert.ok(probes.at(-1).sentAt-origin+1600<6000);
    assert.equal(owner.chunks.length,afterBrowserLease);
    assert.equal(relay.status().deviceMuted,false);
    assert.equal(relay.status().browserReady,false);
    const received=owner.chunks.length;
    owner.destroy();
    const automatic=connect(`routeListener=${first}&claim=0`);
    now(6200);
    renew();
    status('device');
    pcm();
    flush();
    assert.equal(probes.length,firstAck?2:1);
    assert.equal(owner.chunks.length,received);
    assert.deepEqual(automatic.tags(),[]);
    // The listener retains ownership without renewing native mute. A new
    // deliberate claim can recover after the fresh device readback.
    const manual=connect(`routeListener=${first}&claim=1`);
    pcm();
    assert.equal(probes.length,firstAck?3:2);
    ack(probes.at(-1));
    pcm();
    flush();
    assert.deepEqual(manual.tags(),['CWR2','CWPC']);
  });
}

function meterFixture() {
  const rows=[];
  const capture=fixture(row=>rows.push(row));
  function window(start,{generation=1,port=4444,...signal}={}){
    for(let n=0;n<10;n++){
      capture.now(start+n*5);
      capture.pcm(generation,port,{frames:240,...signal});
    }
  }
  return {...capture,rows,window};
}

test('passive metering measures exact silent, stereo and rail windows and only reads route status',()=>{
  const {rows,window,relay,renew,status,probes,statusProbes,now}=meterFixture();
  window(0,{left:0,right:0});
  assert.equal(rows[0].route,'unknown');
  assert.deepEqual([rows[0].rmsDbfs,rows[0].peakDbfs,rows[0].railSamples],[-120,-120,0]);
  assert.equal(rows[0].firstReceivedAtMs,origin);
  assert.equal(rows[0].receivedAtMs,origin+45);
  now(49);
  renew();
  status('device');
  window(50,{left:8192,right:8192});
  assert.deepEqual([rows[1].rmsDbfs,rows[1].peakDbfs],[-12.04,-12.04]);
  assert.equal(rows[1].firstFrame,2400);
  assert.equal(rows[1].frames,2400);
  assert.equal(rows[1].route,'device');
  assert.equal(rows[1].routeReadbackMonotonicMs,49);
  window(100,{left:-32767,right:32767});
  assert.equal(rows[2].railSamples,4800);
  assert.equal(typeof rows[2].meterId,'string');
  assert.equal(rows[0].meterId,rows[2].meterId);
  assert.equal(rows[2].captureGeneration,1);
  assert.equal(rows[2].receiptMonotonicMs,145);
  assert.equal(rows.some(row=>Object.values(row).some(value=>Array.isArray(value)||Buffer.isBuffer(value))),false);
  assert.equal(relay.status().browserOutput,false);
  assert.equal(relay.status().deviceMuted,false);
  assert.equal(statusProbes.length,1);
  assert.deepEqual(probes,[]);
});

test('capture replacement and old-helper route replies cannot bridge master-meter signals',()=>{
  const {rows,window,pcm,now,renew,status,relay,probes}=meterFixture();
  window(0);
  now(50);
  renew();
  status('device');
  window(55);
  assert.equal(rows[1].route,'device');
  now(110);
  pcm(1,4555,{frames:240,left:0});
  renew();
  status('device',1,4444);
  assert.equal(relay.status().physicalRoute,'device'); // Device witness is for the old helper.
  window(115,{port:4555,left:0});
  assert.equal(rows[2].route,'unknown');
  assert.equal(rows[2].firstFrame,0);
  assert.equal(rows[2].captureGeneration,rows[1].captureGeneration);
  assert.notEqual(rows[2].captureRevision,rows[1].captureRevision);
  assert.notEqual(rows[2].segment,rows[1].segment);
  now(170);
  renew();
  status('device',1,4555);
  window(175,{port:4555});
  window(225,{port:4555});
  assert.equal(rows.at(-1).route,'device');
  assert.deepEqual(probes,[]);
});

test('sequence wrap is continuous, but gaps, sample-rate changes and clock jumps discard partial windows',()=>{
  const {rows,pcm,now,wall}=meterFixture();
  pcm(1,4444,{frames:240,seq:0xffffffff-4,left:8192,right:8192});
  for(let n=1;n<10;n++){
    now(n*5);
    pcm(1,4444,{frames:240,left:8192,right:8192});
  }
  assert.equal(rows[0].lastSequence,4);
  assert.equal(rows[0].firstFrame,0);
  now(55);
  pcm(1,4444,{frames:240,left:8192,right:8192});
  now(60);
  pcm(1,4444,{frames:240,seq:7,left:0});
  for(let n=1;n<10;n++){
    now(60+n*5);
    pcm(1,4444,{frames:240,left:0});
  }
  assert.equal(rows[1].firstSequence,7);
  assert.equal(rows[1].segment,rows[0].segment+1);
  assert.equal(rows[1].firstFrame,0);
  assert.equal(rows[1].rmsDbfs,-120);
  now(110);
  pcm(1,4444,{frames:240,left:8192,right:8192});
  for(let n=0;n<19;n++){
    now(116+n*5);
    pcm(1,4444,{rate:44_100,frames:240,left:0});
  }
  assert.equal(rows[2].sampleRate,44_100);
  assert.equal(rows[2].frames,2205);
  assert.equal(rows[2].rmsDbfs,-120);
  assert.equal(rows[2].lastPacketFrameExclusive,45);
  assert.equal(rows[3].firstSequence,rows[2].lastSequence);
  assert.equal(rows[3].firstPacketFrame,45);
  wall(-800);
  for(let n=0;n<10;n++){
    now(225+n*5);
    pcm(1,4444,{rate:44_100,frames:240,left:8192,right:8192});
  }
  assert.equal(rows[4].segment,rows[3].segment+1);
  assert.equal(rows[4].firstFrame,0);
  assert.equal(rows[4].rmsDbfs,-12.04);
});

test('meter windows never claim or release an existing browser route',()=>{
  const {rows,window,connect,ack,now,renew,status,probes,relay,flush}=meterFixture();
  const owner=connect();
  window(0);
  now(50);
  ack(probes[0]);
  window(55);
  flush();
  assert.deepEqual(owner.tags(),['CWR2','CWPC']);
  assert.equal(rows[1].route,'unknown'); // The mute acknowledgement is not a read-only witness.
  now(110);
  renew();
  status('browser');
  window(115);
  flush();
  assert.equal(rows[2].route,'browser');
  assert.equal(relay.status().browserReady,true);
  assert.equal(relay.status().deviceMuted,true);
  assert.deepEqual(owner.tags(),['CWR2','CWPC','CWPC']);
  assert.equal(probes.length,1);
});

test('browser permit renewals preserve a same-source status witness without extending it',()=>{
  const {rows,window,connect,ack,now,renew,status,probes,relay,pcm}=meterFixture();
  const owner=connect();
  window(0);
  now(49);
  ack(probes[0]);
  window(50);
  assert.equal(rows.at(-1).route,'unknown');

  now(99);
  renew();
  status('browser');
  for(let start=100;start<=300;start+=50)window(start);
  for(let n=0;n<10;n++){
    now(350+n*5);
    if(n===4)ack(probes[1]);
    pcm(1,4444,{frames:240});
  }
  assert.equal(rows.at(-1).route,'browser');
  window(400);
  assert.equal(rows.at(-1).route,'browser');
  assert.equal(rows.at(-1).firstRouteReadbackMonotonicMs,99);
  assert.equal(rows.at(-1).routeReadbackMonotonicMs,99);

  for(let start=450;start<=700;start+=50)window(start);
  now(746);
  ack(probes[2]);
  for(let start=750;start<=950;start+=50)window(start);
  assert.equal(rows.at(-1).routeReadbackMonotonicMs,99);
  window(1000);
  assert.equal(rows.at(-1).route,'unknown');
  assert.equal(relay.status().browserReady,true);
  assert.deepEqual(owner.tags(),['CWR2','CWR2','CWR2']);

  now(1049);
  renew();
  status('browser');
  window(1050);
  assert.equal(rows.at(-1).route,'browser');
  assert.equal(rows.at(-1).routeReadbackMonotonicMs,1049);
  now(1099);
  renew();
  status('device');
  window(1100);
  assert.equal(rows.at(-1).route,'unknown');
  assert.equal(relay.status().physicalRoute,'device');
  assert.equal(relay.status().browserReady,false);
  assert.equal(owner.tags().at(-1),'CWR0');
});

test('browser route evidence cannot follow a permit onto a replacement capture',()=>{
  const {rows,window,connect,ack,now,renew,status,probes}=meterFixture();
  connect();
  window(0);
  now(49);
  ack(probes[0]);
  now(99);
  renew();
  status('browser');
  window(100);
  assert.equal(rows.at(-1).route,'browser');

  window(150,{port:4555});
  assert.equal(rows.at(-1).route,'unknown');
  assert.notEqual(rows.at(-1).captureRevision,rows.at(-2).captureRevision);
  now(199);
  renew();
  status('browser',1,4444);
  window(200,{port:4555});
  assert.equal(rows.at(-1).route,'unknown');
  now(249);
  renew();
  status('browser',1,4555);
  window(250,{port:4555});
  assert.equal(rows.at(-1).route,'browser');
  assert.equal(rows.at(-1).routeReadbackMonotonicMs,249);
});

test('contiguous sequences do not hide a receipt gap under a still-fresh device witness',()=>{
  const {rows,window,pcm,now,renew,status}=meterFixture();
  window(0);
  now(50);
  renew();
  status('device');
  for(const at of [55,60,65,70,75,595,600,605,610,615]){
    if(at===595){
      now(590);
      renew();
    }
    now(at);
    pcm(1,4444,{frames:240,left:8192,right:8192});
    if(at===595)status('device'); // Delayed response to a pre-boundary request.
  }
  assert.equal(rows.length,1);
  for(const at of [620,625,630,635,640]){
    now(at);
    pcm(1,4444,{frames:240,left:8192,right:8192});
  }
  assert.equal(rows.length,2);
  const resumed=rows[1];
  assert.equal(resumed.segment,rows[0].segment+1);
  assert.equal(resumed.segmentStartReason,'receipt-gap');
  assert.equal(resumed.firstFrame,0);
  assert.equal(resumed.firstReceiptMonotonicMs,595);
  assert.equal(resumed.rmsDbfs,-12.04);
  assert.equal(resumed.route,'unknown');
  window(645);
  assert.equal(rows[2].segment,resumed.segment);
  assert.equal(rows[2].route,'unknown');
  now(695);
  renew();
  status('device');
  window(700);
  assert.equal(rows[3].segment,resumed.segment);
  assert.equal(rows[3].route,'device');
});
