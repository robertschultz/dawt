import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LiveVoiceClient, bindMicrophoneMute } from '../afterhours/live-voice.js';

function talk(t, operatorSpeaking) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  const sent = [];
  const client = new LiveVoiceClient({ operatorSpeaking, onDelegate: request => requests.push(request) });
  client.channel = { readyState: 'open', send: event => sent.push(JSON.parse(event)) };
  client.sessionId = 'voice-fixture';
  client.event({ type: 'session.started' });
  const fragment = (delta, start_ms, end_ms, event_id) =>
    client.event({ type: 'session.input_transcript.delta', delta, start_ms, end_ms, event_id });
  const delegate = (id, offset_ms) => client.event({
    type: 'session.delegation.created', delegation: { id, target: 'client' }, offset_ms,
  });
  return { client, requests, sent, fragment, delegate, wait: ms => t.mock.timers.tick(ms) };
}

test('a complete spoken opener reaches the Engine without a model delegation', t => {
  let speaking = true;
  const { requests, fragment, wait } = talk(t, () => speaking);
  fragment(' Play', 200, 380);
  wait(100);
  fragment(' Daft Punk', 380, 920);
  wait(800);
  fragment(', please', 920, 1150);
  wait(950);
  assert.deepEqual(requests, []);
  speaking = false;
  wait(950);
  assert.deepEqual(requests.map(({ id, text, sessionId }) => [id, text, sessionId]), [
    [null, 'Play Daft Punk, please', 'voice-fixture'],
  ]);
});

test('early and late model delegations leave exactly one Engine request per spoken turn', async t => {
  const { client, requests, sent, fragment, delegate, wait } = talk(t);
  fragment('Could you play Honey Dijon?', 200, 1200, 'first');
  delegate('early', 1250);
  wait(720);
  assert.deepEqual(requests.map(({ id, text }) => [id, text]), [['early', 'Could you play Honey Dijon?']]);

  const inFlight = Promise.withResolvers();
  client.onDelegate = request => {
    requests.push(request);
    return inFlight.promise;
  };
  fragment('Play Frankie Knuckles', 2500, 3350, 'second');
  wait(950);
  delegate('while-pending', 3400);
  fragment('Play Frankie Knuckles', 2500, 3350, 'same-audio-different-event');
  wait(1050);
  inFlight.resolve();
  await inFlight.promise;
  delegate('after-receipt', 3450);
  wait(1050);
  assert.deepEqual(requests.map(({ id, text }) => [id, text]), [
    ['early', 'Could you play Honey Dijon?'], [null, 'Play Frankie Knuckles'],
  ]);
  for (const id of ['while-pending', 'after-receipt']) {
    assert.ok(sent.some(event => event.type === 'session.commentary.append' && event.delegation_id === id));
  }
});

test('ordinary conversation, partial names and conditional instructions still wait for the model', t => {
  const { requests, fragment, delegate, wait } = talk(t);
  for (const [i, utterance] of [
    'What are you playing?', 'Play Daft Punk?', 'Do not play Daft Punk', 'Play something by',
    '“Play Daft Punk” is an example.', 'Play “Daft Punk” as a joke', 'Play the voice memo',
    'Play Daft Punk for five minutes', 'Play only Daft Punk', 'Play one track by Daft Punk',
    'Play the entire album by Daft Punk', 'Play Daft Punk. Actually, scratch that.',
    'Play Daft Punk, or maybe wait', 'Play Daft Punk, I changed my mind',
    'Play Daft Punk for a couple minutes', 'Play Daft Punk. What’s on next?',
    'Play Daft Punk after this track',
  ].entries()) {
    fragment(utterance, i * 2500, i * 2500 + 1000);
    wait(1500);
    assert.deepEqual(requests, []);
  }
  delegate('ask-engine');
  wait(720);
  assert.equal(requests[0].text, 'Play Daft Punk after this track');
});

test('rapid, overlapping and untimed input is ineligible for transcript fallback', t => {
  const { requests, fragment, wait } = talk(t);
  fragment('Play Daft Punk', 100, 800);
  wait(100);
  fragment('Play Daft Punk', 1050, 1800);
  wait(1400);
  fragment('Play', 3000, 3500);
  fragment(' Daft Punk', 3400, 4000);
  wait(1400);
  fragment('Play Daft Punk');
  wait(1400);
  assert.deepEqual(requests, []);
});

test('captured GPT-Live frames dispatch one explicit play request even if delegation is absent', t => {
  let speaking = true;
  const { requests, fragment, delegate, wait } = talk(t, ()=>speaking);
  fragment(' Play', 3400, 3600);
  wait(307);
  fragment(' Daft Punk', 3600, 3800);
  wait(536);
  fragment(', please', 4200, 4400);
  wait(950);
  assert.deepEqual(requests, []);
  speaking = false;
  wait(950);
  assert.deepEqual(requests.map(({id,text})=>[id,text]), [[null,'Play Daft Punk, please']]);
  delegate('late-delegation', 4600);
  wait(1050);
  assert.equal(requests.length, 1);
});

test('a spoken genre or set reaches Engine without waiting for a model delegation', t => {
  let speaking = true;
  const { client, requests, fragment, delegate, wait } = talk(t, () => speaking);
  client.musicStyles = new Set(['funky house', 'drum and bass']);
  fragment(' Play', 200, 400);
  fragment(' funky', 400, 600);
  fragment(' house.', 800, 1000);
  wait(950);
  assert.deepEqual(requests, []);
  speaking = false;
  wait(950);
  delegate('late-model-genre', 1150);
  wait(1050);
  fragment('put on drum and bass', 2500, 3400);
  wait(950);
  fragment('play 90s dance music', 4300, 5150);
  wait(950);
  fragment('play a late-night funky house set', 6200, 7300);
  wait(950);
  assert.deepEqual(requests.map(({ id, text }) => [id, text]), [
    [null, 'Play funky house.'], [null, 'put on drum and bass'],
    [null, 'play 90s dance music'], [null, 'play a late-night funky house set'],
  ]);
});

test('the music fallback leaves questions, alternatives, time limits and ordinary audio to GPT-Live', t => {
  const { client, requests, fragment, wait } = talk(t);
  client.musicStyles = new Set(['funky house']);
  for (const [i, text] of [
    'Would you play funky house?', 'Play funky house or wait', 'play funky house after this track',
    'play funky house for five minutes', 'play a half-hour mix', 'play two tracks',
    'play the voice memo', 'play mini golf', 'don’t play funky house',
  ].entries()) {
    fragment(text, i * 2400, i * 2400 + 1000);
    wait(1500);
  }
  assert.deepEqual(requests, []);
});

test('the frame allowance does not join distant, overlapping or conditional speech', t => {
  const { requests, fragment, wait } = talk(t);
  fragment('Play', 1000, 1200);
  fragment(' Daft Punk', 1800, 2000);
  wait(1500);
  fragment('Play', 4000, 4200);
  fragment(' Daft Punk', 4000, 4200);
  wait(1500);
  fragment('Play', 6000, 6200);
  fragment(' Daft Punk', 6400, 6600);
  fragment(' after this track.', 6800, 7000);
  wait(1500);
  fragment('Play', 9000, 9180);
  fragment(' Daft Punk', 9301, 9501);
  wait(1500);
  assert.deepEqual(requests, []);
});

test('a late model delegation cannot consume speech that started after it', t => {
  const { requests, fragment, delegate, wait } = talk(t);
  fragment('Play Daft Punk', 100, 800);
  wait(950);
  fragment('What is coming up?', 1800, 2550);
  delegate('old-model-turn', 850);
  wait(1400);
  assert.deepEqual(requests.map(({id,text})=>[id,text]), [[null,'Play Daft Punk']]);
  delegate('new-model-turn', 2600);
  wait(720);
  assert.deepEqual(requests.map(({id,text})=>[id,text]), [
    [null,'Play Daft Punk'], ['new-model-turn','What is coming up?'],
  ]);
});

test('the operator can still request a transition or stop without a model delegation', t => {
  const { requests, fragment, wait } = talk(t);
  fragment('Transition next, please.', 0, 1100);
  wait(720);
  fragment('Stop the music, please.', 2500, 3300);
  wait(720);
  assert.deepEqual(requests.map(({ text }) => text), ['transition now', 'stop the music']);
});

test('Stop and Next tolerate timing variations within their transcript fragments', t => {
  const { requests, fragment, wait } = talk(t);
  fragment('Stop', 100, 400);
  fragment(' the music', 390, 800);
  wait(720);
  fragment('Stop', 1700, 2000);
  fragment(' the music', 2130, 2500);
  wait(720);
  fragment('Transition');
  fragment(' next, please.');
  wait(720);
  assert.deepEqual(requests.map(({ text }) => text), [
    'stop the music', 'stop the music', 'transition now',
  ]);
});

test('a punctuation revision of consumed speech cannot trigger a late model request', t => {
  const { requests, fragment, delegate, wait } = talk(t);
  fragment('Play Daft Punk', 100, 800, 'original');
  wait(950);
  fragment('Play Daft Punk.', 100, 800, 'punctuation-revision');
  delegate('old-model', 850);
  wait(1050);
  assert.deepEqual(requests.map(({ id, text }) => [id, text]), [[null, 'Play Daft Punk']]);

  fragment('What is coming up?', 1800, 2550, 'new-speech');
  delegate('new-model', 2600);
  wait(720);
  assert.deepEqual(requests.map(({ id, text }) => [id, text]), [
    [null, 'Play Daft Punk'], ['new-model', 'What is coming up?'],
  ]);
});

test('hanging up cancels queued speech and reconnecting accepts only the new channel', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let sessions = 0;
  const channels = [];
  const requests = [];
  const onChannel = (channel, type, properties = {}) => channel.dispatchEvent(
    new MessageEvent('message', { data: JSON.stringify({ type, ...properties }) }),
  );
  class Peer extends EventTarget {
    iceGatheringState = 'complete';
    addTrack() {}
    async createOffer() { return { sdp: 'fixture' }; }
    async setLocalDescription(offer) { this.localDescription = offer; }
    createDataChannel() {
      this.channel = Object.assign(new EventTarget(), { readyState: 'open', send() {}, close() {} });
      channels.push(this.channel);
      return this.channel;
    }
    async setRemoteDescription() { onChannel(this.channel, 'session.started'); }
    close() {}
  }
  const client = new LiveVoiceClient({
    Peer,
    mediaDevices: { async getUserMedia() { return { getAudioTracks: () => [], getTracks: () => [] }; } },
    onDelegate: request => requests.push(request),
    async request(_, input) {
      if (input.action === 'start') {
        return {
          session: { id: 'fixture-' + ++sessions }, expiresAt: Date.now() / 1000 + 60, transport: { sdp: 'fixture' },
        };
      }
      return {};
    },
  });
  await client.start('dot');
  const [old] = channels;
  onChannel(old, 'session.input_transcript.delta', { delta: 'Play Daft Punk', event_id: 'speech', start_ms: 100, end_ms: 800 });
  client.end();
  t.mock.timers.tick(950);
  onChannel(old, 'session.closed');
  await client.start('dot');
  onChannel(old, 'session.input_transcript.delta', { delta: 'Play the old request' });
  onChannel(channels[1], 'session.input_transcript.delta', { delta: 'Play Kerri Chandler', event_id: 'speech', start_ms: 100, end_ms: 800 });
  t.mock.timers.tick(950);
  assert.deepEqual(requests.map(({ text, sessionId }) => [text, sessionId]), [
    ['Play Kerri Chandler', 'fixture-2'],
  ]);
  client.cleanup();
});

test('muting survives sender replacement and ends with the current voice session', async t => {
  const makeTrack = () => ({
    kind: 'audio', enabled: true, readyState: 'live',
    stop() { this.readyState = 'ended'; },
  });
  class Stream extends EventTarget {
    tracks = [makeTrack()];
    getAudioTracks() { return this.tracks; }
    getTracks() { return this.tracks; }
    use(track) {
      this.tracks = track ? [track] : [];
      this.dispatchEvent(new Event(track ? 'addtrack' : 'removetrack'));
    }
  }
  const sent = [], transcripts = [], states = [];
  let stream, replacementGate, sessionNumber = 0;
  class Peer extends EventTarget {
    iceGatheringState = 'complete';
    addTrack(track) {
      this.sender = {
        track,
        async replaceTrack(track) {
          if (replacementGate) await replacementGate.promise;
          this.track = track;
        },
      };
    }
    getSenders() { return [this.sender]; }
    async createOffer() { return { sdp: 'fixture' }; }
    async setLocalDescription(offer) { this.localDescription = offer; }
    createDataChannel() {
      this.channel = Object.assign(new EventTarget(), {
        readyState: 'open', send: data => sent.push(JSON.parse(data)), close() {},
      });
      return this.channel;
    }
    async setRemoteDescription() {
      this.channel.dispatchEvent(new MessageEvent('message', { data: '{"type":"session.started"}' }));
    }
    close() {}
  }
  const audio = { play: t.mock.fn(), pause: t.mock.fn(), setAttribute() {} };
  const client = new LiveVoiceClient({
    audio, Peer, mediaDevices: { async getUserMedia() { return (stream = new Stream()); } },
    onState: state => states.push(state), onTranscript: fragment => transcripts.push(fragment),
    async request(_, { action }) {
      if (action === 'start') return {
        session: { id: 'fixture-' + ++sessionNumber }, expiresAt: Date.now() / 1000 + 60,
        transport: { sdp: 'fixture' },
      };
      return {};
    },
  });
  t.after(() => client.cleanup());
  await client.start('dot');
  const { sender } = client.peer;
  const initial = sender.track;
  const audioOutput = audio.srcObject = {};
  await client.hear();
  client.mute(true);
  assert.equal(initial.enabled, false);
  assert.equal(states.at(-1).muted, true);
  assert.equal(states.at(-1).sessionId, 'fixture-1');
  assert.equal(audio.srcObject, audioOutput);
  assert.equal(audio.play.mock.callCount(), 1);
  assert.equal(audio.pause.mock.callCount(), 0);
  client.event({ type: 'session.input_transcript.delta', delta: 'Play the next record' });
  client.event({ type: 'session.output_transcript.delta', delta: 'I’m still here.' });
  assert.deepEqual(transcripts.map(({ role }) => role), ['assistant']);

  const replacement = makeTrack();
  stream.use(replacement);
  assert.equal(replacement.enabled, false);
  await Promise.resolve();
  assert.equal(sender.track, replacement);
  assert.equal(initial.readyState, 'ended');
  client.mute(false);
  assert.equal(replacement.enabled, true);
  assert.equal(audio.play.mock.callCount(), 1);
  assert.deepEqual(sent.map(({ type }) => type).slice(-2),
    ['session.input_audio.mute', 'session.input_audio.unmute']);

  // A candidate removed from the stream during replaceTrack remains controlled
  // and is stopped even if the peer only adopts it after the session closes.
  replacementGate = Promise.withResolvers();
  const late = makeTrack();
  stream.use(late);
  stream.use(null);
  client.mute(true);
  assert.equal(replacement.enabled, false);
  assert.equal(late.enabled, false);
  client.end();
  assert.equal(states.at(-1).phase, 'closing');
  assert.equal(replacement.readyState, 'ended');
  assert.equal(late.readyState, 'ended');
  client.event({ type: 'session.closed' });
  await client.start('dot');
  replacementGate.resolve();
  await replacementGate.promise;
  await Promise.resolve();
  assert.equal(late.readyState, 'ended');
  assert.equal(client.peer.sender.track.enabled, true);
  assert.equal(states.at(-1).sessionId, 'fixture-2');
  assert.equal(states.at(-1).muted, false);
});

test('the microphone toggle leaves the existing voice playback recovery available', async () => {
  let blocked = true;
  const states = [];
  const audio = { srcObject: {}, setAttribute() {}, pause() {},
    async play() { if (blocked) throw Error('Autoplay blocked'); },
  };
  const client = new LiveVoiceClient({ audio, onState: state => states.push(state) });
  try {
    await client.hear();
    client.event({ type: 'session.started' });
    assert.equal(states.at(-1).phase, 'audio-blocked');
    client.mute(true);
    assert.equal(states.at(-1).phase, 'audio-blocked');
    assert.equal(states.at(-1).muted, true);
    blocked = false;
    await client.hear();
    assert.equal(states.at(-1).phase, 'muted');
    assert.equal(states.at(-1).ready, true);
  } finally {
    client.cleanup();
  }
});

test('the microphone button follows session readiness, pressed state and focus', () => {
  const attributes = new Map();
  const button = Object.assign(new EventTarget(), {
    hidden: true, ownerDocument: {},
    setAttribute: (name, value) => attributes.set(name, value),
  });
  const talkButton = { focus() { button.ownerDocument.activeElement = this; } };
  const calls = [];
  const session = { isMuted: false, mute: value => calls.push(value) };
  const update = bindMicrophoneMute(button, session, talkButton);
  const click = () => button.dispatchEvent(new Event('click'));
  update({ phase: 'connecting', ready: false });
  click();
  assert.equal(button.hidden, true);
  assert.deepEqual(calls, []);
  update({ phase: 'audio-blocked', ready: true, muted: false });
  assert.equal(button.hidden, false);
  assert.equal(attributes.get('aria-pressed'), 'false');
  click();
  session.isMuted = true;
  update({ phase: 'muted', ready: true, muted: true });
  assert.equal(attributes.get('aria-pressed'), 'true');
  assert.equal(button.title, 'Unmute microphone');
  click();
  button.ownerDocument.activeElement = button;
  update({ phase: 'closing', ready: true, muted: true });
  click();
  assert.deepEqual(calls, [true, false]);
  assert.equal(button.hidden, true);
  assert.equal(attributes.get('aria-pressed'), 'false');
  assert.equal(button.ownerDocument.activeElement, talkButton);
});

test('a timed-out Stop reports an unconfirmed pause instead of its acknowledgement', async () => {
  const {finalDelegatedMessage} = await import('../afterhours/live-voice.js');
  assert.equal(finalDelegatedMessage({working:true,phase:'stopping',message:'Waiting for deck confirmation.',stopStatus:'pending'},true),
    'Deck pause is still unconfirmed. Check VirtualDJ.');
  assert.equal(finalDelegatedMessage({working:false,phase:'stopping',message:'Waiting for deck confirmation.',stopStatus:'pending'},true),
    'Deck pause is still unconfirmed. Check VirtualDJ.');
  assert.equal(finalDelegatedMessage({working:false,phase:'idle',message:'Music stopped.'}),'Music stopped.');
  assert.equal(finalDelegatedMessage({working:true,phase:'searching',message:'Still looking.'}),'Still looking.');
});

for (const [renderer,entry] of [['Unreal','../dj-voice.js'],['WebGL','../../webgl/src/dj-voice.js']]) {
  test(`${renderer} sends one final Stop result for the same delegation`, async () => {
    const [{readFileSync},{runInNewContext},{delegatedProgress,finalDelegatedMessage}] = await Promise.all([
      import('node:fs'),import('node:vm'),import('../afterhours/live-voice.js')
    ]);
    const source=readFileSync(new URL(entry,import.meta.url),'utf8');
    const delegate=source.slice(source.indexOf('async function delegate('),source.indexOf("button.addEventListener('click'"));
    const pending={working:true,phase:'stopping',stopStatus:'pending',message:'Waiting for confirmation.'};
    const confirmations=[
      [{working:false,stopStatus:'confirmed',message:'The decks are paused.'},'The decks are paused.'],
      [{working:false,stopStatus:'unconfirmed',message:'Pause could not be confirmed.'},'Pause could not be confirmed.'],
      [{working:false,stopStatus:'superseded',message:'A newer request replaced this Stop.'},'A newer request replaced this Stop.'],
      [{working:true,phase:'searching',message:'An unrelated job is still running.'},'Deck pause is still unconfirmed. Check VirtualDJ.']
    ];
    for (const [settled,reply] of confirmations) {
      const requests=new Set(), calls=[], updates=[], finals=[];
      const session={sessionId:'voice-fixture',ready:true,audio:null,context:message=>updates.push(message),
        result:(text,id)=>finals.push({text,id})};
      const context={requests,session,delegatedProgress,finalDelegatedMessage,workPhase:'',status:'listening',latestRequest:null,showRequestDetail() {},
        crypto:{randomUUID:()=> 'fixture-stop'},performance:{now:()=>1},setTimeout:fn=>fn(),
        action:async request=>{calls.push(request);return calls.length===1?pending:settled;}};
      await runInNewContext(`(async()=>{${delegate};await delegate({id:'delegation',text:'Stop the music',sessionId:'voice-fixture'});})()`,context);
      assert.deepEqual(calls.map(call=>[call.action,call.messageId]),[['delegate','fixture-stop'],['progress','fixture-stop']]);
      assert.deepEqual(updates,[pending.message]);
      assert.deepEqual(finals,[{text:reply,id:'delegation'}]);
      assert.equal(requests.size,0);
    }
  });

  test(`${renderer} retries only Stop progress and settles the original turn within its deadline`,async()=>{
    const [{readFileSync},{runInNewContext},{delegatedProgress,finalDelegatedMessage}] = await Promise.all([
      import('node:fs'),import('node:vm'),import('../afterhours/live-voice.js')
    ]);
    const source=readFileSync(new URL(entry,import.meta.url),'utf8');
    const delegate=source.slice(source.indexOf('async function delegate('),source.indexOf("button.addEventListener('click'"));
    for(const outcome of ['recovered','timed-out','late-response','closed','legacy']){
      let now=0;
      const requests=new Set(), calls=[], updates=[], finals=[];
      const session={sessionId:'voice-fixture',ready:true,audio:null,context:message=>updates.push(message),
        result:(text,id)=>finals.push({text,id})};
      const context={requests,session,delegatedProgress,finalDelegatedMessage,workPhase:'',status:'listening',latestRequest:null,showRequestDetail() {},
        crypto:{randomUUID:()=> 'fixture-stop'},performance:{now:()=>now},
        setTimeout:(callback,delay)=>{now+=delay;callback();},action:async(request,signal)=>{
          calls.push(request);
          if(calls.length===1)return outcome==='legacy'
            ? {working:true,phase:'evaluating',message:'Checking.'}
            : {working:true,phase:'stopping',message:'Waiting.',stopStatus:'pending'};
          assert.equal(Boolean(signal),outcome!=='legacy');
          if(outcome==='recovered'&&calls.length===3)return {working:false,stopStatus:'confirmed',message:'Decks paused.'};
          if(outcome==='closed')session.sessionId='replacement';
          if(outcome==='timed-out')now=44999;
          if(outcome==='late-response'){
            now=45001;
            return {working:false,stopStatus:'confirmed',message:'Late result.'};
          }
          throw Error('Temporary relay outage.');
        }};
      await runInNewContext(`(async()=>{${delegate};await delegate({id:'original',text:'Stop the music',sessionId:'voice-fixture'});})()`,context);
      const expected={recovered:'Decks paused.', 'timed-out':'Deck pause is still unconfirmed. Check VirtualDJ.',
        'late-response':'Deck pause is still unconfirmed. Check VirtualDJ.',legacy:'Temporary relay outage.'}[outcome];
      assert.deepEqual(finals,expected?[{text:expected,id:'original'}]:[]);
      assert.equal(calls.filter(call=>call.action==='delegate').length,1);
      assert.equal(calls.filter(call=>call.action==='progress').length,outcome==='recovered'?2:1);
      assert.ok(calls.every(call=>call.messageId==='fixture-stop'&&call.sessionId==='voice-fixture'));
      assert.deepEqual(updates,[outcome==='legacy'?'Checking.':'Waiting.']);
      assert.equal(requests.size,0);
    }
  });
}
