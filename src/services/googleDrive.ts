export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
  description?: string;
}

export class DriveAuthError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

async function checkDriveResponse(res: Response, fallbackMsg: string): Promise<void> {
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  if (!res.ok) {
    let detail = fallbackMsg;
    try {
      const json = await res.json();
      if (json?.error?.message) detail = json.error.message;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function listDriveFiles(
  token: string,
  opts: {
    search?: string;
    folderId?: string;
    filter?: 'all' | 'audio' | 'docs';
    pageSize?: number;
  } = {}
): Promise<DriveFileItem[]> {
  const parts: string[] = ['trashed = false'];
  if (opts.folderId) {
    parts.push(`'${escapeDriveQuery(opts.folderId)}' in parents`);
  }
  if (opts.search && opts.search.trim()) {
    parts.push(`name contains '${escapeDriveQuery(opts.search.trim())}'`);
  }
  if (opts.filter === 'audio') {
    parts.push(`(mimeType contains 'audio/' or name contains '.wav' or name contains '.mp3' or name contains '.m4a' or name contains '.flac')`);
  } else if (opts.filter === 'docs') {
    parts.push(
      `(mimeType = 'application/json' or mimeType = 'text/plain' or mimeType = 'application/vnd.google-apps.document' or mimeType = '${FOLDER_MIME}')`
    );
  }

  const q = encodeURIComponent(parts.join(' and '));
  const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,webViewLink,parents,description)');
  const size = Math.min(100, Math.max(10, opts.pageSize || 50));
  const res = await fetch(
    `${DRIVE_API}/files?q=${q}&pageSize=${size}&orderBy=folder,modifiedTime desc&fields=${fields}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  await checkDriveResponse(res, 'Could not list files from Google Drive.');
  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
}

export async function findOrCreateFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<DriveFileItem> {
  const clauses = [
    `mimeType = '${FOLDER_MIME}'`,
    `name = '${escapeDriveQuery(name)}'`,
    'trashed = false',
  ];
  if (parentId) clauses.push(`'${escapeDriveQuery(parentId)}' in parents`);

  const q = encodeURIComponent(clauses.join(' and '));
  const res = await fetch(
    `${DRIVE_API}/files?q=${q}&pageSize=1&fields=files(id,name,mimeType,webViewLink,parents)`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  await checkDriveResponse(res, `Could not search for folder "${name}".`);
  const data = await res.json();
  if (Array.isArray(data.files) && data.files.length > 0) {
    return data.files[0];
  }

  const createRes = await fetch(`${DRIVE_API}/files?fields=id,name,mimeType,webViewLink,parents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      mimeType: FOLDER_MIME,
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  await checkDriveResponse(createRes, `Could not create folder "${name}".`);
  return await createRes.json();
}

export async function ensureStudioFolderTree(token: string) {
  const root = await findOrCreateFolder(token, 'New Dawn Studio');
  const [masters, rights, voiceDatasets, backups] = await Promise.all([
    findOrCreateFolder(token, 'Masters & Stems', root.id),
    findOrCreateFolder(token, 'Rights & Licenses', root.id),
    findOrCreateFolder(token, 'Voice Datasets', root.id),
    findOrCreateFolder(token, 'Catalog Backups', root.id),
  ]);
  return { root, masters, rights, voiceDatasets, backups };
}

export async function uploadBlobToDrive(
  token: string,
  params: {
    name: string;
    blob: Blob;
    mimeType?: string;
    folderId?: string;
    description?: string;
  }
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType || params.blob.type || 'application/octet-stream',
  };
  if (params.folderId) metadata.parents = [params.folderId];
  if (params.description) metadata.description = params.description;

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', params.blob, params.name);

  const res = await fetch(
    `${UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink,parents`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    }
  );
  await checkDriveResponse(res, `Failed to upload "${params.name}" to Google Drive.`);
  return await res.json();
}

export async function downloadDriveFileBlob(token: string, fileId: string): Promise<Blob> {
  const res = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  await checkDriveResponse(res, 'Failed to download file from Google Drive.');
  return await res.blob();
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  const res = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 204) return;
  await checkDriveResponse(res, 'Failed to delete file from Google Drive.');
}

export function formatBytes(size?: string): string {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
