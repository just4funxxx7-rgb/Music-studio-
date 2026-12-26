import React, { useEffect, useRef, useState } from 'react';
import { studioEngine } from '../audio/engine';
import { MeterLevels } from '../types';

interface VisualizerCanvasProps {
  isPlaying: boolean;
  trackId: string;
  hasAudioFile: boolean;
  trimStart: number;
  trimEnd: number;
}

export const VisualizerCanvas: React.FC<VisualizerCanvasProps> = ({
  isPlaying,
  trackId,
  hasAudioFile,
  trimStart,
  trimEnd,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [levels, setLevels] = useState<MeterLevels>({
    peakDb: -72,
    rmsDb: -72,
    estimatedLufs: -72,
    peakNorm: 0,
    gainReductionDb: 0,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const c2d = canvas.getContext('2d');
    if (!c2d) return;

    const peaks = hasAudioFile ? studioEngine.getWaveformPeaks(trackId, 160) : null;
    let rafId = 0;
    let lastMeterUpdate = 0;

    const renderIdle = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      c2d.setTransform(dpr, 0, 0, dpr, 0, 0);

      c2d.fillStyle = '#0b0d11';
      c2d.fillRect(0, 0, w, h);

      // Subtle centerline & horizontal dB reference lines
      c2d.strokeStyle = 'rgba(255,255,255,0.05)';
      c2d.lineWidth = 1;
      c2d.beginPath();
      c2d.moveTo(0, h / 2);
      c2d.lineTo(w, h / 2);
      c2d.moveTo(0, h * 0.25);
      c2d.lineTo(w, h * 0.25);
      c2d.moveTo(0, h * 0.75);
      c2d.lineTo(w, h * 0.75);
      c2d.stroke();

      if (peaks) {
        const barW = w / peaks.length;
        const startX = (trimStart / 100) * w;
        const endX = (trimEnd / 100) * w;

        // Trimmed region shading
        c2d.fillStyle = 'rgba(229, 154, 43, 0.06)';
        c2d.fillRect(startX, 0, Math.max(2, endX - startX), h);

        for (let i = 0; i < peaks.length; i++) {
          const x = i * barW;
          const inRegion = x >= startX && x <= endX;
          const amp = Math.max(2, peaks[i] * (h * 0.82));
          c2d.fillStyle = inRegion ? 'rgba(229, 154, 43, 0.8)' : 'rgba(148, 163, 184, 0.22)';
          c2d.fillRect(x + 1, (h - amp) / 2, Math.max(1.5, barW - 2), amp);
        }

        // Trim boundary hairlines
        c2d.strokeStyle = '#e59a2b';
        c2d.lineWidth = 1.5;
        c2d.beginPath();
        c2d.moveTo(startX, 0);
        c2d.lineTo(startX, h);
        c2d.moveTo(endX, 0);
        c2d.lineTo(endX, h);
        c2d.stroke();
      } else {
        c2d.strokeStyle = 'rgba(229, 154, 43, 0.35)';
        c2d.lineWidth = 1.5;
        c2d.beginPath();
        for (let x = 0; x < w; x += 2) {
          const env = Math.sin((x / w) * Math.PI);
          const y = h / 2 + Math.sin(x * 0.045) * Math.sin(x * 0.011) * env * 12;
          if (x === 0) c2d.moveTo(x, y);
          else c2d.lineTo(x, y);
        }
        c2d.stroke();
      }
    };

    const drawFrame = (ts: number) => {
      const data = studioEngine.getVisualizerData();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      c2d.setTransform(dpr, 0, 0, dpr, 0, 0);

      c2d.fillStyle = '#0b0d11';
      c2d.fillRect(0, 0, w, h);

      // Subtle reference grid
      c2d.strokeStyle = 'rgba(255,255,255,0.045)';
      c2d.lineWidth = 1;
      c2d.beginPath();
      c2d.moveTo(0, h / 2);
      c2d.lineTo(w, h / 2);
      c2d.stroke();

      if (data) {
        // Spectrum background bars
        const barCount = 56;
        const step = Math.max(1, Math.floor((data.freq.length * 0.65) / barCount));
        const barW = w / barCount;
        for (let i = 0; i < barCount; i++) {
          const val = data.freq[i * step] / 255;
          const bh = val * (h * 0.85);
          c2d.fillStyle = 'rgba(106, 168, 212, 0.18)';
          c2d.fillRect(i * barW + 1, h - bh, Math.max(2, barW - 3), bh);
        }

        // Imported waveform overlay
        if (peaks) {
          const pw = w / peaks.length;
          const startX = (trimStart / 100) * w;
          const endX = (trimEnd / 100) * w;
          for (let i = 0; i < peaks.length; i++) {
            const x = i * pw;
            const inRegion = x >= startX && x <= endX;
            const amp = Math.max(2, peaks[i] * (h * 0.68));
            c2d.fillStyle = inRegion ? 'rgba(229, 154, 43, 0.35)' : 'rgba(148, 163, 184, 0.12)';
            c2d.fillRect(x + 1, (h - amp) / 2, Math.max(1.5, pw - 2), amp);
          }
        }

        // Crisp live oscilloscope trace
        c2d.lineWidth = 2;
        c2d.strokeStyle = '#e59a2b';
        c2d.beginPath();
        const slice = w / data.time.length;
        for (let i = 0; i < data.time.length; i++) {
          const v = (data.time[i] - 128) / 128;
          const y = h / 2 + v * (h * 0.44);
          if (i === 0) c2d.moveTo(0, y);
          else c2d.lineTo(i * slice, y);
        }
        c2d.stroke();

        if (ts - lastMeterUpdate > 70) {
          setLevels(data.levels);
          lastMeterUpdate = ts;
        }
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    if (isPlaying) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      renderIdle();
      setLevels({ peakDb: -72, rmsDb: -72, estimatedLufs: -72, peakNorm: 0, gainReductionDb: 0 });
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, trackId, hasAudioFile, trimStart, trimEnd]);

  const peakPct = Math.min(100, Math.round(levels.peakNorm * 100));
  const peakText = levels.peakDb <= -65 ? '-∞' : levels.peakDb.toFixed(1);
  const lufsText = levels.estimatedLufs <= -60 ? '-∞' : levels.estimatedLufs.toFixed(1);
  const grText = levels.gainReductionDb < -0.2 ? levels.gainReductionDb.toFixed(1) : '0.0';
  const isHot = levels.peakDb > -1.0;

  return (
    <div className="space-y-2.5">
      <div className="relative overflow-hidden rounded-lg border border-[#262b35] bg-[#0b0d11]">
        <canvas ref={canvasRef} className="block h-[128px] w-full" aria-label="Audio waveform and spectrum visualizer" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-[#9aa3b2]">
        <div className="flex flex-1 min-w-[200px] items-center gap-3">
          <span className="shrink-0 font-medium text-[#c5ccd6]">Master Out</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#1b1f27]">
            <div
              className="h-full transition-[width] duration-75 ease-out"
              style={{
                width: `${peakPct}%`,
                background: isHot
                  ? '#d9534f'
                  : 'linear-gradient(90deg, #34b368 0%, #e59a2b 82%, #d9534f 100%)',
              }}
            />
          </div>
        </div>
        <div className="flex items-center gap-4 font-mono tabular-nums">
          <span>
            Peak <strong className={isHot ? 'text-[#d9534f]' : 'text-[#f2f1ed]'}>{peakText}</strong> dBFS
          </span>
          <span aria-hidden="true" className="text-[#373e4c]">·</span>
          <span>
            Est. <strong className="text-[#f2f1ed]">{lufsText}</strong> LUFS
          </span>
          <span aria-hidden="true" className="text-[#373e4c]">·</span>
          <span>
            GR <strong className="text-[#6aa8d4]">{grText}</strong> dB
          </span>
        </div>
      </div>
    </div>
  );
};
