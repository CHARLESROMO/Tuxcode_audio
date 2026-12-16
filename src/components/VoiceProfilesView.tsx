import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  Loader2,
  Mic,
  Play,
  Plus,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { analyzeVoiceSamples } from '../lib/api';
import { formatTimecode } from '../lib/audioCache';
import {
  ACCENT_PRESETS,
  SCRIPT_LIMITS,
  VALID_ACCENTS,
  VALID_BASE_VOICES,
  type AccentId,
  type BaseVoiceName,
  type VoiceProfile,
  type VoiceProfileInput,
} from '../shared/voiceTags';

interface LocalAudioSample {
  id: string;
  label: string;
  dataBase64: string;
  mimeType: string;
  durationSec: number;
  objectUrl: string;
}

interface VoiceProfilesViewProps {
  profiles: VoiceProfile[];
  activeProfileId: string | null;
  isAuthenticated: boolean;
  isLoadingProfiles: boolean;
  onSelectProfile: (profileId: string) => void;
  onSaveNewProfile: (input: VoiceProfileInput) => Promise<string>;
  onUpdateProfile: (profileId: string, patch: Partial<VoiceProfileInput>) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onRequireSignIn: () => void;
}

const CALIBRATION_PROMPTS = [
  'Hola, esta es una prueba natural de mi voz. Hoy quiero probar cómo suena mi tono al hablar con calma, con entusiasmo y al hacer pequeñas pausas.',
  'Cuando cuento una historia interesante, mi ritmo cambia un poco: a veces hablo más rápido y otras veces bajo la voz para crear suspenso.',
];

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de audio.'));
    reader.readAsDataURL(blob);
  });
}

function measureAudioDuration(objectUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        resolve(Number(audio.duration.toFixed(1)));
      } else {
        resolve(0);
      }
    };
    audio.onerror = () => resolve(0);
    audio.src = objectUrl;
  });
}

export const VoiceProfilesView: React.FC<VoiceProfilesViewProps> = ({
  profiles,
  activeProfileId,
  isAuthenticated,
  isLoadingProfiles,
  onSelectProfile,
  onSaveNewProfile,
  onUpdateProfile,
  onDeleteProfile,
  onRequireSignIn,
}) => {
  const [samples, setSamples] = useState<LocalAudioSample[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [sampleTranscript, setSampleTranscript] = useState('');
  const [draftProfile, setDraftProfile] = useState<VoiceProfileInput | null>(null);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordStartMsRef = useRef<number>(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      stopVisualization();
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopVisualization = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  };

  const startLiveVisualizer = (stream: MediaStream) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const draw = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const c2d = canvas.getContext('2d');
        if (!c2d) return;

        analyser.getByteFrequencyData(dataArray);
        c2d.clearRect(0, 0, canvas.width, canvas.height);

        const barCount = 44;
        const step = Math.max(1, Math.floor(dataArray.length / barCount));
        const gap = 3;
        const barWidth = (canvas.width - gap * (barCount - 1)) / barCount;

        for (let i = 0; i < barCount; i++) {
          const val = dataArray[i * step] / 255;
          const barHeight = Math.max(6, val * (canvas.height - 10));
          const x = i * (barWidth + gap);
          const y = (canvas.height - barHeight) / 2;
          c2d.fillStyle = val > 0.55 ? '#F59E0B' : '#EF4444';
          c2d.fillRect(x, y, barWidth, barHeight);
        }

        rafRef.current = requestAnimationFrame(draw);
      };

      draw();
    } catch {
      // Visualizer is progressive enhancement
    }
  };

  const startRecording = async () => {
    setMicError(null);
    if (samples.length >= 5) {
      setMicError('Ya tienes el máximo de 5 muestras. Elimina una para grabar otra.');
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError(
        'Tu navegador no permite grabar micrófono aquí. Puedes subir un archivo WAV o MP3.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const supportedMime =
        preferredTypes.find((type) => MediaRecorder.isTypeSupported(type)) || '';

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const elapsed = Math.max(0.5, (Date.now() - recordStartMsRef.current) / 1000);
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const objectUrl = URL.createObjectURL(blob);
        const dataBase64 = await blobToBase64(blob);

        setSamples((prev) => [
          ...prev,
          {
            id: `rec-${Date.now()}`,
            label: `Grabación de micrófono ${prev.length + 1}`,
            dataBase64,
            mimeType,
            durationSec: Number(elapsed.toFixed(1)),
            objectUrl,
          },
        ]);

        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        stopVisualization();
      };

      mediaRecorderRef.current = recorder;
      recordStartMsRef.current = Date.now();
      setRecordingSec(0);
      setIsRecording(true);
      recorder.start(250);
      startLiveVisualizer(stream);

      timerRef.current = window.setInterval(() => {
        const secs = (Date.now() - recordStartMsRef.current) / 1000;
        setRecordingSec(secs);
        if (secs >= 45) {
          stopRecording();
        }
      }, 100);
    } catch {
      setMicError(
        'No se pudo acceder al micrófono. Permite el permiso del navegador o sube una muestra de audio.',
      );
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setMicError(null);

    const remainingSlots = 5 - samples.length;
    if (remainingSlots <= 0) {
      setMicError('Ya tienes el máximo de 5 muestras cargadas.');
      return;
    }

    const selected = Array.from(files).slice(0, remainingSlots);
    const added: LocalAudioSample[] = [];

    for (const file of selected) {
      if (file.size > 10 * 1024 * 1024) {
        setMicError(`El archivo "${file.name}" supera los 10 MB permitidos.`);
        continue;
      }
      const objectUrl = URL.createObjectURL(file);
      const [dataBase64, durationSec] = await Promise.all([
        blobToBase64(file),
        measureAudioDuration(objectUrl),
      ]);
      added.push({
        id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: file.name,
        dataBase64,
        mimeType: file.type || 'audio/wav',
        durationSec,
        objectUrl,
      });
    }

    if (added.length > 0) {
      setSamples((prev) => [...prev, ...added]);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeSample = (id: string) => {
    setSamples((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.objectUrl);
      return prev.filter((s) => s.id !== id);
    });
  };

  const handleAnalyze = async () => {
    if (samples.length === 0) return;
    setIsAnalyzing(true);
    setAnalyzeError(null);
    setSaveMessage(null);
    setEditingProfileId(null);

    try {
      const result = await analyzeVoiceSamples(
        samples.map((s) => ({
          data: s.dataBase64,
          mimeType: s.mimeType,
          durationSec: s.durationSec,
        })),
      );
      setDraftProfile(result.profile);
      setSampleTranscript(result.sampleTranscript);
    } catch (err) {
      setAnalyzeError(
        err instanceof Error ? err.message : 'No se pudo completar el análisis acústico.',
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const startEditingExisting = (profile: VoiceProfile) => {
    setEditingProfileId(profile.id);
    setSampleTranscript('');
    setSaveMessage(null);
    setAnalyzeError(null);
    setDraftProfile({
      name: profile.name,
      baseVoice: profile.baseVoice,
      voiceDesignPrompt: profile.voiceDesignPrompt,
      acousticSummary: profile.acousticSummary,
      pitchDescriptor: profile.pitchDescriptor,
      paceDescriptor: profile.paceDescriptor,
      timbreDescriptor: profile.timbreDescriptor,
      energyDescriptor: profile.energyDescriptor,
      defaultAccent: profile.defaultAccent,
      accentNotes: profile.accentNotes,
      sampleCount: profile.sampleCount,
      sampleDurationSec: profile.sampleDurationSec,
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftProfile) return;

    if (!isAuthenticated) {
      onRequireSignIn();
      return;
    }

    setIsSaving(true);
    setAnalyzeError(null);
    setSaveMessage(null);

    try {
      if (editingProfileId) {
        await onUpdateProfile(editingProfileId, draftProfile);
        setSaveMessage('Perfil vocal actualizado y sincronizado en la nube.');
      } else {
        const newId = await onSaveNewProfile(draftProfile);
        onSelectProfile(newId);
        setSaveMessage('Perfil vocal guardado en tu cuenta y listo en el estudio.');
        samples.forEach((s) => URL.revokeObjectURL(s.objectUrl));
        setSamples([]);
      }
      setEditingProfileId(null);
    } catch (err) {
      setAnalyzeError(
        err instanceof Error ? err.message : 'No se pudo guardar el perfil en la nube.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const totalSampleSec = samples.reduce((sum, s) => sum + s.durationSec, 0);

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left column: Audio capture & analysis lab */}
        <section className="xl:col-span-7 bg-[#131720] border border-[#252B3B] rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
                Laboratorio de muestras vocales
              </h2>
              <p className="text-sm text-[#94A3B8] mt-1">
                Graba de 10 a 30 segundos o sube clips de tu voz para extraer tu firma acústica.
              </p>
            </div>
            <span className="font-mono-tabular text-xs text-[#94A3B8]">
              {samples.length}/5 muestras · {totalSampleSec.toFixed(1)}s
            </span>
          </div>

          {/* Reading guide */}
          <div className="bg-[#0B0D11] border border-[#1E2433] rounded-lg p-4 space-y-1.5">
            <p className="text-xs font-medium text-amber-400">Texto sugerido para leer en voz alta</p>
            <p className="text-sm text-[#CBD5E1] leading-relaxed">
              “{CALIBRATION_PROMPTS[samples.length % CALIBRATION_PROMPTS.length]}”
            </p>
          </div>

          {/* Live recorder deck */}
          <div className="bg-[#0B0D11] border border-[#1E2433] rounded-lg p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {!isRecording ? (
                  <button
                    type="button"
                    onClick={startRecording}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Mic className="w-4 h-4" />
                    Grabar muestra
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Detener grabación
                  </button>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  multiple
                  onChange={(e) => handleFileUpload(e.target.files)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isRecording}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#F1F5F9] hover:border-[#3A445C] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Subir audio
                </button>
              </div>

              <div className="flex items-center gap-2 font-mono-tabular text-xs">
                {isRecording && (
                  <span className="inline-flex items-center gap-1.5 text-red-400 font-medium">
                    <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                    Grabando
                  </span>
                )}
                <span className="text-[#CBD5E1]">{formatTimecode(recordingSec)}</span>
              </div>
            </div>

            {isRecording && (
              <canvas
                ref={canvasRef}
                width={560}
                height={56}
                className="w-full h-14 rounded bg-[#10141D] border border-[#1E2433]"
              />
            )}

            {micError && (
              <p className="text-xs text-red-400 bg-red-950/30 border border-red-900/50 rounded-lg px-3 py-2">
                {micError}
              </p>
            )}
          </div>

          {/* Sample queue */}
          {samples.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#94A3B8]">Muestras listas para análisis</p>
              <div className="divide-y divide-[#1E2433] border border-[#1E2433] rounded-lg bg-[#0B0D11]">
                {samples.map((sample) => (
                  <div
                    key={sample.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#F1F5F9] truncate">{sample.label}</p>
                      <p className="font-mono-tabular text-[11px] text-[#64748B]">
                        {sample.durationSec > 0 ? `${sample.durationSec}s` : 'Audio cargado'} ·{' '}
                        {sample.mimeType.split(';')[0]}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <audio controls src={sample.objectUrl} className="h-8 max-w-[200px]" />
                      <button
                        type="button"
                        onClick={() => removeSample(sample.id)}
                        aria-label={`Eliminar ${sample.label}`}
                        className="p-1.5 rounded-md text-[#94A3B8] hover:text-red-400 hover:bg-[#1A1F2B] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Analyze action */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-[#64748B]">
              El análisis extrae tono, cadencia y textura para configurar Gemini Voice Design.
            </p>
            <button
              type="button"
              disabled={samples.length === 0 || isAnalyzing || isRecording}
              onClick={handleAnalyze}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Analizando muestras...
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4" />
                  Analizar voz
                </>
              )}
            </button>
          </div>

          {analyzeError && (
            <p className="text-xs text-red-400 bg-red-950/30 border border-red-900/50 rounded-lg px-3.5 py-2.5">
              {analyzeError}
            </p>
          )}
          {saveMessage && (
            <p className="text-xs text-emerald-400 bg-emerald-950/30 border border-emerald-900/50 rounded-lg px-3.5 py-2.5 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              {saveMessage}
            </p>
          )}

          {/* Extracted / Editable Voice Profile Form */}
          {draftProfile && (
            <form
              onSubmit={handleSaveProfile}
              className="pt-5 border-t border-[#252B3B] space-y-4"
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-display text-base font-semibold text-[#F1F5F9]">
                  {editingProfileId ? 'Editar perfil vocal' : 'Perfil vocal detectado'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setDraftProfile(null);
                    setEditingProfileId(null);
                  }}
                  className="text-xs text-[#94A3B8] hover:text-[#F1F5F9] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Cerrar
                </button>
              </div>

              {sampleTranscript && (
                <div className="bg-[#0B0D11] border border-[#1E2433] rounded-lg px-3.5 py-2.5 text-xs text-[#94A3B8]">
                  <span className="text-[#CBD5E1] font-medium">Transcripción de referencia: </span>“
                  {sampleTranscript}”
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-[#CBD5E1]">Nombre del perfil</span>
                  <input
                    type="text"
                    required
                    maxLength={SCRIPT_LIMITS.maxProfileName}
                    value={draftProfile.name}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, name: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-[#CBD5E1]">
                    Timbre base de síntesis
                  </span>
                  <select
                    value={draftProfile.baseVoice}
                    onChange={(e) =>
                      setDraftProfile({
                        ...draftProfile,
                        baseVoice: e.target.value as BaseVoiceName,
                      })
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  >
                    {VALID_BASE_VOICES.map((voice) => (
                      <option key={voice} value={voice}>
                        {voice}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[11px] text-[#94A3B8]">Registro</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={draftProfile.pitchDescriptor}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, pitchDescriptor: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] text-[#94A3B8]">Ritmo</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={draftProfile.paceDescriptor}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, paceDescriptor: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] text-[#94A3B8]">Timbre</span>
                  <input
                    type="text"
                    maxLength={120}
                    value={draftProfile.timbreDescriptor}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, timbreDescriptor: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] text-[#94A3B8]">Energía</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={draftProfile.energyDescriptor}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, energyDescriptor: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-[#CBD5E1]">
                    Acento predeterminado
                  </span>
                  <select
                    value={draftProfile.defaultAccent}
                    onChange={(e) =>
                      setDraftProfile({
                        ...draftProfile,
                        defaultAccent: e.target.value as AccentId,
                      })
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  >
                    {VALID_ACCENTS.map((acc) => (
                      <option key={acc} value={acc}>
                        {ACCENT_PRESETS[acc].label} ({ACCENT_PRESETS[acc].region})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-[#CBD5E1]">
                    Matices de acento (opcional)
                  </span>
                  <input
                    type="text"
                    maxLength={SCRIPT_LIMITS.maxAccentNotes}
                    placeholder="Ej. entonación cálida de locutor, pausas suaves"
                    value={draftProfile.accentNotes}
                    onChange={(e) =>
                      setDraftProfile({ ...draftProfile, accentNotes: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-amber-500"
                  />
                </label>
              </div>

              <label className="space-y-1.5 block">
                <span className="text-xs font-medium text-[#CBD5E1]">Resumen acústico</span>
                <textarea
                  rows={2}
                  maxLength={SCRIPT_LIMITS.maxAcousticSummary}
                  value={draftProfile.acousticSummary}
                  onChange={(e) =>
                    setDraftProfile({ ...draftProfile, acousticSummary: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#CBD5E1] focus:outline-none focus:border-amber-500"
                />
              </label>

              <label className="space-y-1.5 block">
                <span className="text-xs font-medium text-[#CBD5E1]">
                  Dirección de Voice Design (enviada al sintetizador)
                </span>
                <textarea
                  rows={3}
                  maxLength={SCRIPT_LIMITS.maxVoiceDesignPrompt}
                  value={draftProfile.voiceDesignPrompt}
                  onChange={(e) =>
                    setDraftProfile({ ...draftProfile, voiceDesignPrompt: e.target.value })
                  }
                  className="w-full px-3 py-2 font-mono text-xs leading-relaxed rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#CBD5E1] focus:outline-none focus:border-amber-500"
                />
              </label>

              <div className="flex items-center justify-end gap-3">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  {isAuthenticated
                    ? editingProfileId
                      ? 'Guardar cambios'
                      : 'Guardar perfil en la nube'
                    : 'Iniciar sesión para guardar'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Right column: Saved Cloud Voice Profiles */}
        <section className="xl:col-span-5 bg-[#131720] border border-[#252B3B] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
                Tus perfiles guardados
              </h2>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                Sincronizados en tu cuenta para usar en cualquier guion.
              </p>
            </div>
            <span className="font-mono-tabular text-xs text-[#64748B]">
              {profiles.length} {profiles.length === 1 ? 'perfil' : 'perfiles'}
            </span>
          </div>

          {!isAuthenticated ? (
            <div className="bg-[#0B0D11] border border-[#1E2433] rounded-lg p-5 space-y-3">
              <p className="text-sm text-[#CBD5E1]">
                Inicia sesión con tu cuenta de Google para guardar tus perfiles vocales en la nube y
                recuperarlos desde cualquier dispositivo.
              </p>
              <button
                type="button"
                onClick={onRequireSignIn}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 transition-colors cursor-pointer"
              >
                Iniciar sesión con Google
              </button>
            </div>
          ) : isLoadingProfiles ? (
            <div className="space-y-3">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="h-28 rounded-lg bg-[#0B0D11] border border-[#1E2433] animate-pulse"
                />
              ))}
            </div>
          ) : profiles.length === 0 ? (
            <div className="bg-[#0B0D11] border border-[#1E2433] rounded-lg p-6 text-center space-y-2">
              <p className="text-sm font-medium text-[#F1F5F9]">Aún no tienes perfiles vocales</p>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Graba una muestra corta en el panel izquierdo y pulsa Analizar voz para crear tu
                primer emulador vocal.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#1E2433] border border-[#1E2433] rounded-lg bg-[#0B0D11]">
              {profiles.map((profile) => {
                const isActive = profile.id === activeProfileId;
                return (
                  <div key={profile.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-display text-sm font-semibold text-[#F1F5F9] truncate">
                            {profile.name}
                          </h3>
                          {isActive && (
                            <span className="text-[11px] font-medium text-amber-400 whitespace-nowrap shrink-0">
                              Activo
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#94A3B8] mt-0.5">
                          Base {profile.baseVoice} · {ACCENT_PRESETS[profile.defaultAccent].label} ·{' '}
                          <span className="font-mono-tabular">
                            {profile.sampleCount}{' '}
                            {profile.sampleCount === 1 ? 'muestra' : 'muestras'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <p className="text-xs text-[#CBD5E1] leading-relaxed line-clamp-2">
                      {profile.acousticSummary}
                    </p>

                    <p className="text-[11px] text-[#64748B]">
                      {profile.pitchDescriptor} · {profile.paceDescriptor} ·{' '}
                      {profile.timbreDescriptor}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onSelectProfile(profile.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            : 'bg-[#1A1F2B] text-[#F1F5F9] border border-[#252B3B] hover:border-amber-500/50'
                        }`}
                      >
                        <Play className="w-3 h-3" />
                        {isActive ? 'En uso en estudio' : 'Usar en estudio'}
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEditingExisting(profile)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:text-white rounded-lg hover:bg-[#1A1F2B] transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Editar
                        </button>

                        {confirmDeleteId === profile.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await onDeleteProfile(profile.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-red-300 bg-red-950/60 border border-red-800/60 rounded-lg hover:bg-red-900/60 cursor-pointer"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1.5 text-xs text-[#94A3B8] hover:text-white cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(profile.id)}
                            aria-label={`Eliminar perfil ${profile.name}`}
                            className="p-1.5 text-[#64748B] hover:text-red-400 rounded-lg hover:bg-[#1A1F2B] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
