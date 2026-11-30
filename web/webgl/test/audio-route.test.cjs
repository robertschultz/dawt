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

function fixture() {
  const input=Object.assign(new EventEmitter(),{bind(){},close(){}});
  const probes=[],statusProbes=[],timers=new Map();
  let now=0,sequence=0;
  input.send=(message,port,host)=>{
    assert.equal(port,18777);
    assert.equal(host,'127.0.0.1');
    const [,action,token,sentAt,generation,sender]=message.split(' ');
    assert.match(token,/^[a-f0-9]{32}$/);
    if(action==='status')statusProbes.push(token);
    else probes.push({token,sentAt:Number(sentAt),generation:Number(generation),sender:Number(sender)});
  };
  const relay=createVirtualDJAudio(8176,{input,clock:()=>now,wallClock:()=>origin+now,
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
  function pcm(generation=1,port=4444){
    const packet=Buffer.alloc(20);
    packet.write('CWPC');
    packet.writeUInt32LE(48_000,4);
    packet.writeUInt32LE(sequence++,8);
    packet.writeUInt16LE(generation,12);
    packet.writeUInt16LE(1,14);
    packet.writeInt16LE(1024,16);
    input.emit('message',packet,{address:'127.0.0.1',port});
  }
  return {relay,connect,reply,ack,status,pcm,probes,now:set=>{now=set;},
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
