import assert from 'node:assert/strict';
import test from 'node:test';
import { crateSelectionTarget } from '../src/crate-records.mjs';
import { nowPlayingMode, upNext } from '../src/up-next.mjs';

const tracks = ['One', 'Two', 'Three', 'Four', 'Five'].map((title, id) =>
  ({ id: String(id), title, artist: 'Fixture Artist' }));
const session = 'fixture-run';
const startedAt = 120;

function project({
  current = 0, next, index = current, order = tracks, playing = true, paused = false, active = true,
  phase = 'playing', programPhase = phase, programSession = session,
  sampledAtUnixMs = startedAt * 1000 + 500, ...status
} = {}) {
  return upNext({
    currentId: tracks[current]?.id,
    program: { session: programSession, current: tracks[current]?.id,
      sessionPhase: programPhase, nextTrack: tracks[next], clock: { sampledAtUnixMs } },
    queue: { id: session, active, order, index, phase, startedAt, ...status }, playing, paused,
  });
}

test('Up Next stays visible through three handoffs and only labels committed successors', () => {
  const rows = [
    project({ next: 1, order: tracks.slice(0, 2) }),
    project({ current: 1, next: 1, index: 0, phase: 'mixing',
      order: tracks.slice(0, 2), rolling: { status: 'searching' } }),
    project({ current: 1, next: 2, order: tracks.slice(0, 2), stagedStatus: 'analyzing', staged: tracks }),
    project({ current: 1, next: 2, order: tracks.slice(0, 2), stagedStatus: 'blocked', staged: tracks }),
    project({ current: 1, order: tracks.slice(0, 2), stagedStatus: 'blocked', search: { status: 'reading' } }),
    project({ current: 1, next: 2, order: tracks.slice(0, 3) }),
    project({ current: 2, next: 3, order: tracks.slice(0, 4) }),
    project({ current: 3, order: tracks.slice(0, 4) }),
    project({ current: 3, next: 4 }),
  ];
  assert.ok(rows.every(row => row.visible));
  assert.deepEqual(rows.map(row => row.label), [
    'Two · Fixture Artist', 'Finding a track', 'Preparing the next track',
    'Track preparation stalled', 'Finding a track', 'Three · Fixture Artist',
    'Four · Fixture Artist', 'Awaiting next track', 'Five · Fixture Artist',
  ]);
  assert.deepEqual(rows.map(row => row.recordingId), ['1', '', '', '', '', '2', '3', '', '4']);
  assert.deepEqual(rows.map(row => row.timingMatches), [true, false, false, false, false, true, true, false, true]);
});

test('a stale program snapshot cannot show a previous or alternate track', () => {
  const previous = project({ current: 1, next: 2, index: 2 });
  assert.equal(previous.visible, true);
  assert.equal(previous.recordingId, '');
  assert.equal(previous.timingMatches, false);

  const alternate = project({ current: 2, next: 1 });
  assert.equal(alternate.upcoming, tracks[3]);
  assert.equal(alternate.timingMatches, false);

  const sameTitle = project({ current: 2, next: 4, order: [...tracks.slice(0, 3), { ...tracks[3], title: tracks[4].title }] });
  assert.equal(sameTitle.recordingId, '3');
  assert.equal(sameTitle.timingMatches, false);
});

test('a brief native clock gap keeps current-run queue work visible without a stale countdown', () => {
  const tail = { next: 1, order: tracks.slice(0, 1), rolling: { status: 'searching' } };
  const gap = { ...tail, playing: false };
  assert.deepEqual([project(tail),project(gap),project(tail)].map(row => row.label),
    ['Finding a track','Finding a track','Finding a track']);
  assert.equal(project({ ...gap, phase: 'mixing', stagedStatus: 'analyzing' }).label, 'Preparing the next track');
  assert.equal(project({ ...gap, order: tracks.slice(0, 2) }).timingMatches, false);
  for (const change of [{ paused: true }, {active: false}, {phase: 'stopping'},
    {phase: 'takeover'}, {programSession: 'older-run'}, {sampledAtUnixMs: startedAt * 1000 - 1}]) {
    assert.equal(project({ ...gap, ...change }).visible, false, JSON.stringify(change));
  }
});

test('a successor can be shown during crossover without using the preceding mix countdown', () => {
  const crossover = project({ current: 1, next: 2, index: 0, phase: 'mixing' });
  assert.equal(crossover.upcoming, tracks[2]);
  assert.equal(crossover.timingMatches, false);
  assert.equal(project({ current: 1, next: 2, index: 0 }).recordingId, '');
  assert.equal(project({ current: 1, next: 2, index: 0, phase: 'mixing', programPhase: 'playing' }).recordingId, '');
  assert.equal(project({ current: 2, next: 3, index: 0, phase: 'mixing' }).recordingId, '');
  assert.equal(project({ current: 1, next: 2, programPhase: 'mixing' }).timingMatches, false);
});

test('the record gesture ignores a previous or mismatched mix timer', () => {
  const target = (display, mixing) => crateSelectionTarget(display.upcoming, {
    mixing, transitionIn: display.timingMatches ? 12 : null,
  });
  assert.equal(target(project({ current: 1, next: 2, index: 0, phase: 'mixing' }), true), '');
  assert.equal(target(project({ current: 1, next: 3 }), false), '');
  assert.equal(target(project({ current: 1, next: 2 }), false), tracks[2].id);
});

test('restarting the same set cannot reuse the previous run’s countdown', () => {
  const replay = project({ next: 1, startedAt: 130, stagedStatus: 'analyzing' });
  assert.equal(replay.label, 'Awaiting next track');
  assert.equal(replay.recordingId, '');
  assert.equal(replay.timingMatches, false);
  const current = project({ next: 1, startedAt: 130, sampledAtUnixMs: 130000 });
  assert.equal(current.recordingId, '1');
  assert.equal(current.timingMatches, true);
  assert.equal(project({ next: 1, sampledAtUnixMs: null }).recordingId, '');
  assert.equal(project({ next: 1, startedAt: null }).recordingId, '');
});

test('only a running, unheld blend can use a verified countdown', () => {
  assert.equal(project({ next: 1, phase: 'mixing' }).timingMatches, true);
  for (const phase of ['stopping', 'takeover', 'error']) {
    assert.equal(project({ next: 1, phase }).timingMatches, false, phase);
  }
  const held = project({ next: 1, handoffHeld: true });
  assert.equal(held.recordingId, '1');
  assert.equal(held.timingMatches, false);
});

test('a stale session or inactive set cannot lend titles or preparation status', () => {
  const previousRun = project({ next: 1, programSession: 'previous-run', stagedStatus: 'analyzing' });
  assert.equal(previousRun.label, 'Awaiting next track');
  assert.equal(previousRun.recordingId, '');
  assert.equal(previousRun.timingMatches, false);
  assert.equal(project({ next: 1, active: false, playing: false }).visible, false);
  assert.equal(project({ next: 1, index: -1 }).recordingId, '');
  assert.equal(project({ next: 1, order: tracks.slice(1) }).recordingId, '');
  assert.equal(project({ next: 1, order: [tracks[0], tracks[0]] }).recordingId, '');
});

test('an active queue without a verified successor can resume search and preparation', () => {
  const held = { order: tracks.slice(0, 1), rolling: { status: 'held' } };
  const rows = [project(held), project({ ...held, search: { status: 'reading' } }),
    project({ ...held, stagedStatus: 'ready' }), project({ ...held, next: 1, order: tracks })];
  assert.deepEqual(rows.map(row => row.label), [
    'No verified next track', 'Finding a track', 'Preparing the next track', 'Two · Fixture Artist',
  ]);
  assert.ok(rows.every(row => row.visible));
  assert.deepEqual(rows.map(row => row.recordingId), ['', '', '', '1']);
  assert.equal(project({ ...held, stagedStatus: 'blocked' }).label, 'Track preparation stalled');
  assert.equal(project({ ...held, stagedStatus: 'needs-review' }).state, 'awaiting');
});

test('only the verified playing record can keep Up Next visible during an automatic handoff hold', () => {
  const hold = {active: false, phase: 'takeover', index: 1, current: 1, next: 2,
    rolling: {status: 'held', reason: 'verified-exit', currentId: tracks[1].id}};
  assert.deepEqual(project(hold), {upcoming: null, timingMatches: false, visible: true,
    state: 'held', recordingId: '', label: 'Queue on hold'});
  for (const change of [{playing: false}, {current: 3}, {programPhase: 'playing'},
    {programSession: 'older-run'}, {sampledAtUnixMs: startedAt * 1000 - 1}, {rolling: false},
    {rolling: {status: 'held', reason: 'manual-takeover', currentId: tracks[1].id}}]) {
    assert.equal(project({...hold, ...change}).visible, false, JSON.stringify(change));
  }
  const resumed = project({current: 1, next: 2});
  assert.equal(resumed.recordingId, tracks[2].id);
  assert.equal(resumed.timingMatches, true);
});

test('a guarded, currently playing opener shows the hold even before the playing boundary exists', () => {
  const startup = {status: 'playback-held', openingId: tracks[0].id, requestedAt: startedAt};
  const hold = {active: false, phase: 'takeover', startedAt: null, next: 1, order: tracks.slice(0, 1),
    startup, handoffHeld: true, playbackBlock: {title: 'Restart blocked for deck check'}};
  assert.deepEqual(project(hold), {upcoming: null, timingMatches: false, visible: true,
    state: 'held', recordingId: '', label: 'Queue on hold · Check VirtualDJ'});
  assert.equal(project({...hold, startup: {status: 'playback-held'}}).label, 'Queue on hold');
  assert.equal(project({...hold, order: tracks, startup: {status: 'playback-held'}}).visible, false);
  for (const change of [{playing: false}, {paused: true}, {programPhase: 'playing'}, {phase: 'ready'},
    {programSession: 'other'}, {current: 1}, {handoffHeld: false}, {playbackBlock: null},
    {sampledAtUnixMs: null}, {sampledAtUnixMs: startedAt * 1000 - 1}, {startedAt: 140},
    {startup: {...startup, openingId: tracks[1].id}},
    {startup: {...startup, requestedAt: null}}, {startup: {...startup, status: 'playback-unconfirmed'}}]) {
    assert.equal(project({...hold, ...change}).visible, false, JSON.stringify(change));
  }
  const resumed = project({next: 1, startup});
  assert.equal(resumed.recordingId, tracks[1].id);
  assert.equal(resumed.timingMatches, true);
});

test('opening search and loading have a compact HUD before a recording is confirmed', () => {
  const discovery = {current: -1, playing: false, order: [], startedAt: null, phase: 'discovering',
    search: {status: 'searching', opening: true}};
  const finding = project(discovery);
  const loading = project({...discovery, phase: 'loading', startup: {status: 'starting'}});
  const mode = (next, options) => nowPlayingMode({next, hudEnabled: true, ...options});
  assert.deepEqual([finding.label, loading.label], ['Finding the opening track', 'Loading the opening track']);
  for (const state of [finding, loading]) {
    assert.equal(state.upcoming, null);
    assert.equal(state.timingMatches, false);
    assert.equal(mode(state), 'status');
    assert.equal(mode(state, {hasTitle: true}), 'status');
    assert.equal(mode(state, {hasTitle: true, recordingPlaying: true}), 'track');
    assert.equal(mode(state, {hudEnabled: false}), 'hidden');
    assert.equal(mode(state, {boothCam: true}), 'hidden');
    assert.equal(mode(state, {finished: true}), 'hidden');
  }
  for (const change of [{active: false}, {phase: 'idle'}, {phase: 'loading'},
    {search: {status: 'searching'}}, {search: {status: 'complete', opening: true}}]) {
    const inactive = project({...discovery, ...change});
    assert.equal(mode(inactive), 'hidden', JSON.stringify(change));
    assert.equal(mode(inactive, {hasTitle: true}), 'track', JSON.stringify(change));
  }
});

test('finished analysis does not mask a new search or hold', () => {
  const tail = { order: tracks.slice(0, 1), analysis: { status: 'ready' } };
  assert.equal(project({ ...tail, search: { status: 'reading' } }).state, 'searching');
  assert.equal(project({ ...tail, rolling: { status: 'ranking' } }).state, 'searching');
  assert.equal(project({ ...tail, rolling: { status: 'held' } }).state, 'unverified');
  assert.equal(project({ ...tail, rolling: { status: 'preparing' } }).state, 'awaiting');
  assert.equal(project({ ...tail, analysis: { status: 'blocked' } }).state, 'awaiting');
});
