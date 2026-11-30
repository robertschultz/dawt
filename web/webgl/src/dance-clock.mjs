export function createDanceClock() {
  let previousBeat = null;
  let previousRecording;
  let offset = 0;

  return (seconds, { playing, beat, bpm, currentRecord }) => {
    if (!playing || !Number.isFinite(beat) || !Number.isFinite(bpm) || bpm <= 0) {
      previousBeat = null;
      return null;
    }
    if (previousBeat === null) {
      previousBeat = beat;
      previousRecording = currentRecord;
      offset = 0;
      return previousBeat;
    }

    const advance = seconds * bpm / 60;
    const predicted = previousBeat + advance;
    if (currentRecord !== previousRecording || Math.abs(beat + offset - predicted) > 1.5) {
      // The transport counter can jump at a deck handoff, loop, or seek.
      // Map it onto the nearest musical beat without resetting the dance phrase.
      offset = Math.round(predicted - beat);
      previousRecording = currentRecord;
    }
    const correction = (beat + offset - predicted) * Math.min(1, seconds * 2.4);
    previousBeat = predicted + Math.max(-advance * .5, Math.min(advance * .5, correction));
    return previousBeat;
  };
}
