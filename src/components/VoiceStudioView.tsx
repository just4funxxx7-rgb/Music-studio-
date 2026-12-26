import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import { computeSha256 } from '../audio/engine';
import { buildRvcColabNotebook } from '../utils/colabNotebooks';
import { downloadBlob, slugify } from '../utils/rightsDocs';
import {
  analyzeAudioBuffer,
  blobToBase64,
  cleanAndNormalizeVocalBlob,
  decodeBlobToAudioBuffer,
  formatDuration,
  VoiceTake,
  VoiceTrainingProfile,
} from '../utils/voiceDsp';

interface VoiceStudioViewProps {
  activeTrackTitle: string;
  activeTrackLyrics: string;
  activeTrackGenre: string;
  driveConnected: boolean;
  hfConfigured?: boolean;
  onSaveDatasetToDrive: (
    profile: VoiceTrainingProfile,
    takes: VoiceTake[]
  ) => Promise<void>;
  onSaveColabNotebookToDrive?: (
    fileName: string,
    content: string,
    subFolderName?: string
  ) => Promise<void>;
  onSaveVoiceProfileToCloud?: (profile: VoiceTrainingProfile) => Promise<void>;
  onConnectDrivePrompt: () => void;
  onImportTakeToStudio: (take: VoiceTake) => Promise<void>;
  notify: (msg: string) => void;
}

const RECORDING_SCRIPTS: Array<{
  type: VoiceTake['promptType'];
  title: string;
  guidance: string;
  script: string;
}> = [
  {
    type: 'Speaking',
    title: 'Natural speaking baseline',
    guidance: 'Speak warmly at conversational distance (6–8 inches) with zero background noise.',
    script:
      'Morning light comes slow across the valley. Take one steady breath, speak each word cleanly, and let your natural tone carry the story without forcing volume.',
  },
  {
    type: 'Verse',
    title: 'Low chest-voice storytelling',
    guidance: 'Sing or deliver softly in your lower register to capture intimate verse texture.',
    script:
      'You left your blue coat by the kitchen chair, I still turn around like you might be there. Rain keeps tapping on the windowpane, tracing every mile on the county lane.',
  },
  {
    type: 'Chorus',
    title: 'Full-voice emotional chorus',
    guidance: 'Project strongly while staying below clipping (keep peak meter amber, never red).',
    script:
      'When I fall, I fall like a county line rain! Every mile gets lighter once the county line bends — one breath, one choice, one morning sun.',
  },
  {
    type: 'Ballad',
    title: 'Sustained vowel & vibrato hold',
    guidance: 'Hold open vowels (ah, oh, ee, ay) gently across 3–4 seconds for realistic pitch bends.',
    script:
      'Home — road — rain — gold. Hold each note clean and steady, letting your natural vibrato and breath release come through at the end of the phrase.',
  },
];

const TARGET_DATASET_SECONDS = 600; // 10 minutes minimum for high-realism singing clone

const DEFAULT_PROFILE: VoiceTrainingProfile = {
  voiceName: 'New Dawn Signature Vocal',
  artistName: 'New Dawn Industries',
  vocalRange: 'Baritone (G2–G4)',
  timbreNotes: 'Warm gritty country-Americana tone with natural chest resonance and soft rasp on chorus peaks.',
  deliveryStyle: 'Storytelling, conversational verse, soulful sustained chorus',
  referenceGenres: 'Country-Trap, Outlaw Ballad, Americana Rock',
  ttsBaseVoice: 'Charon',
  consentConfirmed: true,
};

export const VoiceStudioView: React.FC<VoiceStudioViewProps> = ({
  activeTrackTitle,
  activeTrackLyrics,
  activeTrackGenre,
  driveConnected,
  hfConfigured,
  onSaveDatasetToDrive,
  onSaveColabNotebookToDrive,
  onSaveVoiceProfileToCloud,
  onConnectDrivePrompt,
  onImportTakeToStudio,
  notify,
}) => {
  const [takes, setTakes] = useState<VoiceTake[]>([]);
  const [profile, setProfile] = useState<VoiceTrainingProfile>(DEFAULT_PROFILE);
  const [selectedPromptIdx, setSelectedPromptIdx] = useState(0);

  // Recorder state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [inputLevel, setInputLevel] = useState(0);
  const [recError, setRecError] = useState<string | null>(null);

  // Processing state
  const [cleaningId, setCleaningId] = useState<string | null>(null);
  const [batchCleaningProgress, setBatchCleaningProgress] = useState<string | null>(null);
  const [savingProfileCloud, setSavingProfileCloud] = useState(false);
  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const [whisperingId, setWhisperingId] = useState<string | null>(null);
  const [buildingBlueprint, setBuildingBlueprint] = useState(false);
  const [generatingPreview, setGeneratingPreview] = useState(false);
  const [generatingBark, setGeneratingBark] = useState(false);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewSourceLabel, setPreviewSourceLabel] = useState<string>('Spoken style preview');
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [savingNotebook, setSavingNotebook] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      stopRecorderCleanup();
      takes.forEach((t) => URL.revokeObjectURL(t.url));
      if (previewAudioUrl) URL.revokeObjectURL(previewAudioUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopRecorderCleanup = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }
    setInputLevel(0);
  };

  const registerTake = async (
    blob: Blob,
    title: string,
    promptType: VoiceTake['promptType'],
    fileName: string
  ) => {
    const buf = await decodeBlobToAudioBuffer(blob);
    const report = analyzeAudioBuffer(buf);
    const sha256 = await computeSha256(blob);
    const url = URL.createObjectURL(blob);
    const newTake: VoiceTake = {
      id: `vt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      title,
      promptType,
      blob,
      url,
      fileName,
      cleaned: false,
      sha256,
      report,
      createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };
    setTakes((prev) => [newTake, ...prev]);
    notify(`Added take "${title}" (${formatDuration(report.durationSec)} · ${report.grade})`);
  };

  const startRecording = async () => {
    setRecError(null);
    setVoiceError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      // Live input VU meter
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ac = new AC();
      audioCtxRef.current = ac;
      const source = ac.createMediaStreamSource(stream);
      const analyser = ac.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const tickMeter = () => {
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          peak = Math.max(peak, Math.abs((buf[i] - 128) / 128));
        }
        setInputLevel(Math.min(100, Math.round(peak * 135)));
        rafRef.current = requestAnimationFrame(tickMeter);
      };
      rafRef.current = requestAnimationFrame(tickMeter);

      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        const scriptItem = RECORDING_SCRIPTS[selectedPromptIdx];
        const mime = recorder.mimeType || 'audio/webm';
        const rawBlob = new Blob(chunksRef.current, { type: mime });
        stopRecorderCleanup();
        setIsRecording(false);
        setRecordSeconds(0);
        try {
          const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
          await registerTake(
            rawBlob,
            `${scriptItem.type} Take ${takes.length + 1}`,
            scriptItem.type,
            `${slugify(profile.voiceName)}-${scriptItem.type.toLowerCase()}-${takes.length + 1}.${ext}`
          );
        } catch (err) {
          setRecError(err instanceof Error ? err.message : 'Could not analyze recorded take.');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch (err) {
      stopRecorderCleanup();
      setRecError(
        err instanceof Error
          ? `Microphone unavailable: ${err.message}. You can also upload dry vocal WAV/MP3 files below.`
          : 'Microphone permission denied.'
      );
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleUploadTakes = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setRecError(null);
    for (const file of Array.from(files)) {
      try {
        await registerTake(
          file,
          file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
          'Uploaded',
          file.name
        );
      } catch (err) {
        setRecError(`Skipped "${file.name}": ${err instanceof Error ? err.message : 'Unsupported format.'}`);
      }
    }
  };

  const handleCleanTake = async (take: VoiceTake) => {
    setCleaningId(take.id);
    setVoiceError(null);
    try {
      const { wavBlob, report } = await cleanAndNormalizeVocalBlob(take.blob);
      const sha256 = await computeSha256(wavBlob);
      const newUrl = URL.createObjectURL(wavBlob);
      const cleanName = `${take.fileName.replace(/\.[^.]+$/, '')}-clean-44k.wav`;
      URL.revokeObjectURL(take.url);
      setTakes((prev) =>
        prev.map((t) =>
          t.id === take.id
            ? { ...t, blob: wavBlob, url: newUrl, fileName: cleanName, cleaned: true, sha256, report }
            : t
        )
      );
      notify(`Cleaned & normalized "${take.title}" to 44.1kHz mono WAV (-1.0 dBFS).`);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Could not clean vocal take.');
    } finally {
      setCleaningId(null);
    }
  };

  const handleCleanAllTakes = async () => {
    const pending = takes.filter((t) => !t.cleaned);
    if (pending.length === 0) return;
    setVoiceError(null);
    for (let i = 0; i < pending.length; i++) {
      const take = pending[i];
      setBatchCleaningProgress(`${i + 1}/${pending.length}`);
      setCleaningId(take.id);
      try {
        const { wavBlob, report } = await cleanAndNormalizeVocalBlob(take.blob);
        const sha256 = await computeSha256(wavBlob);
        const newUrl = URL.createObjectURL(wavBlob);
        const cleanName = `${take.fileName.replace(/\.[^.]+$/, '')}-clean-44k.wav`;
        URL.revokeObjectURL(take.url);
        setTakes((prev) =>
          prev.map((t) =>
            t.id === take.id
              ? { ...t, blob: wavBlob, url: newUrl, fileName: cleanName, cleaned: true, sha256, report }
              : t
          )
        );
      } catch (err) {
        setVoiceError(`Failed on "${take.title}": ${err instanceof Error ? err.message : 'Cleanup error.'}`);
        break;
      }
    }
    setCleaningId(null);
    setBatchCleaningProgress(null);
    notify(`Batch cleaned ${pending.length} vocal take(s) to 44.1kHz mono WAV.`);
  };

  const handleTranscribeTake = async (take: VoiceTake) => {
    setTranscribingId(take.id);
    setVoiceError(null);
    try {
      const base64Audio = await blobToBase64(take.blob);
      const res = await fetch('/api/voice/analyze-sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Audio,
          mimeType: take.blob.type || 'audio/wav',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transcription check failed.');
      setTakes((prev) =>
        prev.map((t) => (t.id === take.id ? { ...t, transcript: data.transcript || '(No clear speech detected)' } : t))
      );
      notify(`Verified vocal diction for "${take.title}".`);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to transcribe sample.');
    } finally {
      setTranscribingId(null);
    }
  };

  const handleWhisperTake = async (take: VoiceTake) => {
    setWhisperingId(take.id);
    setVoiceError(null);
    try {
      const base64Audio = await blobToBase64(take.blob);
      const res = await fetch('/api/hf/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Audio,
          mimeType: take.blob.type || 'audio/wav',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Whisper transcription failed.');
      setTakes((prev) =>
        prev.map((t) =>
          t.id === take.id
            ? { ...t, transcript: data.transcript || '(No clear speech detected)' }
            : t
        )
      );
      notify(`Whisper verified diction for "${take.title}".`);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to reach Whisper on Hugging Face.');
    } finally {
      setWhisperingId(null);
    }
  };

  const handleBuildBlueprint = async () => {
    setBuildingBlueprint(true);
    setVoiceError(null);
    try {
      const totalSec = takes.reduce((acc, t) => acc + t.report.durationSec, 0);
      const res = await fetch('/api/voice/build-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile,
          stats: {
            takeCount: takes.length,
            totalDurationSec: totalSec,
            cleanedCount: takes.filter((t) => t.cleaned).length,
            avgNoiseFloorDb:
              takes.length > 0
                ? Number((takes.reduce((a, b) => a + b.report.noiseFloorDb, 0) / takes.length).toFixed(1))
                : -55,
            avgSnrDb:
              takes.length > 0
                ? Number((takes.reduce((a, b) => a + b.report.snrDb, 0) / takes.length).toFixed(1))
                : 32,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate training blueprint.');
      setProfile((prev) => ({ ...prev, blueprint: data }));
      notify('Generated custom voice training blueprint.');
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Blueprint generation failed.');
    } finally {
      setBuildingBlueprint(false);
    }
  };

  const handlePreviewVoicePersona = async () => {
    setGeneratingPreview(true);
    setVoiceError(null);
    try {
      const excerpt =
        activeTrackLyrics
          .split('\n')
          .filter((l) => l.trim() && !l.trim().startsWith('['))
          .slice(0, 4)
          .join('. ') ||
        `Morning light comes across the county line for ${activeTrackTitle}.`;

      const res = await fetch('/api/voice/preview-tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: excerpt,
          voice: profile.ttsBaseVoice,
          style:
            profile.blueprint?.ttsStylePrompt ||
            `${profile.timbreNotes} ${profile.deliveryStyle} (${activeTrackGenre})`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate vocal persona preview.');
      const bin = atob(data.audioBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
      if (previewAudioUrl) URL.revokeObjectURL(previewAudioUrl);
      setPreviewAudioUrl(URL.createObjectURL(blob));
      setPreviewSourceLabel(`Spoken style preview for "${activeTrackTitle}"`);
      notify('Vocal persona preview ready.');
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Preview generation failed.');
    } finally {
      setGeneratingPreview(false);
    }
  };

  const handleBarkVocalDraft = async () => {
    setGeneratingBark(true);
    setVoiceError(null);
    try {
      const excerpt =
        activeTrackLyrics
          .split('\n')
          .filter((l) => l.trim() && !l.trim().startsWith('['))
          .slice(0, 3)
          .join('. ') ||
        `Morning light across the county line for ${activeTrackTitle}.`;

      const res = await fetch('/api/hf/generate-vocal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: excerpt,
          model: 'suno/bark-small',
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Bark vocal draft failed.' }));
        throw new Error(errData.error || 'Bark vocal draft failed.');
      }
      const blob = await res.blob();
      if (previewAudioUrl) URL.revokeObjectURL(previewAudioUrl);
      setPreviewAudioUrl(URL.createObjectURL(blob));
      setPreviewSourceLabel(`Bark vocal draft (suno/bark-small) for "${activeTrackTitle}"`);
      notify('Bark expressive vocal draft ready.');
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to generate Bark vocal draft.');
    } finally {
      setGeneratingBark(false);
    }
  };

  const handleDownloadManifest = () => {
    const manifest = {
      label: profile.artistName,
      voiceName: profile.voiceName,
      vocalRange: profile.vocalRange,
      timbreNotes: profile.timbreNotes,
      deliveryStyle: profile.deliveryStyle,
      referenceGenres: profile.referenceGenres,
      consentAttestation: {
        confirmedByOwner: profile.consentConfirmed,
        statement:
          'I confirm this vocal dataset contains my own voice (or explicitly authorized performances) for commercial music creation under New Dawn Industries.',
        timestamp: new Date().toISOString(),
      },
      trainingBlueprint: profile.blueprint || null,
      takes: takes.map((t) => ({
        fileName: t.fileName,
        title: t.title,
        promptType: t.promptType,
        cleaned44kMonoWav: t.cleaned,
        sha256: t.sha256,
        quality: t.report,
        transcript: t.transcript || null,
      })),
    };
    downloadBlob(
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
      `${slugify(profile.voiceName)}-training-manifest.json`
    );
    notify('Downloaded voice training manifest & consent record.');
  };

  const handleSyncToDrive = async () => {
    if (!driveConnected) {
      onConnectDrivePrompt();
      return;
    }
    if (takes.length === 0) return;
    setSyncingDrive(true);
    setVoiceError(null);
    try {
      await onSaveDatasetToDrive(profile, takes);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Could not save dataset to Google Drive.');
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleDownloadRvcNotebook = () => {
    const nb = buildRvcColabNotebook(profile);
    downloadBlob(
      new Blob([nb.content], { type: 'application/x-ipynb+json' }),
      nb.fileName
    );
    notify(`Downloaded Colab RVC trainer: ${nb.fileName}`);
  };

  const handleSaveRvcNotebookToDrive = async () => {
    if (!driveConnected) {
      onConnectDrivePrompt();
      return;
    }
    if (!onSaveColabNotebookToDrive) return;
    setSavingNotebook(true);
    setVoiceError(null);
    try {
      const nb = buildRvcColabNotebook(profile);
      await onSaveColabNotebookToDrive(
        nb.fileName,
        nb.content,
        `${profile.voiceName} Dataset`
      );
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : 'Could not save Colab trainer to Google Drive.'
      );
    } finally {
      setSavingNotebook(false);
    }
  };

  const totalDurationSec = takes.reduce((acc, t) => acc + t.report.durationSec, 0);
  const progressPct = Math.min(100, Math.round((totalDurationSec / TARGET_DATASET_SECONDS) * 100));
  const cleanedCount = takes.filter((t) => t.cleaned).length;
  const activeScript = RECORDING_SCRIPTS[selectedPromptIdx];

  return (
    <div className="space-y-6">
      {/* Clean Header */}
      <section className="rounded-xl border border-[#262b35] bg-[#14171d] p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl space-y-1.5">
            <p className="text-xs font-medium text-[#e59a2b]">Voice Studio</p>
            <h1 className="text-2xl font-semibold tracking-tight text-[#f2f1ed]">
              Train a studio-grade voice dataset
            </h1>
            <p className="text-sm leading-relaxed text-[#a8b0bf]">
              Follow four simple steps to capture clean dry vocals, remove rumble and normalize peaks, generate your singing-model training recipe (RVC v2 / Applio / Kits.ai), and save the ready-to-train package directly to Google Drive.
            </p>
          </div>
          <div className="min-w-[210px] space-y-1.5">
            <div className="flex justify-between text-xs font-mono tabular-nums">
              <span className="text-[#9aa3b2]">Dataset goal</span>
              <div className="text-xs font-mono tabular-nums text-[#9aa3b2]">
                {formatDuration(totalDurationSec)} / 10:00
              </div>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#1b1f27]">
              <div
                className="h-full bg-[#e59a2b] transition-[width] duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[#8d96a6]">
              {(['Speaking', 'Verse', 'Chorus', 'Ballad'] as const).map((kind, idx) => {
                const covered = takes.some((t) => t.promptType === kind);
                return (
                  <React.Fragment key={kind}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span className={covered ? 'text-[#34b368]' : 'text-[#7f8899]'}>
                      {kind} {covered ? 'ready' : 'needed'}
                    </span>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {voiceError && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-[#d9534f]/40 bg-[#d9534f]/10 px-4 py-3 text-sm text-[#fecaca]">
          <span>{voiceError}</span>
          <button
            type="button"
            onClick={() => setVoiceError(null)}
            className="text-xs font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 items-start">
        {/* STEP 1: RECORD OR UPLOAD DRY VOCALS */}
        <section className="space-y-5 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
          <div className="space-y-1 border-b border-[#232833] pb-4">
            <h2 className="text-base font-semibold text-[#f2f1ed]">1. Record or upload dry vocals</h2>
            <p className="text-xs text-[#8d96a6]">
              No music, reverb, or fans. Close-mic captures produce clones listeners cannot tell apart from the original singer.
            </p>
          </div>

          {/* Prompt script selector */}
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {RECORDING_SCRIPTS.map((item, idx) => (
                <button
                  key={item.type}
                  type="button"
                  onClick={() => setSelectedPromptIdx(idx)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    selectedPromptIdx === idx
                      ? 'bg-[#e59a2b] text-[#0d0f12]'
                      : 'bg-[#1b1f27] text-[#b8c0ce] hover:text-[#f2f1ed]'
                  }`}
                >
                  {item.type}
                </button>
              ))}
            </div>

            <div className="rounded-lg border border-[#232833] bg-[#0d0f12] p-4 space-y-2">
              <div className="text-xs font-semibold text-[#e59a2b]">{activeScript.title}</div>
              <p className="text-sm leading-relaxed text-[#f2f1ed]">{activeScript.script}</p>
              <p className="text-xs text-[#7f8899]">{activeScript.guidance}</p>
            </div>
          </div>

          {/* Input level meter + record controls */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#9aa3b2]">
              <span>Input level</span>
              <span>{isRecording ? `Recording ${formatDuration(recordSeconds)}` : 'Idle'}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#1b1f27]">
              <div
                className="h-full transition-[width] duration-75"
                style={{
                  width: `${inputLevel}%`,
                  background:
                    inputLevel > 88
                      ? '#d9534f'
                      : 'linear-gradient(90deg, #34b368 0%, #e59a2b 82%, #d9534f 100%)',
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {isRecording ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#d9534f] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#e16460] cursor-pointer whitespace-nowrap"
                >
                  <Square className="h-4 w-4" />
                  Stop &amp; analyze take
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2.5 text-sm font-semibold text-[#0d0f12] hover:bg-[#f0ab42] cursor-pointer whitespace-nowrap"
                >
                  <Mic className="h-4 w-4" />
                  Record take
                </button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleUploadTakes(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-4 py-2.5 text-xs font-medium text-[#f2f1ed] hover:border-[#4b5567] cursor-pointer whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload dry vocals (.wav / .mp3)
              </button>
            </div>
            {recError && <p className="text-xs text-[#fca5a5]">{recError}</p>}
          </div>
        </section>

        {/* STEP 3: VOICE PROFILE & TRAINING RECIPE */}
        <section className="space-y-5 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
          <div className="space-y-1 border-b border-[#232833] pb-4">
            <h2 className="text-base font-semibold text-[#f2f1ed]">3. Voice profile &amp; training recipe</h2>
            <p className="text-xs text-[#8d96a6]">
              Define your vocal character to generate tuned training parameters and audition a spoken reading of your lyrics.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="vp-name" className="mb-1 block text-xs font-medium text-[#c5ccd6]">
                Voice model name
              </label>
              <input
                id="vp-name"
                type="text"
                value={profile.voiceName}
                onChange={(e) => setProfile((p) => ({ ...p, voiceName: e.target.value }))}
                className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="vp-range" className="mb-1 block text-xs font-medium text-[#c5ccd6]">
                Vocal range
              </label>
              <input
                id="vp-range"
                type="text"
                value={profile.vocalRange}
                onChange={(e) => setProfile((p) => ({ ...p, vocalRange: e.target.value }))}
                className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="vp-timbre" className="mb-1 block text-xs font-medium text-[#c5ccd6]">
                Tone &amp; timbre notes
              </label>
              <textarea
                id="vp-timbre"
                rows={2}
                value={profile.timbreNotes}
                onChange={(e) => setProfile((p) => ({ ...p, timbreNotes: e.target.value }))}
                className="w-full resize-none rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="vp-genres" className="mb-1 block text-xs font-medium text-[#c5ccd6]">
                Primary genres
              </label>
              <input
                id="vp-genres"
                type="text"
                value={profile.referenceGenres}
                onChange={(e) => setProfile((p) => ({ ...p, referenceGenres: e.target.value }))}
                className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="vp-base" className="mb-1 block text-xs font-medium text-[#c5ccd6]">
                Audition persona tone
              </label>
              <select
                id="vp-base"
                value={profile.ttsBaseVoice}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    ttsBaseVoice: e.target.value as VoiceTrainingProfile['ttsBaseVoice'],
                  }))
                }
                className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
              >
                <option value="Charon">Charon (Deep baritone)</option>
                <option value="Fenrir">Fenrir (Gritty low)</option>
                <option value="Puck">Puck (Bright tenor)</option>
                <option value="Kore">Kore (Warm alto)</option>
                <option value="Zephyr">Zephyr (Smooth airy)</option>
              </select>
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#c5ccd6]">
            <input
              type="checkbox"
              checked={profile.consentConfirmed}
              onChange={(e) => setProfile((p) => ({ ...p, consentConfirmed: e.target.checked }))}
              className="mt-0.5 h-4 w-4 accent-[#34b368]"
            />
            <span className="leading-relaxed">
              I confirm these recordings contain my own voice (or written-consent talent) owned by {profile.artistName}.
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={buildingBlueprint}
              onClick={() => void handleBuildBlueprint()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2 text-xs font-semibold text-[#0d0f12] hover:bg-[#f0ab42] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {buildingBlueprint ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
              Generate training blueprint
            </button>
            <button
              type="button"
              disabled={generatingPreview}
              onClick={() => void handlePreviewVoicePersona()}
              className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3.5 py-2 text-xs font-medium text-[#f2f1ed] hover:border-[#6aa8d4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {generatingPreview ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5 text-[#6aa8d4]" />}
              Preview persona reading
            </button>
            <button
              type="button"
              disabled={generatingBark}
              onClick={() => void handleBarkVocalDraft()}
              title={hfConfigured ? 'Generate expressive vocal draft with free suno/bark-small' : 'Requires HF_TOKEN in Settings > Secrets'}
              className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3.5 py-2 text-xs font-medium text-[#f2f1ed] hover:border-[#e59a2b] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {generatingBark ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 text-[#e59a2b]" />}
              Bark vocal draft
            </button>
            {onSaveVoiceProfileToCloud && (
              <button
                type="button"
                disabled={savingProfileCloud}
                onClick={async () => {
                  setSavingProfileCloud(true);
                  try {
                    await onSaveVoiceProfileToCloud(profile);
                  } catch (err) {
                    setVoiceError(err instanceof Error ? err.message : 'Could not save voice profile.');
                  } finally {
                    setSavingProfileCloud(false);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3.5 py-2 text-xs font-medium text-[#f2f1ed] hover:border-[#34b368] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {savingProfileCloud ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5 text-[#34b368]" />}
                Save profile to cloud
              </button>
            )}
          </div>

          {!hfConfigured && (
            <p className="text-[11px] text-[#8d96a6]">
              Add a free <span className="font-mono text-[#c5ccd6]">HF_TOKEN</span> in Settings &gt; Secrets to enable <span className="font-mono text-[#c5ccd6]">suno/bark-small</span> vocal drafts and Whisper diction checks.
            </p>
          )}

          {previewAudioUrl && (
            <div className="space-y-1.5 rounded-lg border border-[#232833] bg-[#0d0f12] p-3">
              <div className="text-[11px] text-[#9aa3b2]">
                {previewSourceLabel} (for full singing timbre cloning, train with your cleaned dataset in Step 4).
              </div>
              <audio src={previewAudioUrl} controls className="h-8 w-full" />
            </div>
          )}

          {profile.blueprint && (
            <div className="space-y-2.5 rounded-lg border border-[#232833] bg-[#0d0f12] p-4 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-[#f2f1ed]">
                <span>{profile.blueprint.targetEngine}</span>
                <span aria-hidden="true" className="text-[#373e4c]">·</span>
                <span>{profile.blueprint.sampleRate}</span>
                <span aria-hidden="true" className="text-[#373e4c]">·</span>
                <span>f0: {profile.blueprint.pitchExtractor}</span>
                <span aria-hidden="true" className="text-[#373e4c]">·</span>
                <span>{profile.blueprint.recommendedEpochs} epochs</span>
                <span aria-hidden="true" className="text-[#373e4c]">·</span>
                <span>batch {profile.blueprint.batchSize}</span>
              </div>
              <p className="leading-relaxed text-[#a8b0bf]">{profile.blueprint.engineeringNotes}</p>
              <ul className="space-y-1 text-[#c5ccd6]">
                {profile.blueprint.prepChecklist.map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#34b368]" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {/* STEP 2: AUTOMATIC QUALITY CHECK & ONE-CLICK CLEANUP */}
      <section className="rounded-xl border border-[#262b35] bg-[#14171d] p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#232833] pb-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#f2f1ed]">2. Quality check &amp; cleanup</h2>
            <p className="text-xs text-[#8d96a6]">
              Every take is checked for clipping, noise floor, signal-to-noise ratio, and silence. Clean &amp; normalize applies an 80Hz high-pass filter, trims silence, and exports 44.1kHz mono WAV at -1.0 dBFS.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {takes.some((t) => !t.cleaned) && (
              <button
                type="button"
                disabled={Boolean(batchCleaningProgress || cleaningId)}
                onClick={() => void handleCleanAllTakes()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#e59a2b] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#f0ab42] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {batchCleaningProgress ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Cleaning {batchCleaningProgress}
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    Clean all takes
                  </>
                )}
              </button>
            )}
            <span className="text-xs font-mono tabular-nums text-[#9aa3b2]">
              {takes.length} takes · {cleanedCount} cleaned
            </span>
          </div>
        </div>

        {takes.length === 0 ? (
          <div className="py-10 text-center space-y-1.5">
            <FileAudio className="mx-auto h-6 w-6 text-[#5c6473]" />
            <p className="text-sm font-medium text-[#f2f1ed]">No vocal takes recorded yet</p>
            <p className="text-xs text-[#8d96a6]">
              Record a prompt in Step 1 or upload isolated dry vocal stems to see live acoustic analysis.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#20252f]">
            {takes.map((take) => {
              const gradeColor =
                take.report.grade === 'Studio Ready'
                  ? 'text-[#34b368]'
                  : take.report.grade === 'Usable — Needs Prep'
                  ? 'text-[#e59a2b]'
                  : 'text-[#d9534f]';
              return (
                <div key={take.id} className="space-y-3 py-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="text-sm font-semibold text-[#f2f1ed]">{take.title}</span>
                        <span className={`text-xs font-medium ${gradeColor}`}>{take.report.grade}</span>
                        {take.cleaned && (
                          <span className="text-xs font-mono text-[#6aa8d4]">44.1kHz mono WAV</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono tabular-nums text-[#8d96a6]">
                        <span>{formatDuration(take.report.durationSec)}</span>
                        <span>Peak {take.report.peakDb} dBFS</span>
                        <span>Noise {take.report.noiseFloorDb} dBFS</span>
                        <span>SNR {take.report.snrDb} dB</span>
                        <span>Clips {take.report.clippingSamples}</span>
                      </div>
                      <p className="text-xs text-[#9aa3b2]">{take.report.tips[0]}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={cleaningId === take.id}
                        onClick={() => void handleCleanTake(take)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#e59a2b] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#f0ab42] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        {cleaningId === take.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="h-3.5 w-3.5" />
                        )}
                        {take.cleaned ? 'Re-clean WAV' : 'Clean & normalize'}
                      </button>
                      <button
                        type="button"
                        disabled={transcribingId === take.id}
                        onClick={() => void handleTranscribeTake(take)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-1.5 text-xs font-medium text-[#d5dbe6] hover:border-[#6aa8d4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        {transcribingId === take.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        Check diction
                      </button>
                      <button
                        type="button"
                        disabled={whisperingId === take.id}
                        onClick={() => void handleWhisperTake(take)}
                        title={hfConfigured ? 'Transcribe with free openai/whisper-large-v3-turbo' : 'Requires HF_TOKEN in Settings > Secrets'}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-1.5 text-xs font-medium text-[#d5dbe6] hover:border-[#e59a2b] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        {whisperingId === take.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        Whisper check
                      </button>
                      <button
                        type="button"
                        onClick={() => void onImportTakeToStudio(take)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-1.5 text-xs font-medium text-[#d5dbe6] hover:border-[#e59a2b] whitespace-nowrap cursor-pointer"
                      >
                        <Play className="h-3 w-3" />
                        Open in studio
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadBlob(take.blob, take.fileName)}
                        aria-label={`Download ${take.title}`}
                        className="rounded-lg border border-[#2c3340] bg-[#1b1f27] p-1.5 text-[#c5ccd6] hover:text-[#f2f1ed] cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(take.url);
                          setTakes((prev) => prev.filter((t) => t.id !== take.id));
                        }}
                        aria-label={`Remove ${take.title}`}
                        className="rounded-lg border border-[#2c3340] bg-[#1b1f27] p-1.5 text-[#9aa3b2] hover:text-[#d9534f] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <audio src={take.url} controls className="h-8 w-full max-w-xl" />

                  {take.transcript && (
                    <p className="text-xs text-[#c5ccd6]">
                      <span className="font-medium text-[#6aa8d4]">Heard transcript:</span> &ldquo;{take.transcript}&rdquo;
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* STEP 4: EXPORT DATASET & TRAIN SINGING MODEL */}
      <section className="rounded-xl border border-[#262b35] bg-[#14171d] p-6 space-y-5">
        <div className="space-y-1 border-b border-[#232833] pb-4">
          <h2 className="text-base font-semibold text-[#f2f1ed]">4. Export ready-to-train dataset &amp; sync to Google Drive</h2>
          <p className="text-xs leading-relaxed text-[#8d96a6]">
            Full singing-voice timbre cloning runs on dedicated vocal synthesis engines (such as RVC v2, Applio, or Kits.ai). Export your cleaned 44.1kHz mono WAV takes with your training recipe and consent record, train your model on GPU, and drop the rendered vocal stem right back into Studio to master with your tracks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={takes.length === 0 || syncingDrive || !profile.consentConfirmed}
            onClick={() => void handleSyncToDrive()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2.5 text-sm font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {syncingDrive ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
            {driveConnected ? 'Save dataset to Google Drive' : 'Connect Google Drive to save'}
          </button>

          <button
            type="button"
            disabled={takes.length === 0 || !profile.consentConfirmed}
            onClick={handleDownloadManifest}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-4 py-2.5 text-xs font-medium text-[#f2f1ed] hover:border-[#4b5567] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download training manifest JSON
          </button>

          <button
            type="button"
            onClick={handleDownloadRvcNotebook}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-4 py-2.5 text-xs font-medium text-[#f2f1ed] hover:border-[#e59a2b] whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#e59a2b]" />
            Download RVC Colab trainer (.ipynb)
          </button>

          {onSaveColabNotebookToDrive && (
            <button
              type="button"
              disabled={savingNotebook}
              onClick={() => void handleSaveRvcNotebookToDrive()}
              className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-4 py-2.5 text-xs font-medium text-[#f2f1ed] hover:border-[#6aa8d4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {savingNotebook ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CloudUpload className="h-3.5 w-3.5 text-[#6aa8d4]" />
              )}
              {driveConnected ? 'Save Colab trainer to Drive' : 'Connect Drive for Colab trainer'}
            </button>
          )}
        </div>

        <p className="text-xs text-[#8d96a6]">
          The generated <span className="font-mono text-[#c5ccd6]">.ipynb</span> notebook runs free on a Google Colab T4 GPU using pre-trained <span className="font-mono text-[#c5ccd6]">Applio / RVC v2</span> checkpoints, pulls your takes from <span className="font-mono text-[#c5ccd6]">New Dawn Studio/Voice Datasets/{profile.voiceName} Dataset</span>, and saves the trained <span className="font-mono text-[#c5ccd6]">.pth</span> and <span className="font-mono text-[#c5ccd6]">.index</span> model straight back to Google Drive.
        </p>

        <div className="grid grid-cols-1 gap-4 border-t border-[#232833] pt-4 text-xs text-[#9aa3b2] md:grid-cols-3">
          <div className="space-y-1">
            <div className="font-semibold text-[#f2f1ed]">A. Collect 10–20 clean minutes</div>
            <p className="leading-relaxed">
              Record a balanced mix of speaking, low verses, big choruses, and sustained vowels. Clean every take so noise floor stays below -45 dBFS.
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-semibold text-[#f2f1ed]">B. Train using the blueprint</div>
            <p className="leading-relaxed">
              Load your Drive folder into RVC v2 / Applio / Kits.ai with <span className="font-mono text-[#c5ccd6]">rmvpe</span> pitch extraction at 40k–48kHz for natural vibrato and zero robotic artifacts.
            </p>
          </div>
          <div className="space-y-1">
            <div className="font-semibold text-[#f2f1ed]">C. Master back in Studio</div>
            <p className="leading-relaxed">
              Convert your guide vocal melody into your trained voice, then import the finished stem straight into New Dawn Studio to blend, master, and archive with SHA-256 proof.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
