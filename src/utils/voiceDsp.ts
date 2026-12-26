export interface VocalQualityReport {
  durationSec: number;
  sampleRate: number;
  peakDb: number;
  rmsDb: number;
  noiseFloorDb: number;
  snrDb: number;
  clippingSamples: number;
  silenceRatio: number; // 0..1
  grade: 'Studio Ready' | 'Usable — Needs Prep' | 'Retake Recommended';
  tips: string[];
}

export interface VoiceTake {
  id: string;
  title: string;
  promptType: 'Speaking' | 'Verse' | 'Chorus' | 'Ballad' | 'Uploaded';
  blob: Blob;
  url: string;
  fileName: string;
  cleaned: boolean;
  sha256: string;
  report: VocalQualityReport;
  transcript?: string;
  createdAt: string;
}

export interface VoiceTrainingProfile {
  voiceName: string;
  artistName: string;
  vocalRange: string;
  timbreNotes: string;
  deliveryStyle: string;
  referenceGenres: string;
  ttsBaseVoice: 'Charon' | 'Fenrir' | 'Puck' | 'Kore' | 'Zephyr';
  consentConfirmed: boolean;
  blueprint?: {
    targetEngine: string;
    sampleRate: string;
    pitchExtractor: string;
    hopLength: number;
    recommendedEpochs: number;
    batchSize: number;
    datasetTargetMinutes: number;
    prepChecklist: string[];
    engineeringNotes: string;
    ttsStylePrompt: string;
  };
}

function toDb(linear: number): number {
  if (linear <= 0.00001) return -96;
  return 20 * Math.log10(linear);
}

export function analyzeAudioBuffer(buf: AudioBuffer): VocalQualityReport {
  const data = buf.getChannelData(0);
  const len = data.length;
  const sr = buf.sampleRate;
  const durationSec = len / sr;

  let peak = 0;
  let sumSq = 0;
  let clippingSamples = 0;

  // Compute frame-level RMS over 50ms windows for noise floor & silence ratio
  const winSize = Math.max(1, Math.floor(sr * 0.05));
  const frameRms: number[] = [];
  let silentFrames = 0;

  for (let i = 0; i < len; i += winSize) {
    const end = Math.min(len, i + winSize);
    let fSq = 0;
    for (let j = i; j < end; j++) {
      const s = data[j];
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      if (abs >= 0.992) clippingSamples++;
      sumSq += s * s;
      fSq += s * s;
    }
    const rms = Math.sqrt(fSq / Math.max(1, end - i));
    frameRms.push(rms);
    if (rms < 0.008) silentFrames++;
  }

  const totalRms = Math.sqrt(sumSq / Math.max(1, len));
  const sorted = [...frameRms].sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)] || 0.0001;

  const peakDb = toDb(peak);
  const rmsDb = toDb(totalRms);
  const noiseFloorDb = toDb(p10);
  const snrDb = Math.max(0, rmsDb - noiseFloorDb);
  const silenceRatio = frameRms.length > 0 ? silentFrames / frameRms.length : 0;

  const tips: string[] = [];
  if (clippingSamples > 12) tips.push('Clipping detected — step back slightly or lower mic gain.');
  if (peakDb < -18) tips.push('Level is quiet — click Clean & normalize to raise peak to -1.0 dBFS.');
  if (noiseFloorDb > -42) tips.push('Noticeable room noise — record in a closet/dead room with fans off.');
  if (silenceRatio > 0.45) tips.push('Long pauses detected — trimming silence improves vocal clone accuracy.');
  if (durationSec < 12) tips.push('Short take — aim for 20–60 seconds of clear dry phrasing per take.');
  if (tips.length === 0) tips.push('Clean dry signal with strong dynamics and low noise floor.');

  let grade: VocalQualityReport['grade'] = 'Studio Ready';
  if (clippingSamples > 40 || noiseFloorDb > -34 || durationSec < 4 || snrDb < 14) {
    grade = 'Retake Recommended';
  } else if (clippingSamples > 8 || noiseFloorDb > -44 || peakDb < -16 || silenceRatio > 0.45) {
    grade = 'Usable — Needs Prep';
  }

  return {
    durationSec: Number(durationSec.toFixed(1)),
    sampleRate: sr,
    peakDb: Number(peakDb.toFixed(1)),
    rmsDb: Number(rmsDb.toFixed(1)),
    noiseFloorDb: Number(noiseFloorDb.toFixed(1)),
    snrDb: Number(snrDb.toFixed(1)),
    clippingSamples,
    silenceRatio: Number(silenceRatio.toFixed(2)),
    grade,
    tips,
  };
}

export async function decodeBlobToAudioBuffer(blob: Blob): Promise<AudioBuffer> {
  const AC =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  try {
    const arr = await blob.arrayBuffer();
    return await ctx.decodeAudioData(arr.slice(0));
  } finally {
    void ctx.close();
  }
}

function encodeMonoWav16(samples: Float32Array, sampleRate: number): Blob {
  const dataLen = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const write = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  write(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, dataLen, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Cleans a raw vocal take into a training-ready 44.1kHz 16-bit mono WAV:
 * 1. Mixes to mono at 44.1kHz
 * 2. Applies an 80Hz high-pass filter to remove mic rumble / plosive thumps
 * 3. Trims leading and trailing silence
 * 4. Peak-normalizes cleanly to -1.0 dBFS with soft micro-fades
 */
export async function cleanAndNormalizeVocalBlob(blob: Blob): Promise<{
  wavBlob: Blob;
  report: VocalQualityReport;
}> {
  const srcBuf = await decodeBlobToAudioBuffer(blob);
  const targetSr = 44100;
  const offlineLen = Math.max(1, Math.ceil(srcBuf.duration * targetSr));
  const off = new OfflineAudioContext(1, offlineLen, targetSr);

  const src = off.createBufferSource();
  src.buffer = srcBuf;

  const hp = off.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 80;
  hp.Q.value = 0.707;

  src.connect(hp);
  hp.connect(off.destination);
  src.start(0);

  const filtered = await off.startRendering();
  const raw = filtered.getChannelData(0);

  // Trim leading/trailing silence with 80ms pad
  const threshold = 0.009;
  const pad = Math.floor(targetSr * 0.08);
  let start = 0;
  while (start < raw.length && Math.abs(raw[start]) < threshold) start++;
  let end = raw.length - 1;
  while (end > start && Math.abs(raw[end]) < threshold) end--;

  start = Math.max(0, start - pad);
  end = Math.min(raw.length - 1, end + pad);

  const trimmed =
    end > start + targetSr * 0.4 ? raw.slice(start, end + 1) : raw.slice();

  // Normalize peak to -1.0 dBFS (0.891)
  let peak = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const a = Math.abs(trimmed[i]);
    if (a > peak) peak = a;
  }
  const gain = peak > 0.0005 ? 0.891 / peak : 1;
  const out = new Float32Array(trimmed.length);
  const fadeSamples = Math.min(Math.floor(trimmed.length / 4), Math.floor(targetSr * 0.015));

  for (let i = 0; i < trimmed.length; i++) {
    let f = 1;
    if (i < fadeSamples) f = i / fadeSamples;
    else if (i > trimmed.length - fadeSamples) f = (trimmed.length - i) / fadeSamples;
    out[i] = Math.max(-0.99, Math.min(0.99, trimmed[i] * gain * f));
  }

  const outBuf = off.createBuffer(1, Math.max(1, out.length), targetSr);
  outBuf.copyToChannel(out, 0);

  const wavBlob = encodeMonoWav16(out, targetSr);
  const report = analyzeAudioBuffer(outBuf);
  return { wavBlob, report };
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read audio data.'));
    reader.readAsDataURL(blob);
  });
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}
