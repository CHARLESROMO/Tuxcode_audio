import React, { useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Eraser,
  Loader2,
  Mic,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  SAMPLE_SCRIPTS,
  SCRIPT_LIMITS,
  TONE_PRESETS,
  VALID_ACCENTS,
  parseTaggedScript,
  type AccentId,
  type VoiceProfile,
} from '../shared/voiceTags';
import { WaveformPlayer, type ActiveAudioTrack } from './WaveformPlayer';

interface StudioWorkbenchProps {
  profiles: VoiceProfile[];
  activeProfile: VoiceProfile | null;
  scriptText: string;
  accent: AccentId;
  accentNotes: string;
  activeTrack: ActiveAudioTrack | null;
  isSynthesizing: boolean;
  synthError: string | null;
  onChangeScript: (value: string) => void;
  onChangeAccent: (accent: AccentId) => void;
  onChangeAccentNotes: (notes: string) => void;
  onSelectProfile: (profileId: string) => void;
  onSynthesize: () => Promise<void>;
  onOpenProfilesLab: () => void;
}

export const StudioWorkbench: React.FC<StudioWorkbenchProps> = ({
  profiles,
  activeProfile,
  scriptText,
  accent,
  accentNotes,
  activeTrack,
  isSynthesizing,
  synthError,
  onChangeScript,
  onChangeAccent,
  onChangeAccentNotes,
  onSelectProfile,
  onSynthesize,
  onOpenProfilesLab,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [showAccentNuance, setShowAccentNuance] = useState(Boolean(accentNotes));

  const parsed = useMemo(() => parseTaggedScript(scriptText), [scriptText]);

  const insertToneTag = (tag: string) => {
    const el = textareaRef.current;
    const token = `[${tag}] `;
    if (!el) {
      onChangeScript((scriptText ? `${scriptText} ` : '') + token);
      return;
    }

    const start = el.selectionStart ?? scriptText.length;
    const end = el.selectionEnd ?? scriptText.length;
    const before = scriptText.slice(0, start);
    const after = scriptText.slice(end);
    const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
    const insertStr = `${needsLeadingSpace ? ' ' : ''}${token}`;
    const nextValue = `${before}${insertStr}${after}`.slice(0, SCRIPT_LIMITS.maxScriptLength);

    onChangeScript(nextValue);

    requestAnimationFrame(() => {
      el.focus();
      const caret = Math.min(nextValue.length, start + insertStr.length);
      el.setSelectionRange(caret, caret);
    });
  };

  const applySampleScript = (sampleIdx: number) => {
    const chosen = SAMPLE_SCRIPTS[sampleIdx];
    if (!chosen) return;
    onChangeScript(chosen.text);
    onChangeAccent(chosen.accent);
  };

  const canSynthesize =
    parsed.segments.length > 0 && !isSynthesizing && scriptText.trim().length > 0;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left/Primary Column: Voice selector, Accent control, Tone bar & Script editor */}
      <section className="xl:col-span-7 bg-[#131720] border border-[#252B3B] rounded-xl p-6 space-y-5">
        {/* Top Row: Voice Profile & Accent Selector */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="studio-profile-select"
                className="text-xs font-medium text-[#CBD5E1]"
              >
                Perfil de voz activo
              </label>
              <button
                type="button"
                onClick={onOpenProfilesLab}
                className="text-xs text-amber-400 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {profiles.length > 0 ? 'Gestionar perfiles' : 'Clonar mi voz'}
              </button>
            </div>
            {profiles.length > 0 ? (
              <select
                id="studio-profile-select"
                value={activeProfile?.id || ''}
                onChange={(e) => onSelectProfile(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.baseVoice})
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={onOpenProfilesLab}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm rounded-lg bg-[#0B0D11] border border-amber-500/40 text-amber-300 hover:border-amber-400 transition-colors cursor-pointer"
              >
                <span className="truncate">Crear perfil desde tu voz</span>
                <Mic className="w-4 h-4 shrink-0" />
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#CBD5E1]">Acento latinoamericano</span>
              <button
                type="button"
                onClick={() => setShowAccentNuance((v) => !v)}
                className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="w-3 h-3" />
                Matiz
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 bg-[#0B0D11] border border-[#252B3B] rounded-lg">
              {VALID_ACCENTS.map((accentKey) => {
                const isSelected = accent === accentKey;
                return (
                  <button
                    key={accentKey}
                    type="button"
                    onClick={() => onChangeAccent(accentKey)}
                    className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'bg-amber-500 text-neutral-950 font-semibold'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {ACCENT_PRESETS[accentKey].label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Optional accent refinement line */}
        {showAccentNuance && (
          <div className="space-y-1.5">
            <label htmlFor="accent-nuance" className="text-xs font-medium text-[#94A3B8]">
              Matiz personalizado de entonación (opcional)
            </label>
            <input
              id="accent-nuance"
              type="text"
              maxLength={SCRIPT_LIMITS.maxAccentNotes}
              value={accentNotes}
              onChange={(e) => onChangeAccentNotes(e.target.value)}
              placeholder={`Ej. ${ACCENT_PRESETS[accent].sampleCue}`}
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-amber-500"
            />
          </div>
        )}

        {/* Quick-insert tone tags bar */}
        <div className="space-y-2 pt-1 border-t border-[#1E2433]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#CBD5E1]">
              Insertar etiqueta de tono en el cursor
            </span>
            <span className="text-[11px] text-[#64748B]">
              También puedes escribir cualquier [tono] manualmente
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TONE_PRESETS.map((preset) => (
              <button
                key={preset.tag}
                type="button"
                onClick={() => insertToneTag(preset.tag)}
                className="px-2.5 py-1.5 font-mono text-xs rounded-md bg-[#1A1F2B] border border-[#252B3B] text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                [{preset.tag}]
              </button>
            ))}
          </div>
        </div>

        {/* Main Script Editor */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="script-editor" className="text-xs font-medium text-[#CBD5E1]">
              Guion con etiquetas expresivas
            </label>
            <span className="font-mono-tabular text-xs text-[#64748B]">
              {scriptText.length} / {SCRIPT_LIMITS.maxScriptLength}
            </span>
          </div>
          <textarea
            ref={textareaRef}
            id="script-editor"
            rows={7}
            maxLength={SCRIPT_LIMITS.maxScriptLength}
            value={scriptText}
            onChange={(e) => onChangeScript(e.target.value)}
            placeholder="[emocionado] ¡Hola! Hoy probamos mi nueva voz con acento personalizable. [susurro] Y puedo cambiar de emoción en mitad de la frase..."
            className="w-full p-4 text-sm leading-relaxed rounded-lg bg-[#0B0D11] border border-[#252B3B] text-[#F1F5F9] placeholder:text-[#475569] focus:outline-none focus:border-amber-500 resize-y"
          />

          {/* Curated quick examples */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
            <span>Probar ejemplo:</span>
            {SAMPLE_SCRIPTS.map((sample, idx) => (
              <button
                key={sample.title}
                type="button"
                onClick={() => applySampleScript(idx)}
                className="text-xs text-[#CBD5E1] hover:text-amber-400 underline underline-offset-4 decoration-[#334155] hover:decoration-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {ACCENT_PRESETS[sample.accent].label}
              </button>
            ))}
          </div>
        </div>

        {synthError && (
          <p className="text-xs text-red-400 bg-red-950/30 border border-red-900/50 rounded-lg px-3.5 py-2.5">
            {synthError}
          </p>
        )}

        {/* Primary Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1E2433]">
          <button
            type="button"
            disabled={!scriptText}
            onClick={() => onChangeScript('')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1A1F2B] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Eraser className="w-3.5 h-3.5" />
            Limpiar guion
          </button>

          <button
            type="button"
            disabled={!canSynthesize}
            onClick={onSynthesize}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isSynthesizing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generando audio...
              </>
            ) : (
              <>
                <AudioLines className="w-4 h-4" />
                Generar audio
              </>
            )}
          </button>
        </div>
      </section>

      {/* Right Column: Waveform Transport Deck + Live Parsed Segments + Active Profile Specs */}
      <aside className="xl:col-span-5 space-y-6">
        <WaveformPlayer track={activeTrack} isGenerating={isSynthesizing} />

        {/* Live parsed segments preview */}
        <div className="bg-[#131720] border border-[#252B3B] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
              Dirección por segmentos
            </h3>
            <span className="font-mono-tabular text-xs text-[#94A3B8]">
              {parsed.segments.length}{' '}
              {parsed.segments.length === 1 ? 'bloque' : 'bloques'}
            </span>
          </div>

          {parsed.segments.length === 0 ? (
            <p className="text-xs text-[#64748B] py-2">
              Escribe un texto con etiquetas como <span className="font-mono text-[#94A3B8]">[emocionado]</span> para previsualizar cómo se dirigirá cada frase.
            </p>
          ) : (
            <div className="divide-y divide-[#1E2433] border border-[#1E2433] rounded-lg bg-[#0B0D11] max-h-64 overflow-y-auto">
              {parsed.segments.map((seg, idx) => (
                <div key={seg.id} className="px-3.5 py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-amber-400 font-medium">
                      [{seg.tagLabel}]
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#64748B]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <p className="text-xs text-[#CBD5E1] leading-relaxed">{seg.text}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Vocal Profile summary */}
        <div className="bg-[#131720] border border-[#252B3B] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
              Huella vocal en consola
            </h3>
            <button
              type="button"
              onClick={onOpenProfilesLab}
              className="text-xs text-amber-400 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Ajustar perfil
            </button>
          </div>

          {activeProfile ? (
            <div className="space-y-3">
              <div>
                <p className="text-sm font-medium text-[#F1F5F9]">{activeProfile.name}</p>
                <p className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">
                  {activeProfile.acousticSummary}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2 border-t border-[#1E2433] text-xs">
                <div>
                  <span className="text-[#64748B] block">Registro</span>
                  <span className="text-[#CBD5E1]">{activeProfile.pitchDescriptor}</span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Ritmo</span>
                  <span className="text-[#CBD5E1]">{activeProfile.paceDescriptor}</span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Timbre</span>
                  <span className="text-[#CBD5E1]">{activeProfile.timbreDescriptor}</span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Energía</span>
                  <span className="text-[#CBD5E1]">{activeProfile.energyDescriptor}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Aún no has seleccionado un perfil propio. Puedes probar la síntesis de inmediato con
                la voz base de estudio o grabar tus muestras para emular tu tono personal.
              </p>
              <button
                type="button"
                onClick={onOpenProfilesLab}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#F1F5F9] hover:border-amber-500/50 hover:text-amber-300 transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Ir al laboratorio de muestras
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
