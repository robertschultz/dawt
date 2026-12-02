import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PROGRAM_MAX_AGE_MS } from '../../src/program-clock.mjs';

const deckLetters = 'ABCD';
const deckNumbers = [1, 2, 3, 4];
const lane = deck => deck % 2 === 1 ? 'left' : 'right';

function deckView(row, fallback, status) {
  const deck = row?.deck ?? fallback;
  return {
    deck, label: 'Deck ' + deckLetters[deck - 1],
    title: row?.loaded === true && typeof row.title === 'string' ? row.title : '',
    status, playing: row?.loaded === true && row.playing === true,
    level: Number.isFinite(row?.level) && row.level >= 0 && row.level <= 1 ? row.level : null,
  };
}

function standbyStatus(row) {
  if (!row || row.unavailable || row.standby) return 'Unavailable';
  if (row.loaded === false) return 'Empty';
  if (row.loaded === true && row.playing === true) return 'Playing';
  if (row.loaded === true && row.playing === false) return 'Loaded';
  return 'Unavailable';
}

// The camera shows two fader lanes. On a four-deck set a lane can represent
// C or D, so physical deck numbers and observed recording IDs own the labels.
export function boothCamFrame({session, telemetry, program, now = Date.now()}) {
  const blank = {
    fresh:false, mixing:false, fader:null,
    left:deckView(null, 1, 'Unavailable'), right:deckView(null, 2, 'Unavailable'),
  };
  const sample = telemetry?.sampledAt;
  const deckRows = telemetry?.boothDecks;
  if (!session?.id || !Array.isArray(deckRows) || !deckRows.length || !Number.isFinite(sample) ||
      Math.abs(now - sample*1000) >= PROGRAM_MAX_AGE_MS ||
      (telemetry.sessionId && telemetry.sessionId !== session.id) ||
      (program && program.session !== session.id) ||
      (Number.isFinite(session.startedAt) && sample < session.startedAt)) return blank;

  const rows = deckRows.filter(row => deckNumbers.includes(row?.deck) &&
    deckRows.filter(other => other?.deck === row.deck).length === 1);
  const observed = rows.filter(row => !row.unavailable && !row.standby && row.loaded === true &&
    row.id && typeof row.playing === 'boolean');
  const hasLiveRun = session.active === true && Number.isFinite(session.startedAt);
  const exact = id => {
    if (!id) return null;
    const matches = observed.filter(row => row.id === id);
    return matches.length === 1 ? matches[0] : null;
  };
  const {from, to} = session.handoff ?? {};
  const outgoing = exact(from);
  const incoming = exact(to);
  const isPair = hasLiveRun && session.phase === 'mixing' && outgoing && incoming &&
    outgoing.playing && incoming.playing && lane(outgoing.deck) !== lane(incoming.deck);
  if (isPair) {
    const fader = telemetry.crossfader;
    const measured = Number.isFinite(fader) && fader >= 0 && fader <= 1;
    const incomingDominant = measured && (lane(incoming.deck) === 'left' ? fader < .5 : fader > .5);
    const source = deckView(outgoing, 1, incomingDominant ? 'Fading out' : 'On air');
    const target = deckView(incoming, 2, incomingDominant ? 'On air' : 'Mixing in');
    return {
      fresh:true, mixing:true, fader:measured ? fader : null,
      left:lane(outgoing.deck) === 'left' ? source : target,
      right:lane(outgoing.deck) === 'right' ? source : target,
    };
  }

  const nowPlaying = exact(program?.current);
  const clock = program?.clock?.sampledAtUnixMs;
  const live = program?.playing === true && program.connected !== false && nowPlaying?.playing &&
    Number.isFinite(clock) && Math.abs(now - clock) < PROGRAM_MAX_AGE_MS &&
    (!Number.isFinite(session.startedAt) || clock >= session.startedAt*1000);
  const rotation = session.deckRotation;
  const rotationIndex = live && Array.isArray(rotation) && [2,4].includes(rotation.length) &&
    rotation.every((deck, index) => deck === index+1) ? rotation.indexOf(nowPlaying.deck) : -1;
  const following = rotationIndex >= 0 ? rotation[(rotationIndex+1)%rotation.length] : null;
  const head = session.order?.[session.index];
  const queued = hasLiveRun && live && session.phase === 'playing' && !session.handoffHeld &&
    head?.id === nowPlaying.id ? exact(session.order[session.index + 1]?.id) : null;
  const confirmedCue = queued?.playing === false && lane(queued.deck) !== lane(nowPlaying.deck) &&
    (!following || queued.deck === following) ? queued : null;
  const result = {fresh:true, mixing:false, fader:null};
  for (const [side, fallback] of [['left', 1], ['right', 2]]) {
    if (live && lane(nowPlaying.deck) === side) result[side] = deckView(nowPlaying, fallback, 'On air');
    else if (confirmedCue && lane(confirmedCue.deck) === side) result[side] = deckView(confirmedCue, fallback, 'Cued');
    else {
      const playing = observed.filter(row => row.playing && lane(row.deck) === side);
      const expected = following && lane(following) === side ? following : fallback;
      const row = playing.length === 1 ? playing[0] : rows.find(item => item.deck === expected);
      result[side] = deckView(row?.unavailable || row?.standby ? null : row, expected, standbyStatus(row));
    }
  }
  return result;
}

export function createBoothCam(THREE) {
  const group = new THREE.Group();
  group.name = 'Booth camera companion decks';
  group.visible = false;

  const camera = new THREE.OrthographicCamera(-3.18, 3.18, 2.0, -2.0, .1, 28);
  const focusZ = -.98;
  camera.position.set(0, 9, focusZ);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, focusZ);

  const powder = new THREE.MeshStandardMaterial({color:0x28282e, roughness:.66, metalness:.38});
  const edge = new THREE.MeshStandardMaterial({color:0x9d8a77, roughness:.38, metalness:.76});
  const wood = new THREE.MeshStandardMaterial({color:0x634235, roughness:.62});
  const rubber = new THREE.MeshStandardMaterial({color:0x101014, roughness:.89});
  const vinyl = new THREE.MeshStandardMaterial({color:0x1c1d22, roughness:.38, metalness:.22});
  const groove = new THREE.MeshStandardMaterial({color:0x363741, roughness:.58, metalness:.30});
  const paper = new THREE.MeshStandardMaterial({color:0xbb9c75, roughness:.86});
  const lamps = [0x846d52, 0x846d52].map(color => new THREE.MeshStandardMaterial({
    color, emissive:color, emissiveIntensity:.13, roughness:.66,
  }));
  const liveColor = new THREE.Color(0xb0ddbd);
  const cueColor = new THREE.Color(0xe3b577);
  const offColor = new THREE.Color(0x796952);

  function place(parent, geometry, material, x, y, z) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  const box = (parent, material, width, height, depth, radius, x, y, z) =>
    place(parent, new RoundedBoxGeometry(width,height,depth,2,radius), material, x, y, z);
  const disc = (parent, material, radius, height, x, y, z, segments=44) =>
    place(parent,new THREE.CylinderGeometry(radius,radius,height,segments),material,x,y,z);
  const ring = (parent, material, radius, thickness, x, y, z) => {
    const mesh = place(parent,new THREE.TorusGeometry(radius,thickness,5,48),material,x,y,z);
    mesh.rotation.x = -Math.PI/2;
    return mesh;
  };

  // This shallow companion shelf nests against the rear of the record booth.
  // The crates keep their original footprint and height.
  box(group, powder, 4.71,.125,1.07,.054,0,.794,-.966);
  box(group, wood, 4.80,.076,1.12,.030,0,.866,-.966);
  for (const x of [-1.97, 1.97]) {
    box(group, powder, .095,.75,.09,.018,x,.389,-1.21);
    box(group, rubber, .145,.028,.128,.012,x,.014,-1.21);
  }

  const platters = [-1.44, 1.44].map((x,index) => {
    const z = -.89, side = index === 0 ? -1 : 1;
    box(group,powder,1.46,.11,.91,.044,x,.956,z);
    disc(group,edge,.403,.043,x-side*.13,1.037,z);
    const platter = new THREE.Group();
    platter.position.set(x-side*.13,1.065,z);
    group.add(platter);
    disc(platter,vinyl,.374,.018,0,0,0);
    for (const radius of [.16,.205,.24,.28,.315,.337]) ring(platter,groove,radius,.0023,0,.010,0);
    disc(platter,paper,.104,.006,0,.012,0,32);
    disc(platter,edge,.017,.031,0,.019,0,18);
    box(platter,edge,.05,.008,.015,.003,0,.017,-.061);
    const armX = x+side*.49;
    disc(group,edge,.072,.023,armX,1.025,z-.29,22);
    const arm = box(group,edge,.032,.032,.48,.012,armX-side*.075,1.050,z-.075);
    arm.rotation.y = side*.31;
    box(group,rubber,.058,.035,.076,.016,armX-side*.159,1.050,z+.149);
    box(group,lamps[index],.085,.019,.035,.007,armX,1.015,z+.30);
    return platter;
  });

  box(group,powder,.88,.12,.84,.045,0,.956,-.89);
  for (const x of [-.20, .20]) {
    for (const z of [-1.13,-.98,-.83]) disc(group,edge,.037,.025,x,1.028,z,18);
  }
  box(group,rubber,.53,.012,.045,.014,0,1.028,-.61);
  const thumb = box(group,edge,.066,.043,.074,.012,0,1.05,-.61);
  thumb.visible = false;

  let lastAspect, lastTime;
  function update(aspect, state, {showTable=true,time=0,reducedMotion=false}={}) {
    if (Number.isFinite(aspect) && aspect > 0 && aspect !== lastAspect) {
      const height = Math.max(2.62, 3.18/aspect);
      const width = height*aspect;
      camera.left=-width;
      camera.right=width;
      camera.top=height;
      camera.bottom=-height;
      camera.updateProjectionMatrix();
      lastAspect=aspect;
    }
    group.position.y = showTable ? 0 : -.79;
    const delta = lastTime === undefined ? 0 : Math.min(.08, Math.max(0,time-lastTime));
    lastTime=time;
    for (const [index, side] of ['left','right'].entries()) {
      const deck = state?.[side];
      if (deck?.playing && !reducedMotion) platters[index].rotation.y -= delta*3.49;
      const color = deck?.playing ? liveColor : deck?.status === 'Cued' ? cueColor : offColor;
      lamps[index].color.copy(color);
      lamps[index].emissive.copy(color);
      lamps[index].emissiveIntensity = deck?.playing || deck?.status === 'Cued' ? .62 : .13;
    }
    thumb.visible = Number.isFinite(state?.fader);
    if (thumb.visible) thumb.position.x = (state.fader-.5)*.45;
  }
  return {group,camera,update};
}
