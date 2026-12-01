const RENEW_MS = 250;

export function createNativeSpeech(request) {
  let owner = null;
  let sequence = 0;
  let speaking = false;
  let renewAt = 0;
  return (sessionId, voiceAudible, now) => {
    if (owner !== sessionId) {
      owner = sessionId;
      sequence = 0;
      speaking = false;
      renewAt = 0;
    }
    if (!owner || (voiceAudible === speaking && (!voiceAudible || now < renewAt))) return;
    speaking = voiceAudible;
    renewAt = now + RENEW_MS;
    // The native lease restores unity if delivery fails or this tab closes.
    void request({ action: 'program-speech', sessionId: owner, sequence: ++sequence, speaking, observedAtMs: Date.now() }).catch(() => {});
  };
}
