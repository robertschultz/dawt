const TAU = 2 * Math.PI;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const unit = value => Number.isFinite(value) ? clamp(value, 0, 1) : 0;
const ease = value => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};

// Paths translate weight shifts and turns into a head's hover, pitch and lean.
// Each key is [beat, x, y, z, pitch, yaw, roll], relative to the performer lane.
const neutral = beat => [beat, 0, 0, 0, 0, 0, 0];
const path = (beats, styles, effort, ...keys) => ({
  beats, styles, effort, keys: [neutral(0), ...keys, neutral(beats)],
});
const spin = (turns, styles, from, to, travel) => ({
  turns, styles, from, to, travel, effort: 1,
});

const moves = {
  bounce: path(2, 'house club pocket open', .2,
    [.32, 0,.17,0,-.11,0,.02], [1,-.04,-.085,0,.10,0,-.02],
    [1.32,.04,.15,0,-.09,0,.02]),
  'two-step': path(4, 'pocket disco house open', .36,
    [1,.42,.12,.04,-.04,.14,-.21], [2,0,0,0,.06,0,0],
    [3,-.42,.12,.04,-.04,-.14,.21]),
  shimmy: path(2, 'disco pocket house', .48,
    [.46,.06,.10,.04,0,.33,-.14], [.94,.13,.015,0,.02,-.26,.11],
    [1.44,-.08,.10,.03,-.04,.31,-.13], [1.86,-.12,.025,0,0,-.24,.1]),
  twist: path(4, 'disco house', .6,
    [.86,.13,.08,.05,.04,.61,-.13], [1.50,.21,.01,0,-.04,-.22,.06],
    [2.08,-.06,.10,.04,0,-.59,.13], [3.03,-.2,.06,0,-.05,.48,-.06]),
  turn: spin(1, 'disco house club', 2, 4.25, .12),
  'double-turn': spin(2, 'club disco house', 3, 5.65, .16),
  hop: path(4, 'club house disco', .83,
    [.50,0,-.09,-.02,.11,0,0], [1,.13,.35,.09,-.09,.12,-.12],
    [1.68,.17,-.075,.04,.14,.1,-.08], [2.40,-.04,.015,0,0,-.07,0],
    [3,-.18,.21,.04,-.09,-.15,.12], [3.55,-.10,-.04,0,.09,-.04,.06]),
  dip: path(4, 'pocket lyrical open', .27,
    [1,.22,-.14,.13,.25,.16,-.22], [2,.17,-.08,.1,.15,.09,-.13],
    [3,-.16,.15,-.03,-.11,-.11,.17]),
  jack: path(2, 'house club', .52,
    [.35,.025,-.095,.16,.24,.05,-.045], [.80,.045,.14,-.09,-.24,.08,-.035],
    [1.34,-.045,-.10,.16,.22,-.08,.045], [1.81,-.025,.15,-.09,-.19,-.05,.035]),
  sidewalk: path(4, 'house disco', .6,
    [.85,.34,.055,-.03,.02,.09,-.1], [1.40,.52,.15,.11,-.08,-.08,-.15],
    [1.97,.33,.03,.13,.09,-.24,-.06], [2.60,.08,-.025,.12,.02,-.09,.15],
    [3.32,-.30,.12,-.11,-.08,.21,.18], [3.75,-.14,.035,-.05,.03,.14,.05]),
  'shuffle-dodge': path(4, 'house club', .76,
    [.5,.17,.13,-.16,-.10,.23,-.14], [1.02,.36,-.075,-.21,.16,.35,-.07],
    [1.52,.16,.085,.12,-.08,.09,.14], [2.06,-.30,.105,.22,-.14,-.33,.2],
    [2.56,-.42,-.04,.09,.12,-.37,.11], [3.12,-.13,.125,-.09,-.12,-.13,-.12]),
  farmer: path(4, 'house pocket disco', .51,
    [.65,.20,.16,.035,-.13,.23,-.16], [1.18,.24,-.055,.14,.18,.31,-.10],
    [1.75,.05,.105,.08,-.08,.12,.09], [2.59,-.24,.17,-.02,-.13,-.22,.15],
    [3.20,-.24,-.065,.14,.17,-.32,.11], [3.70,-.06,.085,.05,-.10,-.12,-.08]),
  'loose-legs': path(4, 'house disco', .66,
    [.62,.26,.075,.13,.02,-.22,-.29], [1.34,.31,.18,-.17,-.16,.33,-.06],
    [1.98,.02,-.065,-.13,.16,.08,.17], [2.56,-.27,.11,.15,-.04,.22,.29],
    [3.34,-.30,.18,-.12,-.13,-.33,.04]),
  'heel-toe': path(2, 'house pocket', .42,
    [.30,.11,.055,-.09,.10,.36,-.15], [.82,.19,-.04,.10,-.08,-.35,-.07],
    [1.28,-.12,.12,-.15,.08,-.35,.14], [1.72,-.20,-.04,.11,-.08,.35,.07]),
  grapevine: path(8, 'disco house open', .49,
    [1,.27,.12,.03,-.08,.17,-.14], [2,.36,.045,-.17,.07,.04,.06],
    [3,.61,.16,.05,-.11,.19,-.17], [4,.59,-.04,0,.10,.01,.05],
    [5,.34,.12,.035,-.08,-.17,.16], [6,.23,.055,.16,.06,-.01,-.06],
    [7,-.09,.14,-.025,-.11,-.19,.17]),
  chasse: path(4, 'disco lyrical open', .57,
    [.63,.23,.10,.04,-.07,.16,-.18], [1.05,.34,.045,.06,.03,.23,-.065],
    [1.49,.60,.15,.065,-.10,.33,-.2], [2.10,.47,-.045,0,.105,.05,.16],
    [2.59,.27,.075,-.045,-.08,-.17,.165], [3.04,.14,.025,-.045,.06,-.22,.06],
    [3.53,-.13,.14,-.03,-.1,-.32,.2]),
  'ball-change': path(2, 'pocket disco lyrical', .33,
    [.42,.17,.04,-.17,.095,.13,-.11], [.69,.055,-.05,.17,-.10,-.1,.075],
    [1.42,-.18,.075,-.14,.12,-.13,.12], [1.66,-.05,-.04,.17,-.095,.10,-.07]),
  chaines: spin(3, 'disco club house', 2, 5.15, .41),
  pirouette: spin(1, 'lyrical disco open', 2.3, 3.78, .035),
  'body-roll': path(4, 'pocket lyrical open', .26,
    [.58,.075,.13,.04,-.27,.08,-.13], [1.24,.09,.05,.18,.10,.12,-.07],
    [1.92,.04,-.14,.10,.29,.05,-.02], [2.67,-.06,.065,-.12,-.23,-.09,.11],
    [3.30,-.045,-.05,.09,.15,-.06,.035]),
};

export const DANCE_MOVES = Object.freeze(Object.keys(moves));
const restingGrooves = ['bounce','dip','two-step','body-roll'];

/** Keep pose reservations and detect performers returning to the visible cast. */
export function createDanceCast() {
  let visible = new Set();
  return (performers, sample) => {
    const reserved = new Map();
    const reserve = move => reserved.set(move, (reserved.get(move) ?? 0)+1);
    for (const performer of performers) reserve(performer.motion);
    performers.forEach((performer,index) => {
      const previous = performer.motion;
      const left = reserved.get(previous)-1;
      if (left) reserved.set(previous,left);
      else reserved.delete(previous);
      const move = sample(performer,index,reserved,!visible.has(performer));
      if (move !== 'idle') reserve(move);
    });
    visible = new Set(performers);
  };
}

function feel(genre) {
  const name = typeof genre === 'string' ? genre.toLowerCase() : '';
  if (/house|garage/.test(name)) return 'house';
  if (/disco|boogie|funk/.test(name)) return 'disco';
  if (/techno|trance|electro|edm|drum.{0,6}bass|dubstep/.test(name)) return 'club';
  if (/hip.hop|rap|soul|r[& ]+b|gospel|christian/.test(name)) return 'pocket';
  if (/jazz|ambient|classical|downtempo|acoustic|folk/.test(name)) return 'lyrical';
  return 'open';
}

function approaching(mixing, seconds) {
  return mixing === true || Number.isFinite(seconds) && seconds >= 0 && seconds < 8;
}

function choose(random, history, style, energy, bpm, gentle, allowSpins, preferences, avoid, index) {
  const tempo = Number.isFinite(bpm) ? clamp((bpm-115)/40,-1,1) : 0;
  const castEffort = [null,.3,.72][index%3];
  const available = DANCE_MOVES.filter(name =>
    !history.includes(name) && !(moves[name].turns && (!allowSpins || gentle)));
  const ensemble = available.filter(name => !avoid?.has(name));
  const choices = [];
  let total = 0;
  for (const name of ensemble.length ? ensemble : available) {
    const move = moves[name];
    const preferred = preferences?.get(name);
    let weight = (move.styles.includes(style) ? 3.6 : 1) *
      (1.2 - .85 * Math.abs(move.effort - energy)) *
      Math.exp(Number.isFinite(preferred) ? clamp(preferred,-1.5,1.5) : 0);
    if (tempo < 0) weight *= 1 - .55*tempo*(1-move.effort);
    else {
      const quick = move.beats === 2 && move.effort > .4;
      weight *= 1 - .48*tempo*(quick ? 1 : move.turns ? .8 : .22);
    }
    if (Number.isFinite(castEffort)) weight *= 1.25-.55*Math.abs(move.effort-castEffort);
    if (gentle) weight *= 1 - .85 * move.effort;
    total += weight;
    choices.push([name,total]);
  }
  const draw = random() * total;
  return choices.find(([, cumulative]) => draw < cumulative)?.[0] ?? choices.at(-1)[0];
}

function writePath(pose, move, beat) {
  const cycle = beat % move.beats;
  const end = move.keys.findIndex(key => key[0] > cycle);
  const a = move.keys[end - 1];
  const b = move.keys[end];
  const t = ease((cycle - a[0]) / (b[0] - a[0]));
  pose.x = a[1] + (b[1] - a[1]) * t;
  pose.y = a[2] + (b[2] - a[2]) * t;
  pose.z = a[3] + (b[3] - a[3]) * t;
  pose.pitch = a[4] + (b[4] - a[4]) * t;
  pose.yaw = a[5] + (b[5] - a[5]) * t;
  pose.roll = a[6] + (b[6] - a[6]) * t;
}

function writeSpin(pose, move, beat, direction, phrase) {
  const fraction = unit((beat - move.from) / (move.to - move.from));
  const turn = fraction * move.turns;
  const completed = Math.floor(turn);
  const remaining = turn - completed;
  const lift = Math.sin(Math.PI * fraction);
  const rebound = Math.sin(Math.PI * remaining) ** 2;
  const groove = Math.max(ease((move.from-beat)/.65),ease((beat-move.to)/.65));
  const beatLift = Math.sin(Math.PI * (beat%1)) ** 2;
  pose.x = move.travel * lift;
  pose.y = .1 * lift + .19 * rebound + .072*groove*beatLift;
  pose.z = -.13 * lift;
  pose.pitch = -.15 * lift - .046*groove*Math.sin(TAU*beat);
  pose.yaw = direction * TAU * (completed + ease(remaining));
  pose.roll = -.22 * lift + .078 * rebound + .048*groove*Math.sin(Math.PI*beat);
  pose.spinPhrase = phrase;
}

/** One performer, driven by an established musical beat; never by microphone input. */
export function createChoreography({index = 0, random = Math.random} = {}) {
  let start = null, end = 0, previous = null, current = 'bounce', serial = 0;
  let direction = 1, travel = 1, intensity = .7, interrupted = false, resting;
  const role = index % 3;
  const neutralChoices = [...restingGrooves.slice(role),...restingGrooves.slice(0,role)];
  const history = [];
  const pose = {move: 'idle', x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, spinPhrase: null};

  return (beat, {playing, blocked, rejoining, genre, bpm, energy, level, mixing, transitionIn,
    preferences, avoid, allowSpins = true, maxX = .55, maxDown = .14, maxZ = .22} = {}) => {
    pose.move = 'idle';
    pose.x = pose.y = pose.z = pose.pitch = pose.yaw = pose.roll = 0;
    pose.spinPhrase = null;
    if (rejoining || blocked || !playing) start = previous = null;
    if (blocked || !playing) return pose;
    if (!Number.isFinite(beat)) {
      if (moves[current].turns) interrupted = true;
      return pose;
    }

    const delta = previous === null ? 0 : clamp(beat - previous,0,1);
    const gentle = approaching(mixing,transitionIn);
    const energyTarget = Number.isFinite(energy) ? unit(energy) : .45;
    const effort = gentle ? .19 : unit(.78 * energyTarget + .22 * unit(level));
    intensity += ((gentle ? .55 : .71 + .29 * effort) - intensity) * (1 - Math.exp(-delta * .8));
    if (start === null || beat >= end || (previous !== null && beat < previous - .5)) {
      const awaitingDownbeat = start !== null && start === end;
      const first = start === null || awaitingDownbeat || beat < (previous ?? beat) - .5;
      const bar = 4 * Math.floor(beat / 4);
      // Join a running track at the next downbeat. A resumed tab must never
      // try to catch up on turns that happened before its first visible pose.
      start = (awaitingDownbeat || !first) && beat >= end && beat - end < 4
        ? end : beat - bar < .04 ? bar : bar + 4;
      interrupted = false;
      resting = undefined;
      if (beat < start) {
        current = 'bounce';
        end = start;
      } else {
        current = choose(random,history,feel(genre),effort,bpm,gentle,allowSpins,preferences,avoid,index);
        history.unshift(current);
        if (history.length > 3) history.pop();
        const duration = random() < .65 ? 16 : effort < .55 ? 32 : 24;
        end = start + duration + (first ? 4 * (index % 3) : 0);
        direction = random() < .5 ? -1 : 1;
        travel = .83 + .17 * random();
        serial++;
      }
    }
    previous = beat;

    const beforePhrase = beat < start;
    const age = beforePhrase ? beat % 4 : beat - start;
    if (moves[current].turns && (!allowSpins || (gentle && (beforePhrase || age <= moves[current].from)))) {
      interrupted = true;
    }
    let name = current;
    if (interrupted || beforePhrase) {
      resting ??= neutralChoices.find(move => !avoid?.has(move)) ?? neutralChoices[0];
      name = resting;
    }
    const move = moves[name];
    const blend = beforePhrase ? ease((start - beat) / .78) : ease(age / .88) * ease((end - beat) / .78);
    if (move.turns) writeSpin(pose,move,age,direction,serial);
    else writePath(pose,move,age);
    const gain = blend * intensity * travel;
    pose.move = name;
    pose.x = clamp(pose.x * direction * gain * maxX / .61,-maxX,maxX);
    pose.y = clamp(pose.y * gain,-maxDown,.34);
    pose.z = clamp(pose.z * gain * maxZ / .22,-maxZ,maxZ);
    pose.pitch *= gain;
    if (!move.turns) pose.yaw *= direction * gain;
    pose.roll *= direction * gain;
    return pose;
  };
}
