import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChoreography, createDanceCast, DANCE_MOVES } from '../src/choreography.mjs';
import { createDanceClock } from '../src/dance-clock.mjs';
import { createSpinMotion } from '../src/talk-motion.mjs';

const TAU = 2 * Math.PI;
const house = {playing:true,genre:'House',bpm:124,energy:.65,level:0};
const excludeOtherMoves = selected => new Set(DANCE_MOVES.filter(move => move !== selected));

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test('retains recognizable original poses and adds distinct footwork-inspired paths', () => {
  const signatures = new Set();
  assert.equal(DANCE_MOVES.length,20);
  for (const move of DANCE_MOVES) {
    const dance = createChoreography({random:() => .2});
    const context = {...house,avoid:excludeOtherMoves(move)};
    assert.equal(dance(0,context).move,move);
    const shape = [];
    for (let beat=.25;beat<8;beat+=.25) {
      const {x,y,z,pitch,yaw,roll} = dance(beat,context);
      shape.push(...[x,y,z,pitch,yaw,roll].map(value => Math.round(value*1000)));
    }
    assert.ok(shape.some(value => value !== 0),move);
    const signature = JSON.stringify(shape);
    assert.ok(!signatures.has(signature),move);
    signatures.add(signature);
  }
});

test('phrases change on downbeats, favor style, and avoid the last three choices', () => {
  const houseMoves = new Set(['jack','sidewalk','shuffle-dodge','farmer','loose-legs','heel-toe']);
  function count(genre) {
    const dance = createChoreography({random:randomSequence(720)});
    let previous;
    const history = [];
    let themed = 0;
    for (let beat=0;beat<7500;beat+=.5) {
      const {move} = dance(beat,{...house,genre});
      if (move === previous) continue;
      assert.equal(beat%4,0);
      assert.ok(!history.slice(-3).includes(move));
      history.push(move);
      previous = move;
      if (houseMoves.has(move)) themed++;
    }
    return themed / history.length;
  }
  assert.ok(count('Funky House') > 1.55 * count('Jazz'));
});

test('tempo changes the choice balance without shifting the beat grid', () => {
  const tight = new Set(['shimmy','jack','heel-toe']);
  function count(bpm) {
    const dance = createChoreography({random:randomSequence(720)});
    let previous, tightPhrases = 0;
    for (let beat=0;beat<15000;beat+=.5) {
      const {move} = dance(beat,{...house,bpm});
      if (move === previous) continue;
      assert.equal(beat%4,0);
      if (tight.has(move)) tightPhrases++;
      previous = move;
    }
    return tightPhrases;
  }
  assert.ok(count(120) > count(158));
});

test('rendered cast reserves distinct choices even when every actor starts on bounce', () => {
  const options = {...house,allowSpins:false,maxX:.12,maxDown:.08,maxZ:.09};
  for (const joinedAt of [0,2.5]) {
    const danceCast = createDanceCast();
    const cast = Array.from({length:3},(_,index) => ({
      motion:'bounce',dance:createChoreography({index,random:() => 0}),
    }));
    for (let beat=joinedAt;beat<128;beat+=.125) {
      const seen = new Set();
      danceCast(cast,(performer,_index,avoid,rejoining) => {
        const pose = performer.dance(beat,{...options,avoid,rejoining});
        assert.ok(Math.abs(pose.x)<=.12 && pose.y>=-.08 && pose.y<=.34 && Math.abs(pose.z)<=.09);
        assert.equal(pose.spinPhrase,null);
        assert.ok(!seen.has(pose.move), `duplicate ${pose.move} at beat ${beat}`);
        seen.add(pose.move);
        performer.motion = pose.move;
        return pose.move;
      });
    }
  }
});

test('revealed performers and Talk returns rejoin without taking an occupied move', () => {
  const scenarios = [
    {seed:1,reveal:true,talk:true},
    {seed:107,reveal:true,talk:false},
    {seed:6,reveal:false,talk:true},
  ];
  for (const {seed,reveal,talk} of scenarios) {
    const danceCast = createDanceCast();
    const random = randomSequence(seed);
    const cast = Array.from({length:3},(_,index) => ({
      index,motion:'bounce',dance:createChoreography({index,random}),
    }));
    for (let frame=0;frame<670;frame++) {
      const hide = reveal && ((frame>=44 && frame<=100) || (frame>=370 && frame<500));
      const visible = hide ? cast.slice(0,2) : cast;
      const beat = 2.5 + frame*.125;
      const seen = new Set();
      danceCast(visible,(performer,_index,avoid,rejoining) => {
        const blocked = talk && performer.index === 0 && frame>=200 && frame<=309;
        const pose = performer.dance(beat,{...house,bpm:126,allowSpins:false,blocked,avoid,rejoining});
        if (pose.move !== 'idle') {
          assert.ok(!seen.has(pose.move), `duplicate ${pose.move} at seed ${seed}, beat ${beat}`);
          seen.add(pose.move);
          performer.motion = pose.move;
        }
        return pose.move;
      });
    }
  }
});

test('fast chaines complete three turns in one direction and damp without reversal', () => {
  for (const [sample,direction] of [[.2,-1],[.8,1]]) {
    const dance = createChoreography({random:() => sample});
    const smoothYaw = createSpinMotion();
    const options = {...house,avoid:excludeOtherMoves('chaines')};
    let previous = 0, displayed = 0, final;
    for (let beat=0;beat<7;beat+=1/48) {
      const pose = dance(beat,options);
      assert.equal(pose.move,'chaines');
      assert.ok(direction*pose.yaw>=direction*previous - 1e-8);
      displayed=smoothYaw(displayed,pose.yaw,60/124/48,pose.spinPhrase);
      previous=pose.yaw;
      final=pose.yaw;
    }
    assert.equal(final,direction*3*TAU);
    assert.ok(Math.abs(displayed-final)<.001);
    const landed = {...dance(7,options)};
    const groove = {...dance(7.5,options)};
    assert.equal(landed.yaw,groove.yaw);
    assert.ok(groove.y > landed.y+.03);
  }
});

test('joins from the next downbeat and does not replay a spin after Talk, a mix or absent beat data', () => {
  const options = {...house,avoid:excludeOtherMoves('chaines')};
  for (const interrupt of [
    {beat:5,options:{blocked:true}},
    {beat:4.5,options:{mixing:true}},
    {beat:null,options:{}},
  ]) {
    const dance = createChoreography({random:() => .2});
    const first = dance(3.625,options);
    assert.equal(first.move,'bounce');
    assert.equal(first.spinPhrase,null);
    assert.equal(Math.abs(dance(4,options).yaw),0);
    const paused = dance(interrupt.beat,{...options,...interrupt.options});
    assert.equal(paused.spinPhrase,null);
    const released = dance(9,options);
    assert.equal(released.move,'bounce');
    assert.equal(released.spinPhrase,null);
  }
});

test('uses the remapped music clock across deck changes, and rests while stopped', () => {
  const clock = createDanceClock();
  const dance = createChoreography({random:() => .18});
  const first = clock(.016,{...house,beat:17,currentRecord:'outgoing'});
  const before = {...dance(first,house)};
  const incoming = clock(.016,{...house,beat:.04,currentRecord:'incoming'});
  const after = {...dance(incoming,{...house,mixing:true})};
  assert.ok(incoming>first && incoming-first<.1);
  assert.equal(after.move,before.move);
  assert.equal(dance(incoming,{playing:false}).move,'idle');
});
