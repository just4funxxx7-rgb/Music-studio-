export type StemType = 'drums' | 'bass' | 'harmony' | 'lead';

export type DrumHitType = 'kick' | 'snare' | 'hat' | 'openhat' | 'rim';

export type ReverbRoom = 'studio' | 'canyon' | 'hall';

export type StemInstrument =
  | 'trap-kit'
  | 'train-kit'
  | 'brush-kit'
  | 'sub-808'
  | 'walking-bass'
  | 'warm-bass'
  | 'acoustic-guitar'
  | 'twang-guitar'
  | 'warm-keys'
  | 'pedal-steel'
  | 'fiddle'
  | 'brass-lead';

export interface StepCell {
  active: boolean;
  velocity: number; // 0.3 to 1.0
  note: number; // Scale degree index 0..7
  hit?: DrumHitType;
}

export interface Stem {
  id: string;
  name: string;
  type: StemType;
  instrument: StemInstrument;
  vol: number; // 0..1
  pan: number; // -1..1
  muted: boolean;
  solo: boolean;
  steps: StepCell[]; // length 16
}

export interface DspSettings {
  eqLow: number; // -12..12 dB @ 120Hz
  eqMid: number; // -12..12 dB @ 1.2kHz
  eqHigh: number; // -12..12 dB @ 6.5kHz
  reverb: number; // 0..80 %
  reverbRoom: ReverbRoom;
  comp: number; // -40..0 dB threshold
  drive: number; // 0..100 %
  stereoWidth: number; // 0..150 %
  masterGain: number; // 0.2..1.3
}

export type AuditActor = 'Human' | 'AI-Assisted' | 'Hybrid';

export interface AuditEntry {
  id: string;
  ts: string;
  actor: AuditActor;
  category: 'Lyrics' | 'Arrangement' | 'DSP' | 'Prompt' | 'Master' | 'Rights';
  note: string;
}

export interface SplitEntry {
  id: string;
  name: string;
  role: string;
  pro: string;
  ipi: string;
  pct: number;
}

export interface LicenseConfig {
  tier: string;
  fee: number;
  client: string;
  territory: string;
  term: string;
  usageNotes: string;
}

export interface Track {
  id: string;
  title: string;
  isrc: string;
  upc: string;
  genre: string;
  bpm: number;
  swing: number; // 0..55 %
  pitch: number; // -12..12 semitones
  key: string;
  prompt: string;
  coverUrl?: string;
  createdAt: string;
  dsp: DspSettings;
  stems: Stem[];
  lyrics: string;
  notes: string;
  edits: AuditEntry[];
  splits: SplitEntry[];
  contributions: string[];
  releaseChecklist: Record<string, boolean>;
  license: LicenseConfig;
  labelName: string;
  proAffiliation: string;
  sha256: string;
  fileName: string | null;
  rate: number; // 0.6..1.4
  trimStart: number; // 0..85 %
  trimEnd: number; // 15..100 %
  lastProducerNote?: string;
}

export type AppSection = 'studio' | 'catalog' | 'voice' | 'rights' | 'drive' | 'tools';

export interface MeterLevels {
  peakDb: number;
  rmsDb: number;
  estimatedLufs: number;
  peakNorm: number; // 0..1
  gainReductionDb: number;
}

export interface HfModelOption {
  id: string;
  label: string;
}

export interface HfStatus {
  configured: boolean;
  musicModels: HfModelOption[];
  vocalModels: HfModelOption[];
  asrModels: HfModelOption[];
}

export type MemberRole = 'admin' | 'producer' | 'viewer';

export interface WorkspaceMember {
  uid: string;
  email: string;
  displayName: string;
  role: MemberRole;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  defaultPro: string;
  isrcPrefix: string;
  hardeningChecklist: Record<string, boolean>;
}


