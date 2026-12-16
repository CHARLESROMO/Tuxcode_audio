import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  ACCENT_PRESETS,
  SCRIPT_LIMITS,
  VALID_ACCENTS,
  VALID_BASE_VOICES,
  parseTaggedScript,
  type AccentId,
  type BaseVoiceName,
} from './src/shared/voiceTags.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Shared server-side Gemini client for multimodal acoustic profiling
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta Gemini client for gemini-3.8-flash-tts and gemini-3.5-transcribe
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_AUDIO_MIMES: Record<string, string> = {
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mpeg': 'audio/mp3',
  'audio/mp3': 'audio/mp3',
  'audio/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/aac': 'audio/aac',
  'audio/flac': 'audio/flac',
};

function normalizeAudioMime(rawMime: string): string | null {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  return ALLOWED_AUDIO_MIMES[base] ?? null;
}

function clampString(value: unknown, maxLen: number, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim();
  return cleaned.length > 0 ? cleaned.slice(0, maxLen) : fallback;
}

function parseWavDurationSec(wavBuffer: Buffer): number {
  if (wavBuffer.length < 44) return 0;
  try {
    const riff = wavBuffer.toString('ascii', 0, 4);
    const wave = wavBuffer.toString('ascii', 8, 12);
    if (riff !== 'RIFF' || wave !== 'WAVE') {
      // Fallback for 24kHz mono 16-bit PCM
      return Number(((wavBuffer.length / (24000 * 2)) || 0).toFixed(2));
    }
    const byteRate = wavBuffer.readUInt32LE(28);
    if (!byteRate || byteRate <= 0) return 0;
    const dataBytes = Math.max(0, wavBuffer.length - 44);
    return Number((dataBytes / byteRate).toFixed(2));
  } catch {
    return 0;
  }
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('DEADLINE_EXCEEDED');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
  throw lastError;
}

function mapGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || raw.includes('403')) {
    return {
      status: 403,
      message:
        'Error de autenticación con Gemini API. Verifica tu clave en el panel Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Se alcanzó el límite temporal de solicitudes de Gemini API. Intenta de nuevo en unos segundos o revisa tu cuota en Settings > Secrets.',
    };
  }
  if (raw.includes('400') || raw.includes('INVALID_ARGUMENT')) {
    return {
      status: 400,
      message: `La solicitud de audio no pudo procesarse (${raw.slice(0, 180)}). Revisa el formato del audio o el texto del guion.`,
    };
  }
  return {
    status: 500,
    message: `Error interno al procesar la voz con Gemini: ${raw.slice(0, 200)}`,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Analyze 1..5 user audio samples with gemini-4-hydrogen to create an editable Voice Design profile
  app.post('/api/voice/analyze', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'Falta GEMINI_API_KEY en el servidor. Configúrala en el panel Settings > Secrets.',
        });
      }

      const body = req.body as {
        samples?: Array<{ data?: string; mimeType?: string; durationSec?: number }>;
        profileName?: string;
      };

      if (!Array.isArray(body?.samples) || body.samples.length === 0) {
        return res.status(400).json({
          error: 'Debes enviar al menos una muestra de audio para analizar tu voz.',
        });
      }

      if (body.samples.length > 5) {
        return res.status(400).json({
          error: 'Puedes analizar hasta 5 muestras de audio por perfil vocal.',
        });
      }

      const audioInputs: Array<{ type: 'audio'; data: string; mime_type: string }> = [];
      let totalDurationSec = 0;

      for (const sample of body.samples) {
        if (typeof sample?.data !== 'string' || sample.data.length < 32) {
          return res.status(400).json({
            error: 'Una de las muestras de audio está vacía o dañada.',
          });
        }
        // ~12MB base64 ceiling per clip
        if (sample.data.length > 16_000_000) {
          return res.status(400).json({
            error: 'Cada muestra de audio debe pesar menos de 10 MB.',
          });
        }
        const normalizedMime = normalizeAudioMime(sample.mimeType || 'audio/webm');
        if (!normalizedMime) {
          return res.status(400).json({
            error: `Formato de audio no compatible (${sample.mimeType}). Usa WAV, MP3, WebM, OGG o M4A.`,
          });
        }
        audioInputs.push({
          type: 'audio',
          data: sample.data,
          mime_type: normalizedMime,
        });
        if (typeof sample.durationSec === 'number' && Number.isFinite(sample.durationSec)) {
          totalDurationSec += Math.max(0, Math.min(300, sample.durationSec));
        }
      }

      const analysisPrompt = `You are a master vocal casting director and acoustic voice analyst.
Listen carefully to all provided voice sample recordings of the same speaker.

Analyze the speaker's real vocal characteristics:
1. Vocal pitch register, perceived vocal range, and gender-timbre alignment.
2. Choose the SINGLE closest base voice from these exact 5 options:
   - "Charon": deeper, grounded, resonant masculine timbre
   - "Fenrir": strong, textured, expressive baritone/masculine timbre
   - "Puck": bright, agile, youthful energetic masculine/neutral timbre
   - "Kore": clear, balanced, articulate warm feminine timbre
   - "Zephyr": light, airy, expressive melodic feminine/neutral timbre
3. Write a rich "voiceDesignPrompt" (in English, 45 to 110 words) that precisely describes HOW this speaker sounds (timbre texture, chest vs head resonance, breathiness, vocal fry or crispness, cadence, articulation speed, warmth, vocal presence) so a TTS Voice Design model can emulate their tone accurately. IMPORTANT: Do NOT hardcode a country/regional accent inside voiceDesignPrompt because the user will combine this voice profile with customizable Latin American accents later.
4. Provide concise Spanish descriptors (pitchDescriptor, paceDescriptor, timbreDescriptor, energyDescriptor) and a 2-sentence Spanish acousticSummary explaining the vocal profile found in the audio.
5. Identify which of ["neutro", "mexico", "colombia", "argentina"] is closest to the speaker's natural accent as detectedAccent.
6. Suggest a clean short Spanish profile name (e.g. "Mi Voz Estudio" or "Voz Cálida Narrativa").`;

      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: [
            ...audioInputs,
            {
              type: 'text',
              text: analysisPrompt,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                baseVoice: {
                  type: 'string',
                  enum: ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'],
                },
                suggestedName: { type: 'string' },
                acousticSummary: { type: 'string' },
                voiceDesignPrompt: { type: 'string' },
                pitchDescriptor: { type: 'string' },
                paceDescriptor: { type: 'string' },
                timbreDescriptor: { type: 'string' },
                energyDescriptor: { type: 'string' },
                detectedAccent: {
                  type: 'string',
                  enum: ['neutro', 'mexico', 'colombia', 'argentina'],
                },
              },
              required: [
                'baseVoice',
                'suggestedName',
                'acousticSummary',
                'voiceDesignPrompt',
                'pitchDescriptor',
                'paceDescriptor',
                'timbreDescriptor',
                'energyDescriptor',
                'detectedAccent',
              ],
            },
          },
          store: false,
        }),
      );

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        return res.status(502).json({
          error: 'No se recibió un análisis acústico válido del modelo. Intenta con una muestra más clara.',
        });
      }

      const parsed = JSON.parse(rawJson) as Record<string, unknown>;

      const baseVoice: BaseVoiceName = VALID_BASE_VOICES.includes(parsed.baseVoice as BaseVoiceName)
        ? (parsed.baseVoice as BaseVoiceName)
        : 'Kore';

      const detectedAccent: AccentId = VALID_ACCENTS.includes(parsed.detectedAccent as AccentId)
        ? (parsed.detectedAccent as AccentId)
        : 'neutro';

      // Optional transcription of first sample using gemini-3.5-transcribe (best-effort)
      let sampleTranscript = '';
      try {
        const transcriptInteraction = await audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            audioInputs[0],
            {
              type: 'text',
              text: 'Transcribe verbatim the speech in this audio in its original language.',
            },
          ],
          store: false,
        });
        sampleTranscript = (transcriptInteraction.output_text || '').trim().slice(0, 400);
      } catch {
        sampleTranscript = '';
      }

      return res.json({
        profile: {
          name: clampString(
            body.profileName || parsed.suggestedName,
            SCRIPT_LIMITS.maxProfileName,
            'Mi Perfil Vocal',
          ),
          baseVoice,
          voiceDesignPrompt: clampString(
            parsed.voiceDesignPrompt,
            SCRIPT_LIMITS.maxVoiceDesignPrompt,
            'Natural warm vocal timbre with clear articulation and balanced conversational cadence.',
          ),
          acousticSummary: clampString(
            parsed.acousticSummary,
            SCRIPT_LIMITS.maxAcousticSummary,
            'Perfil vocal extraído de tus muestras de audio con timbre balanceado y dicción natural.',
          ),
          pitchDescriptor: clampString(parsed.pitchDescriptor, 80, 'Registro medio natural'),
          paceDescriptor: clampString(parsed.paceDescriptor, 80, 'Ritmo conversacional'),
          timbreDescriptor: clampString(parsed.timbreDescriptor, 120, 'Cálido y definido'),
          energyDescriptor: clampString(parsed.energyDescriptor, 80, 'Proyección equilibrada'),
          defaultAccent: detectedAccent,
          accentNotes: '',
          sampleCount: audioInputs.length,
          sampleDurationSec: Number(Math.min(600, totalDurationSec).toFixed(1)),
        },
        sampleTranscript,
      });
    } catch (err) {
      console.error('Error in /api/voice/analyze:', err);
      const mapped = mapGeminiError(err);
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Synthesize expressive speech using gemini-3.8-flash-tts with per-segment speech_metadata
  app.post('/api/voice/synthesize', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error:
            'Falta GEMINI_API_KEY en el servidor. Configúrala en el panel Settings > Secrets.',
        });
      }

      const body = req.body as {
        scriptText?: string;
        accent?: string;
        accentNotes?: string;
        profile?: {
          baseVoice?: string;
          voiceDesignPrompt?: string;
        };
      };

      const scriptText = typeof body?.scriptText === 'string' ? body.scriptText.trim() : '';
      if (!scriptText) {
        return res.status(400).json({ error: 'Escribe una frase o guion antes de generar audio.' });
      }
      if (scriptText.length > SCRIPT_LIMITS.maxScriptLength) {
        return res.status(400).json({
          error: `El guion supera el máximo de ${SCRIPT_LIMITS.maxScriptLength} caracteres.`,
        });
      }

      const parsed = parseTaggedScript(scriptText);
      if (parsed.segments.length === 0) {
        return res.status(400).json({
          error: 'Tu guion solo contiene etiquetas [tono]. Agrega texto hablado después de las etiquetas.',
        });
      }

      const accentId: AccentId = VALID_ACCENTS.includes(body?.accent as AccentId)
        ? (body.accent as AccentId)
        : 'neutro';
      const accentPreset = ACCENT_PRESETS[accentId];
      const accentNotes = clampString(body?.accentNotes, SCRIPT_LIMITS.maxAccentNotes, '');

      const baseVoice: BaseVoiceName = VALID_BASE_VOICES.includes(
        body?.profile?.baseVoice as BaseVoiceName,
      )
        ? (body.profile!.baseVoice as BaseVoiceName)
        : 'Kore';

      const voiceDesignPrompt = clampString(
        body?.profile?.voiceDesignPrompt,
        SCRIPT_LIMITS.maxVoiceDesignPrompt,
        'Warm, clear, expressive natural Spanish speaker.',
      );

      const inputBlocks = parsed.segments.map((seg) => {
        const styleParts = [
          `Voice persona: ${voiceDesignPrompt}`,
          `Accent: ${accentPreset.direction}`,
          accentNotes ? `Additional accent nuance: ${accentNotes}` : '',
          `Emotional delivery for this line: ${seg.direction}`,
        ].filter(Boolean);

        return {
          type: 'text' as const,
          text: seg.ttsText,
          annotations: [
            {
              type: 'speech_metadata' as const,
              style: styleParts.join(' '),
            },
          ],
        };
      });

      const runTts = async (languageCode: string) =>
        audioAi.interactions.create({
          model: 'gemini-3.8-flash-tts',
          input: inputBlocks,
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: languageCode,
                voice: baseVoice,
              },
            ],
          },
          store: false,
        });

      let interaction;
      try {
        interaction = await withRetry(() => runTts(accentPreset.bcp47));
      } catch (localeErr) {
        const msg = localeErr instanceof Error ? localeErr.message : String(localeErr);
        // Retry seamlessly with fallback BCP-47 locale if a regional code is rejected while keeping full accent direction in speech_metadata
        if (msg.includes('400') || msg.includes('language') || msg.includes('INVALID_ARGUMENT')) {
          interaction = await withRetry(() => runTts(accentPreset.fallbackBcp47));
        } else {
          throw localeErr;
        }
      }

      const outputAudio = interaction.output_audio;
      if (!outputAudio?.data) {
        return res.status(502).json({
          error: 'El modelo de voz no devolvió audio para este guion. Intenta ajustar el texto.',
        });
      }

      const wavBuffer = Buffer.from(outputAudio.data, 'base64');
      const durationSec = parseWavDurationSec(wavBuffer);

      return res.json({
        audioBase64: outputAudio.data,
        mimeType: outputAudio.mime_type || 'audio/wav',
        durationSec,
        segments: parsed.segments,
        tagsUsed: parsed.uniqueTags,
      });
    } catch (err) {
      console.error('Error in /api/voice/synthesize:', err);
      const mapped = mapGeminiError(err);
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*splat', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VoxCraft Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
