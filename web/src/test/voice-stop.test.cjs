const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const { Readable } = require('node:stream');
const { beforeEach, test } = require('node:test');

const token = 'offline-fixture-token';
const id = 'fixture-stop-new';
const olderId = 'fixture-stop-old';
const pending = 'Waiting for deck confirmation.';
const commands = [];
let agent;
let exact;
let adapter;
let booth;

const originalRequest = http.request;
try {
  http.request = (options, callback) => {
    const outgoing = new EventEmitter();
    outgoing.end = () => queueMicrotask(() => {
      const url = new URL(options.path, 'http://127.0.0.1');
      const wanted = url.searchParams.get('voiceStopRequestId');
      commands.push({path:url.pathname, wanted, token:options.headers['X-DJ-Token']});
      let payload;
      if (url.pathname === '/api/config') payload = {service:'hyphy-engine-music', token};
      else if (url.pathname === '/api/control-state') payload = booth;
      else if (url.pathname === '/api/set-session') payload = {id:'fixture-engine',phase:'stopped'};
      else if (url.pathname === '/api/dj-agent' && options.headers['X-DJ-Token'] === token) {
        payload = wanted && exact ? {...agent, voiceStopRequest:exact[wanted]??null} : agent;
      } else throw Error(`Unexpected fixture route ${options.path}.`);
      const response = Readable.from([Buffer.from(JSON.stringify(payload))]);
      response.statusCode = 200;
      callback(response);
    });
    return outgoing;
  };
  adapter = require('../hyphy-engine.cjs');
} finally {
  http.request = originalRequest;
}

beforeEach(() => {
  commands.length = 0;
  agent = {status:'idle', message:'Conversation ended.', messages:[{id:id+'-reply',text:pending}]};
  exact = undefined;
  booth = {};
});

const delegate = {action:'delegate',text:'Stop the music',messageId:id,sessionId:'fixture-talk-session'};
const progress = {action:'progress',messageId:id,sessionId:'fixture-talk-session'};

for (const [status,message] of [['confirmed','Music stopped. The decks are paused.'],
  ['unconfirmed','Stop was sent, but the deck pause could not be confirmed.']]) {
  test(`Talk waits for the exact Stop request and reports ${status}`, async () => {
    agent.voiceStopRequest = {id,status:'pending',message:pending,current:true};
    assert.deepEqual(await adapter.voice(delegate), {message:pending,working:true,phase:'stopping',freshStart:false,stopStatus:'pending'});
    exact = {[id]:agent.voiceStopRequest};
    assert.equal((await adapter.voice(progress)).working,true);
    exact[id] = {id,status,message,current:true};
    agent.evaluating = true;
    const settled = await adapter.voice(progress);
    assert.deepEqual(settled,{message,working:false,phase:'idle',freshStart:false,stopStatus:status});
    assert.deepEqual(commands.filter(call=>call.path==='/api/dj-agent'),[
      {path:'/api/dj-agent',wanted:null,token},
      {path:'/api/dj-agent',wanted:id,token},
      {path:'/api/dj-agent',wanted:id,token}
    ]);
  });
}

test('a replaced request receives its own superseded result', async () => {
  agent.voiceStopRequest = {id,status:'pending',message:pending,current:true};
  exact = {[olderId]:{id:olderId,status:'superseded',message:'A newer playback request replaced this Stop.',current:false}};
  const replaced = await adapter.voice({...progress,messageId:olderId});
  assert.equal(replaced.working,false);
  assert.match(replaced.message,/newer playback request/);
  assert.equal(commands.at(-1).wanted,olderId);
});

test('older unscoped Engine replies and different request identities keep the normal fallback', async () => {
  for (const stop of [undefined,{id:olderId,status:'confirmed',message:'Unrelated request.',current:true}]) {
    agent.voiceStopRequest = stop;
    assert.deepEqual(await adapter.voice(delegate),{message:pending,working:false,phase:'idle',freshStart:false});
  }
  agent = {status:'ready',copilotControl:{id,status:'pending',message:'Checking transition.'}};
  assert.deepEqual(await adapter.voice(progress),{message:'Checking transition.',working:true,phase:'ready',freshStart:false});
});

test('Activity uses only the current Stop outcome and never sends request details', async () => {
  const {resolveActivity} = await import('../dj-activity.js');
  const frame = {playing:false,mixing:false,transportPaused:true};
  const state = {phase:'mixing',search:{status:'searching',term:'Earlier crate scan'}};
  for (const [status,title] of [['pending','Stopping playback'],['unconfirmed','Pause unconfirmed'],['confirmed','Playback paused']]) {
    agent.voiceStopRequest = {id,status,message:'opaque internal text',current:true,digest:'private digest',before:{deck:3}};
    const projected = await adapter.getActivity();
    assert.deepEqual(Object.keys(projected.voiceStop).sort(),['message','status']);
    assert.equal(projected.voiceStop.status,status);
    assert.doesNotMatch(JSON.stringify(projected.voiceStop),/fixture-stop-new|opaque internal text|private digest|before/);
    const observedState = status==='confirmed'?{phase:'stopped'}:state;
    const item = resolveActivity({isNative:true,state:observedState,agent:projected,frame});
    assert.equal(item.title,title);
    assert.equal(item.detail,projected.voiceStop.message);
    assert.equal(item.busy,status==='pending');
    if(status==='confirmed'){
      const resumed = resolveActivity({isNative:true,state:{phase:'playing'},agent:projected,frame:{playing:true}});
      assert.notEqual(resumed.title,'Playback paused');
    }
  }
  agent.voiceStopRequest = {id,status:'superseded',message:'Old scope.',current:false};
  assert.equal((await adapter.getActivity()).voiceStop,null);
});

test('the native pause flag includes both spare decks without projecting their metadata', async () => {
  for (const [decks,expected] of [
    [[false,false,false,false],true],[[false,false,true,false],false],
    [[false,false,null,false],false],[[false],false],[[],false]
  ]) {
    booth.telemetry = {sampledAt:42,decks:decks.map((playing,index)=>({playing,title:`Deck ${index+1}`}))};
    const state = await adapter.getState();
    assert.equal(state.telemetry.allDecksPaused,expected);
    assert.equal(state.telemetry.decks.length,Math.min(2,decks.length));
    assert.equal(state.telemetry.sampledAt,42);
  }
});
