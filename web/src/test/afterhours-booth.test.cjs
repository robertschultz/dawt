const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { before, after, beforeEach, test } = require('node:test');

const records = ['a', 'b', 'c', 'd'].map((letter, index) => ({
  id: 'virtualdj:' + letter.repeat(64), title: `Track ${letter.toUpperCase()}`,
  artist: 'Fixture Artist', bpm: 124 + index,
}));
const ids = records.map(track => track.id);
const token = 'local-fixture-token';
let server, adapter, session, program, agent, voice, calls, reads, rejectAction, controlOverride, oversizedActions;

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    if (req.method === 'POST') calls.push([req.url, body, req.headers['x-dj-token']]);
    else reads.push(req.url);
    let result;
    if (body && req.headers['x-dj-token'] !== token) {
      res.writeHead(403);
      result = { error: 'Fixture token missing.' };
    } else if (rejectAction && body?.action === rejectAction) {
      res.writeHead(409);
      result = { error: 'Fixture transport declined.' };
    } else if (oversizedActions.has(body?.action)) {
      const status = oversizedActions.get(body.action);
      res.writeHead(status);
      if (body.action === 'start' && status === 202) Object.assign(session, { active: true, phase: 'loading' });
      result = { ...session, analysis: 'x'.repeat(3_000_001) };
    } else if (req.url === '/api/control-state?program=summary' && controlOverride) return controlOverride(res);
    else if (req.url === '/api/config') result = { service: 'afterhours-music', token };
    else if (req.url === '/api/control-state?program=summary') result = { program, telemetry: session.telemetry };
    else if (req.url === '/api/set-session?view=live') {
      const { analysis, aiReview, transitions, tempoSchedule, ...compact } = session;
      if (compact.executionPlan) {
        const { id, applied } = compact.executionPlan;
        compact.executionPlan = { id, applied };
      }
      if (compact.queuedUpdate) {
        const { id, tracks, status, reason } = compact.queuedUpdate;
        compact.queuedUpdate = { id, tracks, status, reason };
      }
      result = compact;
    }
    else if (req.url === '/api/set-session' || req.url === '/api/library') result = session;
    else if (req.url === '/api/voice') result = voice;
    else if (req.url === '/api/dj-agent' && body?.action === 'settings') {
      assert.deepEqual(body.expected, agent.settings.expected);
      agent.settings.mixCadence = session.mixCadence = body.change.value;
      agent.settings.receipt = { id: body.requestId, status: 'confirmed', message: 'Mix cadence saved for the next set.' };
      result = agent;
    }
    else if (req.url.split('?')[0] === '/api/dj-agent') result = agent;
    else { res.writeHead(404); result = { error: 'Fixture endpoint missing.' }; }
    res.end(JSON.stringify(result));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.DOT_AFTERHOURS_PORT = String(server.address().port);
  adapter = require('../native-afterhours.cjs');
});

after(async () => {
  if (!server) return;
  const closed = once(server, 'close');
  server.close();
  await closed;
});

beforeEach(() => {
  session = { id: 'fixture', phase: 'ready', active: false, index: -1, order: records.slice(0, 2),
    candidates: records, maxTempoShift: 8, telemetry: { sampledAt: Date.now() / 1000, decks: [] } };
  program = null;
  agent = { status: 'idle' };
  voice = { configured: true, model: 'gpt-live-1.1', voice: 'gleam', status: 'idle' };
  calls = [];
  reads = [];
  rejectAction = null;
  controlOverride = null;
  oversizedActions = new Map();
});

const requests = () => calls.map(([path, body]) => [path, body]);

test('loopback control reads reject redirects and oversized responses', async () => {
  controlOverride = res => res.writeHead(307, { Location: '/api/config' }).end();
  await assert.rejects(adapter.getState(), { status: 503 });
  controlOverride = res => res.end('x'.repeat(3_000_001));
  await assert.rejects(adapter.getState(), /oversized response/);
});

test('saved playlists load and play through two exact Engine requests', async () => {
  const path='beatport:/Winter Test';
  session.playlistAvailable=true;
  session.playlist={id:'playlist-fixture',name:'Winter Test',status:'ready',count:34,position:0,path,
    message:'Playlist is ready.',recordings:ids};
  const loaded=await adapter.run({action:'playlist-load',path:' '+path+' ',
    expected:{sessionId:'fixture',startedAt:null,planId:null,queueTotal:2}});
  assert.deepEqual(loaded.playlist,{id:'playlist-fixture',name:'Winter Test',status:'ready',count:34,
    position:0,ownsQueue:false,orderMode:'saved',message:'Playlist is ready.'});
  assert.equal(loaded.playlistOwnsQueue,false);
  await adapter.run({action:'playlist-start',expected:{sessionId:'fixture',playlistId:'playlist-fixture'}});
  assert.deepEqual(requests(),[
    ['/api/set-session',{action:'playlist-load',path,
      expected:{sessionId:'fixture',startedAt:null,planId:null,queueTotal:2}}],
    ['/api/set-session',{action:'playlist-start',expected:{sessionId:'fixture',playlistId:'playlist-fixture'}}],
  ]);
  assert.ok(calls.every(call=>call[2]===token));
});

test('Smart Shuffle only forwards a supported order on a scoped playlist load', async () => {
  const load={action:'playlist-load',path:'beatport:/Mix Fixture',orderMode:'smart-shuffle',
    expected:{sessionId:'fixture',startedAt:null,planId:null,queueTotal:2}};
  session.playlistAvailable=true;
  await assert.rejects(adapter.run(load),{status:409});
  assert.equal(calls.length,0);
  session.playlistOrderModes=['saved','smart-shuffle','unknown-mode'];
  session.playlist={id:'shuffled-fixture',name:'Mix Fixture',status:'ready',count:2,orderMode:'smart-shuffle'};
  const loaded=await adapter.run(load);
  assert.deepEqual(loaded.playlistOrderModes,['saved','smart-shuffle']);
  assert.equal(loaded.playlist.orderMode,'smart-shuffle');
  assert.deepEqual(requests(),[['/api/set-session',load]]);
  await assert.rejects(adapter.run({...load,orderMode:'shuffle-anything'}),/Choose saved order or Smart Shuffle/);
  assert.equal(calls.length,1);
});

test('a separate playlist preview cannot unlock the previous fixed set', async () => {
  session.playlistAvailable=true;
  session.playlistOwnsQueue=true;
  session.playlist={id:'new-preview',name:'Another playlist',status:'ready',count:34,position:0,ownsQueue:false};
  const {state}=await adapter.getState();
  assert.equal(state.playlist.ownsQueue,false);
  assert.equal(state.playlistOwnsQueue,true);
});

test('saved playlist controls issue no mutation for a stale selection, an active set, or an old Engine', async () => {
  const start={action:'playlist-start',expected:{sessionId:'fixture',playlistId:'another'}};
  const load={action:'playlist-load',path:'beatport:/Winter Test',
    expected:{sessionId:'fixture',startedAt:null,planId:null,queueTotal:2}};
  await assert.rejects(adapter.run(load),{status:409});
  session.playlistAvailable=true;
  session.playlist={id:'playlist-fixture',name:'Winter Test',status:'ready',count:2};
  await assert.rejects(adapter.run(start),{status:409});
  await assert.rejects(adapter.run({...load,expected:{...load.expected,queueTotal:1}}),{status:409});
  session.active=true;
  await assert.rejects(adapter.run(load),{status:409});
  assert.equal(calls.length,0);
});

test('booth starts measured, quick, and short blend sets through one Hyphy Engine path', async t => {
  for (const scenario of [
    { label: 'measured', options: {}, seconds: 30, style: 'phrase', measured: true, blend: null },
    { label: 'quick', options: { seconds: 20 }, seconds: 20, style: 'quick', measured: false, blend: null },
    { label: 'short blend', options: { blendSeconds: 15 }, seconds: 60, style: 'quick', measured: false, blend: 15 },
  ]) {
    await t.test(scenario.label, async () => {
      calls = [];
      await adapter.run({ action: 'start', ids: ids.slice(0, 2), ...scenario.options });
      assert.deepEqual(requests(), [
        ['/api/set-session', { action: 'plan', ids: ids.slice(0, 2), seconds: scenario.seconds, excerptBars: 0,
          maxTempoShift: 8, mixStyle: scenario.style, quickBlendSeconds: scenario.blend }],
        ['/api/set-session', { action: 'start', prepareWhilePlaying: scenario.measured, rollingQueue: true }],
      ]);
      assert.ok(calls.every(call => call[2] === token));
    });
  }
});

test('booth prevents concurrent starts, duplicate tracks, and dispatch after a declined plan', async () => {
  const first = adapter.run({ action: 'start' });
  await assert.rejects(adapter.run({ action: 'start' }), { status: 409 });
  await first;
  calls = [];
  await assert.rejects(adapter.run({ action: 'start', ids: [ids[0], ids[0]] }), /unique recordings/);
  assert.deepEqual(calls, []);
  rejectAction = 'plan';
  await assert.rejects(adapter.run({ action: 'start' }), { status: 409 });
  assert.deepEqual(calls.map(call => call[1].action), ['plan']);
});

test('all saved cadence modes route through measured phrase starts', async () => {
  for (const mode of ['measured','test-30','test-60']) {
    session.mixCadence = mode;
    calls = [];
    await adapter.run({ action: 'start' });
    assert.deepEqual(requests(), [
      ['/api/set-session', { action: 'plan', ids: ids.slice(0, 2), useMixCadence: true, excerptBars: 0,
        maxTempoShift: 8, mixStyle: 'phrase', quickBlendSeconds: null }],
      ['/api/set-session', { action: 'start', prepareWhilePlaying: true, rollingQueue: true }],
    ]);
  }
});

test('starting an unchanged ready plan keeps its applied measured cues and cadence', async () => {
  Object.assign(session, { mixStyle: 'phrase', mixCadence: 'test-60', entryCadence: [30],
    executionPlan: { id: 'applied-plan', applied: true } });
  const chosen = ids.slice(0, 2);
  await adapter.run({ action: 'start' });
  const [[endpoint, { startRequestId, ...guarded }]] = requests();
  assert.equal(endpoint, '/api/set-session');
  assert.match(startRequestId, /^[a-f0-9]{32}$/);
  assert.deepEqual(guarded, { action: 'start', rollingQueue: true,
    expected: { sessionId: 'fixture', planId: 'applied-plan', trackIds: chosen } });
  assert.equal(calls.length, 1);

  calls = [];
  rejectAction = 'start';
  await assert.rejects(adapter.run({ action: 'start', ids: chosen }), { status: 409 });
  assert.deepEqual(calls.map(([, body])=>body.action), ['start']);
  assert.match(calls[0][1].startRequestId, /^[a-f0-9]{32}$/);

  calls = [];
  rejectAction = null;
  await adapter.run({ action: 'start', ids: [...chosen].reverse() });
  assert.deepEqual(calls.map(([, body])=>body.action), ['plan','start']);
  assert.equal(calls[0][1].useMixCadence, true);

  calls = [];
  await adapter.run({ action: 'start', seconds: 20 });
  assert.deepEqual(calls.map(([, body])=>body.action), ['plan','start']);
  assert.equal(calls[0][1].mixStyle, 'quick');
});

test('booth saves the next cadence without mutating the active set', async () => {
  Object.assign(session, { active: true, phase: 'playing', startedAt: 1, mixStyle: 'phrase', mixCadence: 'test-30', entryCadence: [30] });
  agent.settings = { capabilities: ['mixCadence'], mixCadence: 'test-30', expected: { sessionId: 'fixture', revision: 4 } };
  const changed = await adapter.run({ action: 'mix-cadence', mode: 'test-60', previous: 'test-30' });
  assert.equal(changed.mixCadence, 'test-60');
  assert.deepEqual(changed.activeEntryCadence, [30]);
  assert.match(changed.mixCadenceMessage, /next set/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], '/api/dj-agent');
  assert.deepEqual(calls[0][1].change, { kind: 'mixCadence', value: 'test-60' });
  assert.equal(calls[0][2], token);
  await assert.rejects(adapter.run({ action: 'mix-cadence', mode: 'measured', previous: 'test-30' }), { status: 409 });
  assert.equal(calls.length, 1);
  assert.equal((await adapter.getState()).state.mixCadence, 'test-60');
});

test('an unchanged stopped measured plan is held without discarding its cues', async () => {
  const executionPlan = { id: 'applied-plan', applied: true };
  Object.assign(session, { phase: 'stopped', mixStyle: 'phrase', mixCadence: 'test-60', entryCadence: [30], executionPlan });
  await assert.rejects(adapter.run({ action: 'start' }), { status: 409, message: /Reapply the saved mix plan.*New set/ });
  assert.deepEqual(calls, []);
  assert.equal(session.executionPlan, executionPlan);
  assert.deepEqual(session.entryCadence, [30]);
});

test('a long active set uses the compact queue for polling and native action context', async () => {
  const order = Array.from({ length: 240 }, (_, i) => ({
    id: `virtualdj:${i.toString(16).padStart(64, '0')}`, title: `Recording ${i}`, bpm: 124,
  }));
  const index = order.length - 2;
  const [current, next] = order.slice(index);
  const staged = { id: ids[0], title: 'Staged recording', bpm: 124 };
  Object.assign(session, { active: true, phase: 'playing', index, order, startedAt: 12,
    analysis: 'x'.repeat(3_000_001), executionPlan: { id: 'applied-plan', applied: true },
    mixPlans: [...Array(index), { label: 'Queued blend', reason: 'Measured cue' }],
    copilot: { mode: 'leading' }, queuedUpdate: { id: 'draft', status: 'analyzing', tracks: [...order, staged] },
  });
  program = { current: current.id, playing: true, library: order, nextTrack: next };
  const snapshot = await adapter.getState();
  assert.equal(snapshot.state.order[snapshot.state.index].id, current.id);
  assert.equal(snapshot.program.nextTrack.id, next.id);
  assert.equal(snapshot.state.nextBlend.nextId, next.id);
  assert.equal(snapshot.state.staged.at(-1).id, staged.id);
  assert.equal(snapshot.state.canMixNow, true);
  assert.deepEqual(reads, ['/api/control-state?program=summary', '/api/set-session?view=live']);

  await adapter.run({ action: 'mix' });
  assert.deepEqual(requests()[0][1].expected, { sessionId: 'fixture', startedAt: 12,
    planId: 'applied-plan', index, trackIds: [current.id, next.id] });
  assert.equal(reads.at(-1), '/api/set-session?view=live');
});

test('an accepted oversized start uses a compact read without repeating plan or start', async () => {
  oversizedActions.set('start', 202);
  const receipt = await adapter.run({ action: 'start' });
  assert.equal(receipt.phase, 'loading');
  assert.equal(receipt.active, true);
  assert.deepEqual(requests().map(([, body]) => body.action), ['plan', 'start']);
  assert.deepEqual(reads, ['/api/config', '/api/set-session?view=live', '/api/set-session?view=live']);

  session.active = false;
  calls = [];
  reads = [];
  oversizedActions.set('plan', 409);
  await assert.rejects(adapter.run({ action: 'start' }), /oversized response/);
  assert.deepEqual(requests().map(([, body]) => body.action), ['plan']);
  assert.deepEqual(reads, ['/api/config', '/api/set-session?view=live']);
});

test('crate, mix, takeover and stop preserve exact native action routing', async () => {
  await adapter.run({ action: 'search', query: '  Fixture Artist  ' });
  await adapter.run({ action: 'queue', id: ids[0] });
  await adapter.run({ action: 'reorder', ids: ids.slice(0, 2).reverse() });
  Object.assign(session, { active: true, phase: 'playing', index: 0, startedAt: 12,
    executionPlan: { id: 'applied-plan', applied: true } });
  await adapter.run({ action: 'queue', id: ids[2] });
  await assert.rejects(adapter.run({ action: 'start' }), /already active/);
  await adapter.run({ action: 'mix' });
  await adapter.run({ action: 'takeover' });
  await adapter.run({ action: 'stop' });
  const history = requests();
  assert.equal(typeof history[4][1].commandId, 'string');
  delete history[4][1].commandId;
  assert.deepEqual(history, [
    ['/api/library', { action: 'search', query: 'Fixture Artist', bpmMin: 40, bpmMax: 300 }],
    ['/api/library', { action: 'queue', trackId: ids[0] }],
    ['/api/set-session', { action: 'setlist', operation: 'reorder', ids: [ids[1], ids[0]] }],
    ['/api/set-session', { action: 'insert-track', trackId: ids[2] }],
    ['/api/set-session', { action: 'copilot', command: 'go', expected: {
      sessionId: 'fixture', startedAt: 12, planId: 'applied-plan', index: 0, trackIds: ids.slice(0, 2),
    } }],
    ['/api/set-session', { action: 'takeover' }],
    ['/api/set-session', { action: 'stop' }],
  ]);
});

test('a settled Talk receipt outranks unrelated preparation on its own request', async () => {
  const sessionId = 'talk-session';
  const messageId = 'fresh-request';
  const delegate = { action: 'delegate', text: 'Start a fresh set', messageId, sessionId };
  const progress = { action: 'progress', messageId, sessionId };
  const message = 'Finish cleanup on spare deck 3.';
  agent = { status: 'held', evaluating: true, preparation: { id: 'another-operation' },
    playbackRequest: { id: messageId, status: 'failed', message } };
  const expected = { message, working: false, phase: 'held', freshStart: false };
  const blocked = ['failed', 'blocked', 'cancelled', 'expired', 'manual'];
  assert.deepEqual(await adapter.voice(delegate), { ...expected, blocked: true });
  for (const status of ['failed', 'blocked', 'cancelled', 'expired', 'ended', 'playing', 'stopped',
                        'completed', 'manual', 'clarifying']) {
    agent.playbackRequest.status = status;
    assert.deepEqual(await adapter.voice(progress), blocked.includes(status) ? { ...expected, blocked: true } : expected, status);
  }
  agent.playbackRequest.status = 'starting';
  assert.equal((await adapter.voice(progress)).working, true);
  agent.playbackRequest.status = 'failed';
  agent.playbackRequest.id = 'another-request';
  assert.equal((await adapter.voice(progress)).working, true);
  agent.messages = [{ id: messageId + '-reply', source: 'engine', playbackStatus: 'blocked', text: message }];
  assert.deepEqual(await adapter.voice(progress), { ...expected, blocked: true });
});

test('Talk delegates a fresh play request and immediate stop to Hyphy Engine, then releases the peer', async () => {
  assert.equal((await adapter.voice({ action: 'status' })).voice, 'gleam');
  await assert.rejects(adapter.voice({ action: 'start' }), /Start Talk from the booth/);
  await adapter.voice({ action: 'start', approveRequest: true, requestId: 'talk-start', sdp: 'fixture-sdp', clientLease: true });
  const sessionId = 'talk-session';
  const play = { action: 'delegate', text: 'Please play Daft Punk', messageId: 'play-request', sessionId };
  agent = { status: 'searching', playbackRequest: { id: play.messageId, status: 'choosing', message: 'Searching', freshQueue: true } };
  assert.deepEqual(await adapter.voice(play), { message: 'Searching', working: true, phase: 'searching', freshStart: true });
  agent = { status: 'playing', playbackRequest: { ...agent.playbackRequest, status: 'playing', message: 'Playing' } };
  assert.equal((await adapter.voice({ action: 'progress', messageId: play.messageId, sessionId })).working, false);
  const stop = { action: 'delegate', text: '. Stop the music now', messageId: 'stop-request', sessionId };
  agent = { status: 'stopping', message: 'Waiting for deck confirmation' };
  await adapter.voice(stop);
  await adapter.voice({ action: 'heartbeat', sessionId });
  await adapter.voice({ action: 'usage', sessionId, seconds: 4 });
  await adapter.voice({ action: 'end', sessionId, transportClosed: true });
  assert.deepEqual(requests(), [
    ['/api/voice', { action: 'start', sdp: 'fixture-sdp', requestId: 'talk-start', approveRequest: true,
      maxSeconds: 1800, voice: 'gleam', clientLease: true }],
    ['/api/dj-agent', { action: 'message', source: 'voice', text: play.text, messageId: play.messageId,
      sessionId, queueMode: 'steer', approveRequest: true }],
    ['/api/dj-agent', { action: 'message', source: 'voice', text: stop.text, messageId: stop.messageId,
      sessionId, queueMode: 'steer', approveRequest: true }],
    ['/api/voice', { action: 'heartbeat', sessionId, finalized: false, transportClosed: false }],
    ['/api/voice', { action: 'usage', sessionId, seconds: 4, finalized: false, transportClosed: false }],
    ['/api/voice', { action: 'end', sessionId, finalized: false, transportClosed: true }],
  ]);
});

test('Talk polls the same pending transport command until its actual result', async () => {
  const sessionId = 'talk-session';
  const messageId = 'transition-request';
  const check = { action: 'progress', messageId, sessionId };
  agent = { status: 'ready', message: 'Control accepted; the engine is checking it.',
    copilotControl: { id: messageId, status: 'pending', message: 'Control accepted; the engine is checking it.' } };
  const started = await adapter.voice({ ...check, action: 'delegate', text: 'transition now' });
  assert.equal(started.working, true);
  assert.match(started.message, /engine is checking/);
  assert.deepEqual(await adapter.voice(check), started);

  agent = { ...agent, status: 'searching', message: 'Looking for more tracks.',
    copilotControl: { id: messageId, status: 'confirmed', message: 'The next track enters in about 4 seconds.' } };
  const finished = await adapter.voice(check);
  assert.equal(finished.working, false);
  assert.equal(finished.message, 'The next track enters in about 4 seconds.');

  agent = { status: 'ready', message: 'Ready', messages: [{ id: messageId + '-reply', text: finished.message }],
    copilotControl: { id: 'another-request', status: 'pending', message: 'Checking a different action.' } };
  assert.equal((await adapter.voice(check)).message, finished.message);
  assert.equal((await adapter.voice(check)).working, false);
});

test('the booth distinguishes a staged record from the committed Up Next across handoff', async () => {
  Object.assign(session, { active: true, phase: 'mixing', index: 0,
    activeHandoff: { to: ids[1] }, queuedUpdate: { status: 'analyzing', tracks: records.slice(0, 3) },
    rollingQueue: { status: 'preparing' } });
  program = { current: ids[1], playing: true, library: records, nextTrack: null };
  let snapshot = await adapter.getState();
  assert.equal(snapshot.state.blendTitle, records[1].title);
  assert.equal(snapshot.state.staged[2].id, ids[2]);
  assert.equal(snapshot.program.nextTrack, null);
  Object.assign(session, { phase: 'playing', index: 1, order: records.slice(0, 3), queuedUpdate: null });
  program.nextTrack = records[2];
  snapshot = await adapter.getState();
  assert.equal(snapshot.program.nextTrack.id, ids[2]);
  assert.deepEqual(snapshot.state.staged, []);
});

test('the blocked restart shows spare deck changes ahead of stale agent activity', async () => {
  const {resolveActivity} = await import('../dj-activity.js');
  const privateText = 'private: file:///Users/fixture/Music/spare.wav';
  const privateRecording = 'guarded-recording-not-public';
  Object.assign(session, {
    phase: 'stopped', active: false, resumeBlocked: true, message: privateText,
    cleanupPending: {analysis: [
      {deck: 4, identityChanged: true, selectionId: privateRecording, error: privateText},
      {deck: 3, identityChanged: true, baseline: {settings: privateText}},
      {deck: 4, identityChanged: true},
    ]},
    lastError: privateText,
    catalogSearch: {status: 'error', message: privateText},
    crateDig: {status: 'digging', term: privateRecording, updated: Date.now() / 1000},
    backgroundAnalysis: {status: 'analyzing', message: privateText},
    events: [{kind: 'analysis', text: privateText}],
  });
  agent = {status: 'evaluating', evaluating: true, message: 'Looking for a track',
    reasoning: {rounds: [{status: 'evaluating', steps: [{text: 'Looking through old results'}]}]}};

  const {state} = await adapter.getState();
  const oldAgent = await adapter.getActivity();
  const title = 'Playback paused for deck check';
  const detail = 'Afterhours found different recordings on spare decks C and D. Check those decks in VirtualDJ before restarting.';
  assert.deepEqual(state.playbackBlock, {title, detail});
  assert.equal(state.message, detail);
  assert.equal(state.search, null);
  assert.equal(state.dig, null);
  const published = JSON.stringify(state);
  assert.ok(!published.includes(privateText));
  assert.ok(!published.includes(privateRecording));
  assert.ok(!published.includes('cleanupPending'));
  assert.ok(!published.includes('resumeBlocked'));
  assert.deepEqual(resolveActivity({isNative: true, state, agent: oldAgent, frame: {mixing: true},
    operation: {name: 'start', detail: 'Trying to start'}, nativeError: privateText, voiceWork: 'evaluating'}),
  {title, detail, busy: false});

  Object.assign(session, {resumeBlocked: false, phase: 'discovering',
    catalogSearch: {status: 'searching', message: 'Checking the crate'},
    crateDig: {status: 'digging', term: 'house'}});
  const unblocked = (await adapter.getState()).state;
  assert.equal(unblocked.search.status, 'searching');
  assert.equal(unblocked.dig.term, 'house');
  assert.deepEqual(requests(), []);
});

test('guard summaries distinguish one spare deck, an unknown guard, and an ordinary stop or Hold', async () => {
  const {resolveActivity} = await import('../dj-activity.js');
  Object.assign(session, {phase: 'stopped', active: false, resumeBlocked: true,
    cleanupPending: {analysis: [{deck: 4, identityChanged: true}]}});
  let {state} = await adapter.getState();
  assert.match(state.playbackBlock.detail, /spare deck D\. Check that deck/);

  session.cleanupPending = {analysis: [{deck: 3, identityUnconfirmed: true}], unknown: true};
  ({state} = await adapter.getState());
  assert.equal(state.playbackBlock.detail,
    'Afterhours needs to verify the deck controls. Check the decks in VirtualDJ before restarting.');
  session.phase = 'takeover';
  ({state} = await adapter.getState());
  assert.equal(state.playbackBlock.title, 'Restart blocked for deck check');

  session.phase = 'stopped';
  session.resumeBlocked = false;
  ({state} = await adapter.getState());
  assert.equal(state.playbackBlock, null);
  const stoppedActivity = resolveActivity({isNative: true, state, frame: {playing: false}});
  assert.equal(stoppedActivity.title, '');

  Object.assign(session, {phase: 'playing', active: true, copilot: {held: true}});
  ({state} = await adapter.getState());
  assert.equal(state.handoffHeld, true);
  assert.equal(state.playbackBlock, null);
  const holdActivity = resolveActivity({isNative: true, state, frame: {playing: true}});
  assert.equal(holdActivity.title, '');
  assert.deepEqual(requests(), []);
});

test('the compact booth identifies guarded opening work without exposing raw request state', async () => {
  const {upNext} = await import('../../webgl/src/up-next.mjs');
  const openingNonce = 'a'.repeat(32);
  Object.assign(session, {phase: 'discovering', active: true,
    catalogSearch: {status: 'reading', openingNonce}});
  let feed = await adapter.getState();
  assert.equal(feed.state.search.opening, true);
  assert.equal(feed.state.search.openingNonce, undefined);
  assert.equal(upNext({queue: feed.state}).label, 'Finding the opening track');

  const sampledAtUnixMs = Date.now();
  const requestedAt = sampledAtUnixMs / 1000 - 2;
  const current = ids[0];
  Object.assign(session, {active: false, phase: 'takeover', resumeBlocked: true, startedAt: null,
    order: records.slice(0, 1), copilot: {mode: 'off'},
    startup: {status: 'playback-held', openingId: current, requestedAt, requestText: 'private fixture'}});
  program = {session: session.id, sessionPhase: 'takeover', current, playing: true,
    nextTrack: records[1], transitionInSeconds: 1, clock: {sampledAtUnixMs}};

  feed = await adapter.getState();
  assert.deepEqual(feed.state.startup, {status: 'playback-held', openingId: current, requestedAt});
  assert.deepEqual(upNext({currentId: current, program: feed.program, queue: feed.state, playing: true}), {
    upcoming: null, timingMatches: false, visible: true, state: 'held', recordingId: '',
    label: 'Queue on hold · Check VirtualDJ',
  });
  session.startup.openingId = ids[1];
  assert.deepEqual((await adapter.getState()).state.startup, {status: 'playback-held'});
  assert.deepEqual(requests(), []);
});

test('Activity follows a Curator lookup and explains an automatic mix hold', async () => {
  const {resolveActivity} = await import('../dj-activity.js');
  const activity = async (playing, recordingPlaying=playing, currentRecord) => resolveActivity({isNative: true,
    state: (await adapter.getState()).state, agent: {evaluating: true, message: 'Old agent activity'},
    frame: {playing, recordingPlaying, currentRecord}});

  Object.assign(session, {active: true, phase: 'playing', copilot: {mode: 'leading'},
    catalogSearch: {status: 'error', message: 'Old catalog error'},
    rollingQueue: {status: 'searching', reason: 'curator-pending'}});
  assert.deepEqual(await activity(true), {title: 'Finding another track', detail: 'Waiting for Curator’s results.', busy: true});
  for (const copilot of [{mode: 'leading', held: true}, {mode: 'mix'},
    {mode: 'leading', command: {status: 'pending'}}]) {
    session.copilot = copilot;
    assert.deepEqual((await adapter.getState()).state.rolling, {status: 'searching'});
    assert.notEqual((await activity(true)).title, 'Finding another track');
  }
  session.copilot = {mode: 'leading'};

  session.catalogSearch = {status: 'searching', term: 'Related artist'};
  assert.equal((await activity(true)).title, 'Searching the crate');
  session.catalogSearch = {status: 'complete'};
  session.backgroundAnalysis = {status: 'analyzing', message: 'Verifying the cue.'};
  assert.equal((await activity(true)).title, 'Preparing the next track');

  Object.assign(session, {active: false, phase: 'takeover',
    rollingQueue: {status: 'held', reason: 'verified-exit', internal: 'private scope'}});
  const {state} = await adapter.getState();
  assert.deepEqual(state.rolling, {status: 'held', reason: 'verified-exit', currentId: null});
  assert.deepEqual(await activity(false, true), {title: 'Automatic mixing paused',
    detail: 'No verified transition was available. The current track is still playing.', busy: false});
  assert.deepEqual(await activity(false), {title: 'Automatic mixing paused',
    detail: 'No verified transition was available.', busy: false});
  const holdReason = 'Mixer checks missed the transition window. The current track keeps playing.';
  session.events = [{kind: 'queue', reason: 'verified-exit', text: holdReason}];
  assert.equal((await adapter.getState()).state.rolling.detail, undefined);
  session.message = holdReason;
  session.index = 0;
  assert.deepEqual(await activity(false, true, ids[0]), {title: 'Automatic mixing paused', detail: holdReason, busy: false});
  const ended = {title: 'Automatic mixing paused', detail: 'No verified transition was available.', busy: false};
  assert.deepEqual(await activity(false, false, ids[0]), ended);
  assert.deepEqual(await activity(true, true, ids[1]), ended);
  assert.deepEqual(await activity(true), ended);
  session.phase = 'stopped';
  assert.equal((await adapter.getState()).state.rolling, false);
  assert.deepEqual(requests(), []);
});

test('a held recording stays identifiable beyond the first twelve published queue rows', async () => {
  const {upNext} = await import('../../webgl/src/up-next.mjs');
  const order = Array.from({length: 18}, (_, index) => ({
    ...records[0], id: 'virtualdj:' + index.toString(16).padStart(64, '0'), title: `Track ${index + 1}`,
  }));
  const current = order[16].id;
  const successor = order[17];
  const sampledAtUnixMs = Date.now();
  Object.assign(session, {order, index: 16, active: false, phase: 'takeover',
    startedAt: sampledAtUnixMs / 1000 - 60, copilot: {mode: 'off'},
    rollingQueue: {status: 'held', reason: 'verified-exit'}});
  program = {session: session.id, sessionPhase: 'takeover', current, playing: true,
    nextTrack: successor, transitionInSeconds: 1, clock: {sampledAtUnixMs}};

  const feed = await adapter.getState();
  assert.equal(feed.state.order.some(track => track.id === current), false);
  assert.equal(feed.state.rolling.currentId, current);
  assert.deepEqual(upNext({currentId: current, program: feed.program, queue: feed.state, playing: true}), {
    upcoming: null, timingMatches: false, visible: true, state: 'held', recordingId: '', label: 'Queue on hold',
  });
  assert.deepEqual(requests(), []);
});

test('a held native overlap names its second playing deck without promising another mix', async () => {
  const {upNext} = await import('../../webgl/src/up-next.mjs');
  const now = Date.now();
  const [outgoing, incoming, following] = records.map((row, index) =>
    ({...row, title: ['Deep House', 'Smoking Mirrors', 'Beat Faster', 'Spare'][index]}));
  const outgoingDeck = {...outgoing, deck: 1, loaded: true, playing: true, level: .083};
  const incomingDeck = {...incoming, deck: 2, loaded: true, playing: true, level: .007};
  const starting = {session: session.id, sessionPhase: 'takeover', current: outgoing.id, playing: true,
    nextTrack: incoming, transitionInSeconds: 3, clock: {sampledAtUnixMs: now}};
  const heldHandoff = {from: outgoing.id, to: incoming.id,
    bandFade: {status: 'held', phase: 'finishing', finalAttempted: true, reason: 'private fixture'}};
  Object.assign(session, {phase: 'takeover', active: false, startedAt: now / 1000 - 132,
    index: 0, order: [outgoing, incoming, following], copilot: {mode: 'off'},
    rollingQueue: {status: 'searching', term: 'fixture search'}, activeHandoff: heldHandoff,
    telemetry: {sampledAt: now / 1000, crossfader: .437, decks: [outgoingDeck, incomingDeck]}});
  program = starting;
  const display = (feed, booth = feed.booth) => upNext({currentId: feed.program.current,
    program: feed.program, queue: feed.state, booth, playing: true, now});
  const held = await adapter.getState();
  assert.equal(held.program.current, outgoing.id);
  assert.deepEqual(held.state.heldHandoff, {from: outgoing.id, to: incoming.id});
  assert.equal(held.state.handoff, null);
  assert.equal(held.state.rolling, false);
  assert.ok(!JSON.stringify(held.state).includes('private fixture'));
  assert.deepEqual(display(held), {
    upcoming: null, timingMatches: false, visible: true, state: 'held', recordingId: '',
    label: 'Mix held · Smoking Mirrors on Deck B',
  });
  for (const booth of [
    null,
    {...held.booth, sessionId: 'previous-set'},
    {...held.booth, sampledAt: now / 1000 - 3},
    {...held.booth, sampledAt: now / 1000 - .5},
    {...held.booth, boothDecks: [outgoingDeck, {...incomingDeck, id: following.id}]},
    {...held.booth, boothDecks: [outgoingDeck, {...incomingDeck, playing: false}]},
    {...held.booth, boothDecks: [outgoingDeck, incomingDeck, {...incomingDeck, deck: 4}]},
  ]) {
    assert.equal(display(held, booth).label, 'Mix held');
  }

  for (const invalidReceipt of [null, {...heldHandoff, from: incoming.id}, {...heldHandoff, to: following.id},
    {...heldHandoff, to: 'private/path'}, {...heldHandoff, bandFade: {status: 'complete'}}]) {
    session.activeHandoff = invalidReceipt;
    const manual = await adapter.getState();
    assert.equal(manual.state.heldHandoff, null);
    assert.equal(display(manual).visible, false);
  }
  session.activeHandoff = null;
  session.rollingQueue = {status: 'held', reason: 'verified-exit'};
  assert.equal(display(await adapter.getState()).label, 'Queue on hold');
  session.activeHandoff = heldHandoff;
  session.rollingQueue = {status: 'searching'};

  // Stage keeps the Engine as program owner, even when both transports run.
  program = {...starting, current: incoming.id, nextTrack: following};
  let feed = await adapter.getState();
  assert.equal(feed.program.current, incoming.id);
  assert.equal(display(feed).label, 'Mix held · Deep House on Deck A');
  session.telemetry.decks = [{...outgoingDeck, playing: false}, incomingDeck];
  feed = await adapter.getState();
  assert.equal(feed.program.current, incoming.id);
  assert.equal(display(feed).visible, false);

  Object.assign(session, {active: true, phase: 'playing', index: 1, copilot: {mode: 'leading'}});
  program.sessionPhase = 'playing';
  feed = await adapter.getState();
  assert.equal(feed.state.heldHandoff, null);
  assert.equal(display(feed).recordingId, following.id);
  assert.equal(display(feed).timingMatches, true);
  assert.deepEqual(requests(), []);
});
