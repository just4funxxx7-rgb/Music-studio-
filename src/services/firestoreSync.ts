import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { auth, db } from '../auth/googleAuth';
import {
  AuditEntry,
  MemberRole,
  SplitEntry,
  Track,
  WorkspaceInfo,
  WorkspaceMember,
} from '../types';
import { VoiceTrainingProfile } from '../utils/voiceDsp';

export const WORKSPACE_ID = 'new-dawn-industries';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'new.dawn.industries2026@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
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
  path: string | null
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

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client appears offline).');
      return false;
    }
    // A permission-denied error on the closed sentinel confirms Firestore is reachable.
    return true;
  }
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val : fallback;
  return s.slice(0, maxLen);
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100);
  return cleaned || `id-${Date.now()}`;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(min, Math.min(max, n));
}

function serializeTrackPayload(track: Track, ownerUid: string, isCreate: boolean) {
  const base = {
    title: clampString(track.title, 140, 'Untitled Session'),
    isrc: clampString(track.isrc, 40, 'US-NDI-26-00001'),
    upc: clampString(track.upc, 32, ''),
    genre: clampString(track.genre, 80, 'Americana'),
    bpm: clampNum(track.bpm, 40, 220, 88),
    swing: clampNum(track.swing, 0, 60, 0),
    pitch: clampNum(track.pitch, -12, 12, 0),
    key: clampString(track.key, 24, 'D Minor'),
    prompt: clampString(track.prompt, 1200, ''),
    labelName: clampString(track.labelName, 100, 'New Dawn Industries'),
    proAffiliation: clampString(track.proAffiliation, 24, 'BMI'),
    sha256: clampString(track.sha256, 128, 'Pending master render'),
    fileName: track.fileName ? clampString(track.fileName, 180) : null,
    lyrics: clampString(track.lyrics, 12000, ''),
    notes: clampString(track.notes, 4000, ''),
    lastProducerNote: track.lastProducerNote ? clampString(track.lastProducerNote, 600) : null,
    rate: clampNum(track.rate, 0.5, 2.0, 1),
    trimStart: clampNum(track.trimStart, 0, 95, 0),
    trimEnd: clampNum(track.trimEnd, 5, 100, 100),
    dsp: {
      eqLow: clampNum(track.dsp?.eqLow, -12, 12, 0),
      eqMid: clampNum(track.dsp?.eqMid, -12, 12, 0),
      eqHigh: clampNum(track.dsp?.eqHigh, -12, 12, 0),
      reverb: clampNum(track.dsp?.reverb, 0, 80, 20),
      reverbRoom: track.dsp?.reverbRoom || 'studio',
      comp: clampNum(track.dsp?.comp, -40, 0, -18),
      drive: clampNum(track.dsp?.drive, 0, 100, 12),
      stereoWidth: clampNum(track.dsp?.stereoWidth, 0, 150, 108),
      masterGain: clampNum(track.dsp?.masterGain, 0.2, 1.3, 0.9),
    },
    stems: (track.stems || []).slice(0, 4).map((s) => ({
      id: clampString(s.id, 64),
      name: clampString(s.name, 40),
      type: s.type,
      instrument: s.instrument,
      vol: clampNum(s.vol, 0, 1, 0.78),
      pan: clampNum(s.pan, -1, 1, 0),
      muted: Boolean(s.muted),
      solo: Boolean(s.solo),
      steps: (s.steps || []).slice(0, 16),
    })),
    contributions: (track.contributions || []).slice(0, 12).map((c) => clampString(c, 140)),
    releaseChecklist: track.releaseChecklist || {},
    license: {
      tier: clampString(track.license?.tier, 80, 'Non-Exclusive Sync'),
      fee: clampNum(track.license?.fee, 0, 10000000, 1500),
      client: clampString(track.license?.client, 140, ''),
      territory: clampString(track.license?.territory, 100, 'Worldwide'),
      term: clampString(track.license?.term, 100, 'Perpetuity'),
      usageNotes: clampString(track.license?.usageNotes, 800, ''),
    },
    ownerUid: sanitizeDocId(ownerUid),
    updatedAt: serverTimestamp(),
  };

  if (isCreate) {
    return { ...base, createdAt: serverTimestamp() };
  }
  return base;
}

export async function ensureWorkspaceAndMember(user: User): Promise<{
  workspace: WorkspaceInfo | null;
  member: WorkspaceMember;
}> {
  const isBootstrappedAdmin =
    Boolean(user.emailVerified) &&
    (user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  const memberPath = `workspaces/${WORKSPACE_ID}/members/${user.uid}`;
  const wsPath = `workspaces/${WORKSPACE_ID}`;

  let workspace: WorkspaceInfo | null = null;
  if (isBootstrappedAdmin) {
    try {
      const wsSnap = await getDoc(doc(db, wsPath));
      if (!wsSnap.exists()) {
        await setDoc(doc(db, wsPath), {
          name: 'New Dawn Industries',
          defaultPro: 'BMI',
          isrcPrefix: 'US-NDI-26',
          ownerUid: user.uid,
          hardeningChecklist: {},
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      const refreshed = await getDoc(doc(db, wsPath));
      if (refreshed.exists()) {
        const d = refreshed.data();
        workspace = {
          id: WORKSPACE_ID,
          name: d.name || 'New Dawn Industries',
          defaultPro: d.defaultPro || 'BMI',
          isrcPrefix: d.isrcPrefix || 'US-NDI-26',
          hardeningChecklist: (d.hardeningChecklist as Record<string, boolean>) || {},
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, wsPath);
    }
  }

  let member: WorkspaceMember;
  try {
    const memberSnap = await getDoc(doc(db, memberPath));
    if (!memberSnap.exists()) {
      const role: MemberRole = isBootstrappedAdmin ? 'admin' : 'viewer';
      const displayName = clampString(
        user.displayName || user.email?.split('@')[0] || 'Label Member',
        100
      );
      await setDoc(doc(db, memberPath), {
        uid: user.uid,
        email: clampString(user.email || 'unknown@local', 160),
        displayName,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      member = {
        uid: user.uid,
        email: user.email || '',
        displayName,
        role,
      };
    } else {
      const d = memberSnap.data();
      member = {
        uid: d.uid,
        email: d.email,
        displayName: d.displayName,
        role: (isBootstrappedAdmin ? 'admin' : d.role) as MemberRole,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memberPath);
  }

  if (!workspace) {
    try {
      const wsSnap = await getDoc(doc(db, wsPath));
      if (wsSnap.exists()) {
        const d = wsSnap.data();
        workspace = {
          id: WORKSPACE_ID,
          name: d.name || 'New Dawn Industries',
          defaultPro: d.defaultPro || 'BMI',
          isrcPrefix: d.isrcPrefix || 'US-NDI-26',
          hardeningChecklist: (d.hardeningChecklist as Record<string, boolean>) || {},
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, wsPath);
    }
  }

  return { workspace, member };
}

export async function fetchCloudCatalog(fallbackCovers?: Record<string, string>): Promise<Track[]> {
  const tracksPath = `workspaces/${WORKSPACE_ID}/tracks`;
  try {
    const q = query(collection(db, tracksPath), limit(50));
    const snap = await getDocs(q);
    const loaded: Track[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      const editsSnap = await getDocs(
        query(collection(db, `${tracksPath}/${d.id}/edits`), limit(40))
      );
      const splitsSnap = await getDocs(
        query(collection(db, `${tracksPath}/${d.id}/splits`), limit(20))
      );
      const edits: AuditEntry[] = editsSnap.docs.map((ed) => {
        const e = ed.data();
        return {
          id: ed.id,
          ts: e.ts || '',
          actor: e.actor || 'Human',
          category: e.category || 'DSP',
          note: e.note || '',
        };
      });
      edits.sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));
      const splits: SplitEntry[] = splitsSnap.docs.map((sd) => {
        const s = sd.data();
        return {
          id: sd.id,
          name: s.name || '',
          role: s.role || '',
          pro: s.pro || 'BMI',
          ipi: s.ipi || '',
          pct: typeof s.pct === 'number' ? s.pct : 0,
        };
      });
      loaded.push({
        id: d.id,
        title: data.title,
        isrc: data.isrc,
        upc: data.upc || '',
        genre: data.genre || '',
        bpm: data.bpm,
        swing: data.swing,
        pitch: data.pitch,
        key: data.key,
        prompt: data.prompt || '',
        coverUrl: fallbackCovers?.[d.id],
        createdAt:
          typeof data.createdAt?.toDate === 'function'
            ? data.createdAt.toDate().toISOString()
            : new Date().toISOString(),
        dsp: data.dsp,
        stems: data.stems || [],
        lyrics: data.lyrics || '',
        notes: data.notes || '',
        edits,
        splits,
        contributions: data.contributions || [],
        releaseChecklist: data.releaseChecklist || {},
        license: data.license,
        labelName: data.labelName || 'New Dawn Industries',
        proAffiliation: data.proAffiliation || 'BMI',
        sha256: data.sha256 || 'Pending master render',
        fileName: data.fileName || null,
        rate: typeof data.rate === 'number' ? data.rate : 1,
        trimStart: typeof data.trimStart === 'number' ? data.trimStart : 0,
        trimEnd: typeof data.trimEnd === 'number' ? data.trimEnd : 100,
        lastProducerNote: data.lastProducerNote || undefined,
      });
    }
    return loaded;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, tracksPath);
  }
}

export async function saveTrackToCloud(
  track: Track,
  uid: string,
  latestEdit?: AuditEntry
): Promise<void> {
  const safeId = sanitizeDocId(track.id);
  const trackDocPath = `workspaces/${WORKSPACE_ID}/tracks/${safeId}`;
  try {
    const ref = doc(db, trackDocPath);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, serializeTrackPayload(track, uid, true));
    } else {
      const existingData = snap.data();
      const payload = serializeTrackPayload(track, existingData.ownerUid || uid, false);
      await updateDoc(ref, payload);
    }
    if (latestEdit) {
      const editPath = `${trackDocPath}/edits/${sanitizeDocId(latestEdit.id)}`;
      await setDoc(doc(db, editPath), {
        ts: clampString(latestEdit.ts, 40, new Date().toISOString().slice(0, 16).replace('T', ' ')),
        actor: latestEdit.actor,
        category: latestEdit.category,
        note: clampString(latestEdit.note, 500, 'Session update'),
        authorUid: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, trackDocPath);
  }
}

export async function syncTrackSplitsToCloud(
  trackId: string,
  splits: SplitEntry[],
  uid: string
): Promise<void> {
  const safeTrackId = sanitizeDocId(trackId);
  const splitsPath = `workspaces/${WORKSPACE_ID}/tracks/${safeTrackId}/splits`;
  try {
    const existingSnap = await getDocs(query(collection(db, splitsPath), limit(40)));
    const batch = writeBatch(db);
    const keepIds = new Set(splits.map((s) => sanitizeDocId(s.id)));
    for (const d of existingSnap.docs) {
      if (!keepIds.has(d.id)) {
        batch.delete(d.ref);
      }
    }
    for (const s of splits.slice(0, 20)) {
      const sid = sanitizeDocId(s.id);
      batch.set(doc(db, `${splitsPath}/${sid}`), {
        name: clampString(s.name, 120, 'Contributor'),
        role: clampString(s.role, 120, ''),
        pro: clampString(s.pro, 24, 'BMI'),
        ipi: clampString(s.ipi, 40, ''),
        pct: clampNum(s.pct, 0, 100, 0),
        ownerUid: uid,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, splitsPath);
  }
}

export async function migrateCatalogToCloud(tracks: Track[], uid: string): Promise<number> {
  let count = 0;
  for (const track of tracks.slice(0, 25)) {
    const safeId = sanitizeDocId(track.id);
    const trackPath = `workspaces/${WORKSPACE_ID}/tracks/${safeId}`;
    const snap = await getDoc(doc(db, trackPath));
    if (!snap.exists()) {
      await setDoc(doc(db, trackPath), serializeTrackPayload(track, uid, true));
      for (const edit of (track.edits || []).slice(0, 10)) {
        const editPath = `${trackPath}/edits/${sanitizeDocId(edit.id)}`;
        await setDoc(doc(db, editPath), {
          ts: clampString(edit.ts, 40, new Date().toISOString().slice(0, 16).replace('T', ' ')),
          actor: edit.actor,
          category: edit.category,
          note: clampString(edit.note, 500, 'Migrated audit entry'),
          authorUid: uid,
          createdAt: serverTimestamp(),
        });
      }
      await syncTrackSplitsToCloud(safeId, track.splits || [], uid);
      count += 1;
    }
  }
  return count;
}

export async function deleteTrackFromCloud(trackId: string): Promise<void> {
  const trackDocPath = `workspaces/${WORKSPACE_ID}/tracks/${sanitizeDocId(trackId)}`;
  try {
    await deleteDoc(doc(db, trackDocPath));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, trackDocPath);
  }
}

export async function listWorkspaceMembers(): Promise<WorkspaceMember[]> {
  const path = `workspaces/${WORKSPACE_ID}/members`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => {
      const m = d.data();
      return {
        uid: m.uid || d.id,
        email: m.email || '',
        displayName: m.displayName || 'Label Member',
        role: (m.role || 'viewer') as MemberRole,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateWorkspaceMemberRole(
  memberUid: string,
  role: MemberRole
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/members/${sanitizeDocId(memberUid)}`;
  try {
    await updateDoc(doc(db, path), {
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveHardeningChecklistToCloud(
  checklist: Record<string, boolean>
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}`;
  try {
    await updateDoc(doc(db, path), {
      hardeningChecklist: checklist,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveVoiceProfileToCloud(
  profile: VoiceTrainingProfile,
  uid: string
): Promise<void> {
  const safeId = sanitizeDocId(profile.voiceName.toLowerCase());
  const path = `workspaces/${WORKSPACE_ID}/voiceProfiles/${safeId}`;
  try {
    const ref = doc(db, path);
    const snap = await getDoc(ref);
    const base = {
      voiceName: clampString(profile.voiceName, 100, 'New Dawn Voice'),
      artistName: clampString(profile.artistName, 100, 'New Dawn Industries'),
      vocalRange: clampString(profile.vocalRange, 80, ''),
      timbreNotes: clampString(profile.timbreNotes, 600, ''),
      deliveryStyle: clampString(profile.deliveryStyle, 300, ''),
      referenceGenres: clampString(profile.referenceGenres, 240, ''),
      ttsBaseVoice: profile.ttsBaseVoice,
      consentConfirmed: Boolean(profile.consentConfirmed),
      driveFolderName: clampString(`${profile.voiceName} Dataset`, 140),
      ownerUid: snap.exists() ? snap.data().ownerUid || uid : uid,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, { ...base, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, base);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
