export const PROGRAM_MAX_AGE_MS = 2500;

export function programSample(program, previous, receivedAt, wallTime) {
  const timestamp = program?.clock?.sampledAtUnixMs;
  const nativeTime = Number.isFinite(timestamp) ? timestamp : null;
  // Repeated polls can carry the same native reading. Keep its original
  // monotonic anchor even when the system wall clock has moved.
  const sampledAt = nativeTime !== null && nativeTime === previous?.nativeTime
    ? previous.sampledAt
    : receivedAt - (nativeTime === null ? 0 : Math.max(0, wallTime - nativeTime));
  return { nativeTime, sampledAt };
}

export function programTransport(follow, now, phase) {
  const program = follow?.program;
  const valid = Boolean(program && now-follow.receivedAt < PROGRAM_MAX_AGE_MS);
  const ageMs = Math.max(0,now-(follow?.sample?.sampledAt??now));
  // An Engine summary can report playing=false just because its native clock expired.
  const fresh = valid && program.connected!==false && Number.isFinite(follow.sample?.nativeTime)
    && ageMs<PROGRAM_MAX_AGE_MS;
  const playing = fresh && program.playing===true;
  const telemetry = follow?.telemetry;
  const paused = fresh && program.connected===true && program.playing===false
    && telemetry?.allDecksPaused===true && Number.isFinite(telemetry.sampledAt)
    && Math.abs(telemetry.sampledAt*1000-follow.sample.nativeTime)<1;
  const recordFinished = valid && (phase==='stopped'&&paused || phase==='completed'&&!playing);
  return {valid,playing,paused,age:Math.min(ageMs,PROGRAM_MAX_AGE_MS)/1000,recordFinished};
}
