import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  FileAudio,
  FileJson,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  deleteDriveFile,
  downloadDriveFileBlob,
  DriveAuthError,
  DriveFileItem,
  ensureStudioFolderTree,
  FOLDER_MIME,
  formatBytes,
  listDriveFiles,
  uploadBlobToDrive,
} from '../services/googleDrive';
import { STUDIO_HERO_IMAGE } from '../data/defaultCatalog';
import { GoogleSignInButton } from './GoogleSignInButton';
import { ConfirmDialog } from './ConfirmDialog';

interface DriveViewProps {
  user: User | null;
  token: string | null;
  isCheckingAuth: boolean;
  needsAuth: boolean;
  isSigningIn: boolean;
  authNotice: string | null;
  activeTrackTitle: string;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onAuthExpired: () => void;
  onLoadAudioFromDrive: (file: File) => Promise<void>;
  onImportBackupFromDrive: (file: File) => void;
  onSaveActiveMasterToDrive: () => Promise<void>;
  onSaveCatalogBackupToDrive: () => Promise<void>;
  onSaveRightsBundleToDrive: () => Promise<void>;
  notify: (msg: string) => void;
}

export const DriveView: React.FC<DriveViewProps> = ({
  user,
  token,
  isCheckingAuth,
  needsAuth,
  isSigningIn,
  authNotice,
  activeTrackTitle,
  onSignIn,
  onSignOut,
  onAuthExpired,
  onLoadAudioFromDrive,
  onImportBackupFromDrive,
  onSaveActiveMasterToDrive,
  onSaveCatalogBackupToDrive,
  onSaveRightsBundleToDrive,
  notify,
}) => {
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'audio' | 'docs'>('all');
  const [studioFolderId, setStudioFolderId] = useState<string | null>(null);
  const [browsingFolderId, setBrowsingFolderId] = useState<string | undefined>(undefined);
  const [folderLabel, setFolderLabel] = useState('All Drive files');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DriveFileItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const loadFiles = useCallback(
    async (opts?: { folderId?: string; q?: string; f?: 'all' | 'audio' | 'docs' }) => {
      if (!token) return;
      setLoadingFiles(true);
      setDriveError(null);
      try {
        const items = await listDriveFiles(token, {
          folderId: opts?.folderId !== undefined ? opts.folderId : browsingFolderId,
          search: opts?.q !== undefined ? opts.q : search,
          filter: opts?.f !== undefined ? opts.f : filter,
          pageSize: 60,
        });
        setFiles(items);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          onAuthExpired();
        } else {
          setDriveError(err instanceof Error ? err.message : 'Unable to load Google Drive files.');
        }
      } finally {
        setLoadingFiles(false);
      }
    },
    [token, browsingFolderId, search, filter, onAuthExpired]
  );

  useEffect(() => {
    if (token && !needsAuth) {
      void loadFiles();
    }
  }, [token, needsAuth, loadFiles]);

  const handleOpenStudioFolder = async () => {
    if (!token) return;
    setBusyAction('folders');
    setDriveError(null);
    try {
      const tree = await ensureStudioFolderTree(token);
      setStudioFolderId(tree.root.id);
      setBrowsingFolderId(tree.root.id);
      setFolderLabel('New Dawn Studio');
      await loadFiles({ folderId: tree.root.id });
      notify('Ready: New Dawn Studio folders organized in Google Drive.');
    } catch (err) {
      if (err instanceof DriveAuthError) onAuthExpired();
      else setDriveError(err instanceof Error ? err.message : 'Could not organize folders.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!token) return;
    setBusyAction('upload');
    setDriveError(null);
    try {
      const targetFolder = studioFolderId || (await ensureStudioFolderTree(token)).masters.id;
      await uploadBlobToDrive(token, {
        name: file.name,
        blob: file,
        mimeType: file.type || 'application/octet-stream',
        folderId: browsingFolderId || targetFolder,
      });
      notify(`Uploaded "${file.name}" to Google Drive.`);
      await loadFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) onAuthExpired();
      else setDriveError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePullIntoStudio = async (item: DriveFileItem) => {
    if (!token) return;
    setBusyAction(`pull-${item.id}`);
    setDriveError(null);
    try {
      const blob = await downloadDriveFileBlob(token, item.id);
      const file = new File([blob], item.name, { type: item.mimeType || 'audio/wav' });
      if (item.mimeType === 'application/json' || item.name.toLowerCase().endsWith('.json')) {
        onImportBackupFromDrive(file);
      } else {
        await onLoadAudioFromDrive(file);
      }
    } catch (err) {
      if (err instanceof DriveAuthError) onAuthExpired();
      else setDriveError(err instanceof Error ? err.message : 'Could not open Drive file.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadLocal = async (item: DriveFileItem) => {
    if (!token) return;
    setBusyAction(`dl-${item.id}`);
    try {
      const blob = await downloadDriveFileBlob(token, item.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      if (err instanceof DriveAuthError) onAuthExpired();
      else setDriveError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!token || !deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDriveFile(token, deleteTarget.id);
      notify(`Deleted "${deleteTarget.name}" from Google Drive.`);
      setDeleteTarget(null);
      await loadFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setDeleteTarget(null);
        onAuthExpired();
      } else {
        setDriveError(err instanceof Error ? err.message : 'Could not delete file.');
      }
    } finally {
      setDeleting(false);
    }
  };

  const runSyncAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    setDriveError(null);
    try {
      await fn();
      await loadFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) onAuthExpired();
      else setDriveError(err instanceof Error ? err.message : 'Cloud save failed.');
    } finally {
      setBusyAction(null);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="flex min-h-[360px] items-center justify-center rounded-xl border border-[#262b35] bg-[#14171d]">
        <Loader2 className="h-6 w-6 animate-spin text-[#e59a2b]" />
      </div>
    );
  }

  // Signed-out connect screen (zero mocked Drive data)
  if (needsAuth || !token) {
    return (
      <section className="overflow-hidden rounded-xl border border-[#262b35] bg-[#14171d]">
        <div className="grid grid-cols-1 lg:grid-cols-2 items-stretch">
          <div className="relative min-h-[260px] bg-[#0d0f12]">
            <img
              src={STUDIO_HERO_IMAGE}
              alt="New Dawn Industries studio desk"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0d0f12]/80 via-[#0d0f12]/25 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-[#14171d]/90" />
          </div>

          <div className="flex flex-col justify-center space-y-6 p-8 md:p-10">
            <div className="space-y-2.5">
              <p className="text-xs font-medium text-[#e59a2b]">Google Drive</p>
              <h1 className="text-2xl font-semibold tracking-tight text-[#f2f1ed] md:text-3xl">
                Connect your label cloud archive
              </h1>
              <p className="text-sm leading-relaxed text-[#a8b0bf]">
                Sign in with Google to browse audio files in Google Drive, import masters straight into the DAW, back up your New Dawn Industries catalog, archive SHA-256 copyright certificates, and store cleaned voice-training datasets.
              </p>
            </div>

            <div className="space-y-2 text-xs text-[#9aa3b2] border-y border-[#232833] py-4">
              <div>Creates and manages a dedicated <strong className="text-[#f2f1ed]">New Dawn Studio</strong> folder tree.</div>
              <div>Loads <strong className="text-[#f2f1ed]">.wav, .mp3, and .m4a</strong> files straight into the mixer and Voice Studio.</div>
              <div>Asks for confirmation before deleting any file from your Drive.</div>
            </div>

            {authNotice && (
              <p className="rounded-lg border border-[#d9534f]/40 bg-[#d9534f]/10 px-3.5 py-2.5 text-xs text-[#fecaca]">
                {authNotice}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-4">
              <GoogleSignInButton onClick={() => void onSignIn()} loading={isSigningIn} />
            </div>
          </div>
        </div>
      </section>
    );
  }

  const isAudioFile = (f: DriveFileItem) =>
    f.mimeType.startsWith('audio/') || /\.(wav|mp3|m4a|ogg|flac)$/i.test(f.name);
  const isJsonFile = (f: DriveFileItem) =>
    f.mimeType === 'application/json' || f.name.toLowerCase().endsWith('.json');

  return (
    <div className="space-y-6">
      {/* Connected Account & Quick Cloud Save Bar */}
      <section className="rounded-xl border border-[#262b35] bg-[#14171d] p-6 space-y-5">
        <div className="flex flex-col gap-4 border-b border-[#232833] pb-5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3.5 min-w-0">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Google account'}
                referrerPolicy="no-referrer"
                className="h-11 w-11 rounded-full border border-[#2c3340] object-cover"
              />
            ) : (
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1b1f27] text-sm font-semibold text-[#e59a2b]">
                <HardDrive className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold text-[#f2f1ed]">
                Google Drive archive
              </h1>
              <p className="truncate text-xs text-[#9aa3b2]">
                {user?.displayName || 'Connected account'} · {user?.email}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleOpenStudioFolder()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-2 text-xs font-medium text-[#d5dbe6] transition-colors hover:border-[#e59a2b] hover:text-[#f2f1ed] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {busyAction === 'folders' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
              New Dawn folder
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c3340] bg-[#1b1f27] px-3 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:text-[#f2f1ed] whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>

        {/* One-click saves into Drive */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runSyncAction('master', onSaveActiveMasterToDrive)}
            className="flex items-center justify-between gap-3 rounded-lg border border-[#2c3340] bg-[#0d0f12] px-4 py-3 text-left transition-colors hover:border-[#e59a2b] disabled:opacity-50 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#f2f1ed]">Save master WAV</div>
              <div className="truncate text-[11px] text-[#8d96a6]">{activeTrackTitle}</div>
            </div>
            {busyAction === 'master' ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#e59a2b]" />
            ) : (
              <Upload className="h-4 w-4 shrink-0 text-[#e59a2b]" />
            )}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runSyncAction('catalog', onSaveCatalogBackupToDrive)}
            className="flex items-center justify-between gap-3 rounded-lg border border-[#2c3340] bg-[#0d0f12] px-4 py-3 text-left transition-colors hover:border-[#e59a2b] disabled:opacity-50 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#f2f1ed]">Back up catalog JSON</div>
              <div className="truncate text-[11px] text-[#8d96a6]">All tracks, splits &amp; lyrics</div>
            </div>
            {busyAction === 'catalog' ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#e59a2b]" />
            ) : (
              <FileJson className="h-4 w-4 shrink-0 text-[#6aa8d4]" />
            )}
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runSyncAction('rights', onSaveRightsBundleToDrive)}
            className="flex items-center justify-between gap-3 rounded-lg border border-[#2c3340] bg-[#0d0f12] px-4 py-3 text-left transition-colors hover:border-[#e59a2b] disabled:opacity-50 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#f2f1ed]">Archive rights &amp; license</div>
              <div className="truncate text-[11px] text-[#8d96a6]">USCO certificate &amp; contract</div>
            </div>
            {busyAction === 'rights' ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#e59a2b]" />
            ) : (
              <FileText className="h-4 w-4 shrink-0 text-[#34b368]" />
            )}
          </button>
        </div>
      </section>

      {/* Drive Browser */}
      <section className="rounded-xl border border-[#262b35] bg-[#14171d] p-6 space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#667085]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadFiles();
                }}
                placeholder="Search Drive files..."
                className="w-56 rounded-lg border border-[#262b35] bg-[#0d0f12] py-1.5 pl-8 pr-3 text-xs text-[#f2f1ed] placeholder:text-[#667085] focus:border-[#e59a2b] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#0d0f12] p-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'audio', label: 'Audio' },
                  { id: 'docs', label: 'Docs & JSON' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setFilter(tab.id);
                    void loadFiles({ f: tab.id });
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    filter === tab.id ? 'bg-[#1b1f27] text-[#e59a2b]' : 'text-[#8d96a6] hover:text-[#f2f1ed]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {browsingFolderId && (
              <button
                type="button"
                onClick={() => {
                  setBrowsingFolderId(undefined);
                  setFolderLabel('All Drive files');
                  void loadFiles({ folderId: '' });
                }}
                className="text-xs text-[#6aa8d4] hover:underline cursor-pointer whitespace-nowrap"
              >
                Viewing: {folderLabel} (show all)
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={uploadInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#e59a2b] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#f0ab42] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {busyAction === 'upload' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload file
            </button>
            <button
              type="button"
              onClick={() => void loadFiles()}
              aria-label="Refresh Drive files"
              className="rounded-lg border border-[#2c3340] bg-[#1b1f27] p-1.5 text-[#c5ccd6] hover:text-[#f2f1ed] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {driveError && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#d9534f]/40 bg-[#d9534f]/10 px-4 py-2.5 text-xs text-[#fecaca]">
            <span>{driveError}</span>
            <button
              type="button"
              onClick={() => void loadFiles()}
              className="font-semibold underline cursor-pointer whitespace-nowrap"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading skeleton */}
        {loadingFiles ? (
          <div className="divide-y divide-[#20252f]">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between py-3">
                <div className="h-4 w-56 animate-pulse rounded bg-[#1b1f27]" />
                <div className="h-4 w-24 animate-pulse rounded bg-[#1b1f27]" />
              </div>
            ))}
          </div>
        ) : files.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <p className="text-sm font-medium text-[#f2f1ed]">No matching files in Google Drive</p>
            <p className="text-xs text-[#8d96a6]">
              Upload an audio master or save your active track above to start building your cloud archive.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#232833] text-[#8d96a6]">
                  <th className="py-2.5 font-medium">File</th>
                  <th className="py-2.5 text-right font-medium">Size</th>
                  <th className="py-2.5 text-right font-medium">Modified</th>
                  <th className="py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#20252f]">
                {files.map((item) => {
                  const isFolder = item.mimeType === FOLDER_MIME;
                  const audio = isAudioFile(item);
                  const json = isJsonFile(item);
                  return (
                    <tr key={item.id} className="transition-colors hover:bg-[#1a1e26]">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2.5">
                          {isFolder ? (
                            <Folder className="h-4 w-4 shrink-0 text-[#e59a2b]" />
                          ) : audio ? (
                            <FileAudio className="h-4 w-4 shrink-0 text-[#6aa8d4]" />
                          ) : json ? (
                            <FileJson className="h-4 w-4 shrink-0 text-[#34b368]" />
                          ) : (
                            <FileText className="h-4 w-4 shrink-0 text-[#8d96a6]" />
                          )}
                          {isFolder ? (
                            <button
                              type="button"
                              onClick={() => {
                                setBrowsingFolderId(item.id);
                                setFolderLabel(item.name);
                                void loadFiles({ folderId: item.id });
                              }}
                              className="truncate font-medium text-[#f2f1ed] hover:text-[#e59a2b] cursor-pointer"
                            >
                              {item.name}
                            </button>
                          ) : (
                            <span className="truncate font-medium text-[#e5e9f0]">{item.name}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#8d96a6]">
                        {isFolder ? 'Folder' : formatBytes(item.size)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#8d96a6]">
                        {item.modifiedTime ? item.modifiedTime.slice(0, 10) : '—'}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          {!isFolder && (audio || json) && (
                            <button
                              type="button"
                              disabled={busyAction === `pull-${item.id}`}
                              onClick={() => void handlePullIntoStudio(item)}
                              className="font-medium text-[#e59a2b] hover:text-[#f0ab42] cursor-pointer whitespace-nowrap"
                            >
                              {busyAction === `pull-${item.id}`
                                ? 'Loading...'
                                : audio
                                ? 'Load in studio'
                                : 'Restore'}
                            </button>
                          )}
                          {!isFolder && (
                            <button
                              type="button"
                              aria-label={`Download ${item.name}`}
                              onClick={() => void handleDownloadLocal(item)}
                              className="text-[#8d96a6] hover:text-[#f2f1ed] cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {item.webViewLink && (
                            <a
                              href={item.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open ${item.name} in Google Drive`}
                              className="text-[#8d96a6] hover:text-[#f2f1ed]"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            aria-label={`Delete ${item.name}`}
                            onClick={() => setDeleteTarget(item)}
                            className="text-[#8d96a6] hover:text-[#d9534f] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete file from Google Drive?"
        description={`This will permanently delete "${deleteTarget?.name || ''}" from your Google Drive account. This action cannot be undone.`}
        confirmLabel="Delete file"
        destructive
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
