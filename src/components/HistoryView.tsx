import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { downloadWavBase64, formatTimecode, getAudioFromCache } from '../lib/audioCache';
import {
  ACCENT_PRESETS,
  VALID_ACCENTS,
  type AccentId,
  type VoiceGenerationRecord,
} from '../shared/voiceTags';
import { WaveformPlayer, type ActiveAudioTrack } from './WaveformPlayer';

interface HistoryViewProps {
  generations: VoiceGenerationRecord[];
  cachedAudioIds: Set<string>;
  activeTrack: ActiveAudioTrack | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  resynthesizingId: string | null;
  onPlayCached: (gen: VoiceGenerationRecord) => Promise<void>;
  onResynthesize: (gen: VoiceGenerationRecord) => Promise<void>;
  onOpenInStudio: (gen: VoiceGenerationRecord) => void;
  onDeleteGeneration: (id: string) => Promise<void>;
  onRequireSignIn: () => void;
}

function formatDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  generations,
  cachedAudioIds,
  activeTrack,
  isAuthenticated,
  isLoading,
  resynthesizingId,
  onPlayCached,
  onResynthesize,
  onOpenInStudio,
  onDeleteGeneration,
  onRequireSignIn,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [accentFilter, setAccentFilter] = useState<'all' | AccentId>('all');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return generations.filter((item) => {
      if (accentFilter !== 'all' && item.accent !== accentFilter) return false;
      if (!q) return true;
      return (
        item.scriptText.toLowerCase().includes(q) ||
        item.profileName.toLowerCase().includes(q) ||
        item.tagsUsed.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [generations, searchQuery, accentFilter]);

  const handleDownloadCached = async (gen: VoiceGenerationRecord) => {
    const clip = await getAudioFromCache(gen.id);
    if (clip?.audioBase64) {
      downloadWavBase64(clip.audioBase64, `${gen.profileName}-${gen.accent}`);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="bg-[#131720] border border-[#252B3B] rounded-xl p-8 max-w-xl space-y-4">
        <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
          Historial sincronizado en la nube
        </h2>
        <p className="text-sm text-[#94A3B8] leading-relaxed">
          Inicia sesión con Google para guardar cada frase generada, sus etiquetas emocionales y el
          acento utilizado, y poder reabrirla o volver a sintetizarla en cualquier momento.
        </p>
        <button
          type="button"
          onClick={onRequireSignIn}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 transition-colors cursor-pointer"
        >
          Iniciar sesión con Google
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {activeTrack && <WaveformPlayer track={activeTrack} />}

      <section className="bg-[#131720] border border-[#252B3B] rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F1F5F9]">
              Tomas guardadas
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Los guiones se sincronizan en la nube; los WAV generados en este dispositivo se
              reproducen al instante.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar guion, perfil o tono..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-amber-500 w-56"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#0B0D11] border border-[#252B3B] rounded-lg">
              <button
                type="button"
                onClick={() => setAccentFilter('all')}
                className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  accentFilter === 'all'
                    ? 'bg-[#1F2636] text-amber-400 font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Todos
              </button>
              {VALID_ACCENTS.map((acc) => (
                <button
                  key={acc}
                  type="button"
                  onClick={() => setAccentFilter(acc)}
                  className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    accentFilter === acc
                      ? 'bg-[#1F2636] text-amber-400 font-semibold'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {ACCENT_PRESETS[acc].label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-20 rounded-lg bg-[#0B0D11] border border-[#1E2433] animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-[#0B0D11] border border-[#1E2433] rounded-lg p-8 text-center space-y-2">
            <p className="text-sm font-medium text-[#F1F5F9]">
              {generations.length === 0
                ? 'Todavía no hay tomas en tu historial'
                : 'Ninguna toma coincide con el filtro actual'}
            </p>
            <p className="text-xs text-[#94A3B8]">
              {generations.length === 0
                ? 'Genera tu primer audio en el estudio para verlo registrado aquí.'
                : 'Prueba limpiando la búsqueda o seleccionando Todos los acentos.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#1E2433] border border-[#1E2433] rounded-lg bg-[#0B0D11]">
            {filtered.map((item) => {
              const hasCachedWav = cachedAudioIds.has(item.id);
              const isBusy = resynthesizingId === item.id;
              return (
                <div
                  key={item.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#11151E] transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#94A3B8]">
                      <span className="font-medium text-[#F1F5F9]">{item.profileName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ACCENT_PRESETS[item.accent].label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatTimecode(item.durationSec)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatDate(item.createdAtMs)}</span>
                    </div>

                    <p className="text-sm text-[#CBD5E1] line-clamp-2 leading-relaxed">
                      {item.scriptText}
                    </p>

                    {item.tagsUsed.length > 0 && (
                      <p className="font-mono text-[11px] text-amber-400/90 truncate">
                        {item.tagsUsed.map((t) => `[${t}]`).join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {hasCachedWav ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onPlayCached(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Reproducir
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadCached(item)}
                          aria-label="Descargar WAV"
                          className="p-1.5 rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#CBD5E1] hover:text-amber-300 hover:border-amber-500/50 transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onResynthesize(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#F1F5F9] hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Re-sintetizar
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenInStudio(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:text-white rounded-lg hover:bg-[#1A1F2B] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      Abrir
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteGeneration(item.id)}
                      aria-label="Eliminar toma del historial"
                      className="p-1.5 text-[#64748B] hover:text-red-400 rounded-lg hover:bg-[#1A1F2B] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
