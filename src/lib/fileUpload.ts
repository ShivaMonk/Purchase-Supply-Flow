import { useEffect, useState } from 'react';
import { auth } from './firebase';
import type { MediaAttachment } from './types';

export const MAX_DOC_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB
const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks (safe under Cloud Run 32 MB request limit)

const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv', 'ogv', '3gp', 'mpeg', 'mpg']);
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif']);
const BLOCKED_EXTS = new Set([
  'html',
  'htm',
  'xhtml',
  'svg',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'xml',
  'exe',
  'bat',
  'cmd',
  'sh',
  'msi',
  'dll',
  'ps1',
  'php',
  'jsp',
]);

const API_UPLOAD_PREFIX = '/api/uploads/';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface UploadedFileResult {
  fileId: string;
  url: string;
  signedUrl: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  kind: MediaAttachment['kind'];
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 1 : 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function detectFileKind(file: File): MediaAttachment['kind'] {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  return 'file';
}

export function validateUploadFile(file: File, opts?: { jpegPngOnly?: boolean }): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = (file.type || '').toLowerCase();

  if (BLOCKED_EXTS.has(ext) || mime === 'text/html' || mime === 'image/svg+xml') {
    return `"${file.name}" cannot be uploaded for security reasons.`;
  }

  if (opts?.jpegPngOnly) {
    const isJpegOrPng =
      mime === 'image/jpeg' || mime === 'image/png' || ['jpg', 'jpeg', 'png'].includes(ext);
    if (!isJpegOrPng) {
      return `"${file.name}" is not supported. Upload a JPEG (.jpg/.jpeg) or PNG (.png) image file.`;
    }
  }

  const kind = detectFileKind(file);
  const maxBytes = kind === 'video' ? MAX_VIDEO_BYTES : MAX_DOC_IMAGE_BYTES;
  if (file.size <= 0) {
    return `"${file.name}" is empty.`;
  }
  if (file.size > maxBytes) {
    const limitLabel = kind === 'video' ? '500 MB' : '50 MB';
    return `"${file.name}" (${formatFileSize(file.size)}) exceeds the ${limitLabel} limit for ${
      kind === 'video' ? 'videos' : 'documents and images'
    }.`;
  }
  return null;
}

// Client-side signed token cache (fileId -> { token, expiresAtMs })
const signedTokenCache = new Map<string, { token: string; expiresAtMs: number }>();

export function extractUploadFileId(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (!rawUrl.startsWith(API_UPLOAD_PREFIX)) return null;
  const withoutPrefix = rawUrl.slice(API_UPLOAD_PREFIX.length);
  const idPart = withoutPrefix.split('?')[0].split('#')[0].trim();
  return UUID_RE.test(idPart) ? idPart : null;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in before uploading or viewing files.');
  }
  const idToken = await user.getIdToken();
  return { Authorization: `Bearer ${idToken}` };
}

export async function uploadFileChunked(
  file: File,
  onProgress?: (percent: number) => void,
  opts?: { jpegPngOnly?: boolean },
): Promise<UploadedFileResult> {
  const validationError = validateUploadFile(file, opts);
  if (validationError) {
    throw new Error(validationError);
  }

  const authHeaders = await getAuthHeaders();
  const mimeType = file.type || 'application/octet-stream';

  const initResp = await fetch('/api/uploads/init', {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      filename: file.name,
      mimeType,
      sizeBytes: file.size,
    }),
  });

  if (!initResp.ok) {
    const errBody = (await initResp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Failed to start upload for ${file.name}.`);
  }

  const { fileId } = (await initResp.json()) as { fileId: string };
  const totalChunks = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_BYTES));
  onProgress?.(2);

  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * UPLOAD_CHUNK_BYTES;
    const end = Math.min(file.size, start + UPLOAD_CHUNK_BYTES);
    const slice = file.slice(start, end);

    const chunkResp = await fetch(`/api/uploads/${fileId}/chunk?index=${index}`, {
      method: 'PUT',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/octet-stream',
      },
      body: slice,
    });

    if (!chunkResp.ok) {
      const errBody = (await chunkResp.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Upload interrupted on ${file.name}.`);
    }

    const pct = Math.min(95, Math.round(((index + 1) / totalChunks) * 95));
    onProgress?.(pct);
  }

  const completeResp = await fetch(`/api/uploads/${fileId}/complete`, {
    method: 'POST',
    headers: authHeaders,
  });

  if (!completeResp.ok) {
    const errBody = (await completeResp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Could not finalize upload for ${file.name}.`);
  }

  const result = (await completeResp.json()) as UploadedFileResult & { token?: string };
  if (result.token) {
    signedTokenCache.set(result.fileId, {
      token: result.token,
      expiresAtMs: Date.now() + 5 * 60 * 60 * 1000,
    });
  }
  onProgress?.(100);
  return result;
}

export async function uploadFilesAsMediaAttachments(
  files: File[],
  onProgress?: (label: string, percent: number) => void,
  idPrefix = 'att',
): Promise<MediaAttachment[]> {
  const out: MediaAttachment[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const uploaded = await uploadFileChunked(file, (pct) => {
      const overall = Math.round(((i + pct / 100) / files.length) * 100);
      onProgress?.(`${file.name} (${pct}%)`, overall);
    });
    out.push({
      id: `${idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: uploaded.filename,
      mime_type: uploaded.mime_type,
      kind: uploaded.kind,
      size_bytes: uploaded.size_bytes,
      url: uploaded.url,
    });
  }
  return out;
}

export async function resolveAuthorizedFileUrl(
  rawUrl?: string | null,
  options?: { download?: boolean },
): Promise<string> {
  if (!rawUrl) return '';
  const fileId = extractUploadFileId(rawUrl);
  if (!fileId) return rawUrl;

  const now = Date.now();
  let token = signedTokenCache.get(fileId)?.expiresAtMs && signedTokenCache.get(fileId)!.expiresAtMs > now
    ? signedTokenCache.get(fileId)!.token
    : '';

  if (!token) {
    const authHeaders = await getAuthHeaders();
    const resp = await fetch('/api/uploads/sign', {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fileIds: [fileId] }),
    });
    if (!resp.ok) {
      return rawUrl;
    }
    const data = (await resp.json()) as { tokens?: Record<string, string>; ttlSeconds?: number };
    token = data.tokens?.[fileId] || '';
    if (token) {
      const ttlMs = Math.max(60, (data.ttlSeconds || 3600) - 300) * 1000;
      signedTokenCache.set(fileId, { token, expiresAtMs: now + ttlMs });
    }
  }

  if (!token) return rawUrl;
  const dlParam = options?.download ? '&download=1' : '';
  return `/api/uploads/${fileId}?token=${encodeURIComponent(token)}${dlParam}`;
}

export async function triggerAuthorizedDownload(rawUrl: string, filename: string): Promise<void> {
  const resolved = await resolveAuthorizedFileUrl(rawUrl, { download: true });
  const a = document.createElement('a');
  a.href = resolved;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function useAuthorizedUrl(rawUrl?: string | null): string {
  const [resolved, setResolved] = useState<string>(() => {
    if (!rawUrl) return '';
    const fileId = extractUploadFileId(rawUrl);
    if (!fileId) return rawUrl;
    const cached = signedTokenCache.get(fileId);
    if (cached && cached.expiresAtMs > Date.now()) {
      return `/api/uploads/${fileId}?token=${encodeURIComponent(cached.token)}`;
    }
    return '';
  });

  useEffect(() => {
    let cancelled = false;
    if (!rawUrl) {
      setResolved('');
      return;
    }
    const fileId = extractUploadFileId(rawUrl);
    if (!fileId) {
      setResolved(rawUrl);
      return;
    }
    const cached = signedTokenCache.get(fileId);
    if (cached && cached.expiresAtMs > Date.now()) {
      setResolved(`/api/uploads/${fileId}?token=${encodeURIComponent(cached.token)}`);
      return;
    }
    void resolveAuthorizedFileUrl(rawUrl)
      .then((url) => {
        if (!cancelled) setResolved(url);
      })
      .catch(() => {
        if (!cancelled) setResolved('');
      });
    return () => {
      cancelled = true;
    };
  }, [rawUrl]);

  return resolved;
}
