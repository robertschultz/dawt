import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSleeveArtwork, createSleeveShow, sampleSleevePalette } from '../src/sleeve-show.mjs';

const coverPath = '/api/track-artwork/' + 'a'.repeat(64);
const coverUrl = 'https://geo-media.beatport.com/image_size/500x500/ae123.png';
const outgoing = {id:'warm', title:'Warm Up'};
const incoming = {id:'early', title:'Early Hours', artist:'DJ Example'};
const following = {id:'late', title:'Late Night', artworkPath:coverPath};
const track = {...incoming, artworkPath:coverPath, artworkUrl:coverUrl};
const id = 'booth';
const epoch = 10_000;
const deck = (number,record,playing) => ({deck:number,id:record.id,loaded:true,playing});

function frame(ms, options = {}) {
  const now = epoch + ms;
  const mixing = options.phase === 'mixing';
  const landed = options.landed === true;
  const phase = options.phase ?? 'playing';
  return {
    enabled:true, now, next:landed || options.crossover ? following : track,
    session:{id, active:true, startedAt:epoch/1000, phase, index:landed ? 1 : 0,
      order:[outgoing,incoming,following], deckRotation:[1,2,3,4],
      handoff:mixing ? {from:outgoing.id, to:incoming.id} : null},
    program:{session:id, playing:true, connected:true, sessionPhase:phase, transitionInSeconds:10,
      current:landed || options.crossover ? incoming.id : outgoing.id, nextTrack:landed ? following : incoming,
      clock:{sampledAtUnixMs:now}},
    telemetry:{sessionId:id, sampledAt:now/1000, crossfader:options.fader ?? 1,
      boothDecks:[deck(2,outgoing,!landed),deck(3,incoming,mixing || landed)]},
  };
}

test('the exact cued sleeve stays through crossover and lands on the verified incoming deck', () => {
  const show = createSleeveShow();
  const reveal = show.update(frame(100));
  assert.equal(reveal.track.id,incoming.id);
  assert.equal(reveal.phase,'revealing');
  assert.equal(reveal.incomingDeck,3);
  const hold = show.update(frame(1000));
  assert.equal(hold.phase,'holding');
  assert.equal(hold.strength,1);
  assert.equal(hold.lift,1);
  const start = show.update(frame(4000,{phase:'mixing',fader:.9}));
  assert.equal(start.phase,'blending');
  assert.equal(start.travel,0);
  const crossover = show.update(frame(7000,{phase:'mixing',crossover:true,fader:.21}));
  assert.equal(crossover.key,reveal.key);
  assert.equal(crossover.track.id,incoming.id);
  assert.ok(crossover.travel > .5);
  assert.ok(crossover.strength < start.strength);
  assert.ok(crossover.lift < start.lift);

  const split = frame(9000,{landed:true});
  split.program.sessionPhase = 'mixing';
  split.program.current = outgoing.id;
  assert.deepEqual(show.update(split),crossover);
  const landing = show.update(frame(9100,{landed:true}));
  assert.equal(landing.phase,'landing');
  assert.equal(landing.track.id,incoming.id);
  const closing = show.update(frame(9500,{landed:true}));
  assert.ok(closing.travel > landing.travel);
  assert.ok(closing.strength < landing.strength);
  assert.equal(show.update(frame(9900,{landed:true})),null);
});

test('a cue requires the exact upcoming playable record and fresh program and native samples', () => {
  for (const change of [
    input => { input.next = following; },
    input => { input.session.handoffHeld = true; },
    input => { input.session.startedAt = 10.5; },
    input => { input.telemetry.sampledAt -= 3; },
    input => { input.program.clock.sampledAtUnixMs -= 3000; },
    input => { input.telemetry.sessionId = 'prior'; },
    input => { input.telemetry.boothDecks[1].standby = true; },
    input => { input.telemetry.boothDecks[1].id = following.id; },
    input => { input.program.nextTrack = following; },
    input => { input.program.transitionInSeconds = null; },
    input => { input.program.transitionInSeconds = 20; },
  ]) {
    const input = frame(100);
    change(input);
    assert.equal(createSleeveShow().update(input),null,change.toString());
  }
});

test('no landing is fabricated on a direct skip or on a different playback run', () => {
  const show = createSleeveShow();
  assert.ok(show.update(frame(100)));
  assert.equal(show.update(frame(2300,{landed:true})),null);
  const mix = frame(2800,{phase:'mixing',fader:.4});
  assert.equal(show.update(mix).phase,'blending');
  const nextSet = frame(3100,{landed:true});
  nextSet.session.startedAt = 13;
  assert.equal(show.update(nextSet),null);
});

test('an unmeasured fader does not move the sleeve and hold dismisses the old show', () => {
  const show = createSleeveShow();
  const mix = frame(1000,{phase:'mixing'});
  mix.telemetry.crossfader = null;
  assert.equal(show.update(mix).phase,'blending');
  mix.now += 1200;
  assert.equal(show.update(mix).travel,0);
  mix.session.handoffHeld = true;
  assert.equal(show.update(mix),null);
  assert.equal(show.update(frame(2400,{landed:true})),null);
});

test('brief readback gaps at the edges of a real blend preserve the same lifted sleeve', () => {
  const show = createSleeveShow();
  show.update(frame(100));
  const held = show.update(frame(1000));
  const phaseAhead = frame(1300,{phase:'mixing'});
  phaseAhead.session.handoff = null;
  assert.deepEqual(show.update(phaseAhead),held);
  const crossover = show.update(frame(1500,{phase:'mixing',crossover:true,fader:.21}));
  const pausedOutgoing = frame(1800,{phase:'mixing',crossover:true});
  pausedOutgoing.telemetry.boothDecks[0].playing = false;
  assert.deepEqual(show.update(pausedOutgoing),crossover);
  assert.equal(show.update(frame(2200,{landed:true})).phase,'landing');
});

test('artwork prefers the local proxy and discards delayed image loads', () => {
  const requests = [];
  const palette = ['#ee4444','#2244ee'];
  const art = createSleeveArtwork({createImage:() => {
    const image = {};
    requests.push(image);
    return image;
  },extractPalette:() => palette});
  const a = {key:'a',track};
  const b = {key:'b',track:{...incoming,artworkUrl:coverUrl}};
  assert.equal(art.update(a),null);
  assert.equal(requests[0].src,coverPath);
  assert.equal(art.update(b),null);
  assert.equal(requests[1].crossOrigin,'anonymous');
  assert.equal(requests[1].src,coverUrl);
  assert.equal(art.update(a),null);
  requests[0].onload();
  requests[1].onload();
  assert.equal(art.update(a),null);
  requests[2].onload();
  assert.deepEqual(art.update(a),{image:requests[2],palette,textureSafe:true});
  assert.equal(art.update(null),null);
});

test('a replacement artwork path can recover the same cue after a failed cover load', () => {
  const show = createSleeveShow();
  const requests = [];
  const art = createSleeveArtwork({createImage:() => {
    const image = {};
    requests.push(image);
    return image;
  },extractPalette:() => null});
  const first = frame(100);
  first.next = {...incoming,artworkPath:coverPath};
  const initial = show.update(first);
  assert.equal(art.update(initial),null);
  requests[0].onerror();

  const refreshed = frame(1000);
  refreshed.next = {...incoming,artworkPath:'/api/track-artwork/' + 'b'.repeat(64)};
  const held = show.update(refreshed);
  assert.equal(held.key,initial.key);
  assert.equal(held.phase,'holding');
  assert.equal(art.update(held),null);
  assert.equal(requests[1].src,refreshed.next.artworkPath);
  requests[1].onload();
  assert.equal(art.update(held).image,requests[1]);
});

test('cross-origin display fallback has no tint or WebGL and rejects arbitrary URLs', () => {
  const requests = [];
  const art = createSleeveArtwork({createImage:() => {
    const image = {};
    requests.push(image);
    return image;
  },extractPalette:() => assert.fail('An opaque cover must never be sampled')});
  const input = {key:'one',track};
  art.update(input);
  requests[0].onerror();
  requests[1].onerror();
  assert.equal(requests[2].crossOrigin,undefined);
  requests[2].onload();
  assert.deepEqual(art.update(input),{image:requests[2],palette:null,textureSafe:false});
  assert.equal(art.update({key:'two',track:{artworkPath:'//example.com',artworkUrl:coverUrl+'?q=1'}}),null);
  assert.equal(requests.length,3);
});

test('the palette comes from visible cover pixels', () => {
  assert.deepEqual(sampleSleevePalette(new Uint8Array([
    245,30,60,255, 245,30,60,255, 20,50,180,255, 255,255,0,0,
  ])),['#f51e3c','#1432b4']);
  assert.equal(sampleSleevePalette(new Uint8Array([0,0,0,0])),null);
});
