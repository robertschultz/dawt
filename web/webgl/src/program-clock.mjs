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
