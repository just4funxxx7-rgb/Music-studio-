import React, { useRef, useState } from 'react';
import {
  Download,
  Loader2,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { DrumHitType, HfStatus, ReverbRoom, Stem, StemInstrument, Track } from '../types';
import { MUSICAL_KEYS } from '../data/defaultCatalog';
import { VisualizerCanvas } from './VisualizerCanvas';

interface StudioViewProps {
  tracks: Track[];
  activeTrack: Track;
  isPlaying: boolean;
  currentStep: number;
  hasAudioFile: boolean;
  isGenerating: boolean;
  isRefining: boolean;
  apiError: string | null;
  hfStatus?: HfStatus;
  onDismissError: () => void;
  onSelectTrack: (id: string) => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onTapTempo: () => void;
  onGenerateTrack: (title: string, prompt: string) => Promise<void>;
  onGenerateHfMusic?: (title: string, prompt: string, model: string) => Promise<void>;
  onRefineTrack: (instruction: string) => Promise<void>;
  onUpdateTrack: (updater: (track: Track) => Track, logNote?: string, logCategory?: 'Arrangement' | 'DSP' | 'Master') => void;
  onImportAudioFile: (file: File, createNew: boolean) => Promise<void>;
  onDetachAudio: () => void;
  onBounceStemWav: (stem: Stem) => Promise<void>;
}

const PROMPT_PRESETS = [
  {
    label: 'Country-Trap',
    prompt: 'Country-trap crossover at 80 BPM in G minor, moody picked acoustic guitar, deep 808 bass, snappy snare, pedal steel warmth with canyon reverb.',
  },
  {
    label: 'Honky-Tonk',
    prompt: 'Upbeat honky-tonk country rock at 124 BPM in A major, twangy telecaster lead, driving train beat snare, walking bass, bright studio punch.',
  },
  {
    label: 'Outlaw Ballad',
    prompt: 'Slow outlaw Americana ballad at 72 BPM in E minor, brushed snare, sparse fingerpicked guitar, weeping pedal steel sustain, wide canyon room.',
  },
  {
    label: 'Southern Rap',
    prompt: 'Modern Southern hip-hop anthem at 94 BPM in C minor, sliding 808 sub bass, dark warm keys, syncopated crisp trap hi-hats and brass stabs.',
  },
];

const INSTRUMENT_OPTIONS: Record<Stem['type'], Array<{ value: StemInstrument; label: string }>> = {
  drums: [
    { value: 'trap-kit', label: 'Trap Kit' },
    { value: 'train-kit', label: 'Train Beat' },
    { value: 'brush-kit', label: 'Brush Kit' },
  ],
  bass: [
    { value: 'sub-808', label: '808 Sub' },
    { value: 'walking-bass', label: 'Walking Bass' },
    { value: 'warm-bass', label: 'Warm Bass' },
  ],
  harmony: [
    { value: 'acoustic-guitar', label: 'Acoustic Guitar' },
    { value: 'twang-guitar', label: 'Twang Tele' },
    { value: 'warm-keys', label: 'Warm Keys' },
  ],
  lead: [
    { value: 'pedal-steel', label: 'Pedal Steel' },
    { value: 'fiddle', label: 'Fiddle' },
    { value: 'brass-lead', label: 'Brass Swell' },
  ],
};

const DRUM_HITS: DrumHitType[] = ['kick', 'snare', 'hat', 'openhat', 'rim'];
const DEGREE_LABELS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'I⁺'];

const HIT_LABELS: Record<DrumHitType, string> = {
  kick: 'K',
  snare: 'S',
  hat: 'H',
  openhat: 'O',
  rim: 'R',
};

export const StudioView: React.FC<StudioViewProps> = ({
  tracks,
  activeTrack,
  isPlaying,
  currentStep,
  hasAudioFile,
  isGenerating,
  isRefining,
  apiError,
  hfStatus,
  onDismissError,
  onSelectTrack,
  onTogglePlay,
  onStop,
  onTapTempo,
  onGenerateTrack,
  onGenerateHfMusic,
  onRefineTrack,
  onUpdateTrack,
  onImportAudioFile,
  onDetachAudio,
  onBounceStemWav,
}) => {
  const [newTitle, setNewTitle] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [genEngine, setGenEngine] = useState<'sequencer' | 'musicgen'>('sequencer');
  const [hfModel, setHfModel] = useState('facebook/musicgen-small');
  const [refineInput, setRefineInput] = useState('');
  const [bouncingStemId, setBouncingStemId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);

  const musicModels =
    hfStatus?.musicModels && hfStatus.musicModels.length > 0
      ? hfStatus.musicModels
      : [
          { id: 'facebook/musicgen-small', label: 'MusicGen Small (fast instrumental)' },
          { id: 'facebook/musicgen-stereo-small', label: 'MusicGen Stereo Small' },
          { id: 'facebook/musicgen-medium', label: 'MusicGen Medium (richer mix)' },
          { id: 'facebook/musicgen-melody', label: 'MusicGen Melody' },
        ];

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPrompt.trim() || isGenerating) return;
    if (genEngine === 'musicgen' && onGenerateHfMusic) {
      await onGenerateHfMusic(newTitle, newPrompt, hfModel);
    } else {
      await onGenerateTrack(newTitle, newPrompt);
    }
    setNewTitle('');
    setNewPrompt('');
  };

  const handleRefineSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refineInput.trim() || isRefining) return;
    const text = refineInput.trim();
    await onRefineTrack(text);
    setRefineInput('');
  };

  const handleStepClick = (stemIdx: number, stepIdx: number, cycleValue: boolean) => {
    onUpdateTrack(
      (t) => {
        const stems = t.stems.map((s, si) => {
          if (si !== stemIdx) return s;
          const steps = s.steps.map((cell, ci) => {
            if (ci !== stepIdx) return cell;
            if (cycleValue && cell.active) {
              if (s.type === 'drums') {
                const cur = DRUM_HITS.indexOf(cell.hit || 'hat');
                return { ...cell, hit: DRUM_HITS[(cur + 1) % DRUM_HITS.length] };
              }
              return { ...cell, note: (cell.note + 1) % 8 };
            }
            return { ...cell, active: !cell.active };
          });
          return { ...s, steps };
        });
        return { ...t, stems };
      },
      `Edited ${activeTrack.stems[stemIdx].name} step ${stepIdx + 1}`,
      'Arrangement'
    );
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('audio/')) {
      await onImportAudioFile(file, false);
    }
  };

  const humanEditCount = activeTrack.edits.filter((e) => e.actor === 'Human').length;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[296px_minmax(0,1fr)] items-start">
      {/* LEFT RAIL: Prompt Track Forge + Session Catalog */}
      <aside className="space-y-6 lg:sticky lg:top-20">
        <form
          onSubmit={handleCreateSubmit}
          className="rounded-xl border border-[#262b35] bg-[#14171d] p-5 space-y-4"
        >
          <div className="space-y-3">
            <div className="space-y-1">
              <h2 className="text-[15px] font-semibold text-[#f2f1ed]">New track from prompt</h2>
              <p className="text-xs leading-relaxed text-[#8d96a6]">
                {genEngine === 'musicgen'
                  ? 'Generate real audio using a free pre-trained Hugging Face MusicGen model and open it in the waveform rack.'
                  : 'Compose a fresh 4-stem arrangement, key, DSP chain, and lyric starter.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0d0f12] p-1 border border-[#232833]">
              <button
                type="button"
                onClick={() => setGenEngine('sequencer')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  genEngine === 'sequencer'
                    ? 'bg-[#e59a2b] text-[#0d0f12]'
                    : 'text-[#9aa3b2] hover:text-[#f2f1ed]'
                }`}
              >
                Stem Sequencer
              </button>
              <button
                type="button"
                onClick={() => setGenEngine('musicgen')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  genEngine === 'musicgen'
                    ? 'bg-[#e59a2b] text-[#0d0f12]'
                    : 'text-[#9aa3b2] hover:text-[#f2f1ed]'
                }`}
              >
                MusicGen Audio
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {genEngine === 'musicgen' && (
              <div className="space-y-1.5">
                <label htmlFor="hf-music-model" className="block text-xs font-medium text-[#c5ccd6]">
                  Pre-trained model
                </label>
                <select
                  id="hf-music-model"
                  value={hfModel}
                  onChange={(e) => setHfModel(e.target.value)}
                  className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-xs text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
                >
                  {musicModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {!hfStatus?.configured && (
                  <p className="text-[11px] leading-relaxed text-[#e59a2b]">
                    Add a free <span className="font-mono">HF_TOKEN</span> (Read access) in Settings &gt; Secrets to enable live MusicGen inference.
                  </p>
                )}
              </div>
            )}

            <div>
              <label htmlFor="gen-title" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
                Title (optional)
              </label>
              <input
                id="gen-title"
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Midnight Gravel & Neon"
                className="w-full rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm text-[#f2f1ed] placeholder:text-[#5c6473] focus:border-[#e59a2b] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="gen-prompt" className="mb-1.5 block text-xs font-medium text-[#c5ccd6]">
                Musical direction
              </label>
              <textarea
                id="gen-prompt"
                rows={4}
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
                placeholder="Country-trap ballad at 82 BPM in D minor, picked acoustic guitar, deep 808 sub, crisp rimshot..."
                className="w-full resize-none rounded-lg border border-[#262b35] bg-[#0d0f12] px-3 py-2 text-sm leading-relaxed text-[#f2f1ed] placeholder:text-[#5c6473] focus:border-[#e59a2b] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PROMPT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setNewPrompt(preset.prompt)}
                  className="rounded-md bg-[#1b1f27] px-2.5 py-1 text-xs font-medium text-[#b8c0ce] transition-colors hover:bg-[#262b35] hover:text-[#f2f1ed] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={isGenerating || !newPrompt.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2.5 text-sm font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {genEngine === 'musicgen' ? 'Generating audio' : 'Composing arrangement'}
              </>
            ) : (
              <>
                <Wand2 className="h-4 w-4" />
                {genEngine === 'musicgen' ? 'Generate audio' : 'Generate track'}
              </>
            )}
          </button>
        </form>

        {/* Session List */}
        <div className="rounded-xl border border-[#262b35] bg-[#14171d] p-5 space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-semibold text-[#f2f1ed]">New Dawn sessions</h2>
            <span className="text-xs font-mono tabular-nums text-[#8d96a6]">{tracks.length}</span>
          </div>

          <div className="divide-y divide-[#20252f]">
            {tracks.map((track) => {
              const isActive = track.id === activeTrack.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => onSelectTrack(track.id)}
                  className={`flex w-full items-center gap-3 py-2.5 text-left transition-colors cursor-pointer ${
                    isActive ? 'text-[#f2f1ed]' : 'text-[#b8c0ce] hover:text-[#f2f1ed]'
                  }`}
                >
                  <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-md bg-[#1b1f27]">
                    {track.coverUrl ? (
                      <img
                        src={track.coverUrl}
                        alt={track.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#232934] to-[#14171d] text-xs font-semibold text-[#e59a2b]">
                        ND
                      </div>
                    )}
                    {isActive && (
                      <span className="absolute inset-0 rounded-md ring-2 ring-inset ring-[#e59a2b]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{track.title}</div>
                    <div className="truncate text-xs text-[#7f8899] font-mono tabular-nums">
                      {track.bpm} BPM · {track.key}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <input
            ref={importInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImportAudioFile(f, true);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-2 text-xs font-medium text-[#d5dbe6] transition-colors hover:border-[#4b5567] hover:text-[#f2f1ed] whitespace-nowrap cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            Import audio file
          </button>
        </div>
      </aside>

      {/* MAIN CONSOLE WORKSPACE */}
      <div
        className={`space-y-6 rounded-xl border bg-[#14171d] p-5 md:p-6 transition-colors ${
          isDragging ? 'border-[#e59a2b] bg-[#181c24]' : 'border-[#262b35]'
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      >
        {apiError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d9534f]/40 bg-[#d9534f]/10 px-4 py-3 text-sm text-[#fecaca]">
            <span className="min-w-0 flex-1">{apiError}</span>
            <div className="flex items-center gap-3 shrink-0">
              {genEngine === 'musicgen' && onGenerateHfMusic && newPrompt.trim() && apiError.toLowerCase().includes('warming up') && (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => void onGenerateHfMusic(newTitle, newPrompt, hfModel)}
                  className="text-xs font-semibold text-[#e59a2b] underline hover:text-[#f0ab42] whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  Retry now
                </button>
              )}
              <button
                type="button"
                onClick={onDismissError}
                className="text-xs font-semibold text-[#fca5a5] underline hover:text-white whitespace-nowrap cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Active Track Header */}
        <div className="flex flex-col gap-4 border-b border-[#232833] pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4 min-w-0">
            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-[#1b1f27]">
              {activeTrack.coverUrl ? (
                <img
                  src={activeTrack.coverUrl}
                  alt={activeTrack.title}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#2a2f3b] to-[#14171d] font-display text-lg font-semibold text-[#e59a2b]">
                  ND
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <h1 className="truncate text-xl font-semibold tracking-tight text-[#f2f1ed] md:text-2xl">
                {activeTrack.title}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#9aa3b2]">
                <span className="font-mono tabular-nums text-[#c5ccd6]">{activeTrack.isrc}</span>
                <span aria-hidden="true">·</span>
                <span>{activeTrack.genre}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{activeTrack.bpm} BPM</span>
                <span aria-hidden="true">·</span>
                <span>{activeTrack.key}</span>
                <span aria-hidden="true">·</span>
                <span>{hasAudioFile ? `Master file: ${activeTrack.fileName}` : `${humanEditCount} human edits logged`}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onTogglePlay}
              className="flex items-center gap-2 rounded-lg bg-[#34b368] px-4 py-2 text-sm font-semibold text-[#08120c] transition-colors hover:bg-[#3ec775] whitespace-nowrap cursor-pointer"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop playback"
              className="flex items-center justify-center rounded-lg border border-[#2c3340] bg-[#1b1f27] p-2.5 text-[#c5ccd6] transition-colors hover:border-[#4b5567] hover:text-[#f2f1ed] cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onTapTempo}
              className="rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-2 text-xs font-medium text-[#d5dbe6] transition-colors hover:border-[#4b5567] hover:text-[#f2f1ed] whitespace-nowrap cursor-pointer"
            >
              Tap tempo
            </button>
            <input
              ref={attachInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onImportAudioFile(f, false);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => attachInputRef.current?.click()}
              className="rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-2 text-xs font-medium text-[#d5dbe6] transition-colors hover:border-[#4b5567] hover:text-[#f2f1ed] whitespace-nowrap cursor-pointer"
            >
              {hasAudioFile ? 'Replace audio' : 'Attach audio'}
            </button>
          </div>
        </div>

        {/* Visualizer & Metering */}
        <VisualizerCanvas
          isPlaying={isPlaying}
          trackId={activeTrack.id}
          hasAudioFile={hasAudioFile}
          trimStart={activeTrack.trimStart}
          trimEnd={activeTrack.trimEnd}
        />

        {/* Natural-Language Fine-Tune Prompt Bar */}
        <div className="space-y-2 border-y border-[#232833] py-4">
          <form onSubmit={handleRefineSubmit} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <label htmlFor="refine-prompt" className="sr-only">
              Fine-tune active track with prompt
            </label>
            <input
              id="refine-prompt"
              type="text"
              value={refineInput}
              onChange={(e) => setRefineInput(e.target.value)}
              placeholder="Refine with prompt: e.g. darker 808s, slow to 76 BPM, switch to canyon reverb, busier hi-hats..."
              className="flex-1 rounded-lg border border-[#262b35] bg-[#0d0f12] px-3.5 py-2.5 text-sm text-[#f2f1ed] placeholder:text-[#667085] focus:border-[#e59a2b] focus:outline-none"
            />
            <button
              type="submit"
              disabled={isRefining || !refineInput.trim()}
              className="flex items-center justify-center gap-2 rounded-lg bg-[#e59a2b] px-4 py-2.5 text-sm font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isRefining ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Applying edits
                </>
              ) : (
                'Apply prompt edit'
              )}
            </button>
          </form>
          {activeTrack.lastProducerNote && (
            <p className="text-xs leading-relaxed text-[#9aa3b2]">
              <span className="font-medium text-[#e59a2b]">Last edit:</span> {activeTrack.lastProducerNote}
            </p>
          )}
        </div>

        {/* Imported Audio File Controls */}
        {hasAudioFile && (
          <div className="space-y-4 border-b border-[#232833] pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[#f2f1ed]">
                Loaded master file · <span className="font-normal text-[#9aa3b2]">{activeTrack.fileName}</span>
              </div>
              <button
                type="button"
                onClick={onDetachAudio}
                className="flex items-center gap-1.5 text-xs font-medium text-[#d9534f] hover:text-[#f87171] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Return to stem sequencer
              </button>
            </div>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#9aa3b2]">Playback speed</span>
                  <span className="font-mono tabular-nums text-[#f2f1ed]">{activeTrack.rate.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min={0.65}
                  max={1.35}
                  step={0.01}
                  value={activeTrack.rate}
                  onChange={(e) => onUpdateTrack((t) => ({ ...t, rate: Number(e.target.value) }))}
                  className="studio-slider"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#9aa3b2]">Trim start</span>
                  <span className="font-mono tabular-nums text-[#f2f1ed]">{activeTrack.trimStart}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={85}
                  step={1}
                  value={activeTrack.trimStart}
                  onChange={(e) =>
                    onUpdateTrack((t) => ({
                      ...t,
                      trimStart: Math.min(Number(e.target.value), t.trimEnd - 10),
                    }))
                  }
                  className="studio-slider"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-[#9aa3b2]">Trim end</span>
                  <span className="font-mono tabular-nums text-[#f2f1ed]">{activeTrack.trimEnd}%</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={100}
                  step={1}
                  value={activeTrack.trimEnd}
                  onChange={(e) =>
                    onUpdateTrack((t) => ({
                      ...t,
                      trimEnd: Math.max(Number(e.target.value), t.trimStart + 10),
                    }))
                  }
                  className="studio-slider"
                />
              </div>
            </div>
          </div>
        )}

        {/* 4-Stem Sequencer & Mixer */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[#f2f1ed]">Stems &amp; 16-step pattern</h2>
            <p className="text-xs text-[#7f8899]">
              Click a step to toggle · Shift-click to cycle drum hit or scale note
            </p>
          </div>

          <div className="overflow-x-auto pb-1">
            <div className="min-w-[760px] divide-y divide-[#20252f]">
              {activeTrack.stems.map((stem, sIdx) => (
                <div
                  key={stem.id}
                  className="grid grid-cols-[170px_minmax(0,1fr)_150px] items-center gap-4 py-3"
                >
                  {/* Stem info & instrument picker */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-[#f2f1ed]">{stem.name}</span>
                      <button
                        type="button"
                        disabled={bouncingStemId === stem.id}
                        title={`Export ${stem.name} WAV stem`}
                        onClick={async () => {
                          setBouncingStemId(stem.id);
                          try {
                            await onBounceStemWav(stem);
                          } finally {
                            setBouncingStemId(null);
                          }
                        }}
                        className="text-[#7f8899] transition-colors hover:text-[#e59a2b] disabled:opacity-40 cursor-pointer"
                      >
                        {bouncingStemId === stem.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`${stem.name} instrument`}
                        value={stem.instrument}
                        onChange={(e) =>
                          onUpdateTrack(
                            (t) => ({
                              ...t,
                              stems: t.stems.map((st, idx) =>
                                idx === sIdx
                                  ? { ...st, instrument: e.target.value as StemInstrument }
                                  : st
                              ),
                            }),
                            `Switched ${stem.name} voice to ${e.target.value}`,
                            'Arrangement'
                          )
                        }
                        className="flex-1 rounded-md border border-[#262b35] bg-[#0d0f12] px-1.5 py-1 text-[11px] text-[#c5ccd6] focus:border-[#e59a2b] focus:outline-none"
                      >
                        {INSTRUMENT_OPTIONS[stem.type].map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        aria-label={`Mute ${stem.name}`}
                        onClick={() =>
                          onUpdateTrack((t) => ({
                            ...t,
                            stems: t.stems.map((st, idx) =>
                              idx === sIdx ? { ...st, muted: !st.muted } : st
                            ),
                          }))
                        }
                        className={`h-6 w-6 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                          stem.muted
                            ? 'bg-[#d9534f] text-white'
                            : 'bg-[#1b1f27] text-[#9aa3b2] hover:text-[#f2f1ed]'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        aria-label={`Solo ${stem.name}`}
                        onClick={() =>
                          onUpdateTrack((t) => ({
                            ...t,
                            stems: t.stems.map((st, idx) =>
                              idx === sIdx ? { ...st, solo: !st.solo } : st
                            ),
                          }))
                        }
                        className={`h-6 w-6 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                          stem.solo
                            ? 'bg-[#34b368] text-[#08120c]'
                            : 'bg-[#1b1f27] text-[#9aa3b2] hover:text-[#f2f1ed]'
                        }`}
                      >
                        S
                      </button>
                    </div>
                  </div>

                  {/* 16-Step Pattern Grid */}
                  <div className="grid grid-cols-16 gap-1">
                    {stem.steps.map((cell, stIdx) => {
                      const isBeatStart = stIdx % 4 === 0;
                      const isCurrent = currentStep === stIdx && isPlaying;
                      const label =
                        stem.type === 'drums'
                          ? HIT_LABELS[cell.hit || 'hat']
                          : DEGREE_LABELS[cell.note % 8];
                      return (
                        <button
                          key={stIdx}
                          type="button"
                          onClick={(e) => handleStepClick(sIdx, stIdx, e.shiftKey)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            handleStepClick(sIdx, stIdx, true);
                          }}
                          title={`${stem.name} step ${stIdx + 1}${cell.active ? ` (${stem.type === 'drums' ? cell.hit : DEGREE_LABELS[cell.note % 8]})` : ''} — Shift+click to cycle`}
                          className={`flex h-9 items-center justify-center rounded-[5px] border font-mono text-[10px] font-semibold transition-[transform,background-color,border-color] duration-100 cursor-pointer ${
                            cell.active
                              ? 'border-[#f0ab42] bg-[#e59a2b] text-[#0d0f12]'
                              : isBeatStart
                              ? 'border-[#333a48] bg-[#1a1e26] text-transparent hover:border-[#4c566b]'
                              : 'border-[#232833] bg-[#0f1217] text-transparent hover:border-[#3d4657]'
                          } ${isCurrent ? 'ring-2 ring-[#6aa8d4] ring-offset-1 ring-offset-[#14171d]' : ''}`}
                          style={
                            cell.active
                              ? { opacity: 0.62 + cell.velocity * 0.38 }
                              : undefined
                          }
                        >
                          {cell.active ? label : ''}
                        </button>
                      );
                    })}
                  </div>

                  {/* Volume & Pan faders */}
                  <div className="space-y-2">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#8d96a6]">
                        <span>Level</span>
                        <span className="font-mono tabular-nums text-[#c5ccd6]">
                          {Math.round(stem.vol * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={stem.vol}
                        aria-label={`${stem.name} volume`}
                        onChange={(e) =>
                          onUpdateTrack((t) => ({
                            ...t,
                            stems: t.stems.map((st, idx) =>
                              idx === sIdx ? { ...st, vol: Number(e.target.value) } : st
                            ),
                          }))
                        }
                        className="studio-slider"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#8d96a6]">
                        <span>Pan</span>
                        <span className="font-mono tabular-nums text-[#c5ccd6]">
                          {stem.pan === 0
                            ? 'C'
                            : stem.pan < 0
                            ? `${Math.round(Math.abs(stem.pan) * 100)}L`
                            : `${Math.round(stem.pan * 100)}R`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={stem.pan}
                        aria-label={`${stem.name} pan`}
                        onChange={(e) =>
                          onUpdateTrack((t) => ({
                            ...t,
                            stems: t.stems.map((st, idx) =>
                              idx === sIdx ? { ...st, pan: Number(e.target.value) } : st
                            ),
                          }))
                        }
                        className="studio-slider"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Manual Fine-Tuning & Mastering DSP Chain */}
        <section className="space-y-4 border-t border-[#232833] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#f2f1ed]">
              <SlidersHorizontal className="h-4 w-4 text-[#e59a2b]" />
              Mastering &amp; tone shaping
            </h2>
            <div className="flex items-center gap-2">
              <label htmlFor="track-key-select" className="text-xs text-[#8d96a6]">
                Key
              </label>
              <select
                id="track-key-select"
                value={activeTrack.key}
                onChange={(e) =>
                  onUpdateTrack(
                    (t) => ({ ...t, key: e.target.value }),
                    `Changed musical key to ${e.target.value}`,
                    'Arrangement'
                  )
                }
                className="rounded-md border border-[#262b35] bg-[#0d0f12] px-2.5 py-1 text-xs text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
              >
                {MUSICAL_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>

              <label htmlFor="reverb-room-select" className="ml-2 text-xs text-[#8d96a6]">
                Room
              </label>
              <select
                id="reverb-room-select"
                value={activeTrack.dsp.reverbRoom}
                onChange={(e) =>
                  onUpdateTrack(
                    (t) => ({
                      ...t,
                      dsp: { ...t.dsp, reverbRoom: e.target.value as ReverbRoom },
                    }),
                    `Switched reverb room to ${e.target.value}`,
                    'DSP'
                  )
                }
                className="rounded-md border border-[#262b35] bg-[#0d0f12] px-2.5 py-1 text-xs capitalize text-[#f2f1ed] focus:border-[#e59a2b] focus:outline-none"
              >
                <option value="studio">Studio</option>
                <option value="canyon">Canyon</option>
                <option value="hall">Hall</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
            {[
              {
                label: 'Tempo',
                value: `${activeTrack.bpm} BPM`,
                min: 55,
                max: 165,
                step: 1,
                num: activeTrack.bpm,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, bpm: v })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Adjusted tempo to ${v} BPM`, 'DSP'),
              },
              {
                label: 'Swing',
                value: `${activeTrack.swing}%`,
                min: 0,
                max: 50,
                step: 1,
                num: activeTrack.swing,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, swing: v })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Set groove swing to ${v}%`, 'DSP'),
              },
              {
                label: 'Transpose',
                value: `${activeTrack.pitch > 0 ? '+' : ''}${activeTrack.pitch} st`,
                min: -12,
                max: 12,
                step: 1,
                num: activeTrack.pitch,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, pitch: v })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Transposed pitch by ${v} semitones`, 'DSP'),
              },
              {
                label: 'Low EQ (120 Hz)',
                value: `${activeTrack.dsp.eqLow > 0 ? '+' : ''}${activeTrack.dsp.eqLow.toFixed(1)} dB`,
                min: -12,
                max: 12,
                step: 0.5,
                num: activeTrack.dsp.eqLow,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, dsp: { ...t.dsp, eqLow: v } })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Tuned Low EQ to ${v} dB`, 'DSP'),
              },
              {
                label: 'Mid EQ (1.2 kHz)',
                value: `${activeTrack.dsp.eqMid > 0 ? '+' : ''}${activeTrack.dsp.eqMid.toFixed(1)} dB`,
                min: -12,
                max: 12,
                step: 0.5,
                num: activeTrack.dsp.eqMid,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, dsp: { ...t.dsp, eqMid: v } })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Tuned Mid EQ to ${v} dB`, 'DSP'),
              },
              {
                label: 'High EQ (6.5 kHz)',
                value: `${activeTrack.dsp.eqHigh > 0 ? '+' : ''}${activeTrack.dsp.eqHigh.toFixed(1)} dB`,
                min: -12,
                max: 12,
                step: 0.5,
                num: activeTrack.dsp.eqHigh,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, dsp: { ...t.dsp, eqHigh: v } })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Tuned High EQ to ${v} dB`, 'DSP'),
              },
              {
                label: 'Reverb mix',
                value: `${activeTrack.dsp.reverb}%`,
                min: 0,
                max: 80,
                step: 1,
                num: activeTrack.dsp.reverb,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, dsp: { ...t.dsp, reverb: v } })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Set reverb mix to ${v}%`, 'DSP'),
              },
              {
                label: 'Compressor',
                value: `${activeTrack.dsp.comp} dB`,
                min: -40,
                max: 0,
                step: 1,
                num: activeTrack.dsp.comp,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, dsp: { ...t.dsp, comp: v } })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Set compressor threshold to ${v} dB`, 'DSP'),
              },
              {
                label: 'Analog warmth',
                value: `${activeTrack.dsp.drive}%`,
                min: 0,
                max: 100,
                step: 1,
                num: activeTrack.dsp.drive,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, dsp: { ...t.dsp, drive: v } })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Dialed analog drive to ${v}%`, 'DSP'),
              },
              {
                label: 'Master gain',
                value: `${Math.round(activeTrack.dsp.masterGain * 100)}%`,
                min: 0.25,
                max: 1.2,
                step: 0.01,
                num: activeTrack.dsp.masterGain,
                onChange: (v: number) => onUpdateTrack((t) => ({ ...t, dsp: { ...t.dsp, masterGain: v } })),
                onCommit: (v: number) => onUpdateTrack((t) => t, `Set master gain to ${Math.round(v * 100)}%`, 'DSP'),
              },
            ].map((ctrl) => (
              <div key={ctrl.label} className="space-y-2">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="text-[#9aa3b2]">{ctrl.label}</span>
                  <span className="font-mono tabular-nums text-[#f2f1ed]">{ctrl.value}</span>
                </div>
                <input
                  type="range"
                  min={ctrl.min}
                  max={ctrl.max}
                  step={ctrl.step}
                  value={ctrl.num}
                  onChange={(e) => ctrl.onChange(Number(e.target.value))}
                  onMouseUp={(e) => ctrl.onCommit(Number((e.target as HTMLInputElement).value))}
                  onKeyUp={(e) => ctrl.onCommit(Number((e.target as HTMLInputElement).value))}
                  aria-label={ctrl.label}
                  className="studio-slider"
                />
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
