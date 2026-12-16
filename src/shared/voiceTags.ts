export type AccentId = 'neutro' | 'mexico' | 'colombia' | 'argentina';

export type BaseVoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export const VALID_BASE_VOICES: readonly BaseVoiceName[] = [
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Zephyr',
] as const;

export const VALID_ACCENTS: readonly AccentId[] = [
  'neutro',
  'mexico',
  'colombia',
  'argentina',
] as const;

export interface AccentPreset {
  id: AccentId;
  label: string;
  region: string;
  bcp47: string;
  fallbackBcp47: string;
  direction: string;
  sampleCue: string;
}

export const ACCENT_PRESETS: Record<AccentId, AccentPreset> = {
  neutro: {
    id: 'neutro',
    label: 'Neutro',
    region: 'Latinoamérica',
    bcp47: 'es-US',
    fallbackBcp47: 'es-ES',
    direction:
      'Speak in clear, natural Neutral Latin American Spanish (español latinoamericano neutro) with crisp seseo, balanced intonation, and no strong regional slang cadence.',
    sampleCue: 'Dicción limpia y equilibrada para toda Latinoamérica',
  },
  mexico: {
    id: 'mexico',
    label: 'México',
    region: 'CDMX / Centro',
    bcp47: 'es-MX',
    fallbackBcp47: 'es-US',
    direction:
      'Speak with an authentic Mexican Spanish accent (acento mexicano natural de Ciudad de México), crisp final consonants, subtle melodic rise at phrase endings, and natural Mexican cadence.',
    sampleCue: 'Cadencia melódica mexicana y consonantes definidas',
  },
  colombia: {
    id: 'colombia',
    label: 'Colombia',
    region: 'Andino / Bogotá',
    bcp47: 'es-CO',
    fallbackBcp47: 'es-US',
    direction:
      'Speak with a warm, articulate Colombian Spanish accent (acento colombiano claro y musical), smooth phrasing, soft polite cadence, and unmistakable Colombian prosody.',
    sampleCue: 'Musicalidad cálida, articulación clara y pausada',
  },
  argentina: {
    id: 'argentina',
    label: 'Argentina',
    region: 'Río de la Plata',
    bcp47: 'es-AR',
    fallbackBcp47: 'es-US',
    direction:
      'Speak with an authentic Rioplatense Argentine Spanish accent (acento argentino porteño natural), soft sheísmo on ll/y sounds, expressive Italianate melodic contour, and fluent Argentine cadence.',
    sampleCue: 'Entonación rioplatense expresiva con yeísmo suave',
  },
};

export interface TonePreset {
  tag: string;
  label: string;
  kind: 'tone' | 'cue';
  direction: string;
  vocalCue?: string;
}

export const TONE_PRESETS: readonly TonePreset[] = [
  {
    tag: 'emocionado',
    label: 'Emocionado',
    kind: 'tone',
    direction:
      'Deliver with genuine excitement, bright high energy, audible smile, and lively expressive emphasis.',
  },
  {
    tag: 'alegre',
    label: 'Alegre',
    kind: 'tone',
    direction:
      'Deliver cheerfully with warmth, upbeat lightness, and an inviting friendly smile in the voice.',
  },
  {
    tag: 'susurro',
    label: 'Susurro',
    kind: 'tone',
    direction:
      'Speak in a hushed, intimate close-mic whisper with soft breathy airiness and low volume.',
  },
  {
    tag: 'serio',
    label: 'Serio',
    kind: 'tone',
    direction:
      'Speak with grounded seriousness, calm authority, steady measured pacing, and firm weight.',
  },
  {
    tag: 'nostálgico',
    label: 'Nostálgico',
    kind: 'tone',
    direction:
      'Speak softly and reflectively with gentle nostalgia, slightly slower phrasing, and tender emotional warmth.',
  },
  {
    tag: 'triste',
    label: 'Triste',
    kind: 'tone',
    direction:
      'Speak with quiet melancholy, subdued energy, fragile vulnerability, and lingering emotional pauses.',
  },
  {
    tag: 'enojado',
    label: 'Enojado',
    kind: 'tone',
    direction:
      'Speak with sharp intensity, frustrated conviction, crisp stressed syllables, and assertive tension.',
  },
  {
    tag: 'sarcástico',
    label: 'Sarcástico',
    kind: 'tone',
    direction:
      'Speak with dry witty sarcasm, ironic inflection, subtle wry amusement, and deliberate timing.',
  },
  {
    tag: 'misterioso',
    label: 'Misterioso',
    kind: 'tone',
    direction:
      'Speak with suspenseful intrigue, lowered pitch, deliberate slow cadence, and atmospheric tension.',
  },
  {
    tag: 'risa',
    label: 'Risa',
    kind: 'cue',
    direction: 'Insert a natural brief laugh seamlessly.',
    vocalCue: '<laugh>',
  },
  {
    tag: 'suspiro',
    label: 'Suspiro',
    kind: 'cue',
    direction: 'Insert a natural soft breath/sigh before continuing.',
    vocalCue: '<breath>',
  },
] as const;

const VOCAL_CUE_MAP: Record<string, string> = {
  risa: '<laugh>',
  risas: '<laugh>',
  carcajada: '<laugh>',
  riendo: '<laugh>',
  suspiro: '<breath>',
  respiro: '<breath>',
  aliento: '<breath>',
  jadeo: '<gasp>',
  sorpresa: '<gasp>',
};

const TONE_LOOKUP = new Map<string, TonePreset>(
  TONE_PRESETS.map((preset) => [normalizeTagKey(preset.tag), preset]),
);

export function normalizeTagKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 40);
}

export interface ParsedSegment {
  id: string;
  tagLabel: string;
  normalizedTag: string;
  direction: string;
  text: string;
  ttsText: string;
}

export interface ParsedScriptResult {
  segments: ParsedSegment[];
  uniqueTags: string[];
  totalSpeakableChars: number;
}

export const SCRIPT_LIMITS = {
  maxScriptLength: 3000,
  maxSegments: 50,
  maxTags: 15,
  maxTagLength: 40,
  maxProfileName: 80,
  maxVoiceDesignPrompt: 1200,
  maxAcousticSummary: 600,
  maxAccentNotes: 240,
} as const;

export function getToneDirection(rawTag: string): string {
  const key = normalizeTagKey(rawTag);
  const preset = TONE_LOOKUP.get(key);
  if (preset) {
    return preset.direction;
  }
  if (!key || key === 'natural' || key === 'neutro') {
    return 'Speak naturally with balanced conversational expressiveness.';
  }
  return `Deliver this line with a clearly audible "${rawTag.trim()}" emotional tone and matching vocal expression.`;
}

export function parseTaggedScript(script: string): ParsedScriptResult {
  const trimmedScript = script.slice(0, SCRIPT_LIMITS.maxScriptLength);
  const tagRegex = /\[([^\[\]]{1,40})\]/g;

  const segments: ParsedSegment[] = [];
  const uniqueTagsSet = new Set<string>();

  let currentTagLabel = 'natural';
  let currentNormalized = 'natural';
  let bufferText = '';
  let bufferTts = '';
  let lastIndex = 0;

  const flushBuffer = () => {
    const cleanText = bufferText.replace(/\s+/g, ' ').trim();
    const cleanTts = bufferTts.replace(/\s+/g, ' ').trim();
    if (cleanText.length > 0 && segments.length < SCRIPT_LIMITS.maxSegments) {
      segments.push({
        id: `seg-${segments.length + 1}`,
        tagLabel: currentTagLabel,
        normalizedTag: currentNormalized,
        direction: getToneDirection(currentTagLabel),
        text: cleanText,
        ttsText: cleanTts,
      });
    }
    bufferText = '';
    bufferTts = '';
  };

  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(trimmedScript)) !== null) {
    const chunk = trimmedScript.slice(lastIndex, match.index);
    if (chunk) {
      bufferText += chunk;
      bufferTts += chunk;
    }

    const rawTag = match[1].trim();
    const normalized = normalizeTagKey(rawTag);

    if (normalized) {
      if (uniqueTagsSet.size < SCRIPT_LIMITS.maxTags) {
        uniqueTagsSet.add(rawTag.toLowerCase().slice(0, SCRIPT_LIMITS.maxTagLength));
      }

      const cueToken = VOCAL_CUE_MAP[normalized];
      if (cueToken) {
        bufferText += ` [${rawTag}] `;
        bufferTts += ` ${cueToken} `;
      } else {
        flushBuffer();
        currentTagLabel = rawTag;
        currentNormalized = normalized;
      }
    }

    lastIndex = tagRegex.lastIndex;
  }

  const tail = trimmedScript.slice(lastIndex);
  if (tail) {
    bufferText += tail;
    bufferTts += tail;
  }
  flushBuffer();

  const totalSpeakableChars = segments.reduce((sum, seg) => sum + seg.text.length, 0);

  return {
    segments,
    uniqueTags: Array.from(uniqueTagsSet),
    totalSpeakableChars,
  };
}

export interface VoiceProfileInput {
  name: string;
  baseVoice: BaseVoiceName;
  voiceDesignPrompt: string;
  acousticSummary: string;
  pitchDescriptor: string;
  paceDescriptor: string;
  timbreDescriptor: string;
  energyDescriptor: string;
  defaultAccent: AccentId;
  accentNotes: string;
  sampleCount: number;
  sampleDurationSec: number;
}

export interface VoiceProfile extends VoiceProfileInput {
  id: string;
  userId: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface VoiceGenerationRecord {
  id: string;
  userId: string;
  profileId: string;
  profileName: string;
  accent: AccentId;
  accentNotes: string;
  scriptText: string;
  tagsUsed: string[];
  segmentCount: number;
  durationSec: number;
  createdAtMs: number;
}

export const SAMPLE_SCRIPTS: readonly { title: string; accent: AccentId; text: string }[] = [
  {
    title: 'Anuncio entusiasta con giro íntimo',
    accent: 'mexico',
    text: '[emocionado] ¡Por fin terminamos la grabación del episodio de hoy! [susurro] Pero te cuento un secreto... casi nadie pensó que lograríamos terminarlo a tiempo. [alegre] [risa] Escúchalo completo y dime qué te parece.',
  },
  {
    title: 'Relato nostálgico con contraste dramático',
    accent: 'colombia',
    text: '[nostálgico] Todavía recuerdo las tardes de lluvia frente a la ventana de la casa vieja. [suspiro] Todo parecía avanzar más despacio en esa época. [serio] Sin embargo, hoy entendemos por qué cada paso valió la pena.',
  },
  {
    title: 'Comentario irónico rioplatense',
    accent: 'argentina',
    text: '[sarcástico] Claro, porque organizar todo cinco minutos antes siempre sale espectacular... [risa] [emocionado] ¡Pero mirá que esta vez nos salió increíble de verdad!',
  },
];
