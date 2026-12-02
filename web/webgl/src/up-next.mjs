import { displayTrackTitle } from './display-track-title.mjs';

const labels = {
  preparing: 'Preparing the next track',
  searching: 'Finding a track',
  stalled: 'Track preparation stalled',
  unverified: 'No verified next track',
  held: 'Queue on hold',
  awaiting: 'Awaiting next track',
};

export function upNext({ currentId, program, queue, playing, paused }) {
  const sampledAt = program?.clock?.sampledAtUnixMs;
  // Engine instance IDs survive set restarts. A program sample must belong
  // to this playback run before it can be paired with the queue.
  const sameRun = Boolean(queue?.id && program?.session === queue.id &&
    Number.isFinite(queue.startedAt) && Number.isFinite(sampledAt) && sampledAt >= queue.startedAt * 1000);
  const order = queue?.order ?? [];
  const currentIndex = sameRun && currentId && currentId === program.current
    ? order.findIndex(track => track.id === currentId) : -1;
  const atQueueHead = Number.isInteger(queue?.index) && queue.index >= 0 && currentIndex === queue.index;
  const crossingOver = playing && Number.isInteger(queue?.index) && queue.index >= 0 &&
    queue.phase === 'mixing' && program?.sessionPhase === 'mixing' && currentIndex === queue.index + 1;
  const successor = queue?.active && (atQueueHead || crossingOver)
    ? order[currentIndex + 1] : null;
  const upcoming = successor?.id && successor.id !== currentId && successor.title ? successor : null;
  // Program and queue are sampled separately. Its countdown belongs to the
  // current pair only when the IDs and playback phase still agree.
  const scheduledPhase = queue?.phase === 'playing' || queue?.phase === 'mixing';
  // Queue work is current even while the native beat clock refreshes. A
  // confirmed pause and a different playback run still clear the fallback.
  const activeQueue = sameRun && scheduledPhase && !paused;
  const timingMatches = Boolean(playing && upcoming && atQueueHead && scheduledPhase && !queue.handoffHeld &&
    program.nextTrack?.id === upcoming.id && program.sessionPhase === queue.phase);

  const verifiedHold = sameRun && playing && queue.active === false && queue.phase === 'takeover' &&
    program.sessionPhase === queue.phase && queue.rolling?.status === 'held' &&
    queue.rolling.reason === 'verified-exit' && currentId && currentId === program.current &&
    currentId === queue.rolling.currentId;
  let state = verifiedHold ? 'held' : 'hidden';
  if (upcoming) state = 'committed';
  else if (queue?.active && (playing || activeQueue)) {
    const search = sameRun ? queue.search?.status : null;
    const preparation = sameRun ? queue.stagedStatus : null;
    const rolling = sameRun ? queue.rolling?.status : null;
    if (['needs-analysis', 'analyzing', 'ready'].includes(preparation)) state = 'preparing';
    else if (['queued', 'searching', 'reading'].includes(search)) state = 'searching';
    else if (preparation === 'blocked') state = 'stalled';
    else if (rolling === 'searching' || rolling === 'ranking') state = 'searching';
    else if (!preparation && rolling === 'held') state = 'unverified';
    else state = 'awaiting';
  }

  return {
    upcoming, timingMatches, visible: state !== 'hidden', state, recordingId: upcoming?.id || '',
    label: upcoming ? [displayTrackTitle(upcoming.title), upcoming.artist].filter(Boolean).join(' · ') : labels[state] || '',
  };
}
