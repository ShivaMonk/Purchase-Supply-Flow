import { auth } from './firebase';
import type { MediaAttachment } from './types';

export const MAX_NON_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_VIDEO_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB
const DEFAULT_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB chunks

export interface UploadFileOptions {
  jpegPngOnly?: boolean;
  allowAllFileTypes?: boolean;
  supplierId?: string | null;
  recordId?: string | null;
  scope?: 'rfq' | 'po' | 'custom_doc' | 'claim' | 'payment' | 'general';
}

const BLOCKED_EXTS_GENERAL = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.php',
  '.asp',
  '.aspx',
  '.jsp',
  '.sh',
  '.bash',
  '.bat',
  '.cmd',
  '.ps1',
  '.exe',
  '.dll',
  '.msi',
  '.scr',
  '.com',
  '.jar',
  '.xml',
  '.xsl',
  '.xslt',
  '.swf',
]);

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isVideoMime(mimeType: string, filename = ''): boolean {
  const m = (mimeType || '').toLowerCase();
  if (m.startsWith('video/')) return true;
  return /\.(mp4|webm|mov|m4v|avi|mkv)$/i.test(filename);
}

export function isSafePreviewableMime(mimeType: string, filename = ''): boolean {
  const m = (mimeType || '').toLowerCase().trim();
  if (
    m === 'image/jpeg' ||
    m === 'image/png' ||
    m === 'image/webp' ||
    m === 'image/gif' ||
    m === 'application/pdf' ||
    m === 'video/mp4' ||
    m === 'video/webm' ||
    m === 'video/quicktime' ||
    m === 'video/x-m4v'
  ) {
    return true;
  }
  const lower = filename.toLowerCase();
  return (
    !m &&
    (lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.png') ||
      lower.endsWith('.webp') ||
      lower.endsWith('.gif') ||
      lower.endsWith('.pdf') ||
      lower.endsWith('.mp4') ||
      lower.endsWith('.webm'))
  );
}

export function validateFileForUpload(file: File, options?: UploadFileOptions): string | null {
  const lowerName = (file.name || '').toLowerCase();
  const extMatch = /\.[^.]+$/.exec(lowerName);
  const ext = extMatch ? extMatch[0] : '';
  const mime = (file.type || 'application/octet-stream').toLowerCase();

  if (options?.jpegPngOnly) {
    const okMime = mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp';
    const okExt = ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.webp';
    if (!okMime && !okExt) {
      return `Only JPEG or PNG product photos are allowed (${file.name}).`;
    }
  } else if (!options?.allowAllFileTypes) {
    if (BLOCKED_EXTS_GENERAL.has(ext) || mime === 'text/html' || mime === 'image/svg+xml' || mime.includes('javascript')) {
      return `Unsupported or unsafe file type (${file.name}).`;
    }
  }

  const isVideo = isVideoMime(mime, file.name);
  const limit = isVideo ? MAX_VIDEO_UPLOAD_BYTES : MAX_NON_VIDEO_UPLOAD_BYTES;
  if (file.size > limit) {
    return isVideo
      ? `"${file.name}" (${formatFileSize(file.size)}) exceeds the 500 MB video upload limit.`
      : `"${file.name}" (${formatFileSize(file.size)}) exceeds the 50 MB file upload limit.`;
  }
  return null;
}

export interface UploadedFileResult {
  fileId: string;
  url: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to upload or access files.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function uploadFileToServer(
  file: File,
  onProgress?: (pct: number) => void,
  options?: UploadFileOptions,
): Promise<UploadedFileResult> {
  const err = validateFileForUpload(file, options);
  if (err) throw new Error(err);

  const authHeaders = await getBearerHeaders();
  const mimeType = file.type || 'application/octet-stream';

  const initResp = await fetch('/api/uploads/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      filename: file.name,
      mimeType,
      totalSize: file.size,
      supplierId: options?.supplierId || undefined,
      recordId: options?.recordId || undefined,
      scope: options?.scope || 'general',
      allowAllTypes: Boolean(options?.allowAllFileTypes),
    }),
  });
  if (!initResp.ok) {
    const body = await initResp.json().catch(() => ({}));
    throw new Error(body.error || `Failed to start upload (${initResp.status})`);
  }
  const { uploadId, chunkSize } = (await initResp.json()) as {
    uploadId: string;
    fileId: string;
    chunkSize?: number;
  };
  const step = Math.max(256 * 1024, Math.min(chunkSize || DEFAULT_CHUNK_BYTES, DEFAULT_CHUNK_BYTES));

  let offset = 0;
  onProgress?.(0);
  while (offset < file.size) {
    const slice = file.slice(offset, Math.min(offset + step, file.size));
    const buf = await slice.arrayBuffer();
    const chunkResp = await fetch(`/api/uploads/chunk/${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', ...authHeaders },
      body: buf,
    });
    if (!chunkResp.ok) {
      const body = await chunkResp.json().catch(() => ({}));
      throw new Error(body.error || `Chunk upload failed (${chunkResp.status})`);
    }
    offset += buf.byteLength;
    onProgress?.(Math.min(99, Math.round((offset / Math.max(1, file.size)) * 100)));
  }

  const completeResp = await fetch(`/api/uploads/complete/${encodeURIComponent(uploadId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: '{}',
  });
  if (!completeResp.ok) {
    const body = await completeResp.json().catch(() => ({}));
    throw new Error(body.error || `Failed to complete upload (${completeResp.status})`);
  }
  onProgress?.(100);
  return (await completeResp.json()) as UploadedFileResult;
}

export async function uploadFileChunked(
  file: File,
  onProgress?: (pct: number) => void,
  options?: UploadFileOptions,
): Promise<{
  fileId: string;
  url: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  kind: 'image' | 'video' | 'file';
}> {
  const res = await uploadFileToServer(file, onProgress, options);
  const mime = (res.mimeType || '').toLowerCase();
  const kind: 'image' | 'video' | 'file' = mime.startsWith('image/')
    ? 'image'
    : isVideoMime(mime, res.filename)
    ? 'video'
    : 'file';
  return {
    fileId: res.fileId,
    url: res.url,
    filename: res.filename,
    mime_type: res.mimeType,
    size_bytes: res.sizeBytes,
    kind,
  };
}

export async function uploadFilesAsMediaAttachments(
  files: File[],
  onProgress?: (label: string) => void,
  idPrefix = 'att',
  options?: UploadFileOptions,
): Promise<MediaAttachment[]> {
  const results: MediaAttachment[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const uploaded = await uploadFileToServer(
      f,
      (pct) => onProgress?.(`${f.name} (${pct}%)`),
      options,
    );
    const mime = uploaded.mimeType.toLowerCase();
    const kind: MediaAttachment['kind'] = mime.startsWith('image/')
      ? 'image'
      : isVideoMime(mime, uploaded.filename)
      ? 'video'
      : 'file';
    results.push({
      id: `${idPrefix}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      name: uploaded.filename,
      mime_type: uploaded.mimeType,
      kind,
      size_bytes: uploaded.sizeBytes,
      url: uploaded.url,
    });
  }
  return results;
}

// =============================================================================
// SIGNED MEDIA URL CACHE & AUTHORIZED DOWNLOADS
// =============================================================================

interface CachedSignedUrl {
  signedUrl: string;
  expiresAt: number;
}

const signedUrlCache = new Map<string, CachedSignedUrl>();
const API_UPLOAD_PATH_RE = /^\/api\/uploads\/([0-9a-f-]{36})$/i;

export function extractUploadedFileId(url?: string | null): string | null {
  if (!url) return null;
  const clean = url.split('?')[0];
  const m = API_UPLOAD_PATH_RE.exec(clean);
  return m ? m[1] : null;
}

export interface AuthorizedMediaResolution {
  url: string | null;
  status: 'ok' | 'missing' | 'denied' | 'error';
}

export async function resolveAuthorizedMediaUrl(
  rawUrl?: string | null,
  options?: { recordId?: string | null; download?: boolean },
): Promise<AuthorizedMediaResolution> {
  if (!rawUrl || !rawUrl.trim()) {
    return { url: null, status: 'missing' };
  }
  const fileId = extractUploadedFileId(rawUrl);
  if (!fileId) {
    // Legacy data: URL or external safe URL
    return { url: rawUrl, status: 'ok' };
  }

  const cacheKey = `${fileId}:${options?.download ? 'dl' : 'view'}:${options?.recordId || ''}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return { url: cached.signedUrl, status: 'ok' };
  }

  try {
    const authHeaders = await getBearerHeaders();
    const resp = await fetch('/api/uploads/sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        fileIds: [fileId],
        recordId: options?.recordId || undefined,
        download: Boolean(options?.download),
      }),
    });
    if (resp.status === 401 || resp.status === 403) {
      return { url: null, status: 'denied' };
    }
    if (!resp.ok) {
      return { url: null, status: 'error' };
    }
    const data = (await resp.json()) as {
      urls?: Record<string, string>;
      missing?: string[];
      denied?: string[];
      expiresAt?: number;
    };
    const signed = data.urls?.[fileId];
    if (signed) {
      signedUrlCache.set(cacheKey, {
        signedUrl: signed,
        expiresAt: data.expiresAt || Date.now() + 10 * 60 * 1000,
      });
      return { url: signed, status: 'ok' };
    }
    if (data.denied?.includes(fileId)) {
      return { url: null, status: 'denied' };
    }
    return { url: null, status: 'missing' };
  } catch {
    return { url: null, status: 'error' };
  }
}

export async function getAuthorizedMediaUrl(
  rawUrl?: string | null,
  options?: { recordId?: string | null; download?: boolean },
): Promise<string | null> {
  const res = await resolveAuthorizedMediaUrl(rawUrl, options);
  return res.url;
}

/**
 * Downloads an authenticated attachment with its exact original filename.
 * Throws a clear error if the stored file is missing or unauthorized.
 */
export async function triggerAuthorizedDownload(
  rawUrl: string | undefined | null,
  filename: string,
  options?: { recordId?: string | null },
): Promise<void> {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error('File unavailable — the original file is missing.');
  }

  const safeFilename = filename || 'attachment';
  const fileId = extractUploadedFileId(rawUrl);

  if (!fileId) {
    // data: URL or direct blob URL
    const a = document.createElement('a');
    a.href = rawUrl;
    a.download = safeFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }

  const resolved = await resolveAuthorizedMediaUrl(rawUrl, {
    recordId: options?.recordId,
    download: true,
  });

  if (!resolved.url) {
    if (resolved.status === 'denied') {
      throw new Error('You do not have permission to download this private attachment.');
    }
    throw new Error('File unavailable — ask the importer to re-upload.');
  }

  const resp = await fetch(resolved.url, { credentials: 'same-origin' });
  if (resp.status === 404) {
    throw new Error('File unavailable — ask the importer to re-upload.');
  }
  if (resp.status === 401 || resp.status === 403) {
    throw new Error('You do not have permission to download this private attachment.');
  }
  if (!resp.ok) {
    throw new Error(`Download failed (HTTP ${resp.status}).`);
  }

  const blob = await resp.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = safeFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 15_000);
  }
}
