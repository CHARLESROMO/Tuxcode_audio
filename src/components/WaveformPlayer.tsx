import React, { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, RotateCcw, Volume2 } from 'lucide-react';
import {
  base64ToBlob,
  downloadWavBase64,
  extractWaveformPeaks,
  formatTimecode,
} from '../lib/audioCache';

export interface ActiveAudioTrack {
  id: string;
  title: string;
  subtitle: string;
  audioBase64: string;
  mimeType: string;
  durationSec: number;
}

interface WaveformPlayerProps {
  track: ActiveAudioTrack | null;
  isGenerating?: boolean;
}

const SPEEDS = [0.85, 1, 1.15] as const;

export const WaveformPlayer: React.FC<WaveformPlayerProps> = ({
  track,
  isGenerating = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  useEffect(() => {
    if (!track) {
      setAudioUrl(null);
      setPeaks([]);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      return;
    }

    const blob = base64ToBlob(track.audioBase64, track.mimeType || 'audio/wav');
    const url = URL.createObjectURL(blob);
    setAudioUrl(url);
    setCurrentTime(0);
    setDuration(track.durationSec || 0);
    setIsPlaying(false);

    let cancelled = false;
    extractWaveformPeaks(track.audioBase64, 68).then((bars) => {
      if (!cancelled) setPeaks(bars);
    });

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [track]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, audioUrl]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (isPlaying) {
      el.pause();
    } else {
      try {
        await el.play();
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const handleRestart = () => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = 0;
    setCurrentTime(0);
  };

  const handleSeek = (ratio: number) => {
    const el = audioRef.current;
    if (!el || !duration) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    el.currentTime = clamped * duration;
    setCurrentTime(clamped * duration);
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  if (isGenerating) {
    return (
      <div className="bg-[#131720] border border-[#252B3B] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-display text-sm font-semibold text-[#F1F5F9]">
              Sintetizando toma vocal...
            </p>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Aplicando huella acústica, acento regional y dirección por etiquetas
            </p>
          </div>
          <span className="font-mono-tabular text-xs text-amber-400 whitespace-nowrap shrink-0">
            Procesando WAV
          </span>
        </div>
        <div className="h-20 flex items-center gap-1 px-2 bg-[#0B0D11] border border-[#1E2433] rounded-lg overflow-hidden">
          {Array.from({ length: 48 }).map((_, i) => (
            <div
              key={i}
              className="flex-1 bg-amber-500/30 rounded-sm animate-pulse"
              style={{
                height: `${20 + ((i * 29) % 60)}%`,
                animationDelay: `${(i % 8) * 90}ms`,
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  if (!track) {
    return (
      <div className="bg-[#131720] border border-[#252B3B] rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
            Monitor de salida
          </h3>
          <span className="font-mono-tabular text-xs text-[#64748B]">00:00.0 / 00:00.0</span>
        </div>
        <div className="h-20 flex flex-col items-center justify-center bg-[#0B0D11] border border-[#1E2433] rounded-lg px-4 text-center">
          <Volume2 className="w-4 h-4 text-[#475569] mb-1.5" />
          <p className="text-xs text-[#94A3B8]">
            Genera una frase para inspeccionar su forma de onda y descargarla en WAV.
          </p>
        </div>
      </div>
    );
  }

  const displayBars =
    peaks.length > 0
      ? peaks
      : Array.from({ length: 68 }, (_, i) => 0.25 + ((i * 17) % 50) / 100);

  return (
    <div className="bg-[#131720] border border-[#252B3B] rounded-xl p-5 space-y-4">
      <audio
        ref={audioRef}
        src={audioUrl || undefined}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
      />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-display text-sm font-semibold text-[#F1F5F9] truncate">
            {track.title}
          </h3>
          <p className="text-xs text-[#94A3B8] truncate mt-0.5">{track.subtitle}</p>
        </div>
        <span className="font-mono-tabular text-xs text-[#CBD5E1] whitespace-nowrap shrink-0">
          {formatTimecode(currentTime)} / {formatTimecode(duration)}
        </span>
      </div>

      {/* Interactive waveform scrubber */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Posición de reproducción de audio"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 10)}
        aria-valuenow={Math.round(currentTime * 10)}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          handleSeek((e.clientX - rect.left) / rect.width);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') handleSeek(progress + 0.05);
          if (e.key === 'ArrowLeft') handleSeek(progress - 0.05);
          if (e.key === ' ') {
            e.preventDefault();
            togglePlay();
          }
        }}
        className="h-20 flex items-center gap-[3px] px-3 py-2 bg-[#0B0D11] border border-[#1E2433] rounded-lg cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
      >
        {displayBars.map((peak, idx) => {
          const barProgress = (idx + 0.5) / displayBars.length;
          const isPlayed = barProgress <= progress;
          return (
            <div
              key={idx}
              className={`flex-1 rounded-[2px] transition-colors duration-100 ${
                isPlayed ? 'bg-amber-400' : 'bg-[#2C3548] hover:bg-[#3F4B66]'
              }`}
              style={{ height: `${Math.max(12, Math.round(peak * 100))}%` }}
            />
          );
        })}
      </div>

      {/* Transport controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={togglePlay}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? 'Pausar' : 'Reproducir'}
          </button>

          <button
            type="button"
            onClick={handleRestart}
            aria-label="Reiniciar reproducción"
            className="p-2 rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#CBD5E1] hover:text-white hover:border-[#364057] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-1 p-1 bg-[#0B0D11] border border-[#1E2433] rounded-lg">
            {SPEEDS.map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setPlaybackRate(spd)}
                className={`px-2 py-1 font-mono-tabular text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  playbackRate === spd
                    ? 'bg-[#1F2636] text-amber-400 font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => downloadWavBase64(track.audioBase64, track.title)}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#F1F5F9] hover:border-amber-500/50 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Descargar WAV
        </button>
      </div>
    </div>
  );
};
