const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const ease = value => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

export function dampAngle(current, target, dt) {
  const difference = target - current;
  return current + Math.atan2(Math.sin(difference), Math.cos(difference)) * (1 - Math.exp(-dt * 16));
}

export function createSpinMotion() {
  const revolution = 2 * Math.PI;
  let phrase = null;
  let origin = 0;
  let progress = 0;
  let direction = 0;

  return function step(current, target, dt, spinPhrase) {
    if (spinPhrase === null) {
      phrase = null;
      return dampAngle(current, target, dt);
    }
    if (spinPhrase !== phrase) {
      phrase = spinPhrase;
      origin = Math.round(current / revolution) * revolution;
      progress = 0;
      direction = 0;
    }
    // Beat corrections and missed frames must not reverse the authored spin.
    if (!direction) direction = Math.sign(target);
    progress = Math.max(progress, target * direction);
    return current + (origin + direction * progress - current) * (1 - Math.exp(-dt * 16));
  };
}

export function createTalkMotion() {
  let current = null;
  let age = 0;
  let voice = 0;
  const pose = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };

  return function step(dt, { phase, gesture, level, emotion, side }) {
    const active = phase === 'working' || phase === 'speaking';
    const action = active ? (gesture || phase) : phase;
    if (action !== current) {
      current = action;
      age = 0;
    }
    age += dt;
    voice += (clamp(phase === 'speaking' ? (level || 0) : 0, 0, 1) - voice) * (1 - Math.exp(-dt * 7));

    let x = 0, y = 0, pitch = 0, yaw = 0, roll = 0;
    if (action === 'hearing') {
      pitch = -.09;
      roll = .13;
    } else if (action === 'dig') {
      // Turn toward the crate, scan back once, then settle on it.
      const scan = Math.sin(2 * Math.PI * ease(age / 1.9)) * .23;
      x = side * .28;
      pitch = .19;
      yaw = side * (.43 + scan);
      roll = -side * .10;
    } else if (action === 'prepare') {
      // Lean toward the cue and dip once as if setting the entry point.
      x = side * .18;
      pitch = .23;
      yaw = side * .25;
      y = -.12 * Math.sin(Math.PI * ease(age / .95));
    } else if (action === 'mix') {
      const shift = 2 * ease(age / 1.45) - 1;
      x = side * shift * .34;
      yaw = side * shift * .26;
      roll = -side * shift * .20;
    } else if (action === 'ask') {
      pitch = -.12;
      yaw = side * .10;
      roll = -.25;
    } else if (action === 'acknowledge') {
      const nod = Math.sin(Math.PI * ease(age / .78));
      pitch = .32 * nod;
      y = .15 * nod;
    } else if (action === 'working') {
      pitch = .10;
      roll = -.08;
    }

    const expression = emotion === 'excited' ? 1.4 : emotion === 'concerned' ? .65 : 1;
    y += voice * expression * .065;
    roll += voice * expression * .045;
    const blend = 1 - Math.exp(-dt * 9);
    pose.x += (x - pose.x) * blend;
    pose.y += (y - pose.y) * blend;
    pose.pitch += (pitch - pose.pitch) * blend;
    pose.yaw += (yaw - pose.yaw) * blend;
    pose.roll += (roll - pose.roll) * blend;
    return pose;
  };
}
