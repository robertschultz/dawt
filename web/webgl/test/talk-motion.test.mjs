import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpinMotion, createTalkMotion, dampAngle } from '../src/talk-motion.mjs';
import { bindDotVoice, voiceWorkPhase } from '../src/dj-voice.js';
import { LiveVoiceClient } from '../../src/afterhours/live-voice.js';

const frame = 1 / 60;
const perform = (motion, request, count) => {
  let pose;
  for (let n = 0; n < count; n++) pose = motion(frame, request);
  return { ...pose };
};

test('ambient microphone energy cannot animate a listening Dot', () => {
  const motion = createTalkMotion();
  const pose = perform(motion, { phase:'listening', gesture:'mix', level: 1, side:1 }, 60);
  assert.deepEqual(pose, { x:0, y:0, pitch:0, yaw:0, roll:0 });
});

test('a crate scan continues when Dot starts speaking about the same action', () => {
  const motion = createTalkMotion();
  const request = { phase:'working', gesture:'dig', level:0, side:-1 };
  const before = perform(motion, request, 114);
  const after = perform(motion, { ...request, phase:'speaking', level:.65 }, 30);
  assert(before.x < -.25 && before.yaw < -.35);
  assert(Math.abs(after.yaw - before.yaw) < .07);
  assert(after.y > before.y);
  const idle = perform(motion, { phase:null, gesture:'dig', level:1, side:-1 }, 72);
  assert(Math.abs(idle.x) < .001 && Math.abs(idle.y) < .001);
});

test('handoff motion shifts across the booth, and cueing leans toward one side', () => {
  const mix = createTalkMotion();
  const request = { phase:'working', gesture:'mix', side:1 };
  assert(perform(mix, request, 18).x < -.18);
  assert(perform(mix, request, 90).x > .25);
  const cue = perform(createTalkMotion(), { ...request, gesture:'prepare' }, 60);
  assert(cue.x > .16 && cue.pitch > .20 && cue.roll === 0);
});

test('smoothed rotation keeps moving forward through two full turns and the wrap', () => {
  let angle = 0;
  for (let step = 1; step <= 120; step++) {
    const next = dampAngle(angle, step / 120 * Math.PI * 4, frame);
    assert(next >= angle && next - angle < .11);
    angle = next;
  }
  assert(angle > 12);
  const wrapped = dampAngle(angle, 0, frame);
  assert(wrapped > angle && wrapped - angle < .11);
});

test('a double turn keeps its winding across a skipped frame and a backward beat correction', () => {
  const spin = createSpinMotion();
  let angle = spin(0, Math.PI * 1.5, frame, 4);
  assert(angle > 0);
  const beforeCorrection = angle;
  angle = spin(angle, Math.PI, frame, 4);
  assert(angle > beforeCorrection);

  for (let step = 0; step < 30; step++) {
    const next = spin(angle, Math.PI * 4, frame, 4);
    assert(next >= angle);
    angle = next;
  }
  assert(Math.abs(angle - Math.PI * 4) < .01);
  assert(Math.abs(spin(angle, 0, frame, null) - Math.PI * 4) < .01);
});

test('an active Stop does not borrow the background search or mixing phase', () => {
  assert.equal(voiceWorkPhase({phase:'mixing', search:{status:'searching'}},'stopping',true),'stopping');
});


test('a set request shares silent progress and sends one final receipt', async t => {
  let now=0;
  let reads=0;
  let ready;
  let received;
  const messages=[];
  const listening=new Promise(resolve=>{ready=resolve;});
  const finalReceipt=new Promise(resolve=>{received=resolve;});
  const finished={message:'Opening track is playing.',working:false,freshStart:true};
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',(run,ms)=>{
    now+=ms;
    queueMicrotask(run);
  });
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    const {action}=JSON.parse(options.body);
    if(action==='status')return Response.json({configured:true,model:'gpt-live-1.1'});
    if(action==='delegate')return Response.json({message:'Checking the crate.',phase:'searching',working:true});
    assert.equal(action,'progress');
    return Response.json(++reads<20
      ? {message:'Checking the first track.',phase:'preparing',working:true,freshStart:reads>10}
      : finished);
  });
  t.mock.method(LiveVoiceClient.prototype,'start',async function(){
    this.ready=true;
    this.sessionId='test-voice';
    this.audio={srcObject:{},paused:false,muted:false};
    this.state('listening');
    ready(this);
  });
  t.mock.method(LiveVoiceClient.prototype,'send',event=>{
    messages.push(event);
    if(event.type==='session.commentary.append'&&event.delegation_id==='set-request')received();
    return true;
  });
  globalThis.addEventListener=()=>{};
  t.after(()=>{delete globalThis.addEventListener;});
  const button = new EventTarget();
  button.setAttribute=()=>{};
  bindDotVoice({button,mute:{addEventListener(){},setAttribute(){}},notice:{},label:{},hear:new EventTarget()});
  button.dispatchEvent(new Event('click'));
  const voice=await listening;
  voice.onDelegate({id:'set-request',text:'Put together a dance set.',sessionId:'test-voice'});
  await finalReceipt;
  assert.deepEqual(messages,[
    {type:'session.thinking.append',delegation_id:null,content:'Checking the crate.'},
    {type:'session.thinking.append',delegation_id:null,content:'Checking the first track.'},
    {type:'session.commentary.append',delegation_id:'set-request',content:finished.message}
  ]);
});

test('a blocked spoken request displays the same verified reason that Talk receives', async t => {
  const ready = Promise.withResolvers();
  const outcome = Promise.withResolvers();
  const message = 'VirtualDJ is playing under manual control. Pause playback before starting a new set.';
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    const {action}=JSON.parse(options.body);
    if(action==='status')return Response.json({configured:true,model:'gpt-live-1.1'});
    assert.equal(action,'delegate');
    return Response.json({message,working:false,blocked:true});
  });
  t.mock.method(LiveVoiceClient.prototype,'start',async function(){
    this.ready=true;
    this.sessionId='test-voice';
    this.state('listening','Microphone live');
    ready.resolve(this);
  });
  t.mock.method(LiveVoiceClient.prototype,'send',event=>outcome.resolve(event));
  globalThis.addEventListener=()=>{};
  t.after(()=>{delete globalThis.addEventListener;});
  const button = new EventTarget();
  const notice={},label={};
  button.setAttribute=()=>{};
  bindDotVoice({button,mute:{addEventListener(){},setAttribute(){}},notice,label,hear:new EventTarget()});
  button.dispatchEvent(new Event('click'));
  const voice=await ready.promise;
  voice.onDelegate({id:null,text:'play funky house',sessionId:'test-voice'});
  assert.deepEqual(await outcome.promise,{type:'session.commentary.append',delegation_id:null,content:message});
  assert.equal(notice.hidden,false);
  assert.equal(label.textContent,message);
});
