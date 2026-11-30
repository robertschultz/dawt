import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function worklet() {
  let Output;
  let now=10_000, frame=0;
  class AudioWorkletProcessor {
    messages = [];
    port = { postMessage: value => this.messages.push(value.type) };
  }
  const script = readFileSync(new URL('../src/virtualdj-worklet.js', import.meta.url), 'utf8');
  runInNewContext(script, { AudioWorkletProcessor, sampleRate: 48_000,
    Date:{now:()=>now}, get currentFrame(){return frame;}, registerProcessor(name, Constructor) {
    assert.equal(name, 'virtualdj-output');
    Output = Constructor;
  } });
  const output=new Output();
  output.setClockAnchor=()=>output.port.onmessage({data:{anchor:true,wall:now,frame}});
  output.setClockAnchor();
  output.grant=(generation=1,remaining=850)=>output.port.onmessage({
    data:{permit:true,expires:now+remaining,generation,frameDeadline:frame+Math.floor(remaining*48)},
  });
  output.elapse=(ms,sampleFrames=0)=>{now+=ms;frame+=sampleFrames;};
  return output;
}
function browserAudio(protocol, status=200) {
  let now=1000, monotonic=1000, ready, legacyClosed=false;
  const requests=[], messages=[];
  const signals=[];
  let context,workletPort;
  const audio={paused:true,currentTime:0,play(){this.paused=false;return Promise.resolve();},addEventListener(){}};
  const reader={read:()=>new Promise(resolve=>{ready=resolve;}),cancel:async()=>{},releaseLock(){}};
  const body={getReader:()=>reader,cancel:async()=>{legacyClosed=true;}};
  class AudioContext {
    state='running';
    sampleRate=48_000;
    constructor(){context=this;}
    get currentTime(){return (monotonic-1000)/1000;}
    audioWorklet={addModule:async()=>{}};
    resume(){return Promise.resolve();}
    createMediaStreamDestination(){return {stream:{}};}
    createAnalyser(){return {connect(){}};}
    addEventListener(type,handler){if(type==='statechange')this.stateChanged=handler;}
  }
  class AudioWorkletNode {
    port=workletPort={postMessage:message=>messages.push(message)};
    connect(node){return node;}
  }
  const code=readFileSync(new URL('../src/virtualdj-audio.js',import.meta.url),'utf8').replace('export function','function');
  const createOutput=runInNewContext(`${code}\ncreateVirtualDJOutput`,{
    document:{createElement:()=>audio},window:{AudioContext,addEventListener(){}},
    crypto:{randomUUID:()=> 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'},Date:{now:()=>now},
    AudioContext,AudioWorkletNode,URLSearchParams,AbortController,performance:{now:()=>monotonic},
    fetch:async (url,{signal})=>{
      requests.push(new URL(url,'http://fixture').searchParams);
      signals.push(signal);
      return {status,ok:status===200,headers:{get:()=>protocol},body};
    },setTimeout,
  });
  return {output:createOutput(),requests,messages,signals,legacyClosed:()=>legacyClosed,
    changeContextState:state=>{context.state=state;context.stateChanged();},
    receiveWorkletMessage:data=>workletPort.onmessage({data}),
    now:(wall,mono=wall)=>{now=wall;monotonic=mono;},async send(bytes){
      ready({value:new Uint8Array(bytes),done:false});
      await new Promise(setImmediate);
    }};
}

function frame(tag,generation=8,expires=1850,revision=1) {
  if(tag==='CWPC'){
    const pcm=Buffer.alloc(20);
    pcm.write(tag);
    pcm.writeUInt32LE(48_000,4);
    pcm.writeUInt16LE(generation,12);
    pcm.writeUInt16LE(1,14);
    pcm.writeInt16LE(8192,16);
    return pcm;
  }
  const permit=Buffer.alloc(16);
  permit.write(tag);
  permit.writeUInt16LE(generation,4);
  permit.writeUInt16LE(revision,6);
  permit.writeDoubleLE(expires,8);
  return permit;
}

test('a browser only posts PCM while the current permit is valid and resets on revoke',async()=>{
  const {output,requests,messages,now,send,receiveWorkletMessage}=browserAudio('2');
  assert.equal(await output.start({claim:true}),true);
  assert.equal(requests[0].get('claim'),'1');
  const pcm=frame('CWPC');
  await send(pcm);
  assert.equal(output.audio.muted,true);
  assert.ok(messages.every(message=>message.reset||message.anchor));
  const permit=frame('CWR2');
  await send(permit.subarray(0,7));
  assert.equal(output.audio.muted,true);
  await send(Buffer.concat([permit.subarray(7),pcm]));
  assert.equal(output.ready(),true);
  assert.equal(output.audio.muted,false);
  assert.equal(messages.at(-1).pcm[0],8192);
  const oldPermit=messages.at(-2).serial;
  await send(Buffer.concat([frame('CWR0'),pcm]));
  assert.equal(messages.at(-1).revoke,true);
  assert.equal(output.ready(),false);
  assert.equal(output.audio.muted,true);
  now(1100);
  await send(Buffer.concat([frame('CWR2',8,1900,2),pcm]));
  assert.equal(messages.at(-2).revision,2);
  assert.equal(messages.at(-1).pcm[0],8192);
  receiveWorkletMessage({type:'route-lost',serial:oldPermit});
  assert.equal(output.audio.muted,false);
  assert.equal(output.ready(),true);
  output.stop();
  assert.equal(output.audio.muted,true);
  assert.equal(messages.at(-1).reset,true);
});

test('an unavailable legacy relay never unmutes or claims the device route',async()=>{
  const {output,requests,messages,legacyClosed}=browserAudio(null);
  assert.equal(await output.start(),true);
  assert.equal(output.audio.muted,true);
  assert.equal(requests[0].get('claim'),'0');
  assert.equal(requests[0].has('listener'),false);
  assert.equal(legacyClosed(),true);
  assert.equal(output.ready(),false);
  assert.ok(messages.every(message=>message.reset||message.anchor));
  output.stop();
});

test('worklet drops buffered output on revoke and expires a permit when wall time or rendering advances',()=>{
  const output=worklet();
  const receive=()=>output.port.onmessage({
    data:{pcm:new Int16Array(8_000).fill(8192),rate:48_000,generation:1},
  });
  const render=()=>{
    const left=new Float32Array(128);
    output.process([],[[left,new Float32Array(128)]]);
    return left[0];
  };
  receive();
  assert.equal(render(),0);
  output.grant(1,120);
  receive();
  assert.equal(render(),.25);
  output.port.onmessage({data:{revoke:true}});
  receive();
  assert.equal(render(),0);
  output.grant(1,120);
  receive();
  assert.equal(render(),.25);
  output.elapse(200);
  assert.equal(render(),0);
  assert.deepEqual(output.messages,['route-lost']);
  output.grant(1);
  receive();
  assert.equal(render(),.25);
  output.elapse(0,48_000);
  assert.equal(render(),0);
});

test('the browser drops a first delayed permit after a wall clock correction',async()=>{
  const {output,messages,now,send}=browserAudio('2');
  await output.start();
  now(1600,2700);
  await send(frame('CWR2'));
  assert.equal(output.audio.muted,true);
  assert.equal(output.ready(),false);
  assert.ok(messages.every(message=>message.reset||message.anchor));
  output.stop();
});

test('the browser releases its mute lease while rendering is suspended',async()=>{
  const {output,requests,signals,changeContextState,messages}=browserAudio('2');
  await output.start({claim:true});
  assert.equal(requests[0].get('claim'),'1');
  changeContextState('suspended');
  assert.equal(signals[0].aborted,true);
  assert.equal(output.audio.muted,true);
  assert.equal(messages.at(-1).reset,true);
  changeContextState('running');
  assert.equal(requests.length,2);
  assert.equal(requests[1].get('claim'),'0');
  assert.equal(signals[1].aborted,false);
  output.stop();
});
