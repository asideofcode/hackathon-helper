import WebSocket from 'ws';

export const SAMPLE_RATE = 16000;

const PARAMS = new URLSearchParams({
  model_id: 'scribe_v3_live',
  audio_format: `pcm_${SAMPLE_RATE}`,
  commit_strategy: 'vad',
  vad_silence_threshold_secs: '0.8',
  diarize: 'true',
  infer_speaker_names: 'true',
  keepalive_interval_ms: '5000',
});

/**
 * One live ElevenLabs Scribe connection per microphone. Takes raw 16 kHz PCM16 chunks
 * and reports speaker-labelled utterances (speaker ids look like "speaker_0").
 */
export class ScribeStream {
  constructor({ apiKey, onUtterance, onInterim, onMerge, onNames, onError }) {
    Object.assign(this, { onUtterance, onInterim, onMerge, onNames, onError });
    this.queue = [];
    this.lastSpeaker = null;
    this.ws = new WebSocket(`wss://api.elevenlabs.io/v1/speech-to-text/realtime?${PARAMS}`, {
      headers: { 'xi-api-key': apiKey },
    });
    this.ws.on('open', () => {
      for (const chunk of this.queue) this.#sendAudio(chunk);
      this.queue = [];
    });
    this.ws.on('message', (raw) => this.#handle(raw));
    this.ws.on('error', (err) => this.onError?.(err));
    this.ws.on('unexpected-response', (_req, res) => {
      this.onError?.(new Error(`ElevenLabs rejected the connection (HTTP ${res.statusCode}). Check ELEVENLABS_API_KEY.`));
    });
  }

  send(chunk) {
    if (this.ws.readyState === WebSocket.OPEN) this.#sendAudio(chunk);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(chunk);
  }

  close() {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: '', commit: true, sample_rate: SAMPLE_RATE }));
    }
    setTimeout(() => this.ws.close(), 2500);
  }

  #sendAudio(chunk) {
    this.ws.send(
      JSON.stringify({
        message_type: 'input_audio_chunk',
        audio_base_64: Buffer.from(chunk).toString('base64'),
        commit: false,
        sample_rate: SAMPLE_RATE,
      }),
    );
  }

  #handle(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    switch (msg.message_type) {
      case 'partial_transcript': {
        const speaker = msg.words?.find((w) => w.speaker_id)?.speaker_id ?? this.lastSpeaker ?? 'speaker_0';
        this.onInterim?.(speaker, msg.text ?? '');
        return;
      }
      case 'diarized_transcript': {
        this.onInterim?.(this.lastSpeaker ?? 'speaker_0', '');
        for (const seg of this.#groupBySpeaker(msg.words ?? [])) {
          this.lastSpeaker = seg.speaker;
          this.onUtterance?.(seg.speaker, seg.text);
        }
        return;
      }
      case 'speakers_merged':
        return this.onMerge?.(msg.from_speaker_id, msg.to_speaker_id);
      case 'speaker_names':
        return this.onNames?.(msg.speaker_names ?? {});
      case 'session_started':
      case 'committed_transcript':
      case 'committed_transcript_with_timestamps':
        return;
      default:
        if (msg.error || /error|rate_limited|quota|auth/i.test(msg.message_type ?? '')) {
          this.onError?.(new Error(`${msg.message_type}: ${msg.error ?? msg.message ?? JSON.stringify(msg)}`));
        }
    }
  }

  // Unresolved words (speaker_id null) stay with the previous speaker.
  #groupBySpeaker(words) {
    const segs = [];
    let current = null;
    for (const w of words) {
      const speaker = w.speaker_id ?? current?.speaker ?? this.lastSpeaker ?? 'speaker_0';
      if (!current || (w.type !== 'spacing' && speaker !== current.speaker)) {
        current = { speaker, text: '' };
        segs.push(current);
      }
      current.text += w.text ?? '';
    }
    return segs.map((s) => ({ ...s, text: s.text.trim() })).filter((s) => s.text);
  }
}
