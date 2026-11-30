const normalized = value => String(value ?? '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');

// Similar releases may point at different native IDs. Require the same credits,
// mix and known runtime before treating those IDs as one visible recording.
function releaseKey(track) {
  const duration = track.duration;
  const title = normalized(track.title);
  const artist = normalized(track.artist);
  return title && artist && Number.isFinite(duration) && duration > 0
    ? JSON.stringify([title, artist, normalized(track.remix), Math.round(duration)])
    : track.id;
}

export function crateRecords(tracks, queuedIds, currentId) {
  const queued = new Set(queuedIds);
  const rank = track => track.id === currentId ? 3 : queued.has(track.id) ? 2 : track.engineChecked ? 1 : 0;
  const representatives = new Map();
  for (const track of tracks) {
    const key = releaseKey(track);
    const previous = representatives.get(key);
    if (!previous || rank(track) > rank(previous)) representatives.set(key, track);
  }
  const titleCounts = new Map();
  for (const track of representatives.values()) {
    const title = normalized(track.title);
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }
  return [...representatives.values()].map(track => {
    const details = [track.artist, track.remix];
    if (titleCounts.get(normalized(track.title)) > 1) {
      const duration = Math.round(track.duration);
      if (Number.isFinite(duration) && duration > 0) {
        details.push(`${Math.floor(duration / 60)}:${String(duration % 60).padStart(2,'0')}`);
      } else if (track.album) details.push(track.album);
    }
    return { ...track, details: details.filter(Boolean).join(' · ') };
  });
}

export function crateSelectionTarget(track, {mixing, transitionIn, gesture}) {
  // The dominant deck can change halfway through a blend and advance Up Next.
  // Wait until the current handoff is over before acting on that new selection.
  if (!track || mixing) return '';
  const approaching = Number.isFinite(transitionIn) && transitionIn >= 0 && transitionIn < 13;
  return approaching || gesture === 'prepare' ? track.id || track.title || '' : '';
}
