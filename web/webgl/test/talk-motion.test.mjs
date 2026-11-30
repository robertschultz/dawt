import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpinMotion, createTalkMotion, dampAngle } from '../src/talk-motion.mjs';
import { voiceWorkPhase, waitingVoiceCue } from '../src/dj-voice.js';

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
  assert.equal(waitingVoiceCue('stopping',4500,3300,6000,0),'');
});
