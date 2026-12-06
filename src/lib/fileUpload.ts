import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import type { MediaAttachment } from './types';

export const MAX_NON_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_VIDEO_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB
const DEFAULT_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB chunks for Express large-file uploads
const MAX_FIRESTORE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB persistent Firestore-backed private files
const FIRESTORE_CHUNK_RAW_BYTES = 512 * 1024; // 512 KB raw -> ~683 KB base64 (< 1 MiB Firestore doc limit)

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

function generateFileUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const sub = bytes.subarray(i, Math.min(i + sliceSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function inferSafeMimeType(file: File): string {
  if (file.type && file.type.trim()) return file.type.trim();
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
}

function sanitizeClientFilename(name: string): string {
  const cleaned = String(name || 'attachment')
    .replace(/[\r\n"\\<>|:*?]/g, '_')
    .trim();
  return (cleaned || 'attachment').slice(0, 180);
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to upload or access files.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

/**
 * Persists private non-video attachments (<= 25 MB) directly in Cloud Firestore
 * (/private_files/{fileId} + immutable /chunks/chunk-{i}) so they remain reliably
 * accessible across Preview, Shared App URL, and container restarts while strictly
 * enforcing supplier_id & record ownership in firestore.rules.
 */
async function uploadFileToFirestorePrivateStorage(
  file: File,
  onProgress?: (pct: number) => void,
  options?: UploadFileOptions,
): Promise<UploadedFileResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to upload files.');
  }
  const fileId = generateFileUuid();
  const filename = sanitizeClientFilename(file.name);
  const mimeType = inferSafeMimeType(file);
  const chunkCount = Math.max(1, Math.ceil(file.size / FIRESTORE_CHUNK_RAW_BYTES));
  const now = new Date().toISOString();

  onProgress?.(5);

  const metaPayload: Record<string, unknown> = {
    id: fileId,
    file_id: fileId,
    owner_uid: user.uid,
    supplier_id: options?.supplierId ? String(options.supplierId).slice(0, 128) : '',
    record_id: options?.recordId ? String(options.recordId).slice(0, 128) : '',
    scope: String(options?.scope || 'general').slice(0, 40),
    filename,
    mime_type: mimeType.slice(0, 160),
    size_bytes: file.size,
    chunk_count: chunkCount,
    created_at: now,
    updated_at: now,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'private_files', fileId), metaPayload);

  const fullBuffer = new Uint8Array(await file.arrayBuffer());
  const BATCH_SIZE = 4;
  let completed = 0;

  for (let start = 0; start < chunkCount; start += BATCH_SIZE) {
    const batch: Promise<void>[] = [];
    for (let i = start; i < Math.min(start + BATCH_SIZE, chunkCount); i++) {
      const byteStart = i * FIRESTORE_CHUNK_RAW_BYTES;
      const byteEnd = Math.min(byteStart + FIRESTORE_CHUNK_RAW_BYTES, fullBuffer.byteLength);
      const chunkBytes = fullBuffer.subarray(byteStart, byteEnd);
      const chunkId = `chunk-${i}`;
      batch.push(
        setDoc(doc(db, 'private_files', fileId, 'chunks', chunkId), {
          id: chunkId,
          file_id: fileId,
          chunk_index: i,
          data_b64: bytesToBase64(chunkBytes),
          createdAt: serverTimestamp(),
        }).then(() => {
          completed += 1;
          onProgress?.(Math.min(99, 10 + Math.round((completed / chunkCount) * 89)));
        }),
      );
    }
    await Promise.all(batch);
  }

  // Prime in-memory cache for immediate preview by the uploader
  const isSafePreview = isSafePreviewableMime(mimeType, filename);
  if (isSafePreview) {
    const previewBlob = new Blob([fullBuffer], { type: mimeType });
    const previewUrl = URL.createObjectURL(previewBlob);
    cacheMediaEntry(buildCacheKey(fileId, false, options?.recordId), previewUrl, true, Date.now() + 30 * 60 * 1000);
  }

  onProgress?.(100);
  return {
    fileId,
    url: `/api/uploads/${fileId}`,
    filename,
    mimeType,
    sizeBytes: file.size,
  };
}

export async function uploadFileToServer(
  file: File,
  onProgress?: (pct: number) => void,
  options?: UploadFileOptions,
): Promise<UploadedFileResult> {
  const err = validateFileForUpload(file, options);
  if (err) throw new Error(err);

  const mimeType = inferSafeMimeType(file);
  const isVideo = isVideoMime(mimeType, file.name);

  // Store all non-video files up to 25 MB persistently in Cloud Firestore so they work
  // seamlessly across Preview, Shared App URL, and server restarts.
  if (file.size > 0 && file.size <= MAX_FIRESTORE_FILE_BYTES && !isVideo) {
    return uploadFileToFirestorePrivateStorage(file, onProgress, options);
  }

  const authHeaders = await getBearerHeaders();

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

/**
 * Binds uploaded private attachments to their finalized recordId & supplierId after
 * creating or updating an RFQ, PO, or Shipment (handles files uploaded before selecting
 * the final supplier or before a new record has an ID).
 */
export async function bindPrivateFilesToRecord(
  urls: Array<string | null | undefined>,
  target: { recordId: string; supplierId?: string | null },
): Promise<void> {
  const fileIds = Array.from(
    new Set(urls.map((u) => extractUploadedFileId(u)).filter((id): id is string => Boolean(id))),
  );
  if (fileIds.length === 0 || !auth.currentUser) return;

  const now = new Date().toISOString();

  // 1. Update Firestore private_files metadata docs (if present)
  await Promise.all(
    fileIds.map(async (fileId) => {
      try {
        const patch: Record<string, unknown> = {
          record_id: target.recordId.slice(0, 128),
          updated_at: now,
          updatedAt: serverTimestamp(),
        };
        if (target.supplierId) {
          patch.supplier_id = String(target.supplierId).slice(0, 128);
        }
        await updateDoc(doc(db, 'private_files', fileId), patch);
      } catch {
        // Ignore not-found for legacy disk-only files or non-staff supplier updates
      }
    }),
  );

  // 2. Also update Express disk metadata for any legacy/large files stored on server disk
  try {
    const authHeaders = await getBearerHeaders();
    await fetch('/api/uploads/bind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        fileIds,
        recordId: target.recordId,
        supplierId: target.supplierId || undefined,
      }),
    });
  } catch {
    // Non-fatal if Express disk copy does not exist
  }
}

export interface PrivateFileBindingCandidate {
  url?: string | null;
  recordId: string;
  supplierId?: string | null;
}

/**
 * Checks existing private_files metadata docs and patches missing `supplier_id` or `record_id`
 * fields when staff open the workspace, healing attachments uploaded before record binding was added.
 */
export async function bindPrivateFilesIfUnboundInFirestore(
  candidates: PrivateFileBindingCandidate[],
  checkedFileIds?: Set<string>,
): Promise<number> {
  if (!auth.currentUser || candidates.length === 0) return 0;

  const byFileId = new Map<string, { recordId: string; supplierId?: string }>();
  for (const item of candidates) {
    const fileId = extractUploadedFileId(item.url);
    if (!fileId) continue;
    if (checkedFileIds?.has(fileId)) continue;
    const prev = byFileId.get(fileId);
    const supId = item.supplierId ? String(item.supplierId).trim().slice(0, 128) : undefined;
    const recId = item.recordId ? String(item.recordId).trim().slice(0, 128) : '';
    if (!recId && !supId) continue;
    if (!prev) {
      byFileId.set(fileId, { recordId: recId, supplierId: supId });
    } else {
      byFileId.set(fileId, {
        recordId: prev.recordId || recId,
        supplierId: prev.supplierId || supId,
      });
    }
  }

  if (byFileId.size === 0) return 0;

  const now = new Date().toISOString();
  const updatedIds: Array<{ fileId: string; recordId: string; supplierId?: string }> = [];

  await Promise.all(
    Array.from(byFileId.entries()).map(async ([fileId, target]) => {
      checkedFileIds?.add(fileId);
      try {
        const ref = doc(db, 'private_files', fileId);
        const snap = await getDoc(ref);
        if (!snap.exists()) return;
        const data = snap.data() as { supplier_id?: string; record_id?: string };
        const needsSupplier = Boolean(target.supplierId && !data.supplier_id);
        const needsRecord = Boolean(target.recordId && !data.record_id);
        if (!needsSupplier && !needsRecord) return;

        const patch: Record<string, unknown> = {
          updated_at: now,
          updatedAt: serverTimestamp(),
        };
        if (needsRecord) patch.record_id = target.recordId;
        if (needsSupplier && target.supplierId) patch.supplier_id = target.supplierId;

        await updateDoc(ref, patch);
        updatedIds.push({
          fileId,
          recordId: (needsRecord ? target.recordId : data.record_id) || target.recordId,
          supplierId: (needsSupplier ? target.supplierId : data.supplier_id) || target.supplierId,
        });
      } catch {
        // Non-fatal: ignore missing docs or non-staff accounts without update permission
      }
    }),
  );

  if (updatedIds.length > 0) {
    try {
      const authHeaders = await getBearerHeaders();
      await Promise.all(
        updatedIds.map((u) =>
          fetch('/api/uploads/bind', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              fileIds: [u.fileId],
              recordId: u.recordId,
              supplierId: u.supplierId || undefined,
            }),
          }).catch(() => {}),
        ),
      );
    } catch {
      // Ignore if token unavailable
    }
  }

  return updatedIds.length;
}

// =============================================================================
// SIGNED MEDIA URL CACHE, FIRESTORE PRIVATE READS & AUTHORIZED DOWNLOADS
// =============================================================================

interface CachedSignedUrl {
  signedUrl: string;
  isBlobUrl: boolean;
  expiresAt: number;
}

const signedUrlCache = new Map<string, CachedSignedUrl>();
let lastCachedUid: string | null = null;
const API_UPLOAD_PATH_RE = /^\/api\/uploads\/([0-9a-f-]{36})$/i;

function ensureCacheMatchesCurrentUser() {
  const uid = auth.currentUser?.uid || null;
  if (uid !== lastCachedUid) {
    for (const entry of signedUrlCache.values()) {
      if (entry.isBlobUrl) {
        try {
          URL.revokeObjectURL(entry.signedUrl);
        } catch {
          // Ignore revoke error
        }
      }
    }
    signedUrlCache.clear();
    lastCachedUid = uid;
  }
}

function buildCacheKey(fileId: string, download: boolean, recordId?: string | null): string {
  const uid = auth.currentUser?.uid || 'anon';
  return `${uid}:${fileId}:${download ? 'dl' : 'view'}:${recordId || ''}`;
}

function cacheMediaEntry(key: string, signedUrl: string, isBlobUrl: boolean, expiresAt: number) {
  ensureCacheMatchesCurrentUser();
  const prev = signedUrlCache.get(key);
  if (prev && prev.isBlobUrl && prev.signedUrl !== signedUrl) {
    try {
      URL.revokeObjectURL(prev.signedUrl);
    } catch {
      // Ignore revoke error
    }
  }
  signedUrlCache.set(key, { signedUrl, isBlobUrl, expiresAt });
}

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

interface FirestorePrivateFileFetchResult {
  status: 'ok' | 'not_found' | 'denied' | 'error';
  bytes?: Uint8Array;
  mimeType?: string;
  filename?: string;
}

async function fetchPrivateFileFromFirestore(fileId: string): Promise<FirestorePrivateFileFetchResult> {
  if (!auth.currentUser) {
    return { status: 'denied' };
  }
  try {
    const metaSnap = await getDoc(doc(db, 'private_files', fileId));
    if (!metaSnap.exists()) {
      return { status: 'not_found' };
    }
    const meta = metaSnap.data() as {
      chunk_count?: number;
      mime_type?: string;
      filename?: string;
    };
    const chunkCount = Math.max(0, Number(meta.chunk_count || 0));
    if (chunkCount <= 0 || chunkCount > 120) {
      return { status: 'not_found' };
    }

    const decodedChunks: Uint8Array[] = new Array(chunkCount);
    const BATCH_SIZE = 6;
    let totalBytes = 0;

    for (let start = 0; start < chunkCount; start += BATCH_SIZE) {
      const batch: Promise<void>[] = [];
      for (let i = start; i < Math.min(start + BATCH_SIZE, chunkCount); i++) {
        batch.push(
          getDoc(doc(db, 'private_files', fileId, 'chunks', `chunk-${i}`)).then((snap) => {
            if (!snap.exists()) {
              throw new Error('MISSING_CHUNK');
            }
            const b64 = String(snap.data()?.data_b64 || '');
            const bytes = base64ToBytes(b64);
            decodedChunks[i] = bytes;
            totalBytes += bytes.byteLength;
          }),
        );
      }
      await Promise.all(batch);
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const part of decodedChunks) {
      merged.set(part, offset);
      offset += part.byteLength;
    }

    return {
      status: 'ok',
      bytes: merged,
      mimeType: meta.mime_type || 'application/octet-stream',
      filename: meta.filename || 'attachment',
    };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : String(err);
    if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
      return { status: 'denied' };
    }
    if (msg === 'MISSING_CHUNK') {
      return { status: 'not_found' };
    }
    return { status: 'error' };
  }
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

  ensureCacheMatchesCurrentUser();
  const cacheKey = buildCacheKey(fileId, Boolean(options?.download), options?.recordId);
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return { url: cached.signedUrl, status: 'ok' };
  }

  // 1. Check persistent Firestore private_files storage first (works across Preview & Shared App URLs)
  const fsRes = await fetchPrivateFileFromFirestore(fileId);
  if (fsRes.status === 'ok' && fsRes.bytes) {
    const mime = fsRes.mimeType || 'application/octet-stream';
    const safeInline = isSafePreviewableMime(mime, fsRes.filename || '') && !options?.download;
    const copy = new Uint8Array(fsRes.bytes.byteLength);
    copy.set(fsRes.bytes);
    const blob = new Blob([copy], { type: safeInline ? mime : 'application/octet-stream' });
    const blobUrl = URL.createObjectURL(blob);
    cacheMediaEntry(cacheKey, blobUrl, true, Date.now() + 30 * 60 * 1000);
    return { url: blobUrl, status: 'ok' };
  }
  if (fsRes.status === 'denied') {
    return { url: null, status: 'denied' };
  }

  // 2. Fallback to Express /api/uploads/sign for legacy local-disk files and >25 MB videos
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
      cacheMediaEntry(cacheKey, signed, false, data.expiresAt || Date.now() + 10 * 60 * 1000);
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

  // 1. Check persistent Firestore private_files storage first
  const fsRes = await fetchPrivateFileFromFirestore(fileId);
  if (fsRes.status === 'ok' && fsRes.bytes) {
    const copy = new Uint8Array(fsRes.bytes.byteLength);
    copy.set(fsRes.bytes);
    const blob = new Blob([copy], { type: 'application/octet-stream' });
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
    return;
  }
  if (fsRes.status === 'denied') {
    throw new Error('You do not have permission to download this private attachment.');
  }

  // 2. Fallback to Express /api/uploads/sign + fetch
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
