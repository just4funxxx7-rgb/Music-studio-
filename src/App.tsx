import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Download, Loader2 } from 'lucide-react';
import { AppSection, AuditActor, AuditEntry, HfStatus, MemberRole, Stem, Track, WorkspaceMember } from './types';
import { DEFAULT_CATALOG, HUMAN_CONTRIBUTION_OPTIONS, LICENSE_TIERS } from './data/defaultCatalog';
import { computeSha256, studioEngine } from './audio/engine';
import {
  buildCommercialLicenseDoc,
  buildUscoStatement,
  downloadBlob,
  nowTimestamp,
  slugify,
} from './utils/rightsDocs';
import { clearAccessToken, googleSignIn, initAuth, logout } from './auth/googleAuth';
import { ensureStudioFolderTree, findOrCreateFolder, uploadBlobToDrive } from './services/googleDrive';
import {
  deleteTrackFromCloud,
  ensureWorkspaceAndMember,
  fetchCloudCatalog,
  listWorkspaceMembers,
  migrateCatalogToCloud,
  saveHardeningChecklistToCloud,
  saveTrackToCloud,
  saveVoiceProfileToCloud,
  syncTrackSplitsToCloud,
  testFirestoreConnection,
  updateWorkspaceMemberRole,
} from './services/firestoreSync';
import { VoiceTake, VoiceTrainingProfile } from './utils/voiceDsp';
import { StudioView } from './components/StudioView';
import { CatalogView } from './components/CatalogView';
import { RightsView } from './components/RightsView';
import { ToolsView } from './components/ToolsView';
import { DriveView } from './components/DriveView';
import { VoiceStudioView } from './components/VoiceStudioView';

const STORAGE_KEY = 'new_dawn_studio_catalog_v1';

function loadInitialTracks(): Track[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CATALOG;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.id && Array.isArray(parsed[0]?.stems)) {
      return parsed;
    }
  } catch {
    // fallback to default catalog
  }
  return DEFAULT_CATALOG;
}

const NAV_ITEMS: Array<{ id: AppSection; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'voice', label: 'Voice' },
  { id: 'catalog', label: 'Catalog' },
  { id: 'rights', label: 'Rights' },
  { id: 'drive', label: 'Drive' },
  { id: 'tools', label: 'Tools' },
];

export default function App() {
  const [tracks, setTracks] = useState<Track[]>(loadInitialTracks);
  const [activeId, setActiveId] = useState<string>(() => loadInitialTracks()[0]?.id || DEFAULT_CATALOG[0].id);
  const [section, setSection] = useState<AppSection>('studio');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState(-1);
  const [audioBufferIds, setAudioBufferIds] = useState<Set<string>>(new Set());

  // Google Drive Auth State (in-memory token only)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isRefining, setIsRefining] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isHashing, setIsHashing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hfStatus, setHfStatus] = useState<HfStatus>({
    configured: false,
    musicModels: [],
    vocalModels: [],
    asrModels: [],
  });

  // Cloud Firestore multi-user workspace state
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [member, setMember] = useState<WorkspaceMember | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [hardeningChecklist, setHardeningChecklist] = useState<Record<string, boolean>>(() => {
    try {
      const saved = window.localStorage.getItem('new_dawn_hardening_checklist_v1');
      return saved ? (JSON.parse(saved) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const saveTimerRef = useRef<number | null>(null);
  const pendingEditRef = useRef<AuditEntry | undefined>(undefined);
  const pendingTrackRef = useRef<Track | null>(null);

  const lastTapRef = useRef<number>(0);
  const activeTrack = tracks.find((t) => t.id === activeId) || tracks[0];

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  // Initialize Firebase Auth state listener + Firestore connection test
  useEffect(() => {
    void testFirestoreConnection();
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setDriveUser(signedInUser);
        setDriveToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setDriveUser(null);
        setDriveToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
      (user) => {
        setCloudUser(user);
        if (!user) {
          setMember(null);
          setMembers([]);
          setCloudSyncStatus('idle');
        }
      }
    );
    return unsubscribe;
  }, []);

  // Bootstrap workspace membership, hardening checklist, and admin roster when signed in
  const loadCloudCatalogAndMembers = useCallback(async (user: User, showToast = false) => {
    setCloudSyncStatus('syncing');
    setCloudError(null);
    try {
      const { workspace, member: currentMember } = await ensureWorkspaceAndMember(user);
      setMember(currentMember);
      if (workspace?.hardeningChecklist) {
        setHardeningChecklist((prev) => ({ ...prev, ...workspace.hardeningChecklist }));
      }
      if (currentMember.role === 'admin') {
        const roster = await listWorkspaceMembers();
        setMembers(roster);
      }
      const fallbackCovers: Record<string, string> = {};
      for (const dt of DEFAULT_CATALOG) {
        if (dt.coverUrl) fallbackCovers[dt.id] = dt.coverUrl;
      }
      const cloudTracks = await fetchCloudCatalog(fallbackCovers);
      if (cloudTracks.length > 0) {
        setTracks(cloudTracks);
        setActiveId((prev) => (cloudTracks.some((t) => t.id === prev) ? prev : cloudTracks[0].id));
      }
      setCloudSyncStatus('synced');
      if (showToast) {
        showNotice(
          cloudTracks.length > 0
            ? `Loaded ${cloudTracks.length} track(s) from Cloud Firestore.`
            : 'Connected to Cloud Firestore. Use "Sync local catalog to cloud" to upload local tracks.'
        );
      }
    } catch (err) {
      setCloudSyncStatus('error');
      setCloudError(err instanceof Error ? 'Unable to sync with Cloud Firestore.' : 'Cloud sync error.');
    }
  }, [showNotice]);

  useEffect(() => {
    if (!cloudUser) return;
    void loadCloudCatalogAndMembers(cloudUser, false);
  }, [cloudUser, loadCloudCatalogAndMembers]);

  // Load free Hugging Face server proxy status & allowlisted model options
  useEffect(() => {
    let active = true;
    fetch('/api/hf/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HfStatus | null) => {
        if (active && data && typeof data.configured === 'boolean') {
          setHfStatus(data);
        }
      })
      .catch(() => {
        // leave default unconfigured state
      });
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleSignIn = useCallback(async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setDriveUser(result.user);
      setDriveToken(result.accessToken);
      setNeedsAuth(false);
      showNotice(`Connected Google Drive as ${result.user.email || result.user.displayName}.`);
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.'
      );
    } finally {
      setIsSigningIn(false);
    }
  }, [showNotice]);

  const handleGoogleSignOut = useCallback(async () => {
    await logout();
    setDriveUser(null);
    setDriveToken(null);
    setNeedsAuth(true);
    showNotice('Disconnected Google Drive.');
  }, [showNotice]);

  const handleAuthExpired = useCallback(() => {
    clearAccessToken();
    setDriveToken(null);
    setNeedsAuth(true);
    setAuthNotice('Your Google Drive session expired. Please sign in again to continue.');
  }, []);

  // Persist catalog in localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tracks));
    } catch {
      // storage quota exceeded or private mode
    }
  }, [tracks]);

  // Keep live Web Audio engine synced when active track updates
  useEffect(() => {
    studioEngine.updateLiveTrack(activeTrack);
  }, [activeTrack]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      studioEngine.stop(false);
    };
  }, []);

  // Spacebar play/pause shortcut outside form fields
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      if (isPlaying) {
        studioEngine.stop();
        setIsPlaying(false);
        setCurrentStep(-1);
      } else {
        studioEngine.start(activeTrack, (step) => setCurrentStep(step));
        setIsPlaying(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTrack, isPlaying]);

  const scheduleCloudTrackSave = useCallback(
    (track: Track, latestEdit?: AuditEntry, splitsChanged = false) => {
      if (!cloudUser || (member?.role !== 'admin' && member?.role !== 'producer')) return;
      pendingTrackRef.current = track;
      if (latestEdit) pendingEditRef.current = latestEdit;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      setCloudSyncStatus('syncing');
      saveTimerRef.current = window.setTimeout(async () => {
        const targetTrack = pendingTrackRef.current;
        const editToLog = pendingEditRef.current;
        pendingEditRef.current = undefined;
        if (!targetTrack) return;
        try {
          await saveTrackToCloud(targetTrack, cloudUser.uid, editToLog);
          if (splitsChanged) {
            await syncTrackSplitsToCloud(targetTrack.id, targetTrack.splits, cloudUser.uid);
          }
          setCloudSyncStatus('synced');
          setCloudError(null);
        } catch {
          setCloudSyncStatus('error');
          setCloudError('Could not save latest edit to Cloud Firestore.');
        }
      }, 1200);
    },
    [cloudUser, member?.role]
  );

  const updateActiveTrack = useCallback(
    (
      updater: (track: Track) => Track,
      logNote?: string,
      logCategory: 'Lyrics' | 'Arrangement' | 'DSP' | 'Prompt' | 'Master' | 'Rights' = 'DSP',
      actor: AuditActor = 'Human'
    ) => {
      let savedNext: Track | null = null;
      let createdEdit: AuditEntry | undefined;
      let splitsChanged = false;
      setTracks((prev) =>
        prev.map((track) => {
          if (track.id !== activeTrack.id) return track;
          const next = updater(track);
          splitsChanged = next.splits !== track.splits;
          if (!logNote) {
            savedNext = next;
            return next;
          }
          createdEdit = {
            id: `ev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            ts: nowTimestamp(),
            actor,
            category: logCategory,
            note: logNote,
          };
          savedNext = {
            ...next,
            edits: [createdEdit, ...next.edits].slice(0, 80),
          };
          return savedNext;
        })
      );
      if (savedNext) {
        scheduleCloudTrackSave(savedNext, createdEdit, splitsChanged);
      }
    },
    [activeTrack.id, scheduleCloudTrackSave]
  );

  const handleStop = useCallback(() => {
    studioEngine.stop();
    setIsPlaying(false);
    setCurrentStep(-1);
  }, []);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      handleStop();
    } else {
      studioEngine.start(activeTrack, (step) => setCurrentStep(step));
      setIsPlaying(true);
    }
  }, [activeTrack, handleStop, isPlaying]);

  const handleSelectTrack = useCallback(
    (id: string) => {
      if (id === activeId) return;
      handleStop();
      setActiveId(id);
      setApiError(null);
    },
    [activeId, handleStop]
  );

  const handlePlayCatalogTrack = useCallback(
    (id: string) => {
      const target = tracks.find((t) => t.id === id);
      if (!target) return;
      if (id === activeId && isPlaying) {
        handleStop();
      } else {
        handleStop();
        setActiveId(id);
        studioEngine.start(target, (step) => setCurrentStep(step));
        setIsPlaying(true);
      }
    },
    [activeId, handleStop, isPlaying, tracks]
  );

  const handleTapTempo = useCallback(() => {
    const now = performance.now();
    const prev = lastTapRef.current;
    lastTapRef.current = now;
    if (!prev || now - prev > 2200) return;
    const bpm = Math.round(60000 / (now - prev));
    if (bpm >= 55 && bpm <= 165) {
      updateActiveTrack((t) => ({ ...t, bpm }), `Tapped tempo to ${bpm} BPM`, 'DSP');
    }
  }, [updateActiveTrack]);

  const handleGenerateTrack = async (title: string, prompt: string) => {
    setIsGenerating(true);
    setApiError(null);
    try {
      const res = await fetch('/api/studio/generate-track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, prompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not compose track from prompt.');

      const nextIndex = tracks.length + 1;
      const newTrack: Track = {
        id: `ndi-${Date.now()}`,
        title: data.title,
        isrc: `US-NDI-26-${String(nextIndex).padStart(5, '0')}`,
        upc: `198000048${String(100 + nextIndex).padStart(3, '0')}`,
        genre: data.genre,
        bpm: data.bpm,
        swing: data.swing,
        pitch: data.pitch,
        key: data.key,
        prompt: prompt.trim(),
        createdAt: new Date().toISOString(),
        labelName: 'New Dawn Industries',
        proAffiliation: 'BMI',
        dsp: data.dsp,
        stems: data.stems,
        lyrics: data.lyrics || `[Verse 1]\n`,
        notes: data.producerNote || '',
        edits: [
          {
            id: `ev-${Date.now()}`,
            ts: nowTimestamp(),
            actor: 'AI-Assisted',
            category: 'Prompt',
            note: `Generated initial 4-stem arrangement from prompt: "${prompt.trim().slice(0, 90)}"`,
          },
        ],
        splits: [
          {
            id: `sp-${Date.now()}`,
            name: 'New Dawn Industries',
            role: 'Writer, Producer & Master',
            pro: 'BMI',
            ipi: '000000000',
            pct: 100,
          },
        ],
        contributions: [HUMAN_CONTRIBUTION_OPTIONS[1], HUMAN_CONTRIBUTION_OPTIONS[4]],
        releaseChecklist: {
          'wav-archived': false,
          'isrc-assigned': true,
          'pro-registered': false,
          'mlc-registered': false,
          soundexchange: false,
          'usco-filed': false,
          'sync-stems': false,
        },
        license: {
          tier: LICENSE_TIERS[0],
          fee: 1500,
          client: 'Independent Media Partner',
          territory: 'Worldwide',
          term: 'Perpetuity (Non-Transferable)',
          usageNotes: 'Commercial sync and streaming clearance.',
        },
        sha256: 'Pending master render',
        fileName: null,
        rate: 1,
        trimStart: 0,
        trimEnd: 100,
        lastProducerNote: data.producerNote,
      };

      handleStop();
      setTracks((prev) => [newTrack, ...prev]);
      setActiveId(newTrack.id);
      showNotice(`Created "${newTrack.title}" (${newTrack.bpm} BPM · ${newTrack.key})`);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach studio backend.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRefineTrack = async (instruction: string) => {
    setIsRefining(true);
    setApiError(null);
    try {
      const res = await fetch('/api/studio/refine-track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instruction, track: activeTrack }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not apply prompt refinement.');

      updateActiveTrack(
        (t) => ({
          ...t,
          bpm: data.bpm,
          swing: data.swing,
          key: data.key,
          pitch: data.pitch,
          dsp: data.dsp,
          stems: data.stems,
          lastProducerNote: data.producerNote,
        }),
        `Prompt edit: "${instruction}" — ${data.producerNote}`,
        'Prompt',
        'Hybrid'
      );
      showNotice('Applied prompt refinement to arrangement and DSP.');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to refine track.');
    } finally {
      setIsRefining(false);
    }
  };

  const handleImportAudioFile = async (
    file: File,
    createNew: boolean,
    meta?: {
      title?: string;
      genre?: string;
      prompt?: string;
      notes?: string;
      actor?: AuditActor;
      category?: 'Master' | 'Prompt';
      logNote?: string;
    }
  ) => {
    try {
      const sha = await computeSha256(file);
      let targetId = activeTrack.id;
      const actor: AuditActor = meta?.actor || 'Human';
      const category: 'Master' | 'Prompt' = meta?.category || 'Master';
      if (createNew) {
        const nextIndex = tracks.length + 1;
        const cleanTitle =
          meta?.title?.trim() ||
          file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
          'Imported Master';
        const newTrack: Track = {
          ...DEFAULT_CATALOG[0],
          id: `ndi-${Date.now()}`,
          title: cleanTitle,
          genre: meta?.genre || DEFAULT_CATALOG[0].genre,
          isrc: `US-NDI-26-${String(nextIndex).padStart(5, '0')}`,
          upc: `198000048${String(100 + nextIndex).padStart(3, '0')}`,
          coverUrl: undefined,
          prompt: meta?.prompt || `Imported master audio: ${file.name}`,
          createdAt: new Date().toISOString(),
          lyrics: '',
          notes: meta?.notes || `Imported from local file ${file.name}.`,
          edits: [
            {
              id: `ev-${Date.now()}`,
              ts: nowTimestamp(),
              actor,
              category,
              note: meta?.logNote || `Imported original audio master: ${file.name}`,
            },
          ],
          contributions:
            actor === 'AI-Assisted'
              ? [HUMAN_CONTRIBUTION_OPTIONS[4]]
              : [
                  HUMAN_CONTRIBUTION_OPTIONS[0],
                  HUMAN_CONTRIBUTION_OPTIONS[2],
                  HUMAN_CONTRIBUTION_OPTIONS[3],
                ],
          sha256: sha,
          fileName: file.name,
          rate: 1,
          trimStart: 0,
          trimEnd: 100,
        };
        targetId = newTrack.id;
        handleStop();
        await studioEngine.loadAudioFile(targetId, file);
        setAudioBufferIds((prev) => new Set(prev).add(targetId));
        setTracks((prev) => [newTrack, ...prev]);
        setActiveId(targetId);
      } else {
        handleStop();
        await studioEngine.loadAudioFile(targetId, file);
        setAudioBufferIds((prev) => new Set(prev).add(targetId));
        updateActiveTrack(
          (t) => ({ ...t, fileName: file.name, sha256: sha, rate: 1, trimStart: 0, trimEnd: 100 }),
          meta?.logNote || `Loaded audio master file: ${file.name}`,
          category,
          actor
        );
      }
      showNotice(
        actor === 'AI-Assisted'
          ? `Loaded generated audio: ${meta?.title || file.name}`
          : `Loaded audio master: ${file.name}`
      );
    } catch (err) {
      setApiError(
        err instanceof Error ? `Could not decode audio file: ${err.message}` : 'Unsupported audio format.'
      );
    }
  };

  const handleGenerateHfMusic = async (title: string, prompt: string, model: string) => {
    setIsGenerating(true);
    setApiError(null);
    try {
      const res = await fetch('/api/hf/generate-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, model }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Hugging Face audio generation failed.' }));
        throw new Error(errData.error || 'Hugging Face audio generation failed.');
      }
      const contentType = res.headers.get('content-type') || 'audio/flac';
      const usedModel = res.headers.get('X-HF-Model') || model;
      const ext = contentType.includes('wav')
        ? 'wav'
        : contentType.includes('mpeg') || contentType.includes('mp3')
        ? 'mp3'
        : contentType.includes('ogg')
        ? 'ogg'
        : 'flac';
      const blob = await res.blob();
      const cleanTitle = title.trim() || 'MusicGen Session';
      const file = new File([blob], `${slugify(cleanTitle)}-musicgen.${ext}`, { type: contentType });
      await handleImportAudioFile(file, true, {
        title: cleanTitle,
        genre: 'MusicGen Audio Draft',
        prompt: prompt.trim(),
        notes: `Generated using free pre-trained model ${usedModel} via Hugging Face.`,
        actor: 'AI-Assisted',
        category: 'Prompt',
        logNote: `Generated audio clip via ${usedModel} from prompt: "${prompt.trim().slice(0, 80)}"`,
      });
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to generate audio via Hugging Face.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDetachAudio = () => {
    handleStop();
    studioEngine.removeAudioBuffer(activeTrack.id);
    setAudioBufferIds((prev) => {
      const next = new Set(prev);
      next.delete(activeTrack.id);
      return next;
    });
    updateActiveTrack(
      (t) => ({ ...t, fileName: null, rate: 1, trimStart: 0, trimEnd: 100 }),
      'Detached external audio file and returned to stem sequencer',
      'Master',
      'Human'
    );
  };

  const handleExportMasterWav = async () => {
    setIsExporting(true);
    try {
      const wavBlob = await studioEngine.renderWav(activeTrack);
      const sha = await computeSha256(wavBlob);
      updateActiveTrack(
        (t) => ({
          ...t,
          sha256: sha,
          releaseChecklist: { ...t.releaseChecklist, 'wav-archived': true },
        }),
        `Exported 16-bit WAV master (SHA-256: ${sha.slice(0, 12)}…)`,
        'Master',
        'Human'
      );
      downloadBlob(wavBlob, `${slugify(activeTrack.title)}-new-dawn-master.wav`);
      showNotice('Exported WAV master & archived SHA-256 hash.');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Master WAV export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleBounceStemWav = async (stem: Stem) => {
    try {
      const wavBlob = await studioEngine.renderWav(activeTrack, stem.id);
      downloadBlob(wavBlob, `${slugify(activeTrack.title)}-${slugify(stem.name)}-stem.wav`);
      updateActiveTrack((t) => t, `Bounced isolated WAV stem: ${stem.name}`, 'Master', 'Human');
      showNotice(`Exported stem: ${stem.name}`);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Stem export failed.');
    }
  };

  const handleComputeHash = async () => {
    setIsHashing(true);
    try {
      const wavBlob = await studioEngine.renderWav(activeTrack);
      const sha = await computeSha256(wavBlob);
      updateActiveTrack(
        (t) => ({ ...t, sha256: sha }),
        `Computed SHA-256 proof-of-creation fingerprint (${sha.slice(0, 12)}…)`,
        'Rights',
        'Human'
      );
      showNotice('SHA-256 master fingerprint updated.');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Hash calculation failed.');
    } finally {
      setIsHashing(false);
    }
  };

  // Google Drive Cloud Save Actions
  const handleSaveActiveMasterToDrive = async () => {
    if (!driveToken) return;
    const folders = await ensureStudioFolderTree(driveToken);
    const wavBlob = await studioEngine.renderWav(activeTrack);
    const sha = await computeSha256(wavBlob);
    const fileName = `${slugify(activeTrack.title)}-new-dawn-master.wav`;
    await uploadBlobToDrive(driveToken, {
      name: fileName,
      blob: wavBlob,
      mimeType: 'audio/wav',
      folderId: folders.masters.id,
      description: `New Dawn Industries | ISRC: ${activeTrack.isrc} | SHA-256: ${sha}`,
    });
    updateActiveTrack(
      (t) => ({ ...t, sha256: sha, releaseChecklist: { ...t.releaseChecklist, 'wav-archived': true } }),
      `Saved master WAV to Google Drive (${fileName})`,
      'Master',
      'Human'
    );
    showNotice(`Saved "${fileName}" to Google Drive / New Dawn Studio / Masters & Stems.`);
  };

  const handleSaveCatalogBackupToDrive = async () => {
    if (!driveToken) return;
    const folders = await ensureStudioFolderTree(driveToken);
    const name = `new-dawn-catalog-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(tracks, null, 2)], { type: 'application/json' });
    await uploadBlobToDrive(driveToken, {
      name,
      blob,
      mimeType: 'application/json',
      folderId: folders.backups.id,
      description: `Full catalog backup (${tracks.length} tracks) for New Dawn Industries.`,
    });
    showNotice(`Backed up ${tracks.length} tracks to Google Drive.`);
  };

  const handleSaveRightsBundleToDrive = async () => {
    if (!driveToken) return;
    const folders = await ensureStudioFolderTree(driveToken);
    const hasFile = audioBufferIds.has(activeTrack.id);
    const uscoText = buildUscoStatement(activeTrack, hasFile);
    const licText = buildCommercialLicenseDoc(activeTrack);
    const certJson = {
      label: activeTrack.labelName,
      title: activeTrack.title,
      isrc: activeTrack.isrc,
      sha256: activeTrack.sha256,
      edits: activeTrack.edits,
      splits: activeTrack.splits,
      uscoStatement: uscoText,
      exportedAt: new Date().toISOString(),
    };
    const base = slugify(activeTrack.isrc || activeTrack.title);
    await Promise.all([
      uploadBlobToDrive(driveToken, {
        name: `${base}-rights-certificate.json`,
        blob: new Blob([JSON.stringify(certJson, null, 2)], { type: 'application/json' }),
        mimeType: 'application/json',
        folderId: folders.rights.id,
      }),
      uploadBlobToDrive(driveToken, {
        name: `${base}-commercial-license.txt`,
        blob: new Blob([licText], { type: 'text/plain;charset=utf-8' }),
        mimeType: 'text/plain',
        folderId: folders.rights.id,
      }),
    ]);
    updateActiveTrack(
      (t) => t,
      'Archived USCO certificate and commercial license to Google Drive',
      'Rights',
      'Human'
    );
    showNotice('Archived rights certificate & license agreement to Google Drive.');
  };

  const handleSaveVoiceDatasetToDrive = async (
    profile: VoiceTrainingProfile,
    takes: VoiceTake[]
  ) => {
    if (!driveToken) throw new Error('Connect Google Drive first.');
    const folders = await ensureStudioFolderTree(driveToken);
    const modelFolder = await findOrCreateFolder(
      driveToken,
      `${profile.voiceName} Dataset`,
      folders.voiceDatasets.id
    );
    for (const take of takes) {
      await uploadBlobToDrive(driveToken, {
        name: take.fileName,
        blob: take.blob,
        mimeType: take.blob.type || 'audio/wav',
        folderId: modelFolder.id,
        description: `Voice training take | ${take.promptType} | Cleaned: ${take.cleaned} | SHA-256: ${take.sha256}`,
      });
    }
    const manifest = {
      voiceName: profile.voiceName,
      artistName: profile.artistName,
      vocalRange: profile.vocalRange,
      timbreNotes: profile.timbreNotes,
      consentConfirmed: profile.consentConfirmed,
      blueprint: profile.blueprint || null,
      takes: takes.map((t) => ({
        fileName: t.fileName,
        promptType: t.promptType,
        cleaned: t.cleaned,
        sha256: t.sha256,
        report: t.report,
        transcript: t.transcript || null,
      })),
      createdAt: new Date().toISOString(),
    };
    await uploadBlobToDrive(driveToken, {
      name: `${slugify(profile.voiceName)}-training-manifest.json`,
      blob: new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
      mimeType: 'application/json',
      folderId: modelFolder.id,
    });
    showNotice(`Saved ${takes.length} vocal takes + training manifest to Google Drive.`);
  };

  const handleSaveNotebookToDrive = async (
    fileName: string,
    content: string,
    target: 'voice' | 'masters',
    subFolderName?: string
  ) => {
    if (!driveToken) throw new Error('Connect Google Drive first.');
    const folders = await ensureStudioFolderTree(driveToken);
    let destinationId = folders.masters.id;
    let pathLabel = 'Masters & Stems';
    if (target === 'voice') {
      if (subFolderName) {
        const modelFolder = await findOrCreateFolder(
          driveToken,
          subFolderName,
          folders.voiceDatasets.id
        );
        destinationId = modelFolder.id;
        pathLabel = `Voice Datasets / ${subFolderName}`;
      } else {
        destinationId = folders.voiceDatasets.id;
        pathLabel = 'Voice Datasets';
      }
    }
    await uploadBlobToDrive(driveToken, {
      name: fileName,
      blob: new Blob([content], { type: 'application/x-ipynb+json' }),
      mimeType: 'application/x-ipynb+json',
      folderId: destinationId,
      description: 'New Dawn Studio automated Google Colab GPU notebook',
    });
    showNotice(`Saved "${fileName}" to Google Drive / New Dawn Studio / ${pathLabel}.`);
  };

  const handleDuplicateTrack = (id: string) => {
    const src = tracks.find((t) => t.id === id);
    if (!src) return;
    const nextIndex = tracks.length + 1;
    const copy: Track = {
      ...JSON.parse(JSON.stringify(src)),
      id: `ndi-${Date.now()}`,
      title: `${src.title} (Mix 2)`,
      isrc: `US-NDI-26-${String(nextIndex).padStart(5, '0')}`,
      fileName: null,
      sha256: 'Pending master render',
      createdAt: new Date().toISOString(),
    };
    setTracks((prev) => [copy, ...prev]);
    setActiveId(copy.id);
    showNotice(`Duplicated "${src.title}"`);
  };

  const handleDeleteTrack = (id: string) => {
    if (tracks.length <= 1) return;
    if (id === activeId) handleStop();
    studioEngine.removeAudioBuffer(id);
    setAudioBufferIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    const remaining = tracks.filter((t) => t.id !== id);
    setTracks(remaining);
    if (id === activeId) setActiveId(remaining[0].id);
    if (cloudUser && member?.role === 'admin') {
      void deleteTrackFromCloud(id).catch(() => {
        setCloudError('Removed locally, but could not delete cloud record.');
      });
    }
    showNotice('Removed track from catalog.');
  };

  const handleMigrateLocalCatalog = async () => {
    if (!cloudUser) return;
    setCloudSyncStatus('syncing');
    setCloudError(null);
    try {
      const migrated = await migrateCatalogToCloud(tracks, cloudUser.uid);
      setCloudSyncStatus('synced');
      showNotice(
        migrated > 0
          ? `Uploaded ${migrated} track(s) to Cloud Firestore.`
          : 'All current local tracks already exist in Cloud Firestore.'
      );
    } catch {
      setCloudSyncStatus('error');
      setCloudError('Migration failed. Verify your Producer or Admin role.');
    }
  };

  const handleRefreshFromCloud = async () => {
    if (!cloudUser) return;
    await loadCloudCatalogAndMembers(cloudUser, true);
  };

  const handleUpdateMemberRole = async (uid: string, role: MemberRole) => {
    try {
      await updateWorkspaceMemberRole(uid, role);
      setMembers((prev) => prev.map((m) => (m.uid === uid ? { ...m, role } : m)));
      showNotice(`Updated member role to ${role}.`);
    } catch {
      setCloudError('Could not update member role.');
    }
  };

  const handleToggleHardeningItem = (id: string) => {
    setHardeningChecklist((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        window.localStorage.setItem('new_dawn_hardening_checklist_v1', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      if (cloudUser && member?.role === 'admin') {
        void saveHardeningChecklistToCloud(next).catch(() => {
          setCloudError('Saved checklist locally, but could not sync to Cloud Firestore.');
        });
      }
      return next;
    });
  };

  const handleSaveVoiceProfileToCloud = async (profile: VoiceTrainingProfile) => {
    if (!cloudUser) {
      throw new Error('Sign in with Google first to save voice profiles to the cloud.');
    }
    await saveVoiceProfileToCloud(profile, cloudUser.uid);
    showNotice(`Saved voice profile "${profile.voiceName}" to Cloud Firestore.`);
  };

  const handleExportCatalog = () => {
    downloadBlob(
      new Blob([JSON.stringify(tracks, null, 2)], { type: 'application/json' }),
      `new-dawn-industries-catalog-${new Date().toISOString().slice(0, 10)}.json`
    );
    showNotice('Exported catalog backup JSON.');
  };

  const handleImportCatalog = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed) || parsed.length === 0 || !parsed[0]?.id) {
          throw new Error('Invalid catalog backup structure.');
        }
        handleStop();
        setTracks(parsed);
        setActiveId(parsed[0].id);
        showNotice(`Restored ${parsed.length} tracks from backup.`);
      } catch (err) {
        setApiError(err instanceof Error ? err.message : 'Could not parse backup file.');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="min-h-screen bg-[#0d0f12] text-[#f2f1ed]">
      {/* TOP BAR CONTRACT: 3 clean single-row zones */}
      <header className="no-print sticky top-0 z-30 border-b border-[#20252f] bg-[#0d0f12]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-4 md:px-6">
          {/* Zone 1: Single-line brand mark */}
          <button
            type="button"
            onClick={() => setSection('studio')}
            className="flex items-center gap-2.5 font-display text-[17px] font-semibold tracking-tight text-[#f2f1ed] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 17H20" stroke="#e59a2b" strokeWidth="2" strokeLinecap="round" />
              <path d="M7 17A5 5 0 0 1 17 17" fill="#e59a2b" fillOpacity="0.25" stroke="#e59a2b" strokeWidth="1.8" />
              <path d="M12 6V9M6.8 9.2L8.7 11.1M17.2 9.2L15.3 11.1" stroke="#e59a2b" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
            New Dawn Studio
          </button>

          {/* Zone 2: Clean single-line navigation links */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7">
            {NAV_ITEMS.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[#f2f1ed]' : 'text-[#8d96a6] hover:text-[#d5dbe6]'
                  }`}
                >
                  {item.label}
                  {active && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#e59a2b]" />}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleExportMasterWav()}
            className="flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isExporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {isExporting ? 'Rendering WAV...' : 'Export master WAV'}
          </button>
        </div>

        {/* Mobile navigation row */}
        <nav
          aria-label="Mobile navigation"
          className="flex md:hidden items-center gap-1 overflow-x-auto border-t border-[#20252f] px-3 py-2"
        >
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'bg-[#1b1f27] text-[#e59a2b]' : 'text-[#8d96a6]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-6 md:py-7">
        {section === 'studio' && (
          <StudioView
            tracks={tracks}
            activeTrack={activeTrack}
            isPlaying={isPlaying}
            currentStep={currentStep}
            hasAudioFile={audioBufferIds.has(activeTrack.id)}
            isGenerating={isGenerating}
            isRefining={isRefining}
            apiError={apiError}
            hfStatus={hfStatus}
            onDismissError={() => setApiError(null)}
            onSelectTrack={handleSelectTrack}
            onTogglePlay={handleTogglePlay}
            onStop={handleStop}
            onTapTempo={handleTapTempo}
            onGenerateTrack={handleGenerateTrack}
            onGenerateHfMusic={handleGenerateHfMusic}
            onRefineTrack={handleRefineTrack}
            onUpdateTrack={(updater, note, cat) => updateActiveTrack(updater, note, cat, 'Human')}
            onImportAudioFile={handleImportAudioFile}
            onDetachAudio={handleDetachAudio}
            onBounceStemWav={handleBounceStemWav}
          />
        )}

        {section === 'voice' && (
          <VoiceStudioView
            activeTrackTitle={activeTrack.title}
            activeTrackLyrics={activeTrack.lyrics}
            activeTrackGenre={activeTrack.genre}
            driveConnected={Boolean(driveToken && !needsAuth)}
            hfConfigured={hfStatus.configured}
            onSaveDatasetToDrive={handleSaveVoiceDatasetToDrive}
            onSaveColabNotebookToDrive={(fileName, content, subFolderName) =>
              handleSaveNotebookToDrive(fileName, content, 'voice', subFolderName)
            }
            onSaveVoiceProfileToCloud={
              cloudUser && (member?.role === 'admin' || member?.role === 'producer')
                ? handleSaveVoiceProfileToCloud
                : undefined
            }
            onConnectDrivePrompt={() => setSection('drive')}
            onImportTakeToStudio={async (take) => {
              const file = new File([take.blob], take.fileName, { type: take.blob.type || 'audio/wav' });
              await handleImportAudioFile(file, true);
              setSection('studio');
            }}
            notify={showNotice}
          />
        )}

        {section === 'catalog' && (
          <CatalogView
            tracks={tracks}
            activeTrackId={activeTrack.id}
            isPlaying={isPlaying}
            audioBufferIds={audioBufferIds}
            onPlayTrack={handlePlayCatalogTrack}
            onOpenInStudio={(id) => {
              handleSelectTrack(id);
              setSection('studio');
            }}
            onDuplicateTrack={handleDuplicateTrack}
            onDeleteTrack={handleDeleteTrack}
            onExportCatalog={handleExportCatalog}
            onImportCatalog={handleImportCatalog}
          />
        )}

        {section === 'rights' && (
          <RightsView
            activeTrack={activeTrack}
            hasAudioFile={audioBufferIds.has(activeTrack.id)}
            isHashing={isHashing}
            onComputeHash={handleComputeHash}
            onUpdateTrack={(updater, note, cat) => updateActiveTrack(updater, note, cat, 'Human')}
          />
        )}

        {section === 'drive' && (
          <DriveView
            user={driveUser}
            token={driveToken}
            isCheckingAuth={isCheckingAuth}
            needsAuth={needsAuth}
            isSigningIn={isSigningIn}
            authNotice={authNotice}
            activeTrackTitle={activeTrack.title}
            onSignIn={handleGoogleSignIn}
            onSignOut={handleGoogleSignOut}
            onAuthExpired={handleAuthExpired}
            onLoadAudioFromDrive={async (file) => {
              await handleImportAudioFile(file, true);
              setSection('studio');
            }}
            onImportBackupFromDrive={(file) => {
              handleImportCatalog(file);
              setSection('catalog');
            }}
            onSaveActiveMasterToDrive={handleSaveActiveMasterToDrive}
            onSaveCatalogBackupToDrive={handleSaveCatalogBackupToDrive}
            onSaveRightsBundleToDrive={handleSaveRightsBundleToDrive}
            notify={showNotice}
          />
        )}

        {section === 'tools' && (
          <ToolsView
            activeTrack={activeTrack}
            hfStatus={hfStatus}
            driveConnected={Boolean(driveToken && !needsAuth)}
            cloudUser={cloudUser}
            member={member}
            members={members}
            cloudSyncStatus={cloudSyncStatus}
            cloudError={cloudError}
            hardeningChecklist={hardeningChecklist}
            isSigningIn={isSigningIn}
            onSignIn={handleGoogleSignIn}
            onMigrateLocalCatalog={handleMigrateLocalCatalog}
            onRefreshFromCloud={handleRefreshFromCloud}
            onUpdateMemberRole={handleUpdateMemberRole}
            onToggleHardeningItem={handleToggleHardeningItem}
            onConnectDrivePrompt={() => setSection('drive')}
            onSaveDemucsNotebookToDrive={(fileName, content) =>
              handleSaveNotebookToDrive(fileName, content, 'masters')
            }
            onUpdateTrack={(updater, note, cat, actor) =>
              updateActiveTrack(updater, note, cat, actor || 'Human')
            }
          />
        )}
      </main>

      {/* Subtle Footer */}
      <footer className="no-print border-t border-[#1b1f27] py-6">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 text-xs text-[#667085] md:px-6">
          <span>New Dawn Industries · Independent Label Workspace</span>
          <span className="font-mono tabular-nums">
            Active session: {activeTrack.title} · {activeTrack.isrc}
          </span>
        </div>
      </footer>

      {/* Transient toast notification */}
      {notice && (
        <div
          role="status"
          className="no-print fixed bottom-5 right-5 z-50 rounded-lg border border-[#373e4c] bg-[#1b1f27] px-4 py-2.5 text-xs font-medium text-[#f2f1ed] shadow-xl"
        >
          {notice}
        </div>
      )}
    </div>
  );
}
