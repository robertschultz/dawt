import { displayTrackTitle } from './display-track-title.mjs';
import { PROGRAM_MAX_AGE_MS } from '../../src/program-clock.mjs';

const labels = {
  preparing: 'Preparing the next track',
  searching: 'Finding a track',
  stalled: 'Track preparation stalled',
  unverified: 'No verified next track',
  held: 'Queue on hold',
  awaiting: 'Awaiting next track',
  'finding-opening': 'Finding the opening track',
  'loading-opening': 'Loading the opening track',
};

const searchInProgress = status => ['queued', 'searching', 'reading'].includes(status);
const isOpening = state => state === 'finding-opening' || state === 'loading-opening';

function heldOverlap({ currentId, program, queue, booth, now, pair }) {
  const sample = booth?.sampledAt;
  if (booth?.sessionId !== queue.id ||
    !Number.isFinite(sample) || Math.abs(now - sample * 1000) >= PROGRAM_MAX_AGE_MS ||
    sample * 1000 + 1 < program.clock.sampledAtUnixMs || !Array.isArray(booth.boothDecks)) return '';

  const rows = booth.boothDecks;
  const playingDeck = id => {
    const matches = rows.filter(row => row?.id === id);
    const row = matches[0];
    return matches.length === 1 && row.loaded === true && row.playing === true &&
      !row.unavailable && !row.standby && [1, 2, 3, 4].includes(row.deck) &&
      rows.filter(other => other?.deck === row.deck).length === 1 ? row : null;
  };
  const outgoingDeck = playingDeck(pair.from);
  const incomingDeck = playingDeck(pair.to);
  if (!outgoingDeck || !incomingDeck) return '';

  const other = currentId === pair.from ? incomingDeck : outgoingDeck;
  const title = displayTrackTitle(other.title || queue.order?.find(row => row.id === other.id)?.title);
  const deck = `Deck ${'ABCD'[other.deck - 1]}`;
  return title ? `Mix held · ${title} on ${deck}` : `Mix held · ${deck} also playing`;
}

export function upNext({ currentId, program, queue, booth, playing, paused, now = Date.now() }) {
  const sampledAt = program?.clock?.sampledAtUnixMs;
  const sameSession = Boolean(queue?.id && program?.session === queue.id);
  // Engine instance IDs survive set restarts. A program sample must belong
  // to this playback run before it can be paired with the queue.
  const sameRun = sameSession &&
    Number.isFinite(queue.startedAt) && Number.isFinite(sampledAt) && sampledAt >= queue.startedAt * 1000;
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

  const matchingTakeover = sameSession && playing && !paused && queue.active === false &&
    queue.phase === 'takeover' && program.sessionPhase === queue.phase &&
    currentId && currentId === program.current;
  const pair = queue?.heldHandoff;
  const exactHeldRun = matchingTakeover && sameRun && queue.handoffHeld === true &&
    pair?.from && pair.to && pair.from !== pair.to && (currentId === pair.from || currentId === pair.to);
  const overlap = exactHeldRun ? heldOverlap({ currentId, program, queue, booth, now, pair }) : '';
  const handoffHold = exactHeldRun && (currentId === pair.from || overlap);
  const verifiedHold = matchingTakeover && sameRun && queue.rolling?.status === 'held' &&
    queue.rolling.reason === 'verified-exit' && currentId === queue.rolling.currentId;
  // A held opener can be the exact playing record before the Engine
  // establishes startedAt. Use its own request boundary in that case.
  const startup = queue?.startup;
  const guardedOpening = matchingTakeover && (queue.startedAt == null || sameRun) &&
    queue.handoffHeld === true && queue.playbackBlock && startup?.status === 'playback-held' &&
    order[0]?.id === currentId && Number.isFinite(sampledAt);
  const openingHold = guardedOpening && startup.openingId === currentId &&
    Number.isFinite(startup.requestedAt) && sampledAt >= startup.requestedAt * 1000;
  // An older relay can still report a booth-wide block for a single opener
  // without attributing this playback to a particular request.
  const legacyHold = guardedOpening && order.length === 1 &&
    startup.openingId === undefined && startup.requestedAt === undefined;
  let state = handoffHold || verifiedHold || openingHold || legacyHold ? 'held' : 'hidden';
  if (upcoming) state = 'committed';
  else if (queue?.active && !queue.playbackBlock && queue.phase === 'discovering' &&
    queue.search?.opening === true && searchInProgress(queue.search.status)) state = 'finding-opening';
  else if (queue?.active && !queue.playbackBlock && queue.phase === 'loading' &&
    ['loading', 'starting'].includes(startup?.status)) state = 'loading-opening';
  else if (queue?.active && (playing || activeQueue) && !paused) {
    const search = sameRun ? queue.search?.status : null;
    const preparation = sameRun ? queue.stagedStatus : null;
    const rolling = sameRun ? queue.rolling?.status : null;
    if (['needs-analysis', 'analyzing', 'ready'].includes(preparation)) state = 'preparing';
    else if (searchInProgress(search)) state = 'searching';
    else if (preparation === 'blocked') state = 'stalled';
    else if (rolling === 'searching' || rolling === 'ranking') state = 'searching';
    else if (!preparation && rolling === 'held') state = 'unverified';
    else state = 'awaiting';
  }

  return {
    upcoming, timingMatches, visible: state !== 'hidden', state, recordingId: upcoming?.id || '',
    label: upcoming ? [displayTrackTitle(upcoming.title), upcoming.artist].filter(Boolean).join(' · ')
      : handoffHold ? overlap || 'Mix held'
      : openingHold ? 'Queue on hold · Check VirtualDJ' : labels[state] || '',
  };
}

export function nowPlayingMode({ next, hasTitle, finished, recordingPlaying, boothCam, hudEnabled }) {
  if (boothCam || !hudEnabled || finished) return 'hidden';
  if (hasTitle && (!isOpening(next.state) || recordingPlaying)) return 'track';
  return next.visible && !next.upcoming ? 'status' : 'hidden';
}
