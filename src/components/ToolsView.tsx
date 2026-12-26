import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { CloudUpload, Download, Loader2, Save, Wand2 } from 'lucide-react';
import { HfStatus, MemberRole, Track, WorkspaceMember } from '../types';
import { RELEASE_CHECKLIST_ITEMS } from '../data/defaultCatalog';
import { analyzeLyrics, downloadBlob } from '../utils/rightsDocs';
import { buildDemucsColabNotebook } from '../utils/colabNotebooks';
import { getScaleFrequencies } from '../audio/engine';
import { CloudSyncAdminPanel } from './CloudSyncAdminPanel';

interface ToolsViewProps {
  activeTrack: Track;
  hfStatus?: HfStatus;
  driveConnected?: boolean;
  cloudUser?: User | null;
  member?: WorkspaceMember | null;
  members?: WorkspaceMember[];
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
  cloudError?: string | null;
  hardeningChecklist?: Record<string, boolean>;
  isSigningIn?: boolean;
  onSignIn?: () => Promise<void>;
  onMigrateLocalCatalog?: () => Promise<void>;
  onRefreshFromCloud?: () => Promise<void>;
  onUpdateMemberRole?: (uid: string, role: MemberRole) => Promise<void>;
  onToggleHardeningItem?: (id: string) => void;
  onConnectDrivePrompt?: () => void;
  onSaveDemucsNotebookToDrive?: (fileName: string, content: string) => Promise<void>;
  onUpdateTrack: (
    updater: (track: Track) => Track,
    logNote?: string,
    logCategory?: 'Lyrics' | 'Rights',
    actor?: 'Human' | 'AI-Assisted'
  ) => void;
}

const NOTE_NAMES: Record<string, string[]> = {
  'G Major': ['G', 'A', 'B', 'C', 'D', 'E', 'F#', 'G'],
  'D Minor': ['D', 'E', 'F', 'G', 'A', 'Bb', 'C', 'D'],
  'A Minor': ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'A'],
  'E Minor': ['E', 'F#', 'G', 'A', 'B', 'C', 'D', 'E'],
  'C Major': ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'],
  'G Minor': ['G', 'A', 'Bb', 'C', 'D', 'Eb', 'F', 'G'],
  'C Minor': ['C', 'D', 'Eb', 'F', 'G', 'Ab', 'Bb', 'C'],
  'F# Minor': ['F#', 'G#', 'A', 'B', 'C#', 'D', 'E', 'F#'],
  'Bb Major': ['Bb', 'C', 'D', 'Eb', 'F', 'G', 'A', 'Bb'],
  'D Major': ['D', 'E', 'F#', 'G', 'A', 'B', 'C#', 'D'],
  'A Major': ['A', 'B', 'C#', 'D', 'E', 'F#', 'G#', 'A'],
  'E Major': ['E', 'F#', 'G#', 'A', 'B', 'C#', 'D#', 'E'],
};

const LOUDNESS_TARGETS = [
  { platform: 'Spotify / YouTube / Tidal', lufs: '-14.0 LUFS', peak: '-1.0 dBTP' },
  { platform: 'Apple Music', lufs: '-16.0 LUFS', peak: '-1.0 dBTP' },
  { platform: 'Amazon Music', lufs: '-14.0 LUFS', peak: '-2.0 dBTP' },
  { platform: 'Broadcast / Sync TV', lufs: '-24.0 LKFS', peak: '-2.0 dBTP' },
];

export const ToolsView: React.FC<ToolsViewProps> = ({
  activeTrack,
  hfStatus,
  driveConnected,
  cloudUser = null,
  member = null,
  members = [],
  cloudSyncStatus = 'idle',
  cloudError = null,
  hardeningChecklist = {},
  isSigningIn = false,
  onSignIn,
  onMigrateLocalCatalog,
  onRefreshFromCloud,
  onUpdateMemberRole,
  onToggleHardeningItem,
  onConnectDrivePrompt,
  onSaveDemucsNotebookToDrive,
  onUpdateTrack,
}) => {
  const [draftLyrics, setDraftLyrics] = useState(activeTrack.lyrics);
  const [draftTrackId, setDraftTrackId] = useState(activeTrack.id);
  const [lyricDirection, setLyricDirection] = useState('');
  const [assisting, setAssisting] = useState(false);
  const [rhymeIdeas, setRhymeIdeas] = useState<string[]>([]);
  const [assistNote, setAssistNote] = useState<string | null>(null);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [savingDemucs, setSavingDemucs] = useState(false);
  const [demucsError, setDemucsError] = useState<string | null>(null);

  // Sync draft when activeTrack changes
  if (draftTrackId !== activeTrack.id) {
    setDraftTrackId(activeTrack.id);
    setDraftLyrics(activeTrack.lyrics);
    setRhymeIdeas([]);
    setAssistNote(null);
    setAssistError(null);
  }

  const stats = useMemo(() => analyzeLyrics(draftLyrics), [draftLyrics]);
  const scaleFreqs = useMemo(
    () => getScaleFrequencies(activeTrack.key, 3, activeTrack.pitch),
    [activeTrack.key, activeTrack.pitch]
  );
  const scaleNotes = NOTE_NAMES[activeTrack.key] || ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'I'];

  const completedChecklist = RELEASE_CHECKLIST_ITEMS.filter(
    (item) => activeTrack.releaseChecklist[item.id]
  ).length;

  const handleSaveLyrics = () => {
    onUpdateTrack(
      (t) => ({ ...t, lyrics: draftLyrics }),
      `Saved original lyrics (${stats.words} words, ${stats.lines} lines)`,
      'Lyrics',
      'Human'
    );
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleLyricAssist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lyricDirection.trim() || assisting) return;
    setAssisting(true);
    setAssistError(null);
    try {
      const res = await fetch('/api/studio/lyric-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: activeTrack.title,
          genre: activeTrack.genre,
          lyrics: draftLyrics,
          direction: lyricDirection.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not draft lyric section.');
      const next = `${draftLyrics.trim()}\n\n${data.addition}`.trim();
      setDraftLyrics(next);
      setRhymeIdeas(data.rhymeIdeas || []);
      setAssistNote(data.note || null);
      setLyricDirection('');
      onUpdateTrack(
        (t) => ({ ...t, lyrics: next }),
        `Added AI-assisted lyric draft for review (${lyricDirection.trim().slice(0, 60)})`,
        'Lyrics',
        'AI-Assisted'
      );
    } catch (err) {
      setAssistError(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setAssisting(false);
    }
  };

  const handleDownloadDemucsNotebook = () => {
    const nb = buildDemucsColabNotebook();
    downloadBlob(
      new Blob([nb.content], { type: 'application/x-ipynb+json' }),
      nb.fileName
    );
  };

  const handleSaveDemucsToDrive = async () => {
    if (!driveConnected) {
      onConnectDrivePrompt?.();
      return;
    }
    if (!onSaveDemucsNotebookToDrive) return;
    setSavingDemucs(true);
    setDemucsError(null);
    try {
      const nb = buildDemucsColabNotebook();
      await onSaveDemucsNotebookToDrive(nb.fileName, nb.content);
    } catch (err) {
      setDemucsError(err instanceof Error ? err.message : 'Could not save Demucs notebook to Drive.');
    } finally {
      setSavingDemucs(false);
    }
  };

  const curatedModels = [
    { role: 'Text-to-Audio', model: 'facebook/musicgen-small', runtime: 'Serverless · Studio' },
    { role: 'Text-to-Audio (Stereo)', model: 'facebook/musicgen-stereo-small', runtime: 'Serverless · Studio' },
    { role: 'Text-to-Audio (HQ)', model: 'facebook/musicgen-medium', runtime: 'Serverless · Studio' },
    { role: 'Melody Conditioning', model: 'facebook/musicgen-melody', runtime: 'Serverless · Studio' },
    { role: 'Vocal & Singing Draft', model: 'suno/bark-small', runtime: 'Serverless · Voice' },
    { role: 'Clean Voice Draft', model: 'facebook/mms-tts-eng', runtime: 'Serverless · Voice' },
    { role: 'Diction & Lyrics ASR', model: 'openai/whisper-large-v3-turbo', runtime: 'Serverless · Voice' },
    { role: '4-Stem Separation', model: 'htdemucs_ft (Meta Demucs v4)', runtime: 'Colab T4 GPU · Drive' },
    { role: 'Singing Voice Cloning', model: 'RVC v2 / Applio (rmvpe + contentvec)', runtime: 'Colab T4 GPU · Drive' },
  ];

  return (
    <div className="space-y-6">
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start">
      {/* LEFT: Songwriter Lyric Pad */}
      <section className="space-y-5 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#232833] pb-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-[#f2f1ed]">Songwriter lyric pad</h1>
            <p className="text-xs text-[#8d96a6]">
              Writing original lyrics strengthens copyright ownership and logs revisions under {activeTrack.labelName}.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-[#9aa3b2]">
            {stats.words} words · {stats.lines} lines · {stats.syllables} syllables
          </div>
        </div>

        <textarea
          value={draftLyrics}
          onChange={(e) => setDraftLyrics(e.target.value)}
          placeholder="[Verse 1]&#10;Write your lyrics here..."
          className="min-h-[340px] w-full resize-y rounded-lg border border-[#262b35] bg-[#0b0d11] p-4 font-sans text-[15px] leading-relaxed text-[#f2f1ed] placeholder:text-[#5c6473] focus:border-[#e59a2b] focus:outline-none"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleSaveLyrics}
            className="flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2 text-sm font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] whitespace-nowrap cursor-pointer"
          >
            <Save className="h-4 w-4" />
            Save lyrics &amp; log authorship
          </button>
          {savedNotice && <span className="text-xs font-medium text-[#34b368]">Saved to audit log</span>}
        </div>

        {/* Optional AI Drafting / Rhyme Bar */}
        <form onSubmit={handleLyricAssist} className="space-y-3 border-t border-[#232833] pt-5">
          <label htmlFor="lyric-dir" className="block text-xs font-medium text-[#c5ccd6]">
            Draft a new section or rhyme ideas (logged as AI-Assisted for transparency)
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              id="lyric-dir"
              type="text"
              value={lyricDirection}
              onChange={(e) => setLyricDirection(e.target.value)}
              placeholder="e.g. Write a 4-line bridge about forgiving yourself at sunrise"
              className="flex-1 rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] placeholder:text-[#667085] focus:border-[#e59a2b] focus:outline-none"
            />
            <button
              type="submit"
              disabled={assisting || !lyricDirection.trim()}
              className="flex items-center justify-center gap-2 rounded-lg border border-[#373e4c] bg-[#1b1f27] px-4 py-2 text-xs font-semibold text-[#f2f1ed] transition-colors hover:border-[#e59a2b] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {assisting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 text-[#e59a2b]" />}
              Draft section
            </button>
          </div>
          {assistError && <p className="text-xs text-[#fca5a5]">{assistError}</p>}
          {assistNote && <p className="text-xs text-[#9aa3b2]">{assistNote}</p>}
          {rhymeIdeas.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9aa3b2]">
              <span className="font-medium text-[#c5ccd6]">Rhyme options:</span>
              <span>{rhymeIdeas.join(' · ')}</span>
            </div>
          )}
        </form>
      </section>

      {/* RIGHT: Label Reference & Release Checklist */}
      <div className="space-y-6">
        {/* Commercial Release Checklist */}
        <section className="space-y-4 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
          <div className="flex items-baseline justify-between gap-2 border-b border-[#232833] pb-3">
            <h2 className="text-[15px] font-semibold text-[#f2f1ed]">Commercial release checklist</h2>
            <span className="text-xs font-mono tabular-nums text-[#e59a2b]">
              {completedChecklist} / {RELEASE_CHECKLIST_ITEMS.length}
            </span>
          </div>

          <div className="divide-y divide-[#20252f]">
            {RELEASE_CHECKLIST_ITEMS.map((item) => {
              const done = Boolean(activeTrack.releaseChecklist[item.id]);
              return (
                <label key={item.id} className="flex cursor-pointer items-start gap-3 py-2.5 text-sm text-[#d5dbe6]">
                  <input
                    type="checkbox"
                    checked={done}
                    onChange={() =>
                      onUpdateTrack((t) => ({
                        ...t,
                        releaseChecklist: {
                          ...t.releaseChecklist,
                          [item.id]: !t.releaseChecklist[item.id],
                        },
                      }))
                    }
                    className="mt-0.5 h-4 w-4 accent-[#34b368]"
                  />
                  <span className={done ? 'text-[#8d96a6] line-through' : 'text-[#e5e9f0]'}>{item.label}</span>
                </label>
              );
            })}
          </div>
        </section>

        {/* Streaming Loudness Targets */}
        <section className="space-y-3 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
          <h2 className="text-[15px] font-semibold text-[#f2f1ed]">Streaming loudness targets</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#232833] text-[#8d96a6]">
                  <th className="py-2 font-medium">Platform</th>
                  <th className="py-2 text-right font-medium">Integrated</th>
                  <th className="py-2 text-right font-medium">True peak</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#20252f] font-mono tabular-nums text-[#d5dbe6]">
                {LOUDNESS_TARGETS.map((row) => (
                  <tr key={row.platform}>
                    <td className="py-2.5 font-sans text-[#c5ccd6]">{row.platform}</td>
                    <td className="py-2.5 text-right text-[#f2f1ed]">{row.lufs}</td>
                    <td className="py-2.5 text-right text-[#6aa8d4]">{row.peak}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Key & Frequency Reference + Session Notes */}
        <section className="space-y-4 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[#f2f1ed]">Scale tuning ({activeTrack.key})</h2>
            <span className="text-xs font-mono tabular-nums text-[#8d96a6]">
              Transpose {activeTrack.pitch > 0 ? `+${activeTrack.pitch}` : activeTrack.pitch} st
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center font-mono tabular-nums text-xs sm:grid-cols-8">
            {scaleFreqs.map((freq, idx) => (
              <div key={idx} className="rounded-md bg-[#0d0f12] py-2">
                <div className="font-semibold text-[#e59a2b]">{scaleNotes[idx]}</div>
                <div className="mt-0.5 text-[10px] text-[#8d96a6]">{Math.round(freq)}Hz</div>
              </div>
            ))}
          </div>

          <div className="space-y-1.5 border-t border-[#232833] pt-4">
            <label htmlFor="session-notes" className="block text-xs font-medium text-[#c5ccd6]">
              Session &amp; mix notes
            </label>
            <textarea
              id="session-notes"
              rows={3}
              value={activeTrack.notes}
              onChange={(e) => onUpdateTrack((t) => ({ ...t, notes: e.target.value }))}
              placeholder="Vocal mic notes, sync pitch ideas, mix reminders..."
              className="w-full resize-none rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-xs leading-relaxed text-[#f2f1ed] placeholder:text-[#5c6473] focus:border-[#e59a2b] focus:outline-none"
            />
          </div>
        </section>
      </div>
    </div>

    {/* Free Hugging Face Models & Automation */}
    <section className="space-y-5 rounded-xl border border-[#262b35] bg-[#14171d] p-6">
      <div className="flex flex-col gap-3 border-b border-[#232833] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-[15px] font-semibold text-[#f2f1ed]">
            Free Hugging Face Models &amp; Automation
          </h2>
          <p className="max-w-2xl text-xs leading-relaxed text-[#8d96a6]">
            Pre-trained open-source models run server-side through <span className="font-mono text-[#c5ccd6]">HF_TOKEN</span> for instant Studio drafts and Voice checks, while heavy GPU workflows (Demucs 4-stem separation and RVC v2 voice training) run free on Google Colab synced with Drive.
          </p>
        </div>
        <div className="shrink-0 text-xs font-medium">
          {hfStatus?.configured ? (
            <span className="text-[#34b368]">HF_TOKEN ready</span>
          ) : (
            <span className="text-[#e59a2b]">Set HF_TOKEN in Settings &gt; Secrets</span>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[#232833] text-[#8d96a6]">
              <th className="py-2 font-medium">Task</th>
              <th className="py-2 font-medium">Pre-trained model</th>
              <th className="py-2 text-right font-medium">Where it runs</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#20252f]">
            {curatedModels.map((row) => (
              <tr key={row.model}>
                <td className="py-2.5 text-[#c5ccd6]">{row.role}</td>
                <td className="py-2.5 font-mono text-[#f2f1ed]">{row.model}</td>
                <td className="py-2.5 text-right font-mono text-[#6aa8d4]">{row.runtime}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-[#232833] pt-4">
        <button
          type="button"
          onClick={handleDownloadDemucsNotebook}
          className="inline-flex items-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] whitespace-nowrap cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Download Demucs 4-Stem notebook (.ipynb)
        </button>

        {onSaveDemucsNotebookToDrive && (
          <button
            type="button"
            disabled={savingDemucs}
            onClick={() => void handleSaveDemucsToDrive()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-4 py-2.5 text-xs font-medium text-[#f2f1ed] transition-colors hover:border-[#6aa8d4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {savingDemucs ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CloudUpload className="h-3.5 w-3.5 text-[#6aa8d4]" />
            )}
            {driveConnected ? 'Save Demucs notebook to Drive' : 'Connect Drive to save notebook'}
          </button>
        )}

        <span className="text-xs text-[#8d96a6]">
          Splits tracks in <span className="font-mono text-[#c5ccd6]">New Dawn Studio/Masters &amp; Stems</span> into 24-bit WAV Vocals, Drums, Bass &amp; Other.
        </span>
      </div>
      {demucsError && <p className="text-xs text-[#fca5a5]">{demucsError}</p>}
    </section>

    {/* Cloud Sync, Label Roles & Domain Hardening */}
    {onSignIn && onMigrateLocalCatalog && onRefreshFromCloud && onUpdateMemberRole && onToggleHardeningItem && (
      <CloudSyncAdminPanel
        cloudUser={cloudUser}
        member={member}
        members={members}
        cloudSyncStatus={cloudSyncStatus}
        cloudError={cloudError}
        hardeningChecklist={hardeningChecklist}
        isSigningIn={isSigningIn}
        onSignIn={onSignIn}
        onMigrateLocalCatalog={onMigrateLocalCatalog}
        onRefreshFromCloud={onRefreshFromCloud}
        onUpdateMemberRole={onUpdateMemberRole}
        onToggleHardeningItem={onToggleHardeningItem}
      />
    )}
    </div>
  );
};
