import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AudioLines,
  History,
  LogIn,
  LogOut,
  Menu,
  Mic,
  Sliders,
  X,
} from 'lucide-react';
import { HistoryView } from './components/HistoryView';
import { StudioWorkbench } from './components/StudioWorkbench';
import { VoiceProfilesView } from './components/VoiceProfilesView';
import type { ActiveAudioTrack } from './components/WaveformPlayer';
import { synthesizeVoiceScript } from './lib/api';
import {
  deleteAudioFromCache,
  getAudioFromCache,
  listCachedAudioIds,
  saveAudioToCache,
} from './lib/audioCache';
import {
  auth,
  createVoiceGeneration,
  createVoiceProfile,
  deleteVoiceGeneration,
  deleteVoiceProfile,
  signInWithGoogle,
  signOutAccount,
  subscribeGenerations,
  subscribeVoiceProfiles,
  syncUserAccount,
  updateVoiceProfile,
} from './lib/firebase';
import {
  ACCENT_PRESETS,
  SAMPLE_SCRIPTS,
  type AccentId,
  type VoiceGenerationRecord,
  type VoiceProfile,
  type VoiceProfileInput,
} from './shared/voiceTags';

type StudioTab = 'studio' | 'profiles' | 'history';

const TAB_TITLES: Record<StudioTab, string> = {
  studio: 'Estudio de Voz',
  profiles: 'Perfiles Vocales',
  history: 'Historial',
};

const DEFAULT_FALLBACK_PROFILE = {
  baseVoice: 'Kore' as const,
  voiceDesignPrompt:
    'Warm, natural, articulate studio voice with balanced mid-range resonance and expressive conversational cadence.',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<StudioTab>('studio');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Firebase Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);

  // Cloud Firestore synced data
  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [generations, setGenerations] = useState<VoiceGenerationRecord[]>([]);
  const [isLoadingProfiles, setIsLoadingProfiles] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  // Local IndexedDB cached WAV IDs
  const [cachedAudioIds, setCachedAudioIds] = useState<Set<string>>(new Set());

  // Studio workbench state
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [scriptText, setScriptText] = useState<string>(SAMPLE_SCRIPTS[0].text);
  const [accent, setAccent] = useState<AccentId>('mexico');
  const [accentNotes, setAccentNotes] = useState<string>('');
  const [activeTrack, setActiveTrack] = useState<ActiveAudioTrack | null>(null);
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthError, setSynthError] = useState<string | null>(null);
  const [resynthesizingId, setResynthesizingId] = useState<string | null>(null);

  // Load IndexedDB cache index on boot
  useEffect(() => {
    listCachedAudioIds().then(setCachedAudioIds);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setCloudError(null);
      if (nextUser) {
        try {
          await syncUserAccount(nextUser);
        } catch (err) {
          setCloudError(
            err instanceof Error ? err.message : 'No se pudo sincronizar la cuenta de usuario.',
          );
        }
      } else {
        setProfiles([]);
        setGenerations([]);
        setActiveProfileId(null);
      }
    });
    return unsub;
  }, []);

  // Subscribe to cloud collections only when auth is ready and signed in
  const uid = user?.uid ?? null;
  useEffect(() => {
    if (!authReady || !uid) return;

    setIsLoadingProfiles(true);
    setIsLoadingHistory(true);

    const unsubProfiles = subscribeVoiceProfiles(
      uid,
      (list) => {
        setProfiles(list);
        setIsLoadingProfiles(false);
        setActiveProfileId((prev) => {
          if (prev && list.some((p) => p.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
      },
      (err) => {
        setIsLoadingProfiles(false);
        setCloudError(err.message);
      },
    );

    const unsubGenerations = subscribeGenerations(
      uid,
      (list) => {
        setGenerations(list);
        setIsLoadingHistory(false);
      },
      (err) => {
        setIsLoadingHistory(false);
        setCloudError(err.message);
      },
    );

    return () => {
      unsubProfiles();
      unsubGenerations();
    };
  }, [authReady, uid]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? null,
    [profiles, activeProfileId],
  );

  const handleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('No se pudo iniciar sesión con Google. Intenta nuevamente.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutAccount();
    setActiveTrack(null);
  };

  const handleSelectProfile = (profileId: string) => {
    setActiveProfileId(profileId);
    const found = profiles.find((p) => p.id === profileId);
    if (found) {
      setAccent(found.defaultAccent);
      setAccentNotes(found.accentNotes);
    }
  };

  const handleSaveNewProfile = async (input: VoiceProfileInput): Promise<string> => {
    if (!uid) throw new Error('Inicia sesión para guardar perfiles en la nube.');
    await syncUserAccount(user!);
    const newId = await createVoiceProfile(uid, input);
    setAccent(input.defaultAccent);
    setAccentNotes(input.accentNotes);
    return newId;
  };

  const handleUpdateProfile = async (
    profileId: string,
    patch: Partial<VoiceProfileInput>,
  ): Promise<void> => {
    if (!uid) throw new Error('Inicia sesión para editar perfiles.');
    await updateVoiceProfile(uid, profileId, patch);
  };

  const handleDeleteProfile = async (profileId: string): Promise<void> => {
    if (!uid) return;
    await deleteVoiceProfile(uid, profileId);
    if (activeProfileId === profileId) {
      setActiveProfileId(null);
    }
  };

  const handleSynthesize = async () => {
    setIsSynthesizing(true);
    setSynthError(null);

    try {
      const profilePayload = activeProfile
        ? {
            baseVoice: activeProfile.baseVoice,
            voiceDesignPrompt: activeProfile.voiceDesignPrompt,
          }
        : DEFAULT_FALLBACK_PROFILE;

      const result = await synthesizeVoiceScript({
        scriptText,
        accent,
        accentNotes,
        profile: profilePayload,
      });

      const trackTitle = activeProfile
        ? `${activeProfile.name} · ${ACCENT_PRESETS[accent].label}`
        : `Vista previa de estudio · ${ACCENT_PRESETS[accent].label}`;

      let trackId = `session_${Date.now()}`;

      // Persist generation record to Firestore when user is signed in and using a saved cloud profile
      if (uid && activeProfile) {
        try {
          trackId = await createVoiceGeneration(uid, {
            profileId: activeProfile.id,
            profileName: activeProfile.name,
            accent,
            accentNotes,
            scriptText,
            tagsUsed: result.tagsUsed,
            segmentCount: result.segments.length,
            durationSec: result.durationSec,
          });
        } catch (err) {
          console.error('Could not save generation metadata:', err);
        }
      }

      await saveAudioToCache({
        id: trackId,
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        durationSec: result.durationSec,
        savedAtMs: Date.now(),
      });
      setCachedAudioIds((prev) => new Set(prev).add(trackId));

      setActiveTrack({
        id: trackId,
        title: trackTitle,
        subtitle:
          result.tagsUsed.length > 0
            ? `${result.segments.length} segmentos · ${result.tagsUsed.map((t) => `[${t}]`).join(' ')}`
            : `${result.segments.length} segmento · Tono natural`,
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        durationSec: result.durationSec,
      });
    } catch (err) {
      setSynthError(
        err instanceof Error ? err.message : 'No se pudo sintetizar la frase.',
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handlePlayCached = async (gen: VoiceGenerationRecord) => {
    const clip = await getAudioFromCache(gen.id);
    if (!clip) return;
    setActiveTrack({
      id: gen.id,
      title: `${gen.profileName} · ${ACCENT_PRESETS[gen.accent].label}`,
      subtitle:
        gen.tagsUsed.length > 0
          ? gen.tagsUsed.map((t) => `[${t}]`).join(' · ')
          : 'Toma guardada',
      audioBase64: clip.audioBase64,
      mimeType: clip.mimeType,
      durationSec: clip.durationSec || gen.durationSec,
    });
  };

  const handleResynthesize = async (gen: VoiceGenerationRecord) => {
    setResynthesizingId(gen.id);
    setCloudError(null);
    try {
      const matchedProfile = profiles.find((p) => p.id === gen.profileId);
      const result = await synthesizeVoiceScript({
        scriptText: gen.scriptText,
        accent: gen.accent,
        accentNotes: gen.accentNotes,
        profile: matchedProfile
          ? {
              baseVoice: matchedProfile.baseVoice,
              voiceDesignPrompt: matchedProfile.voiceDesignPrompt,
            }
          : DEFAULT_FALLBACK_PROFILE,
      });

      await saveAudioToCache({
        id: gen.id,
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        durationSec: result.durationSec,
        savedAtMs: Date.now(),
      });
      setCachedAudioIds((prev) => new Set(prev).add(gen.id));

      setActiveTrack({
        id: gen.id,
        title: `${gen.profileName} · ${ACCENT_PRESETS[gen.accent].label}`,
        subtitle:
          gen.tagsUsed.length > 0
            ? gen.tagsUsed.map((t) => `[${t}]`).join(' · ')
            : 'Re-sintetizada desde la nube',
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        durationSec: result.durationSec,
      });
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'No se pudo re-sintetizar la toma.',
      );
    } finally {
      setResynthesizingId(null);
    }
  };

  const handleOpenInStudio = (gen: VoiceGenerationRecord) => {
    setScriptText(gen.scriptText);
    setAccent(gen.accent);
    setAccentNotes(gen.accentNotes);
    if (profiles.some((p) => p.id === gen.profileId)) {
      setActiveProfileId(gen.profileId);
    }
    setActiveTab('studio');
  };

  const handleDeleteGeneration = async (id: string) => {
    if (!uid) return;
    await deleteVoiceGeneration(uid, id);
    await deleteAudioFromCache(id);
    setCachedAudioIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (activeTrack?.id === id) {
      setActiveTrack(null);
    }
  };

  const navItems: Array<{ id: StudioTab; label: string; icon: typeof AudioLines }> = [
    { id: 'studio', label: 'Estudio de Voz', icon: AudioLines },
    { id: 'profiles', label: 'Perfiles Vocales', icon: Mic },
    { id: 'history', label: 'Historial', icon: History },
  ];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      {/* Brand mark */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#1E2433]">
        <button
          type="button"
          onClick={() => {
            setActiveTab('studio');
            setMobileNavOpen(false);
          }}
          className="flex items-center gap-2.5 text-left cursor-pointer whitespace-nowrap shrink-0"
        >
          <span className="w-7 h-7 rounded-lg bg-amber-500 text-neutral-950 flex items-center justify-center shrink-0">
            <Sliders className="w-4 h-4" />
          </span>
          <span className="font-display text-base font-bold tracking-tight text-[#F1F5F9]">
            VoxCraft Studio
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Cerrar menú"
          className="lg:hidden p-1.5 text-[#94A3B8] hover:text-white cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav className="p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isCurrent = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                isCurrent
                  ? 'bg-[#1A1F2B] text-amber-400'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#131720]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'profiles' && profiles.length > 0 && (
                <span className="font-mono-tabular text-xs text-[#64748B]">{profiles.length}</span>
              )}
              {item.id === 'history' && generations.length > 0 && (
                <span className="font-mono-tabular text-xs text-[#64748B]">
                  {generations.length}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Quick Profile Switcher */}
      <div className="px-4 py-4 border-t border-[#1E2433] flex-1 overflow-y-auto space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-[#64748B]">Voces guardadas</span>
          <button
            type="button"
            onClick={() => {
              setActiveTab('profiles');
              setMobileNavOpen(false);
            }}
            className="text-xs text-amber-400 hover:text-amber-300 cursor-pointer"
          >
            Nueva
          </button>
        </div>

        {!user ? (
          <p className="text-xs text-[#64748B] leading-relaxed">
            Inicia sesión para sincronizar tus perfiles de voz en la nube.
          </p>
        ) : profiles.length === 0 ? (
          <p className="text-xs text-[#64748B] leading-relaxed">
            Sin perfiles aún. Graba tu primera muestra en Perfiles Vocales.
          </p>
        ) : (
          <div className="space-y-1">
            {profiles.map((p) => {
              const selected = p.id === activeProfileId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    handleSelectProfile(p.id);
                    setActiveTab('studio');
                    setMobileNavOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#1A1F2B] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#131720]'
                  }`}
                >
                  <p className="text-xs font-medium truncate">{p.name}</p>
                  <p className="text-[11px] text-[#64748B] truncate">
                    {ACCENT_PRESETS[p.defaultAccent].label} · {p.baseVoice}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Account Footer */}
      <div className="p-4 border-t border-[#1E2433] space-y-2.5">
        {authError && <p className="text-[11px] text-red-400">{authError}</p>}

        {!authReady ? (
          <div className="h-10 rounded-lg bg-[#131720] animate-pulse" />
        ) : user ? (
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Usuario'}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full border border-[#252B3B] object-cover shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#1A1F2B] border border-[#252B3B] flex items-center justify-center text-xs font-semibold text-amber-400 shrink-0">
                  {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#F1F5F9] truncate">
                  {user.displayName || 'Cuenta de estudio'}
                </p>
                <p className="text-[11px] text-[#64748B] truncate">{user.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Cerrar sesión"
              className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-[#1A1F2B] transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={isSigningIn}
            onClick={handleSignIn}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#F1F5F9] hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogIn className="w-3.5 h-3.5" />
            {isSigningIn ? 'Conectando...' : 'Iniciar sesión con Google'}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#F1F5F9] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[260px] shrink-0 bg-[#0E1118] border-r border-[#1E2433] sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-[268px] max-w-[85vw] bg-[#0E1118] border-r border-[#1E2433] h-full">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left + Single Primary Action on right */}
        <header className="h-16 px-5 lg:px-8 border-b border-[#1E2433] bg-[#0B0D11]/95 backdrop-blur sticky top-0 z-30 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Abrir navegación"
              className="lg:hidden p-2 -ml-2 text-[#94A3B8] hover:text-white cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[#64748B] hidden sm:inline whitespace-nowrap">
                VoxCraft Studio
              </span>
              <span className="text-[#334155] hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-[#F1F5F9] truncate">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeTab === 'profiles' ? (
              <button
                type="button"
                onClick={() => setActiveTab('studio')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1A1F2B] border border-[#252B3B] text-[#F1F5F9] hover:border-amber-500/50 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <AudioLines className="w-3.5 h-3.5" />
                Ir al estudio
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('profiles')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-neutral-950 hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Mic className="w-3.5 h-3.5" />
                Nuevo perfil vocal
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-5 lg:p-8 max-w-[1320px] w-full mx-auto space-y-6">
          {cloudError && (
            <div className="bg-red-950/30 border border-red-900/50 rounded-xl px-4 py-3 flex items-center justify-between gap-4 text-xs text-red-300">
              <span className="truncate">{cloudError}</span>
              <button
                type="button"
                onClick={() => setCloudError(null)}
                className="text-red-200 hover:text-white shrink-0 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          )}

          {activeTab === 'studio' && (
            <StudioWorkbench
              profiles={profiles}
              activeProfile={activeProfile}
              scriptText={scriptText}
              accent={accent}
              accentNotes={accentNotes}
              activeTrack={activeTrack}
              isSynthesizing={isSynthesizing}
              synthError={synthError}
              onChangeScript={setScriptText}
              onChangeAccent={setAccent}
              onChangeAccentNotes={setAccentNotes}
              onSelectProfile={handleSelectProfile}
              onSynthesize={handleSynthesize}
              onOpenProfilesLab={() => setActiveTab('profiles')}
            />
          )}

          {activeTab === 'profiles' && (
            <VoiceProfilesView
              profiles={profiles}
              activeProfileId={activeProfileId}
              isAuthenticated={Boolean(user)}
              isLoadingProfiles={isLoadingProfiles}
              onSelectProfile={(id) => {
                handleSelectProfile(id);
                setActiveTab('studio');
              }}
              onSaveNewProfile={handleSaveNewProfile}
              onUpdateProfile={handleUpdateProfile}
              onDeleteProfile={handleDeleteProfile}
              onRequireSignIn={handleSignIn}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              generations={generations}
              cachedAudioIds={cachedAudioIds}
              activeTrack={activeTrack}
              isAuthenticated={Boolean(user)}
              isLoading={isLoadingHistory}
              resynthesizingId={resynthesizingId}
              onPlayCached={handlePlayCached}
              onResynthesize={handleResynthesize}
              onOpenInStudio={handleOpenInStudio}
              onDeleteGeneration={handleDeleteGeneration}
              onRequireSignIn={handleSignIn}
            />
          )}
        </main>
      </div>
    </div>
  );
}
