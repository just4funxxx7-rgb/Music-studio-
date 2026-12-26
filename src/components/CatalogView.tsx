import React, { useMemo, useRef, useState } from 'react';
import { Copy, Download, Pause, Play, Search, Trash2, Upload } from 'lucide-react';
import { Track } from '../types';
import { STUDIO_HERO_IMAGE } from '../data/defaultCatalog';
import { calcHumanAuthorshipSummary } from '../utils/rightsDocs';

interface CatalogViewProps {
  tracks: Track[];
  activeTrackId: string;
  isPlaying: boolean;
  audioBufferIds: Set<string>;
  onPlayTrack: (id: string) => void;
  onOpenInStudio: (id: string) => void;
  onDuplicateTrack: (id: string) => void;
  onDeleteTrack: (id: string) => void;
  onExportCatalog: () => void;
  onImportCatalog: (file: File) => void;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  tracks,
  activeTrackId,
  isPlaying,
  audioBufferIds,
  onPlayTrack,
  onOpenInStudio,
  onDuplicateTrack,
  onDeleteTrack,
  onExportCatalog,
  onImportCatalog,
}) => {
  const [query, setQuery] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q) ||
        t.isrc.toLowerCase().includes(q) ||
        t.key.toLowerCase().includes(q)
    );
  }, [tracks, query]);

  return (
    <div className="space-y-8">
      {/* Label Hero Banner */}
      <section className="relative overflow-hidden rounded-xl border border-[#262b35] bg-[#14171d]">
        <img
          src={STUDIO_HERO_IMAGE}
          alt="New Dawn Industries mastering console"
          referrerPolicy="no-referrer"
          className="h-[240px] w-full object-cover object-center md:h-[270px]"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0d0f12] via-[#0d0f12]/65 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-4 p-6 md:flex-row md:items-end md:justify-between md:p-8">
          <div className="max-w-2xl space-y-1.5">
            <p className="text-xs font-medium text-[#e59a2b]">New Dawn Industries</p>
            <h1 className="text-2xl font-semibold tracking-tight text-[#f2f1ed] md:text-3xl">
              Master catalog &amp; release archive
            </h1>
            <p className="text-sm text-[#c5ccd6]">
              Manage masters, stems, ISRC assignments, and authorship logs across your label releases.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportCatalog(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-2 rounded-lg border border-[#373e4c] bg-[#14171d]/90 px-3.5 py-2 text-xs font-medium text-[#f2f1ed] backdrop-blur-sm transition-colors hover:border-[#6aa8d4] whitespace-nowrap cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Import backup
            </button>
            <button
              type="button"
              onClick={onExportCatalog}
              className="flex items-center gap-2 rounded-lg bg-[#e59a2b] px-3.5 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Export catalog JSON
            </button>
          </div>
        </div>
      </section>

      {/* Search & Summary Bar */}
      <div className="flex flex-col gap-3 border-b border-[#232833] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, genre, ISRC, or key..."
            className="w-full rounded-lg border border-[#262b35] bg-[#14171d] py-2 pl-9 pr-3 text-sm text-[#f2f1ed] placeholder:text-[#667085] focus:border-[#e59a2b] focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-3 text-xs text-[#9aa3b2] font-mono tabular-nums">
          <span>{filtered.length} releases</span>
          <span aria-hidden="true">·</span>
          <span>{audioBufferIds.size} with loaded audio</span>
        </div>
      </div>

      {/* Album Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[#262b35] bg-[#14171d] p-12 text-center space-y-2">
          <h2 className="text-base font-semibold text-[#f2f1ed]">No matching releases</h2>
          <p className="text-sm text-[#8d96a6]">Try another search term or clear your filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {filtered.map((track) => {
            const isCurrent = track.id === activeTrackId;
            const playingThis = isCurrent && isPlaying;
            const summary = calcHumanAuthorshipSummary(track, audioBufferIds.has(track.id));
            return (
              <article
                key={track.id}
                className="group flex flex-col overflow-hidden rounded-xl border border-[#262b35] bg-[#14171d] transition-colors hover:border-[#3c4555]"
              >
                <div className="relative aspect-square w-full overflow-hidden bg-[#0d0f12]">
                  {track.coverUrl ? (
                    <img
                      src={track.coverUrl}
                      alt={track.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#232934] to-[#0f1217] p-4 text-center">
                      <span className="font-display text-3xl font-semibold text-[#e59a2b]">ND</span>
                      <span className="mt-1 text-xs text-[#8d96a6]">{track.genre}</span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0d0f12]/80 via-transparent to-transparent opacity-80" />
                  <button
                    type="button"
                    aria-label={playingThis ? `Pause ${track.title}` : `Play ${track.title}`}
                    onClick={() => onPlayTrack(track.id)}
                    className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#e59a2b] text-[#0d0f12] shadow-lg transition-transform duration-150 hover:scale-105 hover:bg-[#f0ab42] cursor-pointer"
                  >
                    {playingThis ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-[1px]" />}
                  </button>
                </div>

                <div className="flex flex-1 flex-col p-4">
                  <div className="space-y-1">
                    <h3 className="truncate text-[15px] font-semibold text-[#f2f1ed]">{track.title}</h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8d96a6]">
                      <span className="font-mono tabular-nums">{track.bpm} BPM</span>
                      <span aria-hidden="true">·</span>
                      <span>{track.key}</span>
                    </div>
                    <p className="truncate text-xs text-[#7f8899]">{track.genre}</p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#20252f] pt-3 text-xs text-[#8d96a6] font-mono tabular-nums">
                    <span>{track.isrc}</span>
                    <span>{summary.humanEdits} edits</span>
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenInStudio(track.id)}
                      className="flex-1 rounded-lg bg-[#1b1f27] px-3 py-2 text-xs font-medium text-[#f2f1ed] transition-colors hover:bg-[#262b35] whitespace-nowrap cursor-pointer"
                    >
                      Open in studio
                    </button>
                    <button
                      type="button"
                      title="Duplicate track"
                      aria-label={`Duplicate ${track.title}`}
                      onClick={() => onDuplicateTrack(track.id)}
                      className="rounded-lg bg-[#1b1f27] p-2 text-[#9aa3b2] transition-colors hover:bg-[#262b35] hover:text-[#f2f1ed] cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    {tracks.length > 1 && (
                      <button
                        type="button"
                        title="Delete track"
                        aria-label={`Delete ${track.title}`}
                        onClick={() => onDeleteTrack(track.id)}
                        className="rounded-lg bg-[#1b1f27] p-2 text-[#9aa3b2] transition-colors hover:bg-[#d9534f]/20 hover:text-[#f87171] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
