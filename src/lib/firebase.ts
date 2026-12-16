import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  SCRIPT_LIMITS,
  VALID_ACCENTS,
  VALID_BASE_VOICES,
  type AccentId,
  type BaseVoiceName,
  type VoiceGenerationRecord,
  type VoiceProfile,
  type VoiceProfileInput,
} from '../shared/voiceTags';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutAccount(): Promise<void> {
  await signOut(auth);
}

function generateSafeId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${randomPart}`.slice(0, 64);
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return Date.now();
}

function sanitizeVoiceProfileInput(input: VoiceProfileInput): VoiceProfileInput {
  const baseVoice: BaseVoiceName = VALID_BASE_VOICES.includes(input.baseVoice)
    ? input.baseVoice
    : 'Kore';
  const defaultAccent: AccentId = VALID_ACCENTS.includes(input.defaultAccent)
    ? input.defaultAccent
    : 'neutro';

  return {
    name: input.name.trim().slice(0, SCRIPT_LIMITS.maxProfileName) || 'Mi Perfil Vocal',
    baseVoice,
    voiceDesignPrompt:
      input.voiceDesignPrompt.trim().slice(0, SCRIPT_LIMITS.maxVoiceDesignPrompt) ||
      'Natural warm conversational Spanish voice.',
    acousticSummary:
      input.acousticSummary.trim().slice(0, SCRIPT_LIMITS.maxAcousticSummary) ||
      'Perfil vocal personalizado.',
    pitchDescriptor: input.pitchDescriptor.trim().slice(0, 80) || 'Registro medio',
    paceDescriptor: input.paceDescriptor.trim().slice(0, 80) || 'Ritmo equilibrado',
    timbreDescriptor: input.timbreDescriptor.trim().slice(0, 120) || 'Cálido y claro',
    energyDescriptor: input.energyDescriptor.trim().slice(0, 80) || 'Energía moderada',
    defaultAccent,
    accentNotes: (input.accentNotes || '').trim().slice(0, SCRIPT_LIMITS.maxAccentNotes),
    sampleCount: Math.max(1, Math.min(10, Math.round(input.sampleCount || 1))),
    sampleDurationSec: Math.max(
      0,
      Math.min(600, Number((input.sampleDurationSec || 0).toFixed(1))),
    ),
  };
}

export async function syncUserAccount(user: User): Promise<void> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const displayName = (user.displayName || '').trim().slice(0, 120);
  const email = (user.email || '').trim().slice(0, 254);
  const photoURL = (user.photoURL || '').trim().slice(0, 500);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        userId: user.uid,
        displayName,
        email,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = snap.data();
      if (
        data.displayName !== displayName ||
        data.email !== email ||
        data.photoURL !== photoURL
      ) {
        await updateDoc(userRef, {
          displayName,
          email,
          photoURL,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export function subscribeVoiceProfiles(
  uid: string,
  onData: (profiles: VoiceProfile[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/voiceProfiles`;
  const q = query(
    collection(db, 'users', uid, 'voiceProfiles'),
    where('userId', '==', uid),
    orderBy('updatedAt', 'desc'),
    limit(30),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const profiles: VoiceProfile[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: String(data.userId || uid),
          name: String(data.name || 'Perfil Vocal'),
          baseVoice: VALID_BASE_VOICES.includes(data.baseVoice) ? data.baseVoice : 'Kore',
          voiceDesignPrompt: String(data.voiceDesignPrompt || ''),
          acousticSummary: String(data.acousticSummary || ''),
          pitchDescriptor: String(data.pitchDescriptor || ''),
          paceDescriptor: String(data.paceDescriptor || ''),
          timbreDescriptor: String(data.timbreDescriptor || ''),
          energyDescriptor: String(data.energyDescriptor || ''),
          defaultAccent: VALID_ACCENTS.includes(data.defaultAccent)
            ? data.defaultAccent
            : 'neutro',
          accentNotes: String(data.accentNotes || ''),
          sampleCount: Number(data.sampleCount || 1),
          sampleDurationSec: Number(data.sampleDurationSec || 0),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      onData(profiles);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeGenerations(
  uid: string,
  onData: (items: VoiceGenerationRecord[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/generations`;
  const q = query(
    collection(db, 'users', uid, 'generations'),
    where('userId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(40),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: VoiceGenerationRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: String(data.userId || uid),
          profileId: String(data.profileId || ''),
          profileName: String(data.profileName || 'Perfil Vocal'),
          accent: VALID_ACCENTS.includes(data.accent) ? data.accent : 'neutro',
          accentNotes: String(data.accentNotes || ''),
          scriptText: String(data.scriptText || ''),
          tagsUsed: Array.isArray(data.tagsUsed)
            ? data.tagsUsed.filter((t): t is string => typeof t === 'string').slice(0, 15)
            : [],
          segmentCount: Number(data.segmentCount || 1),
          durationSec: Number(data.durationSec || 0),
          createdAtMs: toMillis(data.createdAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createVoiceProfile(
  uid: string,
  rawInput: VoiceProfileInput,
): Promise<string> {
  const clean = sanitizeVoiceProfileInput(rawInput);
  const profileId = generateSafeId('vp');
  const path = `users/${uid}/voiceProfiles/${profileId}`;

  try {
    await setDoc(doc(db, 'users', uid, 'voiceProfiles', profileId), {
      userId: uid,
      ...clean,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profileId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateVoiceProfile(
  uid: string,
  profileId: string,
  patch: Partial<
    Pick<
      VoiceProfileInput,
      | 'name'
      | 'baseVoice'
      | 'voiceDesignPrompt'
      | 'acousticSummary'
      | 'pitchDescriptor'
      | 'paceDescriptor'
      | 'timbreDescriptor'
      | 'energyDescriptor'
      | 'defaultAccent'
      | 'accentNotes'
    >
  >,
): Promise<void> {
  const path = `users/${uid}/voiceProfiles/${profileId}`;
  const safeUpdate: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (typeof patch.name === 'string') {
    safeUpdate.name = patch.name.trim().slice(0, SCRIPT_LIMITS.maxProfileName) || 'Perfil Vocal';
  }
  if (patch.baseVoice && VALID_BASE_VOICES.includes(patch.baseVoice)) {
    safeUpdate.baseVoice = patch.baseVoice;
  }
  if (typeof patch.voiceDesignPrompt === 'string') {
    safeUpdate.voiceDesignPrompt =
      patch.voiceDesignPrompt.trim().slice(0, SCRIPT_LIMITS.maxVoiceDesignPrompt) ||
      'Natural warm conversational Spanish voice.';
  }
  if (typeof patch.acousticSummary === 'string') {
    safeUpdate.acousticSummary =
      patch.acousticSummary.trim().slice(0, SCRIPT_LIMITS.maxAcousticSummary) ||
      'Perfil vocal personalizado.';
  }
  if (typeof patch.pitchDescriptor === 'string') {
    safeUpdate.pitchDescriptor = patch.pitchDescriptor.trim().slice(0, 80) || 'Registro medio';
  }
  if (typeof patch.paceDescriptor === 'string') {
    safeUpdate.paceDescriptor = patch.paceDescriptor.trim().slice(0, 80) || 'Ritmo equilibrado';
  }
  if (typeof patch.timbreDescriptor === 'string') {
    safeUpdate.timbreDescriptor = patch.timbreDescriptor.trim().slice(0, 120) || 'Cálido y claro';
  }
  if (typeof patch.energyDescriptor === 'string') {
    safeUpdate.energyDescriptor = patch.energyDescriptor.trim().slice(0, 80) || 'Energía moderada';
  }
  if (patch.defaultAccent && VALID_ACCENTS.includes(patch.defaultAccent)) {
    safeUpdate.defaultAccent = patch.defaultAccent;
  }
  if (typeof patch.accentNotes === 'string') {
    safeUpdate.accentNotes = patch.accentNotes.trim().slice(0, SCRIPT_LIMITS.maxAccentNotes);
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'voiceProfiles', profileId), safeUpdate);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVoiceProfile(uid: string, profileId: string): Promise<void> {
  const path = `users/${uid}/voiceProfiles/${profileId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'voiceProfiles', profileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createVoiceGeneration(
  uid: string,
  input: {
    profileId: string;
    profileName: string;
    accent: AccentId;
    accentNotes: string;
    scriptText: string;
    tagsUsed: string[];
    segmentCount: number;
    durationSec: number;
  },
): Promise<string> {
  const generationId = generateSafeId('gen');
  const path = `users/${uid}/generations/${generationId}`;

  const safeTags = input.tagsUsed
    .map((t) => t.trim().slice(0, SCRIPT_LIMITS.maxTagLength))
    .filter((t) => t.length > 0)
    .slice(0, SCRIPT_LIMITS.maxTags);

  try {
    await setDoc(doc(db, 'users', uid, 'generations', generationId), {
      userId: uid,
      profileId: input.profileId,
      profileName: input.profileName.trim().slice(0, SCRIPT_LIMITS.maxProfileName) || 'Perfil Vocal',
      accent: VALID_ACCENTS.includes(input.accent) ? input.accent : 'neutro',
      accentNotes: (input.accentNotes || '').trim().slice(0, SCRIPT_LIMITS.maxAccentNotes),
      scriptText: input.scriptText.trim().slice(0, SCRIPT_LIMITS.maxScriptLength),
      tagsUsed: safeTags,
      segmentCount: Math.max(1, Math.min(SCRIPT_LIMITS.maxSegments, Math.round(input.segmentCount))),
      durationSec: Math.max(0, Math.min(600, Number((input.durationSec || 0).toFixed(2)))),
      createdAt: serverTimestamp(),
    });
    return generationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteVoiceGeneration(uid: string, generationId: string): Promise<void> {
  const path = `users/${uid}/generations/${generationId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'generations', generationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
