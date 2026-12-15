/**
 * Speech-to-text for an encounter (Documentation/Blinded_Notary_Spec.md §4.4): MAIA asks AssemblyAI for a short-lived token, and the listening phone streams its audio straight to AssemblyAI with it, so the API key never leaves this server and the audio never passes through it.
 *
 * The stream asks for the medical vocabulary and for live speaker
 * separation: each finished turn comes back with a voice label ("A", "B"),
 * which the listening phone asks the people in the room to name once.
 * ASSEMBLYAI_API_KEY is optional; without it no phone can listen.
 */

/** The company the audio goes to, as the patient is told before turning listening on. */
export const SPEECH_PROVIDER = 'AssemblyAI';
/** Real-time model recommended for transcription with speaker separation (AssemblyAI, Dec 2026). */
export const SPEECH_MODEL = 'assemblyai-stt-3-7-realtime';
export const SAMPLE_RATE = 16000;
/** A listening session ends after an hour; the phone can start another. */
export const MAX_SESSION_SECONDS = 3600;
/** Ten quiet minutes end a session (AssemblyAI bills for open time). */
export const QUIET_SECONDS = 600;
/** The most voices one stream tells apart. */
export const MAX_SPEAKERS = 4;
/** How long the phone has to open the stream with its token. */
export const TOKEN_SECONDS = 60;

const STREAM_URL = 'wss://streaming.assemblyai.com/v3/ws';
const TOKEN_URL = 'https://token.assemblyai.com/v1/token';
const LEGACY_TOKEN_URL = 'https://streaming.assemblyai.com/v3/token';

export const speechKey = () => String(process.env.ASSEMBLYAI_API_KEY || '').trim();

/** Words the speech service should expect: MAIA's name, so "MAIA, …" is written as said (spec §4.4, v0.21). */
export const KEYTERMS = Object.freeze(['MAIA']);

/** The address a phone opens with its token: PCM at 16 kHz, medical vocabulary, MAIA's name, voices told apart. */
export const streamUrl = (token) => {
  const p = new URLSearchParams({
    speech_model: SPEECH_MODEL,
    encoding: 'pcm_s16le',
    sample_rate: String(SAMPLE_RATE),
    domain: 'medical-v1',
    keyterms_prompt: JSON.stringify(KEYTERMS),
    speaker_labels: 'true',
    max_speakers: String(MAX_SPEAKERS),
    inactivity_timeout: String(QUIET_SECONDS),
    token
  });
  return `${STREAM_URL}?${p.toString()}`;
};

export function createSpeech({ getKey = speechKey, fetchImpl = fetch, log = () => {} } = {}) {
  const tokenFrom = async (resp) => {
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body?.error || body?.message || `token ${resp.status}`);
    if (typeof body?.token !== 'string' || !body.token) throw new Error('no token in the reply');
    return body.token;
  };
  /** A token for one listening session, and the address to open with it. */
  const session = async () => {
    const key = getKey();
    if (!key) throw Object.assign(new Error('Speech is not set up on this host'), { code: 'SPEECH_NOT_CONFIGURED' });
    let token;
    try {
      token = await tokenFrom(await fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { authorization: key, 'content-type': 'application/json' },
        body: JSON.stringify({ product: 'streaming', expires_in_seconds: TOKEN_SECONDS, max_session_duration_seconds: MAX_SESSION_SECONDS }),
        signal: AbortSignal.timeout(10000)
      }));
    } catch (e) {
      // The older token endpoint, in case the account is on it.
      log(`[speech] token: ${e?.message || e}; trying the older endpoint`);
      const q = new URLSearchParams({ expires_in_seconds: String(TOKEN_SECONDS), max_session_duration_seconds: String(MAX_SESSION_SECONDS) });
      token = await tokenFrom(await fetchImpl(`${LEGACY_TOKEN_URL}?${q}`, { headers: { authorization: key }, signal: AbortSignal.timeout(10000) }));
    }
    return { url: streamUrl(token), sampleRate: SAMPLE_RATE, maxSeconds: MAX_SESSION_SECONDS, provider: SPEECH_PROVIDER };
  };
  return { configured: () => !!getKey(), session };
}
