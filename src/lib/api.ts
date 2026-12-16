import type { AccentId, BaseVoiceName, ParsedSegment, VoiceProfileInput } from '../shared/voiceTags';

export interface AudioSamplePayload {
  data: string;
  mimeType: string;
  durationSec: number;
}

export interface AnalyzeVoiceResponse {
  profile: VoiceProfileInput;
  sampleTranscript: string;
}

export interface SynthesizeVoiceRequest {
  scriptText: string;
  accent: AccentId;
  accentNotes: string;
  profile: {
    baseVoice: BaseVoiceName;
    voiceDesignPrompt: string;
  };
}

export interface SynthesizeVoiceResponse {
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  segments: ParsedSegment[];
  tagsUsed: string[];
}

export async function analyzeVoiceSamples(
  samples: AudioSamplePayload[],
  profileName?: string,
): Promise<AnalyzeVoiceResponse> {
  const res = await fetch('/api/voice/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ samples, profileName }),
  });

  const payload = (await res.json().catch(() => ({}))) as Partial<AnalyzeVoiceResponse> & {
    error?: string;
  };

  if (!res.ok || !payload.profile) {
    throw new Error(
      payload.error || 'No se pudo analizar las muestras de audio. Intenta nuevamente.',
    );
  }

  return {
    profile: payload.profile,
    sampleTranscript: payload.sampleTranscript || '',
  };
}

export async function synthesizeVoiceScript(
  request: SynthesizeVoiceRequest,
): Promise<SynthesizeVoiceResponse> {
  const res = await fetch('/api/voice/synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  const payload = (await res.json().catch(() => ({}))) as Partial<SynthesizeVoiceResponse> & {
    error?: string;
  };

  if (!res.ok || !payload.audioBase64) {
    throw new Error(payload.error || 'No se pudo generar el audio. Intenta nuevamente.');
  }

  return {
    audioBase64: payload.audioBase64,
    mimeType: payload.mimeType || 'audio/wav',
    durationSec: payload.durationSec || 0,
    segments: payload.segments || [],
    tagsUsed: payload.tagsUsed || [],
  };
}
