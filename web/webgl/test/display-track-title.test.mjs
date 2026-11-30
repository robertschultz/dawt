import assert from 'node:assert/strict';
import test from 'node:test';
import { displayTrackTitle } from '../src/display-track-title.mjs';
import { upNext } from '../src/up-next.mjs';

test('the same repeated featured credit appears once in Now Playing and Up Next', () => {
  const recording = Object.freeze({
    id: 'fixture-recording',
    title: 'JESUS IS ALIVE (feat. Julia Poe) [feat. Julia Poe]',
    artist: 'Fixture Artist',
  });
  const title = 'JESUS IS ALIVE (feat. Julia Poe)';
  assert.equal(displayTrackTitle(recording.title), title);
  const next = upNext({
    currentId: 'outgoing',
    program: { session: 'fixture', current: 'outgoing', clock: { sampledAtUnixMs: 120000 } },
    queue: { id: 'fixture', active: true, index: 0, startedAt: 119, order: [{ id: 'outgoing' }, recording] },
    playing: true,
  });
  assert.equal(next.label, `${title} · Fixture Artist`);
  assert.equal(next.upcoming, recording);
  assert.equal(next.upcoming.title, 'JESUS IS ALIVE (feat. Julia Poe) [feat. Julia Poe]');
});

test('only adjacent exact featured credits are removed from the display title', () => {
  assert.equal(
    displayTrackTitle('Title [Extended Mix] [ft. One] [ft. One] (ft. One) (feat. Two) [2026 Remaster]'),
    'Title [Extended Mix] [ft. One] (feat. Two) [2026 Remaster]',
  );
  for (const title of [
    'Title (feat. Artist) [Extended Mix] [feat. Artist]',
    'Title (feat. Artist) [feat. Other]',
    'Title (feat. Artist) [featuring Artist]',
    'Title (Dub) [Dub]',
    'Title without credits',
  ]) {
    assert.equal(displayTrackTitle(title), title);
  }
});
