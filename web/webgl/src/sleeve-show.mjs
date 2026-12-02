import { PROGRAM_MAX_AGE_MS } from '../../src/program-clock.mjs';

const PREVIEW_SECONDS = 13;
const REVEAL_MS = 850;
const LANDING_MS = 720;
const SAMPLE_GAP_MS = 900;
const DECKS = [1, 2, 3, 4];
const artworkPathPattern = /^\/api\/track-artwork\/[a-f0-9]{64}$/;
const remoteArtworkPattern = /^\/image_size\/\d{1,4}x\d{1,4}\/[a-f0-9-]+\.(jpg|jpeg|png|webp)$/i;
const artworkHosts = new Set(['geo-media.beatport.com', 'media.beatport.com']);

function safeCover(track) {
  const artworkPath = typeof track?.artworkPath === 'string' && artworkPathPattern.test(track.artworkPath)
    ? track.artworkPath : null;
  let artworkUrl = null;
  if (typeof track?.artworkUrl === 'string' && track.artworkUrl.length <= 2048) {
    try {
      const url = new URL(track.artworkUrl);
      if (url.protocol === 'https:' && artworkHosts.has(url.hostname) && !url.port &&
          !url.username && !url.password && !url.search && !url.hash && remoteArtworkPattern.test(url.pathname)) {
        artworkUrl = url.href;
      }
    } catch { /* Ignore malformed cover URLs. */ }
  }
  return artworkPath || artworkUrl ? { artworkPath, artworkUrl } : null;
}

function recordArtwork(queued, next) {
  if (!queued?.id || !queued.title) return null;
  const fromNext = next?.id === queued.id ? safeCover(next) : null;
  const fromQueue = safeCover(queued);
  const artworkPath = fromNext?.artworkPath || fromQueue?.artworkPath || null;
  const artworkUrl = fromNext?.artworkUrl || fromQueue?.artworkUrl || null;
  return artworkPath || artworkUrl ? {
    id: queued.id, title: queued.title, artist: queued.artist, artworkPath, artworkUrl,
  } : null;
}

const smooth = value => {
  const unit = Math.min(1, Math.max(0, value));
  return unit * unit * (3 - 2 * unit);
};

function fresh(sample, runStartedAt, now) {
  return Number.isFinite(sample) && sample >= runStartedAt && Math.abs(now - sample) < PROGRAM_MAX_AGE_MS;
}

function observedDecks(telemetry) {
  const rows = telemetry?.boothDecks;
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => DECKS.includes(row?.deck) && row.loaded === true && !row.standby &&
    !row.unavailable && rows.filter(other => other?.deck === row.deck).length === 1);
}

function exactDeck(rows, id, playing, deck) {
  const matches = rows.filter(row => row.id === id && row.playing === playing && (!deck || row.deck === deck));
  return matches.length === 1 ? matches[0] : null;
}

function oppositeLanes(outgoing, incoming) {
  return outgoing && incoming && outgoing.deck % 2 !== incoming.deck % 2;
}

function nextPhysicalDeck(rotation, outgoing) {
  if (!Array.isArray(rotation)) return null;
  const index = rotation.indexOf(outgoing);
  return index >= 0 ? rotation[(index + 1) % rotation.length] : null;
}

export function createSleeveShow() {
  let active = null;

  function reset() {
    active = null;
    return null;
  }

  function mood(phase, strength, lift, travel) {
    return { key:active.key, track:active.track, incomingDeck:active.incomingDeck, phase, strength, lift, travel };
  }

  function update({ enabled, session, program, next, telemetry, now = Date.now() }) {
    const startedAt = session?.startedAt * 1000;
    const clock = program?.clock?.sampledAtUnixMs;
    if (!enabled || !session?.id || session.active !== true || session.handoffHeld || session.playbackBlock ||
        !Number.isFinite(session.startedAt) || !['playing', 'mixing'].includes(session.phase) ||
        program?.session !== session.id || program.playing !== true || program.connected === false ||
        (telemetry?.sessionId && telemetry.sessionId !== session.id) ||
        !fresh(clock, startedAt, now) || !fresh(telemetry?.sampledAt * 1000, startedAt, now)) return reset();

    const run = JSON.stringify([session.id, session.startedAt]);
    if (active?.run !== run) reset();
    const current = session.order?.[session.index];
    const queued = session.order?.[session.index + 1];
    const rows = observedDecks(telemetry);

    // The queue and the program snapshot may cross over on different polls.
    // Land only once the observed incoming deck becomes the verified queue head.
    if (active && current?.id === active.track.id && session.phase === 'playing') {
      if (!active.blended || !active.lastFrame || !exactDeck(rows, current.id, true, active.incomingDeck)) return reset();
      if (program.current !== current.id || program.sessionPhase !== 'playing') {
        return program.current === active.from && program.sessionPhase === 'mixing' ? active.lastFrame : reset();
      }
      active.landedAt ??= now;
      const close = smooth((now - active.landedAt) / LANDING_MS);
      return close < 1 ? mood('landing', active.lastFrame.strength * (1-close), active.lastFrame.lift * (1-close),
        active.lastFrame.travel + (1-active.lastFrame.travel)*close) : reset();
    }

    if (!current?.id || !queued?.id || current.id === queued.id ||
        (active && (active.from !== current.id || active.track.id !== queued.id))) reset();
    if (!current?.id || !queued?.id || current.id === queued.id) return null;

    const outgoing = exactDeck(rows, current.id, true, active?.outgoingDeck);
    const expectedIncoming = active?.incomingDeck ?? nextPhysicalDeck(session.deckRotation, outgoing?.deck);
    const mixing = session.phase === 'mixing';
    const incoming = exactDeck(rows, queued.id, mixing, expectedIncoming);
    const sameHandoff = session.handoff?.from === current.id && session.handoff?.to === queued.id;
    const followingPair = mixing && (program.current === current.id || program.current === queued.id);
    const actualPair = followingPair && sameHandoff && oppositeLanes(outgoing, incoming);

    const countdown = program.transitionInSeconds;
    const scheduledPair = !mixing && program.sessionPhase === 'playing' && program.current === current.id &&
      program.nextTrack?.id === queued.id && oppositeLanes(outgoing, incoming) && Number.isFinite(countdown) &&
      countdown >= 0 && countdown <= PREVIEW_SECONDS + Math.max(0, now - clock)/1000;

    if (!actualPair && !scheduledPair) {
      // The engine may publish the phase before both deck readbacks, or pause
      // the outgoing deck just before it advances the index after the mix.
      if (followingPair && active?.lastFrame && now-active.lastEvidenceAt < SAMPLE_GAP_MS &&
          ((!session.handoff && outgoing) || (sameHandoff && incoming))) return active.lastFrame;
      return reset();
    }
    // A withdrawn mix may return to its original song. Never depict its aborted
    // blend as a successful landing or restart the lift on that same cue.
    if (active?.blended && !actualPair) {
      active.lastFrame = null;
      return null;
    }

    if (!active) {
      const track = recordArtwork(queued, next);
      if (!track) return null;
      active = {
        key:JSON.stringify([session.id, session.startedAt, current.id, track.id]),
        run, track, from:current.id, incomingDeck:incoming.deck, outgoingDeck:outgoing.deck,
        enteredAt:now, travel:0, blended:false, lastFrame:null, queued, next,
      };
    }

    if (active.queued !== queued || active.next !== next) {
      active.queued = queued;
      active.next = next;
      const track = recordArtwork(queued,next);
      if (track && (track.artworkPath !== active.track.artworkPath || track.artworkUrl !== active.track.artworkUrl)) {
        active.track = track;
      }
    }

    const reveal = smooth((now - active.enteredAt) / REVEAL_MS);
    active.lastEvidenceAt = now;
    if (!actualPair) {
      active.lastFrame = mood(reveal < 1 ? 'revealing' : 'holding', reveal, reveal, 0);
      return active.lastFrame;
    }

    active.blended = true;
    const fader = telemetry.crossfader;
    if (Number.isFinite(fader) && fader >= 0 && fader <= 1) {
      const incomingWeight = incoming.deck % 2 === 1 ? 1-fader : fader;
      active.travel = Math.max(active.travel, smooth((incomingWeight - .28) / .72));
    }
    active.lastFrame = mood('blending', reveal*(1-.82*active.travel), reveal*(1-.9*active.travel), active.travel);
    return active.lastFrame;
  }

  return { update };
}

export function sampleSleevePalette(rgba) {
  const buckets = new Map();
  for (let i=0; i+3<rgba.length; i+=4) {
    if (rgba[i+3] < 175) continue;
    const color = [rgba[i], rgba[i+1], rgba[i+2]];
    const max = Math.max(...color), min = Math.min(...color);
    const chroma = (max-min)/255;
    const brightness = (max+min)/510;
    const weight = .35 + chroma*2 + Math.min(brightness,1-brightness);
    const key = color.map(channel => Math.floor(channel/32)).join(',');
    const bucket = buckets.get(key) ?? { count:0, weight:0, sum:[0,0,0] };
    bucket.count++;
    bucket.weight += weight;
    for (let channel=0; channel<3; channel++) bucket.sum[channel] += color[channel];
    buckets.set(key, bucket);
  }

  const ranked = [...buckets.values()].sort((a,b) => b.weight-a.weight)
    .map(bucket => bucket.sum.map(channel => Math.round(channel/bucket.count)));
  if (!ranked.length) return null;
  const [primary] = ranked;
  const accent = ranked.find(color => Math.hypot(...primary.map((channel,index) => channel-color[index])) >= 72) ?? primary;
  const hex = color => '#' + color.map(channel => channel.toString(16).padStart(2,'0')).join('');
  return [hex(primary), hex(accent)];
}

function readPalette(image) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d', { willReadFrequently:true });
  if (!context) return null;
  context.drawImage(image,0,0,canvas.width,canvas.height);
  return sampleSleevePalette(context.getImageData(0,0,canvas.width,canvas.height).data);
}

export function createSleeveArtwork({ createImage = () => new Image(), extractPalette = readPalette } = {}) {
  let lastKey;
  let lastTrack;
  let signature = '';
  let generation = 0;
  let result = null;

  function load(sources, index, token) {
    const source = sources[index];
    if (!source) return;
    const image = createImage();
    if (source.cors) image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.onload = () => {
      if (generation !== token) return;
      let palette = null;
      let textureSafe = source.readable;
      if (textureSafe) {
        try { palette = extractPalette(image); }
        catch { textureSafe = false; }
      }
      result = { image, palette, textureSafe };
    };
    image.onerror = () => {
      if (generation === token) load(sources,index+1,token);
    };
    image.src = source.url;
  }

  function update(frame) {
    if (frame?.key === lastKey && frame?.track === lastTrack) return result;
    lastKey = frame?.key;
    lastTrack = frame?.track;
    const cover = frame?.key ? safeCover(frame.track) : null;
    const requestSignature = cover ? JSON.stringify([frame.key,cover.artworkPath,cover.artworkUrl]) : '';
    if (signature !== requestSignature) {
      signature = requestSignature;
      generation++;
      result = null;
      const sources = [];
      if (cover?.artworkPath) sources.push({ url:cover.artworkPath, readable:true });
      if (cover?.artworkUrl) sources.push(
        { url:cover.artworkUrl, readable:true, cors:true },
        { url:cover.artworkUrl, readable:false },
      );
      load(sources,0,generation);
    }
    return result;
  }

  return { update };
}
