import { MeterLevels, ReverbRoom, Stem, Track } from '../types';

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

const MAJOR_INTERVALS = [0, 2, 4, 5, 7, 9, 11, 12];
const MINOR_INTERVALS = [0, 2, 3, 5, 7, 8, 10, 12];

export function getScaleFrequencies(keyName: string, octave = 3, transposeSemis = 0): number[] {
  const parts = keyName.trim().split(/\s+/);
  const rootStr = parts[0] || 'D';
  const isMinor = (parts[1] || 'minor').toLowerCase().startsWith('min');
  const rootSemi = NOTE_SEMITONES[rootStr] ?? 2;
  const baseMidi = (octave + 1) * 12 + rootSemi + transposeSemis;
  const intervals = isMinor ? MINOR_INTERVALS : MAJOR_INTERVALS;
  return intervals.map((interval) => 440 * Math.pow(2, (baseMidi + interval - 69) / 12));
}

function makeImpulseResponse(audioCtx: BaseAudioContext, room: ReverbRoom): AudioBuffer {
  const duration = room === 'canyon' ? 2.9 : room === 'hall' ? 2.1 : 0.9;
  const decay = room === 'canyon' ? 2.1 : room === 'hall' ? 2.8 : 4.2;
  const len = Math.floor(audioCtx.sampleRate * duration);
  const impulse = audioCtx.createBuffer(2, len, audioCtx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, decay);
      // Slight canyon slapback echo
      const slap =
        room === 'canyon' && i > audioCtx.sampleRate * 0.22 && i < audioCtx.sampleRate * 0.32
          ? 0.35
          : 0;
      data[i] = (Math.random() * 2 - 1) * (env + slap * 0.35);
    }
  }
  return impulse;
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.max(0, amount) * 0.7;
  const n = 2048;
  const buffer = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < n; ++i) {
    const x = (i * 2) / n - 1;
    curve[i] =
      k < 0.1
        ? x
        : ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function createNoiseBuffer(audioCtx: BaseAudioContext, seconds = 0.25): AudioBuffer {
  const len = Math.max(1, Math.floor(audioCtx.sampleRate * seconds));
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  return buf;
}

function triggerDrumHit(
  ctx: BaseAudioContext,
  dest: AudioNode,
  stem: Stem,
  hit: string,
  time: number,
  velocity: number,
  noiseBuf: AudioBuffer
) {
  const gainScale = stem.vol * velocity * 0.85;
  const isBrush = stem.instrument === 'brush-kit';
  const isTrain = stem.instrument === 'train-kit';

  if (hit === 'kick') {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const startFreq = isBrush ? 95 : isTrain ? 120 : 145;
    const endFreq = isBrush ? 46 : 38;
    const dur = isBrush ? 0.19 : 0.32;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.11);
    g.gain.setValueAtTime(gainScale * (isBrush ? 0.8 : 1.08), time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  } else if (hit === 'snare') {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = isBrush ? 1400 : isTrain ? 2100 : 1850;
    flt.Q.value = isBrush ? 0.7 : 1.1;
    const g = ctx.createGain();
    const dur = isBrush ? 0.2 : 0.16;
    g.gain.setValueAtTime(gainScale * (isBrush ? 0.48 : 0.68), time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(dest);
    src.start(time);
    src.stop(time + dur + 0.02);

    // Body snap
    if (!isBrush) {
      const body = ctx.createOscillator();
      const bg = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(isTrain ? 210 : 185, time);
      body.frequency.exponentialRampToValueAtTime(110, time + 0.06);
      bg.gain.setValueAtTime(gainScale * 0.42, time);
      bg.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
      body.connect(bg);
      bg.connect(dest);
      body.start(time);
      body.stop(time + 0.09);
    }
  } else if (hit === 'rim') {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(840, time);
    osc.frequency.exponentialRampToValueAtTime(420, time + 0.025);
    g.gain.setValueAtTime(gainScale * 0.45, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.055);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + 0.06);
  } else {
    // hat / openhat
    const isOpen = hit === 'openhat';
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'highpass';
    flt.frequency.value = isOpen ? 5800 : 7400;
    const g = ctx.createGain();
    const dur = isOpen ? 0.22 : 0.055;
    g.gain.setValueAtTime(gainScale * (isOpen ? 0.34 : 0.26), time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(dest);
    src.start(time);
    src.stop(time + dur + 0.01);
  }
}

function triggerMelodicStem(
  ctx: BaseAudioContext,
  dest: AudioNode,
  stem: Stem,
  noteIdx: number,
  time: number,
  velocity: number,
  keyName: string,
  pitchSemis: number
) {
  const safeIdx = Math.max(0, Math.min(7, noteIdx));
  const vol = stem.vol * velocity;

  // Create panner if supported
  let out: AudioNode = dest;
  if (typeof ctx.createStereoPanner === 'function') {
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, stem.pan));
    pan.connect(dest);
    out = pan;
  }

  if (stem.type === 'bass') {
    const freq = getScaleFrequencies(keyName, 1, pitchSemis)[safeIdx];
    const osc = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const flt = ctx.createBiquadFilter();
    const g = ctx.createGain();

    const is808 = stem.instrument === 'sub-808';
    const isWalk = stem.instrument === 'walking-bass';
    osc.type = isWalk ? 'sawtooth' : 'triangle';
    sub.type = 'sine';
    osc.frequency.setValueAtTime(is808 ? freq * 1.18 : freq, time);
    if (is808) osc.frequency.exponentialRampToValueAtTime(freq, time + 0.05);
    sub.frequency.setValueAtTime(freq, time);

    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(isWalk ? 580 : 320, time);
    flt.frequency.exponentialRampToValueAtTime(140, time + 0.25);

    const dur = is808 ? 0.52 : isWalk ? 0.28 : 0.42;
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(vol * 0.65, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(flt);
    sub.connect(g);
    flt.connect(g);
    g.connect(out);
    osc.start(time);
    sub.start(time);
    osc.stop(time + dur + 0.03);
    sub.stop(time + dur + 0.03);
  } else if (stem.type === 'harmony') {
    const scale = getScaleFrequencies(keyName, 3, pitchSemis);
    const root = scale[safeIdx];
    const third = scale[(safeIdx + 2) % 8] * (safeIdx + 2 >= 8 ? 2 : 1);
    const fifth = scale[(safeIdx + 4) % 8] * (safeIdx + 4 >= 8 ? 2 : 1);
    const chord = stem.instrument === 'warm-keys' ? [root, third, fifth] : [root, fifth];

    chord.forEach((f, cIdx) => {
      const osc = ctx.createOscillator();
      const flt = ctx.createBiquadFilter();
      const g = ctx.createGain();
      const offset = stem.instrument === 'acoustic-guitar' ? cIdx * 0.018 : 0;

      if (stem.instrument === 'twang-guitar') {
        osc.type = 'sawtooth';
        flt.type = 'bandpass';
        flt.frequency.setValueAtTime(1950, time + offset);
        flt.Q.value = 1.2;
      } else if (stem.instrument === 'warm-keys') {
        osc.type = 'sine';
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(1800, time + offset);
      } else {
        osc.type = 'triangle';
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(2800, time + offset);
        flt.frequency.exponentialRampToValueAtTime(750, time + offset + 0.28);
      }

      osc.frequency.setValueAtTime(f, time + offset);
      const dur = stem.instrument === 'warm-keys' ? 0.45 : 0.34;
      g.gain.setValueAtTime(0.001, time + offset);
      g.gain.linearRampToValueAtTime(vol * (0.24 / Math.sqrt(chord.length)), time + offset + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, time + offset + dur);

      osc.connect(flt);
      flt.connect(g);
      g.connect(out);
      osc.start(time + offset);
      osc.stop(time + offset + dur + 0.02);
    });
  } else {
    // lead: pedal-steel, fiddle, brass-lead
    const freq = getScaleFrequencies(keyName, 4, pitchSemis)[safeIdx];
    const osc = ctx.createOscillator();
    const flt = ctx.createBiquadFilter();
    const g = ctx.createGain();

    if (stem.instrument === 'pedal-steel') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * 0.94, time);
      osc.frequency.exponentialRampToValueAtTime(freq, time + 0.09);
      flt.type = 'lowpass';
      flt.frequency.value = 2600;
    } else if (stem.instrument === 'fiddle') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, time);
      flt.type = 'bandpass';
      flt.frequency.value = 1750;
      flt.Q.value = 1.5;
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, time);
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(650, time);
      flt.frequency.exponentialRampToValueAtTime(2200, time + 0.08);
      flt.frequency.exponentialRampToValueAtTime(900, time + 0.38);
    }

    // Subtle vibrato for pedal steel & fiddle
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 5.4;
    lfoGain.gain.value = stem.instrument === 'brass-lead' ? 1.5 : 4.2;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const dur = stem.instrument === 'pedal-steel' ? 0.56 : 0.4;
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(vol * 0.28, time + 0.045);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(flt);
    flt.connect(g);
    g.connect(out);
    osc.start(time);
    lfo.start(time);
    osc.stop(time + dur + 0.02);
    lfo.stop(time + dur + 0.02);
  }
}

export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterInput: GainNode | null = null;
  private eqLow: BiquadFilterNode | null = null;
  private eqMid: BiquadFilterNode | null = null;
  private eqHigh: BiquadFilterNode | null = null;
  private shaper: WaveShaperNode | null = null;
  private comp: DynamicsCompressorNode | null = null;
  private convolver: ConvolverNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private currentRoom: ReverbRoom = 'canyon';

  private audioBuffers = new Map<string, AudioBuffer>();
  private activeFileSource: AudioBufferSourceNode | null = null;
  private isPlaying = false;
  private timerId: number | null = null;
  private stepIdx = 0;
  private activeTrack: Track | null = null;
  private onStepCallback: ((step: number) => void) | null = null;
  private timeData = new Uint8Array(1024);
  private freqData = new Uint8Array(512);

  ensureContext(track?: Track) {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.noiseBuf = createNoiseBuffer(this.ctx, 0.25);

      this.masterInput = this.ctx.createGain();
      this.eqLow = this.ctx.createBiquadFilter();
      this.eqLow.type = 'lowshelf';
      this.eqLow.frequency.value = 120;

      this.eqMid = this.ctx.createBiquadFilter();
      this.eqMid.type = 'peaking';
      this.eqMid.frequency.value = 1200;
      this.eqMid.Q.value = 1.0;

      this.eqHigh = this.ctx.createBiquadFilter();
      this.eqHigh.type = 'highshelf';
      this.eqHigh.frequency.value = 6500;

      this.shaper = this.ctx.createWaveShaper();
      this.shaper.oversample = '2x';

      this.comp = this.ctx.createDynamicsCompressor();
      this.comp.ratio.value = 4;
      this.comp.attack.value = 0.008;
      this.comp.release.value = 0.16;

      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = makeImpulseResponse(this.ctx, 'canyon');

      this.dryGain = this.ctx.createGain();
      this.wetGain = this.ctx.createGain();
      this.masterGain = this.ctx.createGain();

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.5;
      this.limiter.ratio.value = 18;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.08;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.8;
      this.timeData = new Uint8Array(this.analyser.fftSize);
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

      this.masterInput.connect(this.eqLow);
      this.eqLow.connect(this.eqMid);
      this.eqMid.connect(this.eqHigh);
      this.eqHigh.connect(this.shaper);
      this.shaper.connect(this.comp);

      this.comp.connect(this.dryGain);
      this.comp.connect(this.convolver);
      this.convolver.connect(this.wetGain);

      this.dryGain.connect(this.masterGain);
      this.wetGain.connect(this.masterGain);
      this.masterGain.connect(this.limiter);
      this.limiter.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (track) this.applyDsp(track);
  }

  applyDsp(track: Track) {
    this.activeTrack = track;
    if (!this.ctx || !this.eqLow || !this.eqMid || !this.eqHigh || !this.comp || !this.shaper || !this.wetGain || !this.dryGain || !this.masterGain || !this.convolver) {
      return;
    }
    const d = track.dsp;
    const t = this.ctx.currentTime;
    this.eqLow.gain.setTargetAtTime(d.eqLow, t, 0.02);
    this.eqMid.gain.setTargetAtTime(d.eqMid, t, 0.02);
    this.eqHigh.gain.setTargetAtTime(d.eqHigh, t, 0.02);
    this.comp.threshold.setTargetAtTime(d.comp, t, 0.02);
    this.shaper.curve = makeDistortionCurve(d.drive);
    if (this.currentRoom !== d.reverbRoom) {
      this.currentRoom = d.reverbRoom;
      this.convolver.buffer = makeImpulseResponse(this.ctx, d.reverbRoom);
    }
    const wet = d.reverb / 100;
    this.wetGain.gain.setTargetAtTime(wet * 0.72, t, 0.02);
    this.dryGain.gain.setTargetAtTime(1 - wet * 0.28, t, 0.02);
    this.masterGain.gain.setTargetAtTime(d.masterGain, t, 0.02);

    if (this.activeFileSource) {
      this.activeFileSource.playbackRate.setTargetAtTime(track.rate || 1, t, 0.02);
    }
  }

  updateLiveTrack(track: Track) {
    this.activeTrack = track;
    this.applyDsp(track);
  }

  hasAudioBuffer(trackId: string): boolean {
    return this.audioBuffers.has(trackId);
  }

  getAudioBuffer(trackId: string): AudioBuffer | undefined {
    return this.audioBuffers.get(trackId);
  }

  getWaveformPeaks(trackId: string, bars = 180): number[] | null {
    const buf = this.audioBuffers.get(trackId);
    if (!buf) return null;
    const data = buf.getChannelData(0);
    const block = Math.max(1, Math.floor(data.length / bars));
    const peaks: number[] = [];
    for (let i = 0; i < bars; i++) {
      let max = 0;
      const start = i * block;
      for (let j = 0; j < block && start + j < data.length; j += Math.max(1, Math.floor(block / 64))) {
        const val = Math.abs(data[start + j]);
        if (val > max) max = val;
      }
      peaks.push(max);
    }
    return peaks;
  }

  async loadAudioFile(trackId: string, file: File): Promise<{ duration: number; sampleRate: number }> {
    this.ensureContext();
    if (!this.ctx) throw new Error('Audio context could not be initialized.');
    const arr = await file.arrayBuffer();
    const decoded = await this.ctx.decodeAudioData(arr.slice(0));
    this.audioBuffers.set(trackId, decoded);
    return { duration: decoded.duration, sampleRate: decoded.sampleRate };
  }

  removeAudioBuffer(trackId: string) {
    this.audioBuffers.delete(trackId);
  }

  start(track: Track, onStep: (step: number) => void) {
    this.ensureContext(track);
    this.activeTrack = track;
    this.onStepCallback = onStep;
    this.stop(false);
    this.isPlaying = true;
    this.stepIdx = 0;

    const buf = this.audioBuffers.get(track.id);
    if (buf && this.ctx && this.masterInput) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = track.rate || 1;
      src.loop = true;
      const startSec = (track.trimStart / 100) * buf.duration;
      const endSec = Math.max(startSec + 0.2, (track.trimEnd / 100) * buf.duration);
      src.loopStart = startSec;
      src.loopEnd = endSec;
      src.connect(this.masterInput);
      src.start(0, startSec);
      this.activeFileSource = src;
    } else {
      this.scheduleNextStep();
    }
  }

  stop(resetCallback = true) {
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.activeFileSource) {
      try {
        this.activeFileSource.stop();
      } catch {
        // already stopped
      }
      this.activeFileSource.disconnect();
      this.activeFileSource = null;
    }
    this.stepIdx = 0;
    if (resetCallback && this.onStepCallback) {
      this.onStepCallback(-1);
    }
  }

  private scheduleNextStep() {
    if (!this.isPlaying || !this.ctx || !this.masterInput || !this.activeTrack || !this.noiseBuf) return;
    const track = this.activeTrack;
    const step = this.stepIdx % 16;
    const anySolo = track.stems.some((s) => s.solo);
    const now = this.ctx.currentTime + 0.015;

    for (const stem of track.stems) {
      const audible = anySolo ? stem.solo : !stem.muted;
      const cell = stem.steps[step];
      if (!audible || !cell?.active) continue;
      if (stem.type === 'drums') {
        triggerDrumHit(this.ctx, this.masterInput, stem, cell.hit || 'hat', now, cell.velocity, this.noiseBuf);
      } else {
        triggerMelodicStem(
          this.ctx,
          this.masterInput,
          stem,
          cell.note,
          now,
          cell.velocity,
          track.key,
          track.pitch
        );
      }
    }

    if (this.onStepCallback) this.onStepCallback(step);

    // Real MPC-style swing on odd 16th notes
    const baseStepMs = (60 / Math.max(40, track.bpm) / 4) * 1000;
    const swingFactor = (track.swing / 100) * 0.42;
    const stepMs = step % 2 === 0 ? baseStepMs * (1 + swingFactor) : baseStepMs * (1 - swingFactor);

    this.stepIdx = (step + 1) % 16;
    this.timerId = window.setTimeout(() => this.scheduleNextStep(), Math.max(40, stepMs));
  }

  getVisualizerData(): { time: Uint8Array; freq: Uint8Array; levels: MeterLevels } | null {
    if (!this.analyser) return null;
    this.analyser.getByteTimeDomainData(this.timeData);
    this.analyser.getByteFrequencyData(this.freqData);

    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const sample = (this.timeData[i] - 128) / 128;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / this.timeData.length);
    const peakDb = peak > 0.0001 ? 20 * Math.log10(peak) : -72;
    const rmsDb = rms > 0.0001 ? 20 * Math.log10(rms) : -72;
    const estimatedLufs = rmsDb > -60 ? Math.min(0, rmsDb + 0.6) : -72;

    return {
      time: this.timeData,
      freq: this.freqData,
      levels: {
        peakDb,
        rmsDb,
        estimatedLufs,
        peakNorm: Math.min(1, peak * 1.15),
        gainReductionDb: this.comp ? this.comp.reduction : 0,
      },
    };
  }

  async renderWav(track: Track, stemOnlyId?: string): Promise<Blob> {
    const sampleRate = 44100;
    const loadedBuf = !stemOnlyId ? this.audioBuffers.get(track.id) : undefined;
    let durationSec = (60 / track.bpm) * 4 * 4; // 4-bar loop for synth bounce
    if (loadedBuf) {
      const startSec = (track.trimStart / 100) * loadedBuf.duration;
      const endSec = Math.max(startSec + 0.25, (track.trimEnd / 100) * loadedBuf.duration);
      durationSec = (endSec - startSec) / (track.rate || 1);
    }

    const totalFrames = Math.ceil(sampleRate * durationSec);
    const off = new OfflineAudioContext(2, totalFrames, sampleRate);
    const noiseBuf = createNoiseBuffer(off, 0.25);

    const inNode = off.createGain();
    const l = off.createBiquadFilter();
    l.type = 'lowshelf';
    l.frequency.value = 120;
    l.gain.value = track.dsp.eqLow;

    const m = off.createBiquadFilter();
    m.type = 'peaking';
    m.frequency.value = 1200;
    m.Q.value = 1;
    m.gain.value = track.dsp.eqMid;

    const h = off.createBiquadFilter();
    h.type = 'highshelf';
    h.frequency.value = 6500;
    h.gain.value = track.dsp.eqHigh;

    const sh = off.createWaveShaper();
    sh.curve = makeDistortionCurve(track.dsp.drive);

    const cp = off.createDynamicsCompressor();
    cp.threshold.value = track.dsp.comp;
    cp.ratio.value = 4;

    const conv = off.createConvolver();
    conv.buffer = makeImpulseResponse(off, track.dsp.reverbRoom);

    const dry = off.createGain();
    const wet = off.createGain();
    const wAmt = track.dsp.reverb / 100;
    wet.gain.value = wAmt * 0.72;
    dry.gain.value = 1 - wAmt * 0.28;

    const gain = off.createGain();
    gain.gain.value = track.dsp.masterGain;

    inNode.connect(l);
    l.connect(m);
    m.connect(h);
    h.connect(sh);
    sh.connect(cp);
    cp.connect(dry);
    cp.connect(conv);
    conv.connect(wet);
    dry.connect(gain);
    wet.connect(gain);
    gain.connect(off.destination);

    if (loadedBuf) {
      const src = off.createBufferSource();
      src.buffer = loadedBuf;
      src.playbackRate.value = track.rate || 1;
      const startSec = (track.trimStart / 100) * loadedBuf.duration;
      src.connect(inNode);
      src.start(0, startSec, durationSec * (track.rate || 1));
    } else {
      const baseStepSec = 60 / track.bpm / 4;
      const swingFactor = (track.swing / 100) * 0.42;
      const anySolo = track.stems.some((s) => s.solo);
      let cursor = 0;

      for (let barStep = 0; barStep < 64; barStep++) {
        const s = barStep % 16;
        for (const stem of track.stems) {
          const audible = stemOnlyId ? stem.id === stemOnlyId : anySolo ? stem.solo : !stem.muted;
          const cell = stem.steps[s];
          if (!audible || !cell?.active) continue;
          if (stem.type === 'drums') {
            triggerDrumHit(off, inNode, stem, cell.hit || 'hat', cursor, cell.velocity, noiseBuf);
          } else {
            triggerMelodicStem(off, inNode, stem, cell.note, cursor, cell.velocity, track.key, track.pitch);
          }
        }
        cursor += s % 2 === 0 ? baseStepSec * (1 + swingFactor) : baseStepSec * (1 - swingFactor);
      }
    }

    const rendered = await off.startRendering();
    return encodeWav16Bit(rendered);
  }
}

function encodeWav16Bit(audioBuffer: AudioBuffer): Blob {
  const numCh = audioBuffer.numberOfChannels;
  const len = audioBuffer.length * numCh * 2;
  const buf = new ArrayBuffer(44 + len);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + len, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, audioBuffer.sampleRate, true);
  view.setUint32(28, audioBuffer.sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, len, true);

  const chans = Array.from({ length: numCh }, (_, i) => audioBuffer.getChannelData(i));
  let offset = 44;
  for (let i = 0; i < audioBuffer.length; i++) {
    for (let c = 0; c < numCh; c++) {
      const sample = Math.max(-1, Math.min(1, chans[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export async function computeSha256(blob: Blob): Promise<string> {
  const arr = await blob.arrayBuffer();
  const hashBuf = await crypto.subtle.digest('SHA-256', arr);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const studioEngine = new StudioAudioEngine();
